import assert from 'node:assert/strict'
import { benchmarkSamples } from '../../benchmark/bench-samples.mjs'
import { sheetImagesSample } from '../../../fixtures/excel/sheet-extras.mjs'

export async function checkLazyImages(page) {
  const bytes = Buffer.from(benchmarkSamples().pictures)
  await page.route('**/many.docx', route => route.fulfill({ body: bytes }))
  await page.route('**/images.xlsx', route =>
    route.fulfill({ body: Buffer.from(sheetImagesSample()) }),
  )
  const first = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const byId = id => document.getElementById(id)
    const file = new File([await (await fetch('/many.docx')).blob()], '多图.docx')
    const decode = window.createImageBitmap
    const bitmaps = []
    const track = (window.createImageBitmap = async (...args) => {
      const bitmap = await decode(...args)
      bitmaps.push(bitmap)
      return bitmap
    })
    const live = () => bitmaps.filter(b => b.width).length
    const color = canvas =>
      [
        ...canvas
          .getContext('2d')
          .getImageData((515 * canvas.width) / 720, (113 * canvas.height) / 960, 1, 1).data,
      ].slice(0, 3)
    const jump = number => {
      byId('page').value = number
      byId('page').dispatchEvent(new Event('change'))
    }

    function hold() {
      let start
      const ready = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('未触发解码')), 5000)
        start = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      const wait = new Promise(resolve => {
        window.tracker.release = resolve
      })
      window.createImageBitmap = async (...args) => {
        window.createImageBitmap = track
        const bitmap = await track(...args)
        start()
        await wait
        return bitmap
      }
      return ready
    }

    window.tracker = { byId, file, openDocument, decode, bitmaps, live, color, jump, hold }
    await openDocument(file)
    return {
      loaded: live(),
      color: color(byId('paper')),
      text: byId('pageText').textContent,
      count: +byId('total').textContent,
    }
  })
  assert.equal(first.loaded, 3, '首屏仅等待本页图片')
  assert.deepEqual(first.color, [216, 124, 54])
  assert.match(first.text, /图 1/)
  assert.equal(first.count, 16)
  const painted = () =>
    page.waitForFunction(() => {
      const { color, byId } = window.tracker
      return [byId('paper'), document.querySelector('#thumbs [aria-current] canvas')].every(
        canvas => {
          const [r, g, b] = color(canvas)
          return r >= 210 && g < 175 && b < 125
        },
      )
    })
  await painted()
  const before = await page.evaluate(async () => {
    const { byId, hold, jump } = window.tracker
    const ready = hold()
    jump(16)
    await ready
    byId('zoomIn').click()
    return byId('pageText').textContent
  })
  assert.match(before, /图 48/)
  await page.evaluate(() => window.tracker.release())
  await painted()
  assert.equal(await page.textContent('#zoom'), '110%')
  assert.equal(await page.textContent('#pageText'), before, '加载后图注不移页')
  await page.waitForFunction(() => window.tracker.bitmaps.slice(0, 3).every(b => !b.width))
  await page.evaluate(() => window.tracker.jump(1))
  await painted()
  assert.equal(await page.textContent('#pageText'), first.text)
  await page.waitForFunction(() => window.tracker.live() === 3)

  // 若重访页面重复扣减额度，再解码 60 次就会超过 3200 万像素。
  // 关闭缩略图，只检查主画布保留的位图数量。
  await page.click('#sidebar')
  await page.waitForFunction(() => window.tracker.live() === 3)
  // 跨页阅读时两张正文画布都应有清晰的图片，滚过页边界后释放首页位图。
  await page.locator('#workspace').evaluate(area => {
    area.scrollTop = document.querySelector('#paper').clientHeight - area.clientHeight / 2
  })
  await page.waitForFunction(() => {
    const { live, color } = window.tracker
    const visible = [...document.querySelectorAll('#wordPages canvas')]
    return visible.length === 2 && live() === 6 && visible.every(canvas => color(canvas)[2] === 54)
  })
  await page.locator('#workspace').evaluate(area => {
    area.scrollTop += area.clientHeight
  })
  await page.waitForFunction(() => {
    const { byId, live, color } = window.tracker
    return byId('page').value === '2' && live() === 3 && color(byId('paper'))[2] === 54
  })
  for (let i = 0; i < 20; i++) {
    await page.evaluate(index => window.tracker.jump(index), i % 2 ? 1 : 16)
    await page.waitForFunction(() => {
      const { live, color, byId } = window.tracker
      return live() === 3 && color(byId('paper'))[2] === 54
    })
  }
  assert.ok(await page.evaluate(() => window.tracker.bitmaps.length >= 63))
  assert.equal(await page.locator('#help.warning').count(), 0)

  const result = await page.evaluate(async () => {
    const { openDocument, file, decode, byId, bitmaps, live, hold } = window.tracker
    const workbook = new File([await (await fetch('/images.xlsx')).blob()], '图片.xlsx')
    const states = []
    await openDocument(workbook)
    const sheetCount = live()
    // 让另一份文档在位图解码期间完成加载。旧请求只能结束当前解码，不能开始下一张。
    for (let i = 0; i < 3; i++) {
      const start = bitmaps.length
      const ready = hold()
      const previous = openDocument(file)
      await ready
      await openDocument(null, 'table')
      window.tracker.release()
      await previous
      states.push([byId('filename').textContent, bitmaps.length - start, live()])
    }
    window.createImageBitmap = decode
    return { states, sheetCount }
  })
  assert.equal(result.sheetCount, 2)
  assert.deepEqual(result.states, Array(3).fill(['城市漫步路线表.docx', 1, 0]))

  // 即使只画过缩略图，也须按源图计费。56 张 1200 × 472 的图在 3200 万
  // 像素内，第 57 张超限。重画同一页不重复扣减，绘制回调返回后立即释放位图。
  const quota = await page.evaluate(async () => {
    const { parseDocx } = await import('/docx.js')
    const { pictureStore } = await import('/docx-images.js')
    const doc = parseDocx(new Uint8Array(await window.tracker.file.arrayBuffer()))
    const images = Array.from({ length: 57 }, () => ({ bytes: doc.images[0].bytes }))
    const warnings = []
    const store = pictureStore({ images, warnings }, true)
    const canvas = document.createElement('canvas')
    const items = images.map(image => ({ image, width: 100, height: 40 }))
    const sheet = { width: 720, rows: [{ items }] }
    const counts = []
    for (let i = 0; i < 2; i++) {
      await new Promise(resolve =>
        store.watch(canvas, sheet, () => {
          counts.push(images.filter(image => image.bitmap?.width === 17).length)
          resolve()
        }),
      )
      counts.push(images.filter(image => image.bitmap).length)
      store.hide(canvas)
    }
    store.close()
    return { counts, warnings }
  })
  assert.deepEqual(quota.counts, [56, 0, 56, 0])
  assert.equal(quota.warnings.length, 1)
  assert.match(quota.warnings[0], /超过预览上限/)
}
