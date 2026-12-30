import assert from 'node:assert/strict'
import { pdfSample } from '../../fixtures/pdf/pdf.mjs'

const notes = `# 徒步记录

[跳到补给](#补给-1) · [外部资料](https://example.invalid/guide)

## 补给

- [x] 检查**饮用水**

| 物品 | 数量 |
| --- | ---: |
| 水壶 | 2 |

~~~js
const count = 2
~~~

![山谷](https://example.invalid/view.png)

<img src="https://example.invalid/photo.jpg">

## 补给

检查饮用水。`

export async function checkReading(page, url = page.url()) {
  const file = page.locator('#file')
  const open = (name, buffer, mimeType = 'text/markdown') =>
    file.setInputFiles({ name, buffer: Buffer.from(buffer), mimeType })
  const layoutRequests = []
  page.on('request', request => {
    if (request.url().endsWith('/layout.wasm')) {
      layoutRequests.push(request.url())
    }
  })
  await page.goto(new URL('?demo=pdf', url).href)
  await page.locator('#paper').waitFor()
  assert.equal(await page.textContent('#total'), '3')
  assert.equal(await page.locator('#thumbs canvas').count(), 3)
  // 主画布和第一张缩略图都必须真正绘制出封面的蓝色背景。
  await page.waitForFunction(() =>
    ['#paper', '#thumbs canvas'].every(selector => {
      const canvas = document.querySelector(selector)
      const [r, g, b] = canvas
        .getContext('2d')
        .getImageData(canvas.width * 0.14, canvas.height * 0.4, 1, 1).data
      return r < 50 && g < 95 && b > 210
    }),
  )
  await page.click('#next')
  assert.equal(await page.inputValue('#page'), '2')
  assert.match(
    await page.textContent('#pageText'),
    /PowerPoint[\s\S]*100 MiB[\s\S]*PDF[\s\S]*100 MiB/,
  )
  await page.click('#thumbs button:last-child')
  assert.equal(await page.inputValue('#page'), '3')
  await page.click('#find')
  await page.fill('#query', 'odp')
  assert.equal(await page.textContent('#matchCount'), '1 / 3')
  assert.equal(await page.inputValue('#page'), '1')
  await page.keyboard.press('Shift+Enter')
  assert.equal(await page.inputValue('#page'), '3')
  await page.fill('#query', 'powerpoint')
  assert.equal(await page.inputValue('#page'), '2')
  const width = await page.locator('#paper').evaluate(canvas => canvas.clientWidth)
  await page.click('#zoomIn')
  // 等异步渲染完成，再检查第二页标题下方的命中高亮。
  await page.waitForFunction(old => {
    const canvas = document.querySelector('#paper')
    if (canvas.clientWidth <= old || !canvas.width) {
      return false
    }
    const ctx = canvas.getContext('2d')
    const data = ctx.getImageData(
      0,
      canvas.height * 0.48,
      canvas.width * 0.26,
      canvas.height * 0.05,
    ).data
    return data.some(
      (v, i) => i % 4 === 0 && v === 255 && data[i + 1] === 189 && data[i + 2] === 82,
    )
  }, width)
  await open('损坏.pdf', '%PDF-1.4\n', 'application/pdf')
  await page.locator('#error').waitFor()
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.inputValue('#query'), 'powerpoint')

  const external = []
  await page.route('https://example.invalid/**', route => {
    external.push(route.request().url())
    return route.abort()
  })
  await open('手记.MARKDOWN', notes)
  const article = page.locator('article#markdown')
  await article.waitFor()
  assert.equal(await page.isVisible('#findbar'), false)
  assert.equal(await page.isVisible('#page'), false)
  assert.equal(await page.isVisible('#sidebar'), true)
  assert.equal(await page.locator('#thumbs button').count(), 3)
  assert.equal(await article.locator('input:checked:disabled').count(), 1)
  assert.equal(await article.locator('tbody td').last().textContent(), '2')
  assert.equal(await article.locator('pre code').textContent(), 'const count = 2')
  assert.equal(await article.locator('img, a:not([href^="#"])').count(), 0)
  assert.match(await article.textContent(), /山谷/)
  await article.locator('a').click()
  assert.equal(await article.locator('h2:last-of-type:focus').count(), 1)
  await page.click('#thumbs button')
  assert.equal(await article.locator('h1:focus').count(), 1)
  await page.keyboard.press('Control+f')
  await page.fill('#query', '检查饮用水')
  assert.equal(await page.textContent('#matchCount'), '1 / 2')
  await page.keyboard.press('Enter')
  assert.equal(await page.textContent('#matchCount'), '2 / 2')
  await open('乱码.md', [0xff, 0xfe, 0xff])
  await page.locator('#error').filter({ hasText: 'UTF-8' }).waitFor()
  assert.equal(await page.textContent('#filename'), '手记.MARKDOWN')
  await open('指南.PDF', pdfSample(), 'application/pdf')
  await page.locator('#paper').waitFor()
  assert.equal(await article.count(), 0)
  assert.equal(await page.isVisible('#findbar'), false)
  assert.deepEqual(external, [])

  await page.setViewportSize({ width: 360, height: 760 })
  await page.goto(new URL('?demo=md', url).href)
  await article.locator('h1').first().waitFor()
  assert.deepEqual(layoutRequests, [])
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.click('#toolsToggle')
  await page.click('#textDemo')
  await page.locator('#wordPages canvas').first().waitFor()
  await page.click('#toolsToggle')
  assert.equal(await page.isVisible('#page'), true)
}
