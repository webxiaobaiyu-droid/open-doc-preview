import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { encodePdf } from '../../../fixtures/pdf/pdf.mjs'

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
  // 16 × 16 纯绿色 PNG 经 sips 转为 JPEG 2000，取 jp2c 码流嵌入 PDF。
  const jpx =
    'ff4fff51002f00000000001000000010000000000000000000000010000000100000000000000000' +
    '0003070101070101070101ff52000c00000001010504040000ff5c002322771e76ea76ea76bc6f00' +
    '6f006ee2674c674c676450035003504557d257d25761ff64001100014b616b6164752d76352e322e' +
    '31ff90000a00000000002c0001ff93c3ec02099bc3f5020751c7d208096980808080808080808080' +
    '8080808080ffd9'
  const image = encodePdf([
    'q 600 0 0 780 0 0 cm BI /W 16 /H 16 /CS /RGB /BPC 8 /F [/ASCIIHexDecode /JPXDecode] ID\n' +
      jpx +
      '>\nEI Q\n',
  ])
  const decoders = []
  page.context().on('response', response => {
    if (response.url().includes('/pdf-assets/wasm/')) {
      decoders.push([new URL(response.url()).pathname, response.status()])
    }
  })
  const decoded = await open('green.pdf', image)
  assert.equal(decoded.pages, 1, JSON.stringify(decoded))
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#paper')
    if (!canvas.width) {
      return false
    }
    const data = canvas
      .getContext('2d')
      .getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data
    return [24, 144, 72].every((value, i) => Math.abs(value - data[i]) <= 3)
  })
  assert.deepEqual(decoders, [['/pdf-assets/wasm/openjpeg.wasm', 200]])
  // 固定 Chromium 导出的三页样本，避免测试机字体改变 PDF 的字形映射和旋转坐标。
  // 前两页分别为横排和顺时针旋转 90° 的中文，末页只含“扫描图像”的位图。
  const mixed = await readFile('fixtures/pdf/mixed.pdf')
  const result = await open('mixed.pdf', mixed)
  assert.equal(result.pages, 3, JSON.stringify(result))
  assert.deepEqual(result.warnings, ['部分页面无可查找文字'])
  assert.equal(await page.textContent('#pageText'), '阅读指南')
  await page.click('#find')
  await page.fill('#query', '阅读')
  assert.equal(await page.textContent('#matchCount'), '1 / 2')
  await page.press('#query', 'Enter')
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.textContent('#pageText'), '旋转阅读')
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
    (await open('password.pdf', await readFile('fixtures/pdf/password.pdf'))).error.code,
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
