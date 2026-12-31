import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { createWebServer } from '../../../tests/helpers/server.mjs'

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
  assert.equal(
    await page.evaluate(() => globalThis.document.getElementById('hostLoading').hidden),
    false,
  )
  const frame = page.frameLocator('iframe')
  assert.equal(await frame.locator('aside').isVisible(), false)
  assert.equal(await frame.locator('.demos').isVisible(), false)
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
  const engine = await frame.locator('#engine').textContent()
  assert.equal(engine, 'JavaScript')
  assert.equal(
    await page.evaluate(() => globalThis.document.getElementById('hostLoading').hidden),
    true,
  )
  let releasePdf
  const pdfGate = new Promise(resolve => {
    releasePdf = resolve
  })
  const pdfRoute = async route => {
    await pdfGate
    await route.continue()
  }
  await page.route('**/report.pdf', pdfRoute)
  try {
    for (const [requestId, source, format] of [
      [3, './report.pdf', 'pdf'],
      [4, './guide.md', 'md'],
      [5, './walk.txt', 'txt'],
      [6, './traffic.csv', 'csv'],
      [7, './route.png', 'png'],
      [8, './records.json', 'json'],
    ]) {
      if (requestId === 3) {
        await page.evaluate(() => globalThis.window.__odpShowLoading('正在打开 report.pdf'))
        assert.equal(
          await page.evaluate(() => globalThis.document.getElementById('hostLoading').hidden),
          false,
        )
      }
      await page.evaluate(message => globalThis.sendPreview(message), {
        type: 'open',
        source,
        protocol: 1,
        requestId,
      })
      if (requestId === 3) {
        // 查看器显示加载层后通过内部消息撤下包装页覆盖层，并且不能转发为 uni-app 事件。
        await page.waitForFunction(() => globalThis.document.getElementById('hostLoading').hidden)
        assert.equal(
          await page.evaluate(() =>
            globalThis.events.some(e => e.type === 'loaded' && e.format === 'pdf'),
          ),
          false,
        )
        releasePdf()
        await page.unroute('**/report.pdf', pdfRoute)
      }
      await page.waitForFunction(format => globalThis.events.at(-1)?.format === format, format)
    }
  } finally {
    releasePdf()
    await page.unroute('**/report.pdf', pdfRoute)
  }
  assert.deepEqual(await page.evaluate(() => globalThis.events), [
    { protocol: 1, type: 'ready' },
    { protocol: 1, type: 'loaded', format: 'docx', paginated: true },
    { protocol: 1, type: 'loaded', format: 'pdf', paginated: true },
    { protocol: 1, type: 'loaded', format: 'md', paginated: false },
    { protocol: 1, type: 'loaded', format: 'txt', paginated: false },
    { protocol: 1, type: 'loaded', format: 'csv', paginated: false },
    { protocol: 1, type: 'loaded', format: 'png', paginated: false },
    { protocol: 1, type: 'loaded', format: 'json', paginated: false },
  ])
  await page.evaluate(() => {
    globalThis.window.__odpShowLoading('正在下载文件…')
    globalThis.window.__odpCancel('missing')
  })
  assert.equal(
    await page.evaluate(() => globalThis.document.getElementById('hostLoading').hidden),
    true,
  )
  let sequence = 8
  async function request(type, payload = {}) {
    const requestId = ++sequence
    await page.evaluate(command => globalThis.sendPreview(command), {
      protocol: 1,
      type,
      requestId,
      ...payload,
    })
    await page.waitForFunction(id => globalThis.events.some(e => e.requestId === id), requestId)
    const reply = await page.evaluate(
      id => globalThis.events.find(e => e.requestId === id),
      requestId,
    )
    assert.equal(reply.type, type + ':result')
    return reply
  }
  const configured = await request('configure', {
    options: {
      toolbar: false,
      logLevel: 'debug',
      cache: { namespace: 'uni-user', files: true, history: true },
    },
  })
  assert.equal(configured.error, undefined)
  assert.ok(await frame.locator('nav').isHidden())
  await page.evaluate(id => {
    globalThis.__odpBegin('sample', 1, id)
    globalThis.__odpChunk('sample', 0, globalThis.btoa('sample'))
    globalThis.__odpFinish('sample', { fileName: 'sample.txt', documentId: 'v1' })
  }, ++sequence)
  await page.waitForFunction(() => globalThis.events.at(-1)?.format === 'txt')
  const { result: info } = await request('getCacheInfo')
  assert.equal(info.fileCount, 1)
  const {
    result: [item],
  } = await request('getHistory')
  assert.equal(item.key, info.files[0].key)
  assert.equal((await request('openCachedFile', { key: item.key })).result.format, 'txt')
  assert.equal((await request('getDiagnosticId')).result, null)
  assert.ok((await request('getDiagnostics')).result.length > 0)
  await request('clearDiagnostics')
  assert.deepEqual((await request('getDiagnostics')).result, [])
  await request('clearHistory', { key: item.key })
  assert.deepEqual((await request('getHistory')).result, [])
  await request('clearCache')
  assert.equal((await request('openCachedFile', { key: item.key })).error.code, 'CACHE_MISS')
  assert.equal(await page.evaluate(() => globalThis.events.some(e => e.type === 'log')), false)
  console.log('uni-app 包装页模拟通道验证通过', browser.version(), engine)
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
