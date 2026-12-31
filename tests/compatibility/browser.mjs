import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { once } from 'node:events'
import { createWebServer, mime } from '../helpers/server.mjs'

const host = '<!doctype html><input type=file hidden><main style="position:fixed;inset:0"></main>'
const asset =
  /^\/(sdk\/index\.js|web\/(index\.html|[\w.-]+\.(js|css|svg)|fonts\/[\w.-]+\.ttf|pdf-assets\/wasm\/[\w.-]+\.wasm))$/

// Firefox 的模块 Worker 还需从真实来源取依赖。两处共用静态资源白名单，禁止访问样本。
function allowed(url, method, origin) {
  return (
    url.origin === origin &&
    method === 'GET' &&
    (url.pathname === '/' || url.pathname === '/web/config.json' || asset.test(url.pathname)) &&
    (!url.search || url.pathname === '/web/index.html')
  )
}

export async function startServer(config) {
  const server = createWebServer('dist', (request, response) => {
    const url = new URL(request.url, origin)
    if (!allowed(url, request.method, origin)) {
      response.writeHead(403).end()
      return true
    }
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'",
    )
    if (url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': mime['.html'] }).end(host)
      return true
    }
    if (url.pathname === '/web/config.json') {
      response
        .writeHead(200, { 'Content-Type': mime['.json'] })
        .end(JSON.stringify({ ...config, diagnosticReport: { enabled: false } }))
      return true
    }
    return false
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    origin,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

export async function isolate(context, origin, fail) {
  await context.routeWebSocket('**/*', socket => {
    fail('BLOCKED_REQUEST')
    return socket.close()
  })
  await context.route('**/*', route => {
    const request = route.request()
    if (allowed(new URL(request.url()), request.method(), origin)) {
      return route.continue()
    }
    fail('BLOCKED_REQUEST')
    return route.abort()
  })
}

// 大于 50 MiB 的文件不能作为单个内存 FilePayload 传入 Playwright。
// 逐块传入匿名 Blob，避免交给浏览器原始路径、文件名或修改时间。
async function load(page, path, limit) {
  const info = await lstat(path)
  if (!info.isFile()) {
    return 'READ_ERROR'
  }
  if (info.size > limit) {
    return 'FILE_TOO_LARGE'
  }
  let size = 0
  for await (const buffer of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) {
    size += buffer.length
    if (size > limit) {
      return 'FILE_TOO_LARGE'
    }
    await page.setInputFiles('input', {
      name: 'part',
      mimeType: 'application/octet-stream',
      buffer,
    })
    await page.evaluate(() => {
      const input = document.querySelector('input')
      window.parts.push(input.files[0])
      input.value = ''
    })
  }
  return size === info.size ? null : 'READ_ERROR'
}

async function setup() {
  const { createViewer } = await import('/sdk/index.js')
  window.parts = []
  window.viewer = createViewer('main', { continuous: false, cache: { enabled: false } })
  await window.viewer.ready
}

// 在页内核对表名和阅读位置，仅返回计数、计时与结果码。
async function preview({ extension, format, builtIn }) {
  const viewer = window.viewer
  const file = new File(window.parts, 'sample.' + extension, { lastModified: 0 })
  window.parts = []
  const start = performance.now()
  let result
  try {
    result = await viewer.open(file, { documentId: 'sample' })
  } catch (error) {
    return { code: error.code || 'OPEN_ERROR' }
  }
  const openMs = Math.round(performance.now() - start)
  const doc = viewer.element.contentDocument
  if (result.format !== format || result.engine !== 'js' || !Array.isArray(result.warnings)) {
    return { code: 'RESULT_MISMATCH' }
  }
  const metrics = { openMs, warnings: result.warnings.length }
  const sheets = ['xls', 'xlsx', 'csv'].includes(format)
  const article = { md: '#markdown', txt: '#plainText', json: '#jsonText' }[format]
  const selector = article || (sheets ? '#grid canvas' : '#paper')
  async function visible() {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const view = doc.querySelector(selector)
    if (
      !view?.clientWidth ||
      !view.clientHeight ||
      !doc.querySelector('#error').hidden ||
      !doc.querySelector('#loading').hidden ||
      (!article && (!view.width || !view.height))
    ) {
      return false
    }
    // 用户文档允许空白页。只在已知有内容的仓库样本上检查正文或画布着色。
    if (!builtIn) {
      return true
    }
    if (article) {
      return !!view.textContent.trim()
    }
    const sample = doc.createElement('canvas')
    sample.width = sample.height = 160
    const ctx = sample.getContext('2d')
    ctx.drawImage(view, 0, 0, 160, 160)
    const pixels = ctx.getImageData(0, 0, 160, 160).data
    return pixels.some((v, i) => i % 4 === 0 && pixels[i + 3] > 0 && v < 235)
  }
  const position = await viewer.getPosition()
  if (position.format !== format || position.documentId !== 'sample') {
    return { code: 'POSITION_MISMATCH' }
  }
  if (!(await visible())) {
    return { code: 'VIEW_MISSING' }
  }
  if (sheets) {
    if (
      !Array.isArray(result.sheets) ||
      !result.sheets.length ||
      position.kind !== 'sheets' ||
      !result.sheets.includes(position.sheet)
    ) {
      return { code: 'RESULT_MISMATCH' }
    }
    metrics.sheets = result.sheets.length
    const index = position.sheet === result.sheets[0] ? metrics.sheets : 1
    await viewer.selectSheet(index)
    if ((await viewer.getPosition()).sheet !== result.sheets[index - 1]) {
      return { code: 'POSITION_MISMATCH' }
    }
  } else if (article) {
    if (position.kind !== format || !Number.isFinite(position.progress)) {
      return { code: 'POSITION_MISMATCH' }
    }
  } else {
    if (
      !Number.isSafeInteger(result.pages) ||
      result.pages < 1 ||
      position.kind !== 'pages' ||
      position.page !== 1
    ) {
      return { code: 'RESULT_MISMATCH' }
    }
    metrics.pages = result.pages
    if (result.pages > 1) {
      await viewer.goToPage(result.pages)
    }
    if ((await viewer.getPosition()).page !== result.pages) {
      return { code: 'POSITION_MISMATCH' }
    }
  }
  if ((metrics.pages > 1 || metrics.sheets > 1) && !(await visible())) {
    return { code: 'VIEW_MISSING' }
  }
  return metrics
}

export async function checkSample(browser, sample, origin, limit) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
  let failure
  let timer
  async function run() {
    await isolate(context, origin, code => (failure = code))
    const page = await context.newPage()
    page.on('pageerror', () => (failure = 'PAGE_ERROR'))
    page.on('response', response => {
      if (response.status() >= 400) {
        failure = 'ASSET_ERROR'
      }
    })
    await page.goto(origin)
    await page.evaluate(setup)
    const code = await load(page, sample.path, limit).catch(() => 'READ_ERROR')
    if (code) {
      return { code }
    }
    return page.evaluate(preview, {
      format: sample.format,
      extension: sample.extension,
      builtIn: sample.source !== 'local',
    })
  }
  try {
    // SDK 的 timeout 只覆盖读取。另限整个样本的加载、解析和导航时间。
    const result = await Promise.race([
      run().catch(() => ({ code: 'BROWSER_ERROR' })),
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ code: 'TIMEOUT' }), 60000)
      }),
    ])
    return failure ? { code: failure } : result
  } finally {
    clearTimeout(timer)
    await context.close()
  }
}
