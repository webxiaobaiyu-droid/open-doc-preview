import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createWebServer, hasWasm } from './server.mjs'
import { writeSample } from './word-images.mjs'

// 从绑定到临时磁盘文件的 File 开始，含 FileReader 读取和系统缓存，不含生成、选择文件、
// 浏览器启动或网络传输。切换目标是预加载到内存的本地小文档，计入它的读取和重新排版。
async function prepare() {
  const { openDocument } = await import('/app.js')
  const { readParts } = await import('/docx-parts.js')
  const input = document.createElement('input')
  input.type = 'file'
  input.hidden = true
  input.id = 'benchFile'
  document.body.append(input)
  const sample = await (await fetch('/sample.docx')).blob()
  const recovery = new File([sample], '切换后.docx')
  const nativeDecode = window.createImageBitmap
  const live = new Set()
  const MiB = 1024 * 1024
  const heap = () => performance.memory.usedJSHeapSize / MiB
  // 计时外检查实际持有的底层数组。目录视图与输入共享缓冲时不重复计入。
  window.unzipMemory = async () => {
    const bytes = new Uint8Array(await input.files[0].arrayBuffer())
    const parts = readParts(bytes)
    const buffers = new Set()
    let deferred = 0
    for (const part of Object.values(parts)) {
      if (part.packed) {
        deferred += part.length
      }
      const buffer = (part.packed || part).buffer
      if (buffer && buffer !== bytes.buffer) {
        buffers.add(buffer)
      }
    }
    return {
      extraMiB: [...buffers].reduce((sum, b) => sum + b.byteLength, 0) / MiB,
      deferredMiB: deferred / MiB,
    }
  }
  const canvas = () =>
    [...document.querySelectorAll('#workspace canvas, #thumbs canvas')].reduce(
      (sum, c) => sum + (c.width * c.height * 4) / MiB,
      0,
    )
  const bitmap = () => {
    let pixels = 0
    for (const ref of live) {
      const image = ref.deref()
      if (image?.width) {
        pixels += image.width * image.height
      } else {
        live.delete(ref)
      }
    }
    return (pixels * 4) / MiB
  }
  let onDecode
  let peak
  let bitmapPeak
  let previewPeak
  function sampleMemory() {
    peak = Math.max(peak, heap())
    bitmapPeak = Math.max(bitmapPeak, bitmap())
  }
  window.createImageBitmap = async (...args) => {
    const task = nativeDecode(...args)
    onDecode?.()
    const image = await task
    if (args[1]?.resizeWidth) {
      previewPeak = Math.max(previewPeak, (image.width * image.height * 4) / MiB)
    }
    live.add(new WeakRef(image))
    sampleMemory()
    return image
  }
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const now = () => performance.now()
  const byId = id => document.getElementById(id)
  function checkDocument(name, pages) {
    if (
      !byId('error').hidden ||
      byId('help').classList.contains('warning') ||
      byId('filename').textContent !== name ||
      Number(byId('total').textContent) !== pages
    ) {
      throw Error(
        '预览异常 ' + name + ' ' + byId('error').textContent + ' ' + byId('help').textContent,
      )
    }
  }
  function matches(y, r, g, b, canvas = byId('paper')) {
    const data = canvas
      .getContext('2d')
      .getImageData(canvas.width / 2, (y * canvas.height) / 960, 1, 1).data
    return data[0] === r && data[1] === g && data[2] === b && data[3] === 255
  }
  window.runWordBench = async () => {
    const file = input.files[0]
    const result = {}
    const initial = heap()
    peak = initial
    bitmapPeak = bitmap()
    previewPeak = 0
    const start = now()
    let last = start
    await openDocument(file, undefined, (stage, memory) => {
      const time = now()
      result[stage] = time - last
      last = time
      sampleMemory()
      if (stage === 'read') {
        result.wasmMiB = memory / MiB
      }
      if (stage === 'paint') {
        result.commit = time - start
        result.firstBitmapMiB = bitmap()
      }
    })
    checkDocument(file.name, 2)
    if (!matches(204, 18, 60, 91) || !matches(364, 8, 127, 121)) {
      throw Error('首页缺图')
    }
    // 给首屏一次显示机会，再立即翻页。以画布首次读到目标颜色计时，不含屏幕合成。
    await frame()
    await frame()
    const next = now()
    byId('next').click()
    while (!matches(604, 216, 124, 54)) {
      if (now() - next > 5000) {
        throw Error('第二页图片超时')
      }
      await frame()
    }
    result.nextPixel = now() - next
    result.bothPages = now() - start
    // 缩略图的观察回调可能比快速翻页更晚。等两张缩略图也画完，再统计稳定后的位图峰值。
    const [first, second] = document.querySelectorAll('#thumbs canvas')
    while (!matches(204, 18, 60, 91, first) || !matches(604, 216, 124, 54, second)) {
      if (now() - next > 5000) {
        throw Error('等待图文缩略图超时')
      }
      await frame()
    }
    sampleMemory()
    result.heapMiB = peak
    result.heapDeltaMiB = peak - initial
    result.peakBitmapMiB = bitmapPeak
    result.previewMiB = previewPeak
    result.steadyBitmapMiB = bitmap()
    result.canvasMiB = canvas()
    // 发起读取后立即按 Esc，上一份文档及页码必须保留。
    const escape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    let read = false
    const job = openDocument(file, undefined, () => (read = true))
    const cancel = now()
    escape()
    await job
    result.cancelRead = now() - cancel
    checkDocument(file.name, 2)
    if (read || byId('page').value !== '2' || !matches(604, 216, 124, 54)) {
      throw Error('取消读取后未保留原页面')
    }
    // 在第一张新位图已开始解码时取消。原生解码不能中止，单独计到任务退出及位图释放。
    const started = new Promise(resolve => {
      onDecode = resolve
    })
    const pending = openDocument(file)
    await Promise.race([
      started,
      pending.then(() => {
        throw Error('没有启动解码')
      }),
    ])
    onDecode = undefined
    const cancelDecode = now()
    escape()
    await pending
    result.cancelDecode = now() - cancelDecode
    checkDocument(file.name, 2)
    if (byId('page').value !== '2' || !matches(604, 216, 124, 54)) {
      throw Error('取消解码后未保留原页面')
    }
    const change = now()
    await Promise.all([openDocument(file), openDocument(recovery)])
    result.switch = now() - change
    await frame()
    checkDocument(recovery.name, 3)
    if (bitmap() || byId('page').value !== '1') {
      throw Error('切换后存在残留位图或页码错误')
    }
    result.releasedBitmapMiB = bitmap()
    result.initial = initial
    return result
  }
}

const runs = Number(process.env.ODP_RUNS ?? 3)
assert.ok(Number.isInteger(runs) && runs > 0 && runs % 2, 'ODP_RUNS 应为正奇数')
assert.ok(hasWasm || process.env.ODP_JS_ONLY === '1', '请先构建 WASM 或指定 ODP_JS_ONLY=1')
const variant = process.env.ODP_WORD_CASE ?? 'stored'
assert.ok(['stored', 'deflate', 't13'].includes(variant))
// 对照组仍按页加载。只关闭大图数据共享和缩略图缩小/释放。保留旧 T13
// 测量入口，便于单独比较整包与按页解码。所有替换均限定在测试页内。
async function modules(key) {
  const files = new Map()
  async function replace(name, from, to) {
    const source = await readFile(new URL('../web/' + name, import.meta.url), 'utf8')
    const original = source.replace(from, to)
    assert.notEqual(original, source, '请核对生产代码后再做对照 ' + name)
    files.set(name, original)
  }
  if (key === 'baseline' || variant === 't13') {
    await replace('docx-parts.js', 'views ??= mediaViews(bytes)', 'views ??= new Map()')
    await replace('picture-store.js', 'const compact = lazy', 'const compact = false')
  }
  if (key === 'baseline' && variant === 't13') {
    await replace(
      'prepare.js',
      /\(doc\.images\.length > 3 \|\|\s+doc\.images\.some\(image => image\.bytes && image\.bytes\.length >= 8 \* MiB\)\)/,
      'doc.images.length > 3',
    )
  }
  return files
}
const server = createWebServer()
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-precise-memory-info'],
})
const folder = await mkdtemp(join(tmpdir(), 'odp-word-bench-'))
const path = join(folder, '大图文.docx')
try {
  await writeSample(path, variant === 'deflate' ? 1 : 0)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const viewport = { width: 1280, height: 800 }
  const report = {
    date: new Date().toISOString(),
    engine: hasWasm ? 'wasm' : 'js',
    browser: browser.version(),
    os: [platform(), release(), arch()],
    cpu: cpus()[0].model,
    node: process.version,
    viewport,
    bytes: (await stat(path)).size,
    variant,
    unpack: {},
    runs,
    samples: { baseline: [], current: [] },
    medians: {},
  }
  const variants = []
  for (const key of ['baseline', 'current']) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    const cdp = await page.context().newCDPSession(page)
    for (const [name, body] of await modules(key)) {
      await page.route('**/' + name, route =>
        route.fulfill({ contentType: 'text/javascript', body }),
      )
    }
    await page.goto('http://127.0.0.1:' + server.address().port + '/')
    await page.locator('#paper').waitFor({ state: 'visible' })
    assert.equal(await page.textContent('#engine'), hasWasm ? 'Rust / WebAssembly' : 'JavaScript')
    await page.evaluate(prepare)
    await page.locator('#benchFile').setInputFiles(path)
    const memory = (report.unpack[key] = await page.evaluate(() => window.unzipMemory()))
    assert.equal(memory.extraMiB > 49, key === 'baseline' || variant === 't13')
    assert.equal(memory.deferredMiB > 49, key === 'current' && variant === 'deflate')
    variants.push({ key, page, cdp })
  }
  for (let round = 0; round <= runs; round++) {
    for (const { key, page, cdp } of variants) {
      await page.bringToFront()
      await cdp.send('HeapProfiler.collectGarbage')
      const result = await page.evaluate(() => window.runWordBench())
      await cdp.send('HeapProfiler.collectGarbage')
      result.afterGcMiB =
        (await page.evaluate(() => performance.memory.usedJSHeapSize / 1048576)) - result.initial
      delete result.initial
      assert.equal(result.wasmMiB > 0, hasWasm)
      assert.equal(result.firstBitmapMiB, key === 'baseline' && variant === 't13' ? 49.5 : 33)
      if (key === 'baseline' || variant === 't13') {
        assert.equal(result.peakBitmapMiB, 49.5)
        assert.equal(result.steadyBitmapMiB, 49.5)
      } else {
        assert.ok(result.peakBitmapMiB >= 33 && result.peakBitmapMiB < 33.2)
        assert.equal(result.steadyBitmapMiB, 16.5)
      }
      if (round) {
        report.samples[key].push(result)
      }
    }
    variants.reverse()
  }
  for (const [key, rows] of Object.entries(report.samples)) {
    report.medians[key] = Object.fromEntries(
      Object.keys(rows[0]).map(field => {
        const values = rows.map(row => row[field]).sort((a, b) => a - b)
        return [field, +values[Math.floor(runs / 2)].toFixed(2)]
      }),
    )
  }
  const out =
    'target/word-bench-' + report.engine + (variant === 'stored' ? '' : '-' + variant) + '.json'
  await mkdir('target', { recursive: true })
  await writeFile(out, JSON.stringify(report, null, 2) + '\n')
  console.table(report.unpack)
  console.table(report.medians)
  console.log(out, report.browser, report.cpu, report.bytes)
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
  await rm(folder, { recursive: true, force: true })
}
