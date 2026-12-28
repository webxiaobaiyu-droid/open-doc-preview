import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createWebServer, hasWasm } from '../../../../tests/server.mjs'

// 模拟宿主通道，只核对包装页和真实预览页之间的转发。
const server = createWebServer()
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  page.setDefaultTimeout(5000)
  const body = await readFile(new URL('uni.html', import.meta.url))
  await page.route('**/uni.html', route => route.fulfill({ contentType: 'text/html', body }))
  await page.route('**/uni.webview.js', route =>
    route.fulfill({
      contentType: 'text/javascript',
      body: 'window.events = []\nwindow.uni = { postMessage: ({ data }) => events.push(data) }',
    }),
  )
  await page.goto('http://127.0.0.1:' + server.address().port + '/uni.html')
  await page.evaluate(() => globalThis.document.dispatchEvent(new Event('UniAppJSBridgeReady')))
  await page.waitForFunction(() => globalThis.events.some(e => e.type === 'ready'))
  await page.evaluate(() =>
    globalThis.sendPreview({ type: 'open', source: './sample.docx', protocol: 1, requestId: 1 }),
  )
  await page.waitForFunction(() => globalThis.events.some(e => e.type === 'loaded'))
  await page.evaluate(() => globalThis.sendPreview({ type: 'nextPage', protocol: 1, requestId: 2 }))
  await page.waitForFunction(
    () =>
      globalThis.document.querySelector('iframe').contentDocument.querySelector('#page').value ===
      '2',
  )
  const engine = await page.frameLocator('iframe').locator('#engine').textContent()
  assert.equal(engine, hasWasm ? 'Rust / WebAssembly' : 'JavaScript')
  for (const [requestId, source, format] of [
    [3, './report.pdf', 'pdf'],
    [4, './guide.md', 'md'],
    [5, './walk.txt', 'txt'],
    [6, './traffic.csv', 'csv'],
    [7, './route.png', 'png'],
  ]) {
    await page.evaluate(message => globalThis.sendPreview(message), {
      type: 'open',
      source,
      protocol: 1,
      requestId,
    })
    await page.waitForFunction(format => globalThis.events.at(-1)?.format === format, format)
  }
  assert.deepEqual(await page.evaluate(() => globalThis.events), [
    { protocol: 1, type: 'ready' },
    { protocol: 1, type: 'loaded', format: 'docx', paginated: true },
    { protocol: 1, type: 'loaded', format: 'pdf', paginated: true },
    { protocol: 1, type: 'loaded', format: 'md', paginated: false },
    { protocol: 1, type: 'loaded', format: 'txt', paginated: false },
    { protocol: 1, type: 'loaded', format: 'csv', paginated: false },
    { protocol: 1, type: 'loaded', format: 'png', paginated: false },
  ])
  console.log('uni-app 包装页模拟通道验证通过', browser.version(), engine)
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
