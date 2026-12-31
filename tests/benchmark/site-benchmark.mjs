import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'
import { largeSample } from '../helpers/large-samples.mjs'
import { writeSample } from '../browser/word/word-images.mjs'

// 复用 DOCX 基准的运行环境、原始记录和统计口径，额外记录实际拖入本地文件的延迟。
const report = JSON.parse(await readFile('target/benchmark.json', 'utf8'))
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
const server = createWebServer()
const folder = await mkdtemp(join(tmpdir(), 'odp-site-'))
try {
  assert.equal(browser.version(), report.browser)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  report.viewport = { width: 1280, height: 800 }
  report.large = {}
  for (const format of ['docx', 'pptx', 'pdf', 'ppt']) {
    const page = await browser.newPage({ viewport: report.viewport, deviceScaleFactor: 1 })
    const path = join(folder, 'sample.' + format)
    if (format === 'docx') {
      await writeSample(path)
    } else {
      const sample = await largeSample(page, format)
      await writeFile(path, sample())
    }
    const row = (report.large[format] = { bytes: (await stat(path)).size, runs: [] })
    for (let i = 0; i < report.repeat; i++) {
      await page.goto(url)
      await page.locator('#paper').waitFor()
      assert.equal(await page.textContent('#engine'), 'JavaScript')
      await page.setInputFiles('#file', path)
      await page
        .locator('#filename')
        .filter({ hasText: 'sample.' + format })
        .waitFor({ state: 'attached' })
      await page.click('#textDemo')
      await page
        .locator('#filename')
        .filter({ hasText: '城市漫步手记.docx' })
        .waitFor({ state: 'attached' })
      // 通过独立 input 取得真实 File，避免触发预览页自己的 change 事件。
      await page.evaluate(() => {
        const input = document.createElement('input')
        input.type = 'file'
        input.id = 'source'
        input.hidden = true
        document.body.append(input)
      })
      await page.setInputFiles('#source', path)
      const elapsed = await page.evaluate(async format => {
        const transfer = new DataTransfer()
        const file = document.querySelector('#source').files[0]
        transfer.items.add(file)
        const y = format === 'docx' ? 204 / 960 : format === 'pptx' ? 0.76 : 0.5
        const rgb = format === 'docx' ? [18, 60, 91] : [45, 87, 183]
        const start = performance.now()
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
        while (performance.now() - start < 15000) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          const canvas = document.querySelector('#paper')
          if (!canvas?.width || document.querySelector('#filename').textContent !== file.name) {
            continue
          }
          const data = canvas
            .getContext('2d')
            .getImageData(canvas.width / 2, canvas.height * y, 1, 1).data
          if (rgb.every((v, i) => Math.abs(v - data[i]) <= 1) && data[3] === 255) {
            return Math.round((performance.now() - start) * 10) / 10
          }
        }
        throw Error('未检测到首图像素 ' + format)
      }, format)
      row.runs.push(elapsed)
      row.pages = Number(await page.textContent('#total'))
      assert.equal(row.pages, format === 'docx' ? 2 : 3)
    }
    console.log(format, row)
    await page.close()
  }
  // 独立预览器首次打开默认 DOCX 时，记录实际请求到的前端资源路径。
  const page = await browser.newPage({ viewport: report.viewport })
  const assets = new Set()
  page.on('response', response => {
    const path = new URL(response.url()).pathname.slice(1)
    if (response.ok() && /\.(js|css|wasm|json|html)$/.test(path || 'index.html')) {
      assets.add(path || 'index.html')
    }
  })
  await page.goto(url)
  await page.locator('#paper').waitFor()
  assert.equal(await page.textContent('#engine'), 'JavaScript')
  await page.waitForLoadState('networkidle')
  report.startup = [...assets].sort()
  const current = JSON.parse(await readFile('dist/preview-assets.json', 'utf8'))
  assert.deepEqual(report.startup, current.startup, '启动请求与构建清单不一致')
  await writeFile('apps/website/benchmark.json', JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
  server.close()
  server.closeAllConnections()
  await rm(folder, { recursive: true, force: true })
}
