import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium, firefox, webkit } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'

const manifest = JSON.parse(await readFile('dist/preview-assets.json', 'utf8'))
const prefix = '/portal/docs/'
// Firefox 的页面网络事件不包含 Worker 的全部依赖，统一从测试服务器记录请求。
const assets = new Set()
const server = createWebServer('dist/web', request => {
  if (request.url.startsWith(prefix)) {
    request.url = '/' + request.url.slice(prefix.length)
  }
  const name = new URL(request.url, 'http://localhost').pathname.slice(1)
  if (name === 'config.json' || /\.(?:html|css|m?js)$/.test(name)) {
    assets.add(name)
  }
})

async function check(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  page.setDefaultTimeout(10000)
  const errors = []
  assets.clear()
  const chunks = () => [...assets].filter(name => /^odp-[\w.-]+-[A-Z0-9]{8}\.js$/.test(name)).length
  page.on('pageerror', error => errors.push(error.message))
  page.context().on('requestfailed', request => {
    errors.push(request.url() + ' ' + request.failure()?.errorText)
  })
  page.context().on('response', response => {
    const url = response.url()
    if (!url.startsWith(base) || response.status() >= 400) {
      errors.push(response.status() + ' ' + url)
    }
  })

  // app.js 仅重导出生产入口。通过 HTML 和按钮操作，确保页面直接加载带哈希的入口。
  await page.goto(base + 'index.html')
  await page.locator('#wordPages #paper').waitFor()
  assert.match(await page.textContent('#pageText'), /清晨，沿河走进老城/)
  const entry = await page.locator('script[type=module]').evaluate(script => script.src)
  assert.match(entry.slice(base.length), /^odp-app-[A-Z0-9]{8}\.js$/)
  assert.ok(assets.has(entry.slice(base.length)))
  const startup = [...assets].sort()
  assert.deepEqual(startup, manifest.startup)
  const initial = chunks()

  await page.click('#legacy summary')
  await page.click('#pdfDemo')
  await page.locator('#pdfDemo[aria-pressed=true]').waitFor({ state: 'attached' })
  assert.equal(await page.textContent('#total'), '3')
  await page.click('#next')
  assert.match(await page.textContent('#pageText'), /PowerPoint[\s\S]*PDF/)
  assert.ok(chunks() > initial, '切换 PDF 时应按需加载分包')
  const added = [...assets].filter(name => /\.m?js$/.test(name) && !startup.includes(name))
  assert.deepEqual(added.sort(), manifest.pdf)
  const pdf = chunks()

  await page.click('#legacy summary')
  await page.click('#mdDemo')
  await page.locator('#markdown h1').filter({ hasText: '给网页加上文档预览' }).waitFor()
  assert.ok(chunks() > pdf, '切换 Markdown 时应按需加载分包')
  assert.ok([...assets].some(name => /^(?:odp-)?markdown-worker(?:-[A-Z0-9]{8})?\.js$/.test(name)))
  await page.click('#sheetDemo')
  await page.locator('#grid canvas').first().waitFor()
  await page.click('#pptxDemo')
  await page.locator('#pptxDemo[aria-pressed=true]').waitFor({ state: 'attached' })
  await page.click('#textDemo')
  await page.locator('#wordPages #paper').waitFor()
  assert.equal(await page.textContent('#filename'), '城市漫步手记.docx')
  assert.equal(assets.has('app.js'), false)
  assert.deepEqual(errors, [])
  await page.close()
}

let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  const engine = channel === 'webkit' ? webkit : channel === 'firefox' ? firefox : chromium
  browser = await engine.launch(engine === chromium ? { channel } : {})
  for (const path of ['/', prefix]) {
    await check(browser, 'http://127.0.0.1:' + server.address().port + path)
    console.log('[通过]', channel, path, '生产分包、Office、PDF 与 Markdown Worker')
  }
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
