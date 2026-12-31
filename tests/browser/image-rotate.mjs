import assert from 'node:assert/strict'
import { rgbaPng } from '../helpers/png.mjs'

// 四个象限的颜色各不相同，能区分旋转方向、镜像以及画面被裁掉的情况。
const colors = [0xe84a31, 0x009368, 0x3157bd, 0xe9bc20]
function quadrants() {
  return rgbaPng([0, 0, 0], 1200, 800, (pixels, width, height, channels, stride) => {
    for (let y = 0; y < height; y++) {
      const offset = y * stride + 1
      for (let x = 0; x < width; x++) {
        const quadrant = (y >= height / 2 ? 2 : 0) + (x >= width / 2 ? 1 : 0)
        pixels.writeUIntBE(colors[quadrant], offset + channels * x, 3)
      }
    }
  })
}

async function checkCanvas(page, turns, thumbnail = false) {
  const canvas = page.locator(thumbnail ? '#thumbs canvas' : '#paper')
  const { landscape, pixels } = await canvas.evaluate(el => {
    const ctx = el.getContext('2d')
    const pixels = [0.25, 0.75].flatMap(y =>
      [0.25, 0.75].map(x => {
        const [r, g, b] = ctx.getImageData(x * el.width, y * el.height, 1, 1).data
        return (r << 16) | (g << 8) | b
      }),
    )
    return { landscape: el.width > el.height, pixels }
  })
  const order = [
    [0, 1, 2, 3],
    [2, 0, 3, 1],
    [3, 2, 1, 0],
    [1, 3, 0, 2],
  ]
  assert.equal(landscape, turns % 2 === 0)
  assert.deepEqual(
    pixels,
    order[turns % 4].map(i => colors[i]),
  )
}

export async function checkImageRotate(page) {
  const button = page.locator('#rotateImage')
  assert.ok(await button.isHidden())
  const file = { name: 'orientation.png', mimeType: 'image/png', buffer: quadrants() }
  await page.setInputFiles('#file', file)
  await button.waitFor()
  await checkCanvas(page, 0)
  await page.click('#zoom')
  const baseline = await page.locator('#paper').boundingBox()
  for (let turns = 1; turns <= 4; turns++) {
    if (turns === 2) {
      await button.press('Enter')
    } else {
      await button.click()
    }
    assert.equal(await page.textContent('#zoom'), '100%')
    await checkCanvas(page, turns)
    await checkCanvas(page, turns, true)
  }
  const restored = await page.locator('#paper').boundingBox()
  assert.equal(restored.width, baseline.width)
  assert.equal(restored.height, baseline.height)
  await page.click('#fit')
  const fit = await page.textContent('#zoom')
  await button.click()
  assert.equal(await page.getAttribute('#fit', 'aria-pressed'), 'true')
  assert.notEqual(await page.textContent('#zoom'), fit)
  await checkCanvas(page, 1)
  await page.setInputFiles('#file', { ...file, buffer: Buffer.from([1]) })
  await page.locator('#error').waitFor()
  await checkCanvas(page, 1)
  await page.click('#dismiss')
  await page.click('#textDemo')
  await button.waitFor({ state: 'hidden' })
  await page.setInputFiles('#file', file)
  await button.waitFor()
  await checkCanvas(page, 0)

  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#toolsToggle')
  const panel = page.locator('#readerTools')
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth))
  await button.click()
  assert.ok(await panel.isHidden())
  await checkCanvas(page, 1)
  assert.ok(await page.locator('#workspace').evaluate(el => el.scrollWidth <= el.clientWidth))

  // 放大后滚到偏心位置。顺时针旋转后同一块图仍应在视口中央，重开则按原图坐标续读。
  await page.setViewportSize({ width: 840, height: 600 })
  await page.click('#textDemo')
  await button.waitFor({ state: 'hidden' })
  await page.setInputFiles('#file', file)
  await button.waitFor()
  await page.click('#zoom')
  const scroll = await page.locator('#workspace').evaluate(el => {
    el.scrollTo(360, 150)
    return [el.scrollLeft, el.scrollTop]
  })
  const center = () =>
    page.evaluate(() => {
      const el = document.querySelector('#workspace')
      const rect = el.getBoundingClientRect()
      const canvas = document.querySelector('#paper').getBoundingClientRect()
      return [
        rect.left + el.clientWidth / 2 - canvas.left,
        rect.top + el.clientHeight / 2 - canvas.top,
      ]
    })
  const [x, y] = await center()
  await button.click()
  const [u, v] = await center()
  assert.ok(Math.abs(u - (800 - y)) < 2 && Math.abs(v - x) < 2, JSON.stringify({ x, y, u, v }))
  await page.click('#textDemo')
  await button.waitFor({ state: 'hidden' })
  await page.setInputFiles('#file', file)
  await button.waitFor()
  await checkCanvas(page, 0)
  const back = await page.locator('#workspace').evaluate(el => [el.scrollLeft, el.scrollTop])
  assert.ok(
    back.every((value, i) => Math.abs(value - scroll[i]) < 2),
    JSON.stringify({ scroll, back }),
  )
}
