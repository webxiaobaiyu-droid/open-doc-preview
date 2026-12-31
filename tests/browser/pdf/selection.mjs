import assert from 'node:assert/strict'

export async function checkPdfSelection(page) {
  await page.setViewportSize({ width: 1280, height: 1280 })
  await page.setInputFiles('#file', 'fixtures/pdf/mixed.pdf')
  const first = page.locator('.pdfText[data-index="0"] .wordRow')
  const second = page.locator('.pdfText[data-index="1"] .wordRow')
  await first.waitFor({ state: 'attached' })
  assert.equal(await first.textContent(), '阅读指南')
  assert.equal(await second.textContent(), '旋转阅读')
  const bounds = async index =>
    page.evaluate(index => {
      const layer = document.querySelector('.pdfText[data-index="' + index + '"]')
      const rect = layer.getBoundingClientRect()
      const text = layer.querySelector('span').getBoundingClientRect()
      return {
        x: (text.x - rect.x) / rect.width,
        y: (text.y - rect.y) / rect.height,
        w: text.width,
        h: text.height,
      }
    }, index)
  const horizontal = await bounds(0)
  const rotated = await bounds(1)
  assert.ok(horizontal.w > horizontal.h * 2 && rotated.h > rotated.w * 2)
  for (const { x, y } of [horizontal, rotated]) {
    assert.ok(x > 0 && x < 1 && y > 0 && y < 1)
  }
  await page.click('#zoomIn')
  const scaled = await bounds(1)
  assert.ok(
    scaled.h > rotated.h &&
      Math.abs(scaled.x - rotated.x) < 0.005 &&
      Math.abs(scaled.y - rotated.y) < 0.005,
  )
  // 跨页选区剪贴板应按内容行换行，引用偏移仍按原始字符流计算。
  const copy = await page.evaluate(() => {
    const range = new Range()
    const rows = document.querySelectorAll('.pdfText .wordRow')
    const a = rows[0].firstElementChild.firstChild
    const b = rows[1].lastElementChild.firstChild
    range.setStart(a, 1)
    range.setEnd(b, b.length - 1)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    const clipboardData = new DataTransfer()
    const event = new ClipboardEvent('copy', { clipboardData, cancelable: true })
    document.dispatchEvent(event)
    return event.clipboardData.getData('text/plain')
  })
  assert.equal(copy, '读指南\n旋转阅')
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
  assert.equal(await page.textContent('#noteQuote'), '读指南旋转阅')
  await page.click('#closeReview')
  await page.fill('#page', '3')
  await page.press('#page', 'Enter')
  await page.locator('#paper[data-index="2"]').waitFor()
  assert.equal(await page.locator('.pdfText[data-index="2"] span').count(), 0)
  await page.setInputFiles('#file', 'dist/web/walk.txt')
  await page.locator('#plainText').waitFor()
  assert.equal(await page.locator('.pdfText').count(), 0)
}
