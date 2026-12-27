import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { cpus, platform, release, arch } from 'node:os'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { benchmarkSamples } from './bench-samples.mjs'
import { createWebServer } from './server.mjs'

const samples = benchmarkSamples()
const repeat = Number(process.env.ODP_RUNS ?? 3)
assert.ok(Number.isInteger(repeat) && repeat >= 1 && repeat % 2 === 1, 'ODP_RUNS 应为正奇数')
const channel = process.env.BROWSER_CHANNEL || 'chrome'
const server = createWebServer()
const wasm = await readFile(new URL('../web/layout.wasm', import.meta.url))
const browser = await chromium.launch({ channel, args: ['--enable-precise-memory-info'] })
const report = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  os: [platform(), release(), arch()],
  browser: browser.version(),
  node: process.version,
  repeat,
  wasm: wasm.length,
  gzip: gzipSync(wasm).length,
  samples: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.length])),
  runs: [],
  medians: {},
}

// 导航前安装观察器，以便在新浏览器上下文中记录内置文档的首次加载时间。
// 用弱引用跟踪位图，让垃圾回收器在切换文档后正常释放闲置位图。
function observe() {
  const frames = () =>
    new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))),
    )
  const bitmaps = new Set()
  const decode = window.createImageBitmap
  const stats = (window.stats = {
    frames,
    tasks: [],
    memory: () => performance.memory.usedJSHeapSize,
    pixels() {
      let total = 0
      for (const ref of bitmaps) {
        const bitmap = ref.deref()
        if (bitmap?.width) {
          total += bitmap.width * bitmap.height
        } else {
          bitmaps.delete(ref)
        }
      }
      return total * 4
    },
    canvas: () =>
      [...document.querySelectorAll('canvas')].reduce((n, c) => n + c.width * c.height * 4, 0),
  })
  window.createImageBitmap = async (...args) => {
    const bitmap = await decode(...args)
    bitmaps.add(new WeakRef(bitmap))
    stats.maxBitmap = Math.max(stats.maxBitmap || 0, stats.pixels())
    return bitmap
  }
  new PerformanceObserver(list => stats.tasks.push(...list.getEntries())).observe({
    type: 'longtask',
  })
  const observer = new MutationObserver(() => {
    if (
      !document.getElementById('engine')?.textContent ||
      document.getElementById('paper')?.hidden
    ) {
      return
    }
    observer.disconnect()
    stats.cold = performance.now()
    stats.ready = frames()
  })
  observer.observe(document, { subtree: true, childList: true, attributes: true })
}

async function measure(key) {
  const { openDocument } = await import('/app.js')
  const byId = id => document.getElementById(id)
  const load = async name =>
    new File([await (await fetch('/bench/' + name)).blob()], name + '.docx')
  const file = await load(key)
  const recovery = await load('illustrated')
  const s = window.stats
  const now = () => performance.now()
  const MiB = 1024 * 1024
  const result = { cold: s.cold, wasmMiB: 0 }
  const heap = s.memory()
  let peak = heap
  let last
  let full
  let visible
  let canvas = 0
  s.maxBitmap = s.pixels()
  const start = now()
  last = start

  function mark(stage, memory) {
    const time = now()
    peak = Math.max(peak, s.memory())
    if (stage === 'preview') {
      result.commit = time - start
      visible = s.frames()
      canvas = s.canvas()
      return
    }
    result[stage] = time - last
    if (stage === 'read') {
      result.wasmMiB = memory / MiB
    }
    if (stage === 'layout') {
      full = time
    }
    if (stage === 'paint') {
      result.commit ??= time - start
    }
    last = time
  }

  await openDocument(file, undefined, mark)
  const failed = !byId('error').hidden
  if (failed !== (key === 'over') || (failed && !byId('error').textContent.includes('15 万'))) {
    throw Error('非预期加载结果 ' + key + ' ' + byId('error').textContent)
  }
  if (failed) {
    result.reject = now() - start
    delete result.commit
  } else {
    result.full = full - start
    result.visible = (await (visible || s.frames())) - start
    if (visible) {
      await s.frames()
    }
    if (key === 'pictures') {
      // 等可见缩略图的解码队列趋于稳定后，再读取位图占用峰值。
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    result.pages = Number(byId('total').textContent)
    if (byId('help').classList.contains('warning')) {
      throw Error(byId('help').textContent)
    }
  }
  peak = Math.max(peak, s.memory())
  result.heapMiB = peak / MiB
  result.heapDeltaMiB = (peak - heap) / MiB
  result.bitmapMiB = s.maxBitmap / MiB
  result.canvasMiB = Math.max(canvas, s.canvas()) / MiB
  const action = async fn => {
    const begin = now()
    fn()
    return (await s.frames()) - begin
  }
  if (!failed) {
    result.next = await action(() => byId('next').click())
    result.jump = await action(() => {
      byId('page').value = Math.max(1, Math.floor(result.pages * 0.73))
      byId('page').dispatchEvent(new Event('change'))
    })
    result.zoom = await action(() => byId('zoomIn').click())
  }
  result.interactionBitmapMiB = s.maxBitmap / MiB
  const begin = now()
  await Promise.all([openDocument(file), openDocument(recovery)])
  result.switch = (await s.frames()) - begin
  if (
    !byId('error').hidden ||
    byId('filename').textContent !== recovery.name ||
    byId('total').textContent !== '2'
  ) {
    throw Error('切换文档后未恢复')
  }
  const tasks = s.tasks.filter(entry => entry.startTime >= start - 1 && entry.startTime < begin)
  result.longest = Math.max(0, ...tasks.map(t => t.duration))
  result.tasks = tasks.length
  return result
}

function median(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map(key => {
      const values = rows.map(row => row[key]).sort((a, b) => a - b)
      return [key, Number(values[Math.floor(values.length / 2)].toFixed(2))]
    }),
  )
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  for (const engine of ['JS', 'WASM']) {
    const runs = []
    for (let i = 0; i < repeat; i++) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      })
      const cdp = await page.context().newCDPSession(page)
      await page.addInitScript(observe)
      await page.route('**/bench/*', route =>
        route.fulfill({ body: Buffer.from(samples[route.request().url().split('/').at(-1)]) }),
      )
      if (engine === 'JS') {
        await page.route('**/layout.wasm', route => route.abort())
      }
      await page.goto('http://127.0.0.1:' + server.address().port + '/')
      await page.waitForFunction(() => !!window.stats.ready, null, { timeout: 8000 })
      await page.evaluate(() => window.stats.ready)
      assert.equal(
        await page.textContent('#engine'),
        engine === 'JS' ? 'JavaScript' : 'Rust / WebAssembly',
      )
      const run = {}
      for (const key of Object.keys(samples)) {
        await cdp.send('HeapProfiler.collectGarbage')
        const result = await page.evaluate(measure, key)
        await cdp.send('HeapProfiler.collectGarbage')
        Object.assign(
          result,
          await page.evaluate(() => ({
            keptMiB: window.stats.memory() / 1048576,
            keptBitmapMiB: window.stats.pixels() / 1048576,
            keptCanvasMiB: window.stats.canvas() / 1048576,
          })),
        )
        run[key] = result
      }
      runs.push(run)
      report.runs.push({ engine, run })
      await page.close()
      console.log(engine, i + 1, '/', repeat)
    }
    const summary = (report.medians[engine] = {})
    for (const key of Object.keys(samples)) {
      summary[key] = median(runs.map(r => r[key]))
    }
    console.table(
      Object.fromEntries(
        Object.entries(summary).map(([key, row]) => [
          key,
          {
            页数: row.pages,
            提交: row.commit,
            首屏估计: row.visible,
            全文排版: row.full,
            超限提示: row.reject,
            最长任务: row.longest,
            堆峰值: row.heapMiB,
            位图峰值: row.bitmapMiB,
            画布: row.canvasMiB,
          },
        ]),
      ),
    )
  }
  for (const key of Object.keys(samples)) {
    assert.equal(report.medians.JS[key].pages, report.medians.WASM[key].pages)
  }
  await mkdir('target', { recursive: true })
  await writeFile('target/benchmark.json', JSON.stringify(report, null, 2) + '\n')
  console.log('原始数据和中位数已写入 target/benchmark.json')
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
