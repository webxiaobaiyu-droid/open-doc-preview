import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { encodePdf } from '../examples/pdf.mjs'

// 由测试用 Chrome 嵌入本机中文字体，末页只含一张位图。
async function mixedPdf(page) {
  const source = await page.context().browser().newPage()
  try {
    await source.setContent(
      '<style>@page{margin:0;size:400px 600px}body{margin:0}section{break-after:page;font:24px sans-serif;padding:40px}div{position:absolute;transform:rotate(90deg);transform-origin:top left;left:280px;top:200px}</style><section>阅读指南</section><section style="position:relative"><div>旋转阅读</div></section><canvas width="400" height="590"></canvas>',
    )
    await source.evaluate(() => {
      const ctx = document.querySelector('canvas').getContext('2d')
      ctx.fillStyle = '#008844'
      ctx.fillRect(60, 60, 280, 460)
      ctx.fillStyle = 'white'
      ctx.font = '30px sans-serif'
      ctx.fillText('扫描图像', 100, 200)
    })
    return await source.pdf({ preferCSSPageSize: true, printBackground: true })
  } finally {
    await source.close()
  }
}

export async function checkPdf(page) {
  // 直接传入的完整缓冲和子视图均归调用方所有，PDF Worker 不应分离它们。
  const borrowed = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const bytes = new Uint8Array(await (await fetch('/report.pdf')).arrayBuffer())
    const padded = new Uint8Array(bytes.length + 2).fill(42)
    padded.set(bytes, 1)
    const sizes = []
    for (const source of [bytes.buffer, padded.subarray(1, -1)]) {
      const length = source.byteLength
      const result = await openDocument(source, 'text', undefined, { fileName: '原件.pdf' })
      sizes.push([result.pages, source.byteLength === length])
    }
    return [sizes, bytes[0], padded[0], padded.at(-1)]
  })
  assert.deepEqual(borrowed, [
    [
      [3, true],
      [3, true],
    ],
    37,
    42,
    42,
  ])
  const open = async (name, bytes) => {
    await page.route('**/' + name, route =>
      route.fulfill({ contentType: 'application/pdf', body: Buffer.from(bytes) }),
    )
    return page.evaluate(async name => (await import('/app.js')).openDocument('/' + name), name)
  }
  const mixed = await mixedPdf(page)
  const result = await open('mixed.pdf', mixed)
  assert.equal(result.pages, 3, JSON.stringify(result))
  assert.deepEqual(result.warnings, ['部分页面无可查找文字'])
  await page.click('#find')
  await page.fill('#query', '阅读')
  assert.equal(await page.textContent('#matchCount'), '1 / 2')
  await page.press('#query', 'Enter')
  assert.equal(await page.inputValue('#page'), '2')
  await page.evaluate(() => {
    for (let i = 0; i < 12; i++) {
      document.querySelector('#zoomIn').click()
    }
  })
  assert.equal(await page.textContent('#zoom'), '200%')
  await page.waitForFunction(() => {
    const c = document.querySelector('#paper')
    if (c.width < 790) {
      return false
    }
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let left = c.width
    let top = c.height
    let right = 0
    let bottom = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 255 && data[i + 1] === 189 && data[i + 2] === 82) {
        const x = (i / 4) % c.width
        const y = Math.floor(i / 4 / c.width)
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
    return bottom - top > 1.5 * (right - left) && left > 480 && left < 590 && top > 450 && top < 540
  })
  await page.fill('#query', '扫描图像')
  assert.equal(await page.textContent('#matchCount'), '0 / 0')
  await page.click('#next')
  await page.waitForFunction(() => {
    const c = document.querySelector('#paper')
    if (!c.width) {
      return false
    }
    const [r, g, b] = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data
    return r < 20 && g > 110 && b < 90
  })
  // 单张空白页，由 pypdf 的 PdfWriter.add_blank_page(200,200) 和 encrypt('odp') 生成。
  assert.equal(
    (await open('password.pdf', await readFile('tests/fixtures/password.pdf'))).error.code,
    'PASSWORD_REQUIRED',
  )
  await page.locator('#error').filter({ hasText: '密码' }).waitFor()
  assert.equal(await page.inputValue('#page'), '3')
  assert.equal(await page.inputValue('#query'), '扫描图像')
  const empty = n => encodePdf(Array(n).fill('q Q\n'))
  const text = n => encodePdf(['BT /R 0.004 Tf 0 400 Td (' + 'a'.repeat(n) + ') Tj ET\n'])
  assert.equal((await open('300.pdf', empty(300))).pages, 300)
  assert.match((await open('301.pdf', empty(301))).error.message, /300 页/)
  assert.equal((await open('limit.pdf', text(150000))).pages, 1)
  assert.equal((await page.textContent('#pageText')).length, 150000)
  assert.match((await open('over.pdf', text(150001))).error.message, /15 万/)
  assert.equal(await page.textContent('#filename'), 'limit.pdf')
}
