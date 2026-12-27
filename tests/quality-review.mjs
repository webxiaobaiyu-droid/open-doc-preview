import { gridNumbers } from './grid-numbers.mjs'
// 在仓库根目录构建后运行 node tests/quality-review.mjs。验收条件见 docs/CODE-QUALITY.md。
// 仅输出诊断数据，退出码不代表问题已修复。默认不写文件。
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { createWebServer, hasWasm } from './server.mjs'

const server = createWebServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  console.log('Chrome', browser.version())
  const page = await browser.newPage({ viewport: { width: 600, height: 500 } })
  page.setDefaultTimeout(8000)
  await page.goto(origin + '/?blank=true')
  const numbers = await page.evaluate(gridNumbers)
  console.log('XLSX 数值、正负号像素对照及货币查找', numbers)
  if (process.argv.includes('--screenshot')) {
    await page.locator('#audit-grid').screenshot({ path: 'grid-comparison.png' })
  }
  const paragraphs = await page.evaluate(async wasm => {
    const { layout, fallback } = await import('/layout.js')
    const engines = [fallback()]
    if (wasm) {
      engines.push((await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports)
    }
    const paper = { width: 500, height: 300, left: 50, right: 50, top: 100, bottom: 100 }
    const blocks = ['1', '2', '3', '大标题', '副标题', '正文'].map((text, i) => ({
      type: 'paragraph',
      lineRule: 'exact',
      line: 300,
      keepNext: i === 3 || i === 4,
      runs: [{ text, size: 16 }],
    }))
    return engines.map(engine =>
      layout({ blocks, page: paper }, engine).map(page =>
        page.rows.map(row => row.items.map(item => item.text).join('')).join('、'),
      ),
    )
  }, hasWasm)
  console.log('一页五行，两个标题均勾选与下段同页', paragraphs)
  await page.goto(origin + '/?zoom=200')
  await page.locator('#wordPages canvas').first().waitFor()
  await page.focus('#workspace')
  await page.locator('#workspace').evaluate(w => w.scrollTo(0, w.scrollHeight))
  await page.waitForFunction(() => document.getElementById('page').value === '3')
  const position = () =>
    page
      .locator('#workspace')
      .evaluate(w => [w.scrollLeft, w.scrollTop, document.getElementById('page').value])
  const before = await position()
  await page.keyboard.press('ArrowRight')
  await delay(350)
  console.log('末页按右键前后的水平位置、纵向位置和页码', before, await position())
  // 仅在此浏览器页中延迟可选内核的响应。两个独立的本地工作簿打开请求同时发出。
  await page.route('**/sdk/index.js', route =>
    route.fulfill({ path: resolve('sdk/index.js'), contentType: 'text/javascript' }),
  )
  await page.route('**/host.html', route =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  )
  await page.route('**/layout.wasm', async route => {
    await delay(1800)
    await route.fulfill({ status: 404, body: 'missing' })
  })
  await page.goto(origin + '/host.html')
  const wait = await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const data = await (await fetch('/sheet.xlsx')).arrayBuffer()
    const viewers = [0, 1].map(() => createViewer(document.body, { baseUrl: '/index.html' }))
    await Promise.all(viewers.map(viewer => viewer.ready))
    const start = performance.now()
    const elapsed = () => Math.round(performance.now() - start)
    const results = viewers.map((viewer, i) =>
      viewer.open(data, { fileName: 'sheet.xlsx', timeout: i ? 0 : 100 }).then(
        result => [result.format, elapsed()],
        error => [error.code, elapsed()],
      ),
    )
    await new Promise(resolve => setTimeout(resolve, 150))
    await viewers[1].cancel()
    const cancelConfirmed = elapsed()
    const [timeout, cancelled] = await Promise.all(results)
    viewers.forEach(viewer => viewer.destroy())
    return { cancelConfirmed, timeout, cancelled }
  })
  console.log('可选 WASM 延迟 1800 ms，读取超时 100 ms，第二个实例 150 ms 时取消', wait)
  await page.unroute('**/layout.wasm')
  const positions = await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const host = document.createElement('div')
    host.style.cssText = 'height:480px;margin-top:2300px'
    document.body.append(host)
    const viewer = createViewer(host, { baseUrl: '/index.html' })
    await viewer.ready
    const result = [window.scrollY]
    await viewer.open('/sample.docx')
    result.push(window.scrollY)
    await viewer.open('/sheet.xlsx')
    result.push(window.scrollY)
    window.scrollTo(0, 0)
    await viewer.selectSheet(2)
    result.push(window.scrollY)
    viewer.destroy()
    host.remove()
    return result
  })
  console.log('宿主页纵向位置，依次为初始、打开 Word、打开 Excel、回到顶端后切表', positions)
  // 第一次加载只返回空白页。之后恢复服务，检查同一地址下更新 src 时的行为。
  if (!process.argv.includes('--quick')) {
    let attempts = 0
    await page.route('**/packages/binding.js', route =>
      route.fulfill({ path: resolve('packages/binding.js'), contentType: 'text/javascript' }),
    )
    await page.route('**/retry.html*', route => {
      attempts++
      return attempts === 1
        ? route.fulfill({ contentType: 'text/html', body: '<body></body>' })
        : route.fulfill({ path: resolve('web/index.html'), contentType: 'text/html' })
    })
    console.log('正在等待默认的 15 秒初始化超时。加 --quick 可跳过该项。')
    const retry = await page.evaluate(async () => {
      const { bindViewer } = await import('/packages/binding.js')
      const host = document.createElement('div')
      document.body.append(host)
      const messages = []
      let ref = null
      const binding = bindViewer(
        host,
        () => ({ onError: e => messages.push(e.code), onLoaded: r => messages.push(r.format) }),
        v => {
          ref = v
        },
      )
      binding.update({ baseUrl: '/retry.html', src: '/sample.docx' }, false)
      await binding.viewer.ready.catch(() => {})
      const afterTimeout = { refIsNull: ref === null, iframeCount: host.childElementCount }
      binding.update({ baseUrl: '/retry.html', src: '/sheet.xlsx' }, false)
      await new Promise(resolve => setTimeout(resolve, 700))
      const afterChange = { refIsNull: ref === null, iframeCount: host.childElementCount }
      binding.destroy()
      host.remove()
      return { afterTimeout, afterChange, messages }
    })
    console.log('React 和 Vue 共用绑定在超时后更换文件', { attempts, ...retry })
  }
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
