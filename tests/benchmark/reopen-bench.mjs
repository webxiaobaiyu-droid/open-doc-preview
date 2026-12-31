import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { largeSample } from '../helpers/large-samples.mjs'
import { createWebServer } from '../helpers/server.mjs'
import { benchmarkSamples } from './bench-samples.mjs'
import { median } from './bench-stats.mjs'

const repeat = Number(process.env.ODP_RUNS ?? 3)
assert.ok(Number.isSafeInteger(repeat) && repeat >= 1 && repeat % 2 === 1, 'ODP_RUNS 应为正奇数')
const large = process.argv.includes('--large')
const viewport = { width: 1280, height: 800 }
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-precise-memory-info'],
})
const report = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  os: [platform(), release(), arch()],
  node: process.version,
  browser: browser.version(),
  viewport,
  repeat,
  cases: {},
}
const server = createWebServer(resolve('dist'), (request, response) => {
  if (request.url !== '/') {
    return false
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  response.end(
    '<!doctype html><input type="file" multiple hidden><main style="position:fixed;inset:0"></main>',
  )
  return true
})

// 走公开 SDK 与真实磁盘 File，避免将大文件作为 Playwright 参数在两个进程间复制。
async function setup() {
  const { createViewer } = await import('/sdk/index.js')
  const viewer = (window.viewer = createViewer('main', {
    logLevel: 'debug',
    cache: { namespace: 'reopen', files: true, maxCount: 2 },
  }))
  await viewer.ready
}

async function measure({ index, key }) {
  const viewer = window.viewer
  const file = document.querySelector('input').files[index]
  await viewer.clearDiagnostics()
  const memory = () => performance.memory.usedJSHeapSize / 1048576
  const initial = memory()
  let peak = initial
  const sample = () => {
    peak = Math.max(peak, memory())
  }
  const timer = setInterval(sample, 4)
  const stop = viewer.on('log', sample)
  try {
    const start = performance.now()
    const result = key
      ? await viewer.openCachedFile(key)
      : await viewer.open(file, { documentId: file.name })
    const sdkMs = performance.now() - start
    sample()
    // 保存原件在后台执行。目录查询排在本次写入之后，单独报告其返回时间。
    const info = await viewer.getCacheInfo()
    const catalogMs = performance.now() - start
    sample()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    sample()
    const entries = await viewer.getDiagnostics()
    const position = await viewer.getPosition()
    return { result, entries, info, position, sdkMs, catalogMs, peak, initial }
  } finally {
    clearInterval(timer)
    stop()
  }
}

// preview 可出现在 parse 或 layout 中间。以累计计时相减，避免丢失首屏之前的工作。
function phases(entries) {
  assert.equal(new Set(entries.map(entry => entry.id)).size, 1)
  const marks = Object.fromEntries(entries.map(({ stage, elapsedMs }) => [stage, elapsedMs]))
  const { start, read, parse, layout, decode, paint } = marks
  assert.equal(start, 0)
  assert.ok(
    0 <= read && read <= parse && parse <= layout && layout <= decode && decode <= paint,
    '诊断节点缺失或乱序 ' + JSON.stringify(marks),
  )
  return {
    readMs: read,
    parseMs: parse - read,
    layoutMs: layout - parse,
    decodeMs: decode - layout,
    paintMs: paint - decode,
    pipelineMs: paint,
  }
}

async function run(files) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/')
    await page.setInputFiles(
      'input',
      files.map(file => file.path),
    )
    await page.evaluate(setup)
    const cdp = await page.context().newCDPSession(page)
    const rows = {}
    const stored = new Map()
    const results = new Map()
    async function open(label, index, key) {
      const { name, bytes } = files[index]
      await cdp.send('HeapProfiler.collectGarbage')
      const { result, entries, info, position, sdkMs, catalogMs, peak, initial } =
        await page.evaluate(measure, { index, key })
      assert.equal(position.documentId, name)
      assert.equal(result.format, name.split('.').at(-1))
      if (results.has(name)) {
        assert.deepEqual(result, results.get(name))
      } else {
        results.set(name, result)
      }
      stored.set(name, bytes)
      assert.equal(info.options.maxCount, 2)
      assert.equal(info.fileCount, stored.size)
      assert.equal(
        info.fileBytes,
        [...stored.values()].reduce((sum, size) => sum + size, 0),
      )
      assert.deepEqual(
        Object.fromEntries(info.files.map(f => [f.name, f.size])),
        Object.fromEntries(stored),
      )
      await cdp.send('HeapProfiler.collectGarbage')
      rows[label] = {
        sdkMs,
        ...phases(entries),
        catalogMs,
        heapPeakMiB: peak,
        heapDeltaMiB: peak - initial,
        keptMiB: await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576),
        fileBytes: info.fileBytes,
      }
      return info.files.find(f => f.name === name).key
    }
    async function clear(key) {
      const cleared = await page.evaluate(async key => {
        const viewer = window.viewer
        await viewer.clearCache()
        const { fileCount, fileBytes } = await viewer.getCacheInfo()
        const code = await viewer.openCachedFile(key).then(
          () => null,
          error => error.code,
        )
        return { fileCount, fileBytes, code }
      }, key)
      assert.deepEqual(cleared, { fileCount: 0, fileBytes: 0, code: 'CACHE_MISS' })
      stored.clear()
    }
    const key = await open('first', 0)
    await open('immediate', 0, key)
    await open('fill', 1)
    await open('fromFull', 0, key)
    // 两次对照都先清空缓存。前者从第二份文档切回，后者保持第一份文档在屏幕上。
    await open('switchBack', 1)
    await clear(key)
    const refreshed = await open('afterClear', 0)
    await clear(refreshed)
    await open('sameAfterClear', 0)
    return rows
  } finally {
    await page.close()
  }
}

let folder
try {
  folder = await mkdtemp(join(tmpdir(), 'odp-reopen-'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { long, pictures } = benchmarkSamples()
  await writeFile(join(folder, 'long.docx'), long)
  await writeFile(join(folder, 'pictures.docx'), pictures)
  const table = Array.from({ length: 50000 }, (_, i) => [i, '站点' + i, i % 100].join(','))
  await writeFile(join(folder, 'stations.csv'), table.join('\n'))
  const pairs = [
    ['long.docx', 'pictures.docx'],
    ['stations.csv', 'pictures.docx'],
  ]
  if (large) {
    const page = await browser.newPage()
    for (const format of ['pdf', 'pptx']) {
      const sample = await largeSample(page, format)
      await writeFile(join(folder, 'large.' + format), sample())
    }
    await page.close()
    pairs.push(['large.pdf', 'large.pptx'])
  }
  for (const pair of pairs) {
    const files = await Promise.all(
      pair.map(async name => {
        const path = join(folder, name)
        return { name, path, bytes: (await stat(path)).size }
      }),
    )
    const runs = []
    for (let i = 0; i < repeat; i++) {
      runs.push(await run(files))
      console.log(pair.join(' + '), i + 1, '/', repeat)
    }
    const medians = Object.fromEntries(
      Object.keys(runs[0]).map(label => [label, median(runs.map(row => row[label]))]),
    )
    console.table(medians)
    report.cases[pair[0]] = {
      samples: Object.fromEntries(files.map(f => [f.name, f.bytes])),
      runs,
      medians,
    }
  }
  const output = large ? 'target/reopen-large.json' : 'target/reopen.json'
  await mkdir('target', { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  console.log('原始数据和中位数已写入 ' + output)
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
  if (folder) {
    await rm(folder, { recursive: true, force: true })
  }
}
