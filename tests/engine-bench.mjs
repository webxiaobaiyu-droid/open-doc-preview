import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { benchmarkSamples } from './bench-samples.mjs'
import { createWebServer } from './server.mjs'

const repeat = Number(process.env.ODP_RUNS || 7)
assert.ok(Number.isInteger(repeat) && repeat > 0 && repeat % 2, 'ODP_RUNS 应为正奇数')
const samples = benchmarkSamples()
const names = ['long', 'tables', 'limit']
const server = createWebServer()
await mkdir('target', { recursive: true })
execFileSync('rustc', [
  '--target',
  'wasm32-unknown-unknown',
  '--crate-type',
  'cdylib',
  '--edition',
  '2021',
  '-C',
  'strip=debuginfo',
  '-O',
  'tests/engine-batch.rs',
  '-o',
  'target/engine-batch.wasm',
])
const batch = await readFile('target/engine-batch.wasm')
const size = bytes => ({ raw: bytes.length, gzip: gzipSync(bytes).length })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-precise-memory-info'],
})
const report = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  os: [platform(), release(), arch()],
  node: process.version,
  rust: execFileSync('rustc', ['--version'], { encoding: 'utf8' }).trim(),
  chrome: browser.version(),
  repeat,
  sizes: {
    JS: size(await readFile('web/flow.js')),
    WASM: size(await readFile('web/layout.wasm')),
    batch: size(batch),
  },
  results: {},
}

// 计时期间直接调用内核，避免代理开销。与 benchmark.mjs 在相同阶段边界采样堆内存。
// 计时截至画布提交，不含后续浏览器合成帧的时间。
async function open(name) {
  const { openDocument } = await import('/app.js')
  const file = new File([await (await fetch('/bench/' + name)).blob()], name + '.docx')
  const heap = () => performance.memory.usedJSHeapSize
  const before = heap()
  const start = performance.now()
  let peak = before
  let last = start
  const row = {}
  await openDocument(file, undefined, (stage, memory) => {
    const now = performance.now()
    if (stage === 'read') {
      row.linearBytes = memory
    }
    if (stage === 'preview') {
      row.firstMs = now - start
    }
    if (stage === 'layout') {
      row.layoutMs = now - last
    }
    if (stage === 'paint') {
      row.commitMs = now - start
      row.firstMs ??= row.commitMs
    }
    peak = Math.max(peak, heap())
    if (stage !== 'preview') {
      last = now
    }
  })
  const error = document.getElementById('error')
  if (!error.hidden || !row.commitMs) {
    throw Error('未能提交绘制 ' + error.textContent)
  }
  row.pages = Number(document.getElementById('total').textContent)
  row.heapDeltaMiB = (peak - before) / 1048576
  return row
}

// 单独记录调用，只重放逐项断行。段落和表格的分页判断仍纳入端到端计时和完整布局对照。
async function replay({ name, repeat }) {
  const { layout, fallback } = await import('/layout.js')
  const { parseDocx } = await import('/docx.js')
  const wasm = (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports
  const batch = (await WebAssembly.instantiateStreaming(fetch('/bench/batch'))).instance.exports
  const doc = parseDocx(new Uint8Array(await (await fetch('/bench/' + name)).arrayBuffer()))
  const js = fallback()
  const counts = {}
  const paragraphs = []
  const traced = {}
  for (const key of Object.keys(js)) {
    counts[key] = 0
    traced[key] = (...args) => {
      counts[key]++
      if (key === 'reset') {
        paragraphs.push({ width: args[0], height: args[1], widths: [] })
      }
      if (key === 'paragraph') {
        Object.assign(paragraphs.at(-1), { line: args[0], indent: args[1] })
      }
      if (key === 'place') {
        paragraphs.at(-1).widths.push(args[0])
      }
      return js[key](...args)
    }
  }
  const expected = layout(doc, traced)
  const actual = layout(doc, wasm)
  if (
    actual.length !== expected.length ||
    expected.some((page, i) => JSON.stringify(page) !== JSON.stringify(actual[i]))
  ) {
    throw Error('JS 与 WASM 布局不一致 ' + name)
  }
  if (
    counts.newline ||
    counts.page_break ||
    counts.place !== counts.top ||
    counts.reset !== counts.paragraph
  ) {
    throw Error('此样例不能按单段重放')
  }
  const capacity = batch.capacity()
  const input = new Float64Array(batch.memory.buffer, batch.buffer(), capacity)
  const output = new Float64Array(batch.memory.buffer, batch.buffer() + capacity * 8, capacity * 2)
  for (const p of paragraphs) {
    if (p.widths.length > capacity) {
      throw Error('段落超过试验缓冲区')
    }
    p.widths = Float64Array.from(p.widths)
    p.xy = new Float64Array(p.widths.length * 2)
  }

  function scalar(engine) {
    for (const p of paragraphs) {
      engine.reset(p.width, p.height)
      engine.paragraph(p.line, p.indent)
      for (let i = 0; i < p.widths.length; i++) {
        p.xy[i * 2] = engine.place(p.widths[i])
        p.xy[i * 2 + 1] = engine.top()
      }
    }
  }

  function grouped() {
    for (const p of paragraphs) {
      input.set(p.widths)
      batch.wrap(p.widths.length, p.width, p.height, p.line, p.indent)
      p.xy.set(output.subarray(0, p.xy.length))
    }
  }

  const tasks = { JS: () => scalar(js), WASM: () => scalar(wasm), batch: grouped }
  tasks.JS()
  const reference = paragraphs.map(p => p.xy.slice())
  for (const task of Object.values(tasks)) {
    task()
    if (paragraphs.some((p, i) => p.xy.some((n, j) => n !== reference[i][j]))) {
      throw Error('断行坐标不一致')
    }
  }
  // 每轮至少重放 75 万个断行单元，交替测试顺序，排除第 -1 轮预热数据。
  const passes = Math.ceil(750000 / counts.place)
  const runs = []
  for (let i = -1; i < repeat; i++) {
    const order = Object.keys(tasks)
    const row = {}
    if (i % 2) {
      order.reverse()
    }
    for (const mode of order) {
      const task = tasks[mode]
      const start = performance.now()
      for (let pass = 0; pass < passes; pass++) {
        task()
      }
      row[mode] = (performance.now() - start) / passes
    }
    if (i >= 0) {
      runs.push(row)
    }
  }
  return {
    pages: actual.length,
    counts,
    passes,
    copiedBytes: counts.place * 24,
    batchLinearBytes: batch.memory.buffer.byteLength,
    runs,
  }
}

function median(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map(key => {
      const values = rows.map(row => row[key]).sort((a, b) => a - b)
      return [key, +values[Math.floor(values.length / 2)].toFixed(3)]
    }),
  )
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const contexts = {}
  for (const mode of ['JS', 'WASM']) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    })
    const cdp = await page.context().newCDPSession(page)
    await page.route('**/bench/*', route => {
      const key = route.request().url().split('/').at(-1)
      return route.fulfill(
        key === 'batch'
          ? { body: batch, contentType: 'application/wasm' }
          : { body: Buffer.from(samples[key]) },
      )
    })
    if (mode === 'JS') {
      await page.route('**/layout.wasm', route => route.abort())
    }
    await page.goto('http://127.0.0.1:' + server.address().port + '/')
    await page.locator('#paper').waitFor({ state: 'visible' })
    assert.equal(
      await page.textContent('#engine'),
      mode === 'JS' ? 'JavaScript' : 'Rust / WebAssembly',
    )
    contexts[mode] = { page, cdp }
  }
  for (const name of names) {
    const runs = { JS: [], WASM: [] }
    for (let i = -1; i < repeat; i++) {
      for (const mode of i % 2 ? ['JS', 'WASM'] : ['WASM', 'JS']) {
        const { page, cdp } = contexts[mode]
        await page.bringToFront()
        await page.evaluate(async () => (await import('/app.js')).openDocument(null))
        await cdp.send('HeapProfiler.collectGarbage')
        const row = await page.evaluate(open, name)
        assert.equal(row.linearBytes > 0, mode === 'WASM')
        if (i >= 0) {
          runs[mode].push(row)
        }
      }
    }
    report.results[name] = { runs }
  }
  // 完成所有应用计时后再记录调用并加载批量模块，避免干扰测量。
  for (const name of names) {
    const { runs } = report.results[name]
    const trace = await contexts.WASM.page.evaluate(replay, { name, repeat })
    for (const row of [...runs.JS, ...runs.WASM]) {
      assert.equal(row.pages, trace.pages)
    }
    const summary = { JS: median(runs.JS), WASM: median(runs.WASM), replayMs: median(trace.runs) }
    report.results[name] = { summary, runs, trace }
    console.log(name, summary, trace.counts)
  }
  await writeFile('target/engine-bench.json', JSON.stringify(report, null, 2) + '\n')
  console.log('全部布局和批量坐标一致，原始记录见 target/engine-bench.json')
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
