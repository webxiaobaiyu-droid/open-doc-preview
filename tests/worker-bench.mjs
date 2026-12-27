import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpus, platform, release, arch } from 'node:os'
import { chromium } from 'playwright-core'
import { benchmarkSamples } from './bench-samples.mjs'
import { createWebServer } from './server.mjs'

const repeat = Number(process.env.ODP_RUNS ?? 7)
assert.ok(Number.isInteger(repeat) && repeat > 0 && repeat % 2, 'ODP_RUNS 应为正奇数')
const samples = benchmarkSamples()
const modes = ['main', 'copy', 'transfer']
const names = ['tables', 'pictures', 'long']
const server = createWebServer()
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })

// 此模块 Worker 仅用于基准测试，复用预览器的解压逻辑和全部容量检查。
// DOMParser 解析和字体度量仍在页面主线程执行。
async function workerMain(url) {
  const { readParts } = await import(url)
  self.onmessage = ({ data: { bytes, transfer } }) => {
    const start = performance.now()
    const parts = readParts(bytes)
    const unzip = performance.now() - start
    const buffers = Object.values(parts)
      .filter(ArrayBuffer.isView)
      .map(view => view.buffer)
    self.postMessage({ parts, unzip }, transfer ? [...new Set(buffers)] : [])
  }
  self.postMessage({ ready: true })
}

async function measure({ name, mode, source }) {
  const { readParts } = await import('/docx-parts.js')
  const { parseParts } = await import('/docx.js')
  const { layout, fallback } = await import('/layout.js')
  if (!PerformanceObserver.supportedEntryTypes.includes('longtask')) {
    throw Error('浏览器不能记录主线程长任务')
  }
  const bytes = new Uint8Array(await (await fetch('/worker-samples/' + name)).arrayBuffer())
  await document.fonts.ready
  const now = () => performance.now()
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  const tasks = []
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()))
  let worker

  function receive() {
    return new Promise((resolve, reject) => {
      worker.onmessage = event => resolve(event.data)
      worker.onerror = event => reject(Error(event.message))
    })
  }

  // 在被测线程繁忙时，由 Node 向 Chrome 发送按键事件。
  // 从发出请求计时到页面处理按键为止，包含 CDP 往返时间。
  function probe(key) {
    const start = now()
    return new Promise((resolve, reject) => {
      function listener(event) {
        if (!event.isTrusted || event.key !== key) {
          return
        }
        clearTimeout(timeout)
        removeEventListener('keydown', listener)
        resolve(now() - start)
      }

      const timeout = setTimeout(() => reject(Error('未接收到按键 ' + key)), 5000)
      addEventListener('keydown', listener)
      window.sendKey(key).catch(reject)
    })
  }

  try {
    let init = 0
    if (mode !== 'main') {
      const begin = now()
      worker = new Worker(url, { type: 'module' })
      if (!(await receive()).ready) {
        throw Error('Worker 初始化失败')
      }
      init = now() - begin
    }
    observer.observe({ type: 'longtask' })
    await new Promise(resolve => setTimeout(resolve, 0))
    const firstKey = probe('a')
    const start = now()
    let parts
    let unzip
    if (worker) {
      const transfer = mode === 'transfer'
      const result = receive()
      worker.postMessage({ bytes, transfer }, transfer ? [bytes.buffer] : [])
      if ((bytes.byteLength === 0) !== transfer) {
        throw Error('缓冲区所有权与预期不符')
      }
      const response = await result
      parts = response.parts
      unzip = response.unzip
    } else {
      parts = readParts(bytes)
      unzip = now() - start
    }
    const elapsed = now() - start
    const secondKey = probe('b')
    const beforeXml = now()
    const doc = parseParts(parts)
    const beforeLayout = now()
    const pages = layout(doc, fallback())
    const end = now()
    const [keyAtStart, keyAtXml] = await Promise.all([firstKey, secondKey])
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const durations = tasks
      .filter(t => t.startTime + t.duration > start && t.startTime < end)
      .map(t => t.duration)
    if (doc.warnings.length) {
      throw Error(doc.warnings.join('、'))
    }
    // 计时结束后逐行比对内容、字形坐标、单元格边界和分页位置。此处不解码图片，比对时跳过图片字节。
    const signature = JSON.stringify(pages, (key, value) => (key === 'image' ? true : value))
    window.reference ??= {}
    if (mode === 'main' && !window.reference[name]) {
      window.reference[name] = signature
    }
    if (signature !== window.reference[name]) {
      throw Error('排版不一致 ' + name + ' ' + mode)
    }
    const output = Object.values(parts).reduce((sum, part) => sum + (part.byteLength || 0), 0)
    return {
      pages: pages.length,
      output,
      init,
      unzip,
      exchange: worker ? elapsed - unzip : 0,
      xml: beforeLayout - beforeXml,
      layout: end - beforeLayout,
      total: end - start,
      withInit: end - start + init,
      keyAtStart,
      keyAtXml,
      tasks: durations.length,
      longest: Math.max(0, ...durations),
    }
  } finally {
    worker?.terminate()
    URL.revokeObjectURL(url)
    observer.disconnect()
  }
}

function median(rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map(key => {
      const values = rows.map(row => row[key]).sort((a, b) => a - b)
      return [key, Number(values[(rows.length - 1) / 2].toFixed(2))]
    }),
  )
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const source =
    '(' + workerMain.toString() + ')(' + JSON.stringify(origin + '/docx-parts.js') + ')'
  const page = await browser.newPage()
  const cdp = await page.context().newCDPSession(page)
  await page.route('**/worker-bench', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Worker</title>' }),
  )
  await page.route('**/worker-samples/*', route =>
    route.fulfill({ body: Buffer.from(samples[route.request().url().split('/').at(-1)]) }),
  )
  await page.exposeFunction('sendKey', async key => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key })
  })
  await page.goto(origin + '/worker-bench')
  console.log({
    cpu: cpus()[0].model,
    os: [platform(), release(), arch()],
    chrome: browser.version(),
    node: process.version,
    repeat,
    bytes: Object.fromEntries(names.map(key => [key, samples[key].length])),
  })
  const runs = {}
  for (let i = 0; i <= repeat; i++) {
    for (const name of names) {
      for (let j = 0; j < modes.length; j++) {
        const mode = modes[(i + j) % modes.length]
        await cdp.send('HeapProfiler.collectGarbage')
        const result = await page.evaluate(measure, { name, mode, source })
        if (i) {
          ;(runs[name + '/' + mode] ??= []).push(result)
        }
      }
    }
  }
  if (process.env.ODP_RAW) {
    console.log(JSON.stringify(runs))
  }
  const summary = {}
  for (const name of names) {
    for (const mode of modes) {
      const key = name + '/' + mode
      summary[key] = median(runs[key])
    }
  }
  console.table(summary)
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
