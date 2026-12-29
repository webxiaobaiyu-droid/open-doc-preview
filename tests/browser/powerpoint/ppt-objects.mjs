import assert from 'node:assert/strict'
import { pptSample } from '../../../fixtures/powerpoint/ppt.mjs'
import { openCfb } from '../../../dist/web/cfb.js'
import { makeCfb } from '../../helpers/cfb.mjs'
import { words, record, container } from './ppt.mjs'
import { mime } from '../../helpers/server.mjs'

function art(type, instance, version, ...payload) {
  const bytes = record(type, ...payload)
  bytes.writeUInt16LE((instance << 4) | version)
  return bytes
}

function options(items) {
  const entries = items.map(([key, value]) => {
    const bytes = Buffer.alloc(6)
    bytes.writeUInt16LE(key)
    bytes.writeUInt32LE(value, 2)
    return bytes
  })
  return art(0xf00b, items.length, 3, ...entries)
}

function anchor(x, y, w, h) {
  const bytes = Buffer.alloc(8)
  ;[y, x, x + w, y + h].forEach((n, i) => bytes.writeInt16LE(6 * n, 2 * i))
  return record(0xf010, bytes)
}

function storeEntry(type, picture, inline) {
  const bytes = Buffer.alloc(36)
  bytes[0] = bytes[1] = type
  bytes.writeUInt32LE(picture.length, 20)
  bytes.writeUInt32LE(inline ? 1 : 3, 24)
  bytes.writeUInt32LE(inline ? 0xffffffff : 0, 28)
  return art(0xf007, type, 2, bytes, ...(inline ? [picture] : []))
}

// 从真实 PPT 的最后一次编辑追加两个新页面，替换当前 Document，保留前一版的一个幻灯片对象。
export function pptObjects(png, jpeg, damage) {
  const file = openCfb(pptSample())
  const user = Buffer.from(file.get('Current User'))
  const previous = user.readUInt32LE(16)
  const source = file.get('PowerPoint Document')
  const delayed = art(0xf01e, 0x6e0, 0, Buffer.alloc(16), Buffer.from([255]), png)
  const embedded = art(0xf01d, 0x46b, 0, Buffer.alloc(32), Buffer.from([255]), jpeg)
  if (damage === 'truncated') {
    delayed.writeUInt32LE(0xffffffff, 4)
  }
  const store = art(0xf001, 2, 15, storeEntry(6, delayed, false), storeEntry(5, embedded, true))
  if (damage === 'index') {
    store.writeUInt32LE(0xffffffff, 12)
  }
  const persist = id => record(1011, words(id, 4, 0, 256 + id, 0))
  const outline = value => [record(3999, words(0)), record(4000, Buffer.from(value, 'utf16le'))]
  const current = container(
    1000,
    record(1001, words(5760, 3240), Buffer.alloc(32)),
    container(1035, container(0xf000, store)),
    container(
      4080,
      persist(11),
      ...outline('过期副本'),
      persist(10),
      ...outline('沿河记录'),
      ...outline('隐藏的大纲'),
      persist(4),
    ),
    art(4080, 2, 15, persist(7), ...outline('演讲备注')),
  )
  let id = 1024
  const fsp = (type, flags = 0xa00) => art(0xf00a, type, 2, words(++id, flags))
  const group = (...objects) => container(0xf003, ...objects)
  const slide = (...objects) =>
    container(
      1006,
      record(1007, Buffer.alloc(24)),
      container(1036, container(0xf002, group(...objects))),
    )
  const image = (index, box) => container(0xf004, fsp(75), options([[0x4104, index]]), box)
  const shape = (type, color, box) =>
    container(
      0xf004,
      fsp(type),
      options([
        [0x181, color],
        [0x1bf, 0x100010],
        [0x1ff, 0x80000],
      ]),
      box,
    )
  const label = (index, hidden) =>
    container(
      0xf004,
      fsp(202),
      options([[0x3bf, hidden ? 0x20002 : 0x20000]]),
      anchor(475, 295, 345, 62),
      record(0xf00d, record(3998, words(index))),
    )
  const layered = slide(
    shape(1, 0x797f08, anchor(30, 30, 350, 215)),
    image(1, anchor(60, 60, 300, 170)),
    shape(3, 0x367cd8, anchor(150, 70, 90, 90)),
    image(1, anchor(500, 20, 150, 100)),
    image(2, anchor(680, 20, 150, 100)),
    group(
      container(
        0xf004,
        art(0xf009, 0, 1, words(100, 50, 300, 150)),
        fsp(0, 0x201),
        anchor(200, 280, 400, 200),
      ),
      shape(5, 0x5b3c12, record(0xf00f, words(120, 60, 170, 110))),
    ),
    label(0, false),
    label(1, true),
  )
  const picture = slide(image(1, anchor(90, 80, 780, 380)))
  const start = source.length + current.length
  const directory = start + layered.length + picture.length
  const table = record(
    6002,
    words(0x100001, source.length, 0x20000a, start, start + layered.length),
  )
  const edit = record(4085, words(256, 0x03000000, previous, directory, 1, 12, 1))
  user.writeUInt32LE(directory + table.length, 16)
  return makeCfb({
    'Current User': user,
    'PowerPoint Document': Buffer.concat([source, current, layered, picture, table, edit]),
    ...(damage === 'missing' ? {} : { Pictures: delayed }),
  })
}

async function pixels(canvas, points) {
  return canvas.evaluate((el, points) => {
    const ctx = el.getContext('2d')
    return points.map(([x, y]) =>
      [...ctx.getImageData((el.width * x) / 960, (el.height * y) / 540, 1, 1).data].slice(0, 3),
    )
  }, points)
}

export async function checkPptObjects(page) {
  const [png, jpeg] = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 20
    const ctx = canvas.getContext('2d')
    const image = async (color, type) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 20, 20)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, type))
      return [...new Uint8Array(await blob.arrayBuffer())]
    }
    return [await image('#2d57b7', 'image/png'), await image('#ff0000', 'image/jpeg')]
  })
  const open = async (name, damage) => {
    const buffer = pptObjects(Buffer.from(png), Buffer.from(jpeg), damage)
    await page.locator('#file').setInputFiles({ name, buffer, mimeType: mime['.ppt'] })
    await page.locator('#filename').filter({ hasText: name }).waitFor()
    return buffer
  }
  const data = await open('新图层.ppt')
  const metadata = await page.evaluate(
    async data => {
      const { parsePpt } = await import('/ppt.js')
      const { pages, images } = parsePpt(Uint8Array.from(data))
      const rows = pages[1].rows
      const refs = rows.flatMap(row => row.items).filter(item => item.image)
      const { x, y, width, height } = rows.find(row => row.shape?.type === 'triangle').shape
      return {
        count: images.length,
        indices: refs.map(item => images.indexOf(item.image)),
        group: [x, y, width, height],
      }
    },
    [...data],
  )
  assert.deepEqual(metadata, { count: 2, indices: [0, 0, 1], group: [240, 300, 100, 100] })
  const canvas = page.locator('#paper')
  const blue = [45, 87, 183]
  const teal = [8, 127, 121]
  const white = [255, 255, 255]
  assert.equal(await page.textContent('#total'), '3')
  assert.equal(await page.textContent('#pageText'), '')
  assert.doesNotMatch(await page.textContent('#help'), /没有可预览|损坏/)
  assert.deepEqual(
    await pixels(canvas, [
      [40, 60],
      [100, 100],
      [857, 450],
    ]),
    [white, blue, blue],
  )
  await page.waitForFunction(
    () =>
      document.querySelector('#thumbs canvas').getContext('2d').getImageData(35, 33, 1, 1)
        .data[0] === 45,
  )
  await page.click('#find')
  for (const value of ['隐藏的大纲', '演讲备注', '过期副本']) {
    await page.fill('#query', value)
    assert.equal(await page.textContent('#matchCount'), '0 / 0')
  }
  await page.fill('#query', '沿河记录')
  assert.equal(await page.textContent('#matchCount'), '1 / 1')
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.textContent('#pageText'), '沿河记录')
  const layers = async () => {
    const points = [
      [45, 40],
      [100, 95],
      [195, 115],
      [153, 74],
      [536, 64],
      [290, 365],
      [247, 309],
    ]
    assert.deepEqual(await pixels(canvas, points), [
      teal,
      blue,
      [216, 124, 54],
      blue,
      blue,
      [18, 60, 91],
      white,
    ])
    const [[r, g, b]] = await pixels(canvas, [[740, 65]])
    assert.ok(r > 250 && g < 5 && b < 5, '内联 JPEG')
  }
  await layers()
  await page.click('#zoomIn')
  await layers()
  await page.keyboard.press('Escape')
  await page.click('#next')
  assert.match(await page.textContent('#pageText'), /^沿河慢行指南/)
  for (const damage of ['truncated', 'missing', 'index']) {
    await open(damage + '.ppt', damage)
    assert.match(await page.textContent('#help'), /图片缺失、损坏/)
    await page.click('#next')
    assert.deepEqual(
      await pixels(canvas, [
        [100, 95],
        [195, 115],
      ]),
      [teal, [216, 124, 54]],
    )
    assert.equal(await page.textContent('#pageText'), '沿河记录')
  }
}
