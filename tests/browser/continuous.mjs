import assert from 'node:assert/strict'
import { encodePdf } from '../../fixtures/pdf/pdf.mjs'

// 既检查当前页，也检查跨页时相邻的两张正文画布。缩略图的低分辨率不能用于正文。
async function visible(page, number) {
  await page.waitForFunction(n => {
    const active = document.querySelector('#paper')
    const area = document.querySelector('#workspace').getBoundingClientRect()
    if (
      active?.dataset.index !== String(n - 1) ||
      document.querySelector('#page').value !== String(n)
    ) {
      return false
    }
    return [...document.querySelectorAll('.pageStack canvas')].every(canvas => {
      const rect = canvas.getBoundingClientRect()
      if (rect.bottom <= area.top || rect.top >= area.bottom) {
        return true
      }
      if (canvas.width + 1 < rect.width || !canvas.height) {
        return false
      }
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] === 255 && pixels[i] < 220) {
          return true
        }
      }
      return false
    })
  }, number)
  assert.equal(await page.locator('#paper').count(), 1)
  assert.equal(await page.textContent('#thumbs [aria-current=page]'), String(number))
}

export async function checkContinuous(page) {
  await page.setViewportSize({ width: 1100, height: 620 })
  const area = page.locator('#workspace')
  for (const demo of ['pdf', 'ppt', 'pptx']) {
    await page.goto(new URL('/?demo=' + demo + '&zoom=100&pageGap=32&preloadPx=0', page.url()).href)
    await visible(page, 1)
    assert.equal(await page.locator('.pageStack canvas').count(), 1)
    assert.equal(await page.isVisible('#printWord'), false)
    const first = await page.locator('#paper').elementHandle()
    await area.evaluate(root => {
      root.scrollTop =
        document.querySelector('#paper').clientHeight + 32 - root.clientHeight / 2 + 28
    })
    await visible(page, 2)
    const gap = await page
      .locator('.pageStack canvas')
      .evaluateAll(
        items => items[1].getBoundingClientRect().top - items[0].getBoundingClientRect().bottom,
      )
    assert.ok(Math.abs(gap - 32) < 1)
    await area.evaluate(root => {
      root.scrollTop = root.scrollHeight
    })
    await visible(page, 3)
    assert.deepEqual(
      await first.evaluate(canvas => [canvas.isConnected, canvas.width, canvas.height]),
      [false, 0, 0],
    )
    await page.click('#zoomIn')
    await visible(page, 3)
    await area.evaluate(root => {
      root.scrollTop = 0
    })
    await visible(page, 1)
    await page.click('#next')
    await visible(page, 2)
  }
  await page.setViewportSize({ width: 370, height: 740 })
  const bytes = encodePdf(
    Array.from(
      { length: 45 },
      (_, i) =>
        '0 0.4 0.2 rg 20 20 400 300 re f BT /R 24 Tf 40 420 Td (Page ' + (i + 1) + ') Tj ET',
    ),
  )
  await page.setInputFiles('#file', {
    name: 'scroll.pdf',
    buffer: Buffer.from(bytes),
    mimeType: 'application/pdf',
  })
  await page.locator('#filename').filter({ hasText: 'scroll.pdf' }).waitFor({ state: 'attached' })
  await area.evaluate(root => {
    root.scrollTop = root.scrollHeight
  })
  await visible(page, 45)
  assert.match(await page.textContent('#pageText'), /Page 45/)
  assert.ok((await page.locator('.pageStack canvas').count()) <= 4)
  await area.evaluate(root => {
    root.scrollTop = 0
  })
  await visible(page, 1)
  assert.equal(await page.locator('.pageStack canvas[data-index="44"]').count(), 0)
}
