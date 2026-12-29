import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rgbaPng } from '../../helpers/png.mjs'
import { unzipSync, zipSync } from 'fflate'
import { illustratedSample } from '../../../fixtures/word/illustrated.mjs'
import { readParts } from '../../../dist/web/docx-parts.js'

// 三张 RGBA 图共 49.5 MiB、约 1298 万像素。PNG 和 ZIP 默认均用存储模式，
// 文件大小由真实像素决定，不依赖浏览器的编码器或无关的填充条目。
export async function writeSample(path, level = 0) {
  const parts = unzipSync(illustratedSample())
  parts['word/media/route.png'] = rgbaPng([18, 60, 91], 2048, 2112)
  parts['word/media/method.png'] = rgbaPng([8, 127, 121], 2048, 2112)
  parts['word/media/trend.png'] = rgbaPng([216, 124, 54], 2048, 2112)
  const bytes = zipSync(parts, { level, mtime: new Date(2026, 0, 1) })
  const MiB = 1024 * 1024
  assert.ok((level || bytes.length > 49.5 * MiB) && bytes.length < 50 * MiB)
  await writeFile(path, bytes)
}

async function checkVariant(page, folder, level) {
  const name = level ? '压缩图文.docx' : '大图文.docx'
  const path = join(folder, name)
  await writeSample(path, level)
  const bytes = await readFile(path)
  // 核对带 byteOffset 的字节视图，防止把 ZIP 相对偏移误用成底层缓冲区偏移。
  const padded = new Uint8Array(bytes.length + 13)
  padded.set(bytes, 13)
  const parts = readParts(padded.subarray(13))
  for (const key of ['route', 'method', 'trend']) {
    const data = parts['word/media/' + key + '.png']
    assert.equal(!!data.packed, !!level)
    assert.ok((data.packed || data).buffer === padded.buffer)
    assert.ok(data.length > 16 * 1024 * 1024)
  }
  await page.evaluate(() => {
    const decode = window.createImageBitmap
    const bitmaps = []
    window.createImageBitmap = async (...args) => {
      const image = await decode(...args)
      bitmaps.push({ image, width: image.width })
      return image
    }
    window.trackedPictures = {
      decode,
      bitmaps,
      live: () => bitmaps.filter(b => b.image.width).map(b => b.image.width),
    }
  })
  await page.locator('#file').setInputFiles(path)
  const loaded = page.locator('#filename').filter({ hasText: name })
  const error = page.locator('#error:visible')
  await loaded.or(error).waitFor()
  assert.equal(await error.count(), 0, await page.textContent('#error'))
  assert.equal(await page.textContent('#total'), '2')

  // 取图文样例中三幅插图的内部像素，核对跨过旧版 24 MiB 媒体上限后的第二、三幅。
  const pixel = y =>
    page.locator('#paper').evaluate((canvas, y) => {
      const ctx = canvas.getContext('2d')
      return [...ctx.getImageData(canvas.width / 2, (y * canvas.height) / 960, 1, 1).data]
    }, y)
  assert.deepEqual(await pixel(204), [18, 60, 91, 255])
  assert.deepEqual(await pixel(364), [8, 127, 121, 255])
  await page.waitForFunction(() => {
    const [first, second] = document.querySelectorAll('#thumbs canvas')
    const color = (c, y) =>
      c.getContext('2d').getImageData(c.width / 2, (y * c.height) / 960, 1, 1).data
    return color(first, 204)[2] === 91 && color(second, 604)[0] === 216
  })
  const tracked = await page.evaluate(() => ({
    widths: window.trackedPictures.bitmaps.map(b => b.width),
    live: window.trackedPictures.live(),
  }))
  assert.deepEqual(tracked.live, [2048, 2048])
  assert.ok(
    tracked.widths.some(w => w > 0 && w <= 116),
    '侧栏应按小画布尺寸解码',
  )
  await page.click('#next')
  assert.match(await page.textContent('#pageText'), /客流变化趋势/)
  await page.waitForFunction(() => {
    const canvas = document.getElementById('paper')
    const pixel = canvas
      .getContext('2d')
      .getImageData(canvas.width / 2, (604 * canvas.height) / 960, 1, 1).data
    return pixel[0] === 216 && pixel[1] === 124 && pixel[2] === 54
  })
  assert.deepEqual(await page.evaluate(() => window.trackedPictures.live()), [2048])
  await page.click('#zoomIn')
  assert.deepEqual(await pixel(604), [216, 124, 54, 255])
  if (level) {
    // 停留时间超过解压区的 150 ms 回收周期。连续回翻仍需从压缩数据恢复原图。
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
    await page.click('#prev')
    await page.waitForFunction(() => window.trackedPictures.live().length === 2)
    assert.deepEqual(await pixel(204), [18, 60, 91, 255])
    assert.deepEqual(await pixel(364), [8, 127, 121, 255])
    await page.click('#next')
    await page.waitForFunction(() => window.trackedPictures.live().length === 1)
    assert.deepEqual(await pixel(604), [216, 124, 54, 255])
  }
  assert.equal(await page.locator('#help.warning').count(), 0)

  await page.click('#textDemo')
  await page.locator('#filename').filter({ hasText: '城市漫步手记.docx' }).waitFor()
  assert.equal(await page.inputValue('#page'), '1')
  assert.equal(await page.textContent('#total'), '3')
  assert.equal(await error.count(), 0)
  assert.deepEqual(
    await page.evaluate(() => {
      const { decode, live } = window.trackedPictures
      window.createImageBitmap = decode
      delete window.trackedPictures
      return live()
    }),
    [],
  )
}

export async function checkWordImages(page) {
  // 传入文件路径，避免 Playwright 序列化整份文档。
  const folder = await mkdtemp(join(tmpdir(), 'odp-word-'))
  try {
    await checkVariant(page, folder, 0)
    await checkVariant(page, folder, 1)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
