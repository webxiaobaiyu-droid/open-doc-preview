import assert from 'node:assert/strict'
import { pptSample } from '../../../fixtures/powerpoint/ppt.mjs'
import { openCfb } from '../../../dist/web/cfb.js'
import { makeCfb } from '../../helpers/cfb.mjs'
import { mime } from '../../helpers/server.mjs'

export function words(...values) {
  const bytes = Buffer.alloc(4 * values.length)
  values.forEach((value, i) => bytes.writeUInt32LE(value, i * 4))
  return bytes
}

export function record(type, ...parts) {
  const payload = Buffer.concat(parts)
  return Buffer.concat([words((type << 16) >>> 0, payload.length), payload])
}

export function container(type, ...parts) {
  const bytes = record(type, ...parts)
  bytes[0] = 15
  return bytes
}

// 在真实 LibreOffice 文档后追加一次增量保存。物理第 3 页现在显示在最前，
// 中间插入的幻灯片通过大纲索引引用文本，末页仍从上一版的对象目录解析。
function edited(options = {}) {
  const ole = openCfb(pptSample())
  const source = ole.get('PowerPoint Document')
  const user = Buffer.from(ole.get('Current User'))
  const prior = user.readUInt32LE(16)
  const previousTable = Buffer.from(source).readUInt32LE(prior + 20)
  const firstSlide = 4
  assert.equal(Buffer.from(source).readUInt32LE(previousTable + 8), 0x900001)
  const persist = id => record(1011, words(id, 4, 0, 256 + id, 0))
  const current = container(
    1000,
    record(1001, words(5760, 4320), Buffer.alloc(32)),
    container(
      4080,
      persist(firstSlide + 2),
      persist(10),
      record(3999, words(0)),
      record(4008, Buffer.from('River Walk')),
      record(3999, words(1)),
      record(4000, Buffer.from(options.text ?? '新路线', 'utf16le')),
      persist(firstSlide),
      ...Array(options.extra || 0).fill(persist(11)),
    ),
  )
  const shape = index => {
    const anchor = index ? words(1200, 360, 5400, 2400) : words(300, 360, 5400, 1000)
    return container(0xf004, record(0xf010, anchor), record(0xf00d, record(3998, words(index))))
  }
  const slide = container(
    1006,
    record(1007, Buffer.alloc(24)),
    container(1036, container(0xf002, container(0xf003, shape(0), shape(options.index ?? 1)))),
  )
  const table = record(
    6002,
    words(0x100001, source.length, 0x10000a, source.length + current.length),
  )
  const directory = source.length + current.length + slide.length
  const offset = directory + table.length
  const edit = record(
    4085,
    words(256, 0x03000000, options.loop ? offset : prior, directory, 1, 11, 1),
  )
  user.writeUInt32LE(offset, 16)
  if (options.encrypted) {
    user.writeUInt32LE(0xf3d1c4df, 12)
  }
  if (options.truncated) {
    slide.writeUInt32LE(0xffffffff, 4)
  }
  return makeCfb({
    'Current User': user,
    'PowerPoint Document': Buffer.concat([source, current, slide, table, edit]),
  })
}

export async function checkPpt(page) {
  await page.click('#legacy summary')
  await page.click('#pptDemo')
  await page.locator('#filename').filter({ hasText: '沿河慢行指南.ppt' }).waitFor()
  assert.equal(await page.textContent('#engine'), 'PPT')
  assert.match(await page.textContent('#help'), /简化.*动画未还原/)
  assert.equal(await page.textContent('#total'), '3')
  const text = () => page.textContent('#pageText')
  const first = await text()
  assert.equal(
    first,
    '沿河慢行指南\n清晨 07:30，从老码头出发。\n沿东岸向北走，在第一座石桥上看晨光落进河面。',
  )
  const paper = page.locator('#paper')
  const thumbs = page.locator('#thumbs canvas')
  assert.equal(await thumbs.count(), 3)
  const ink = canvas =>
    canvas.evaluate(c => {
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      return data.some((r, i) => i % 4 === 0 && r < 180 && data[i + 3] === 255)
    })
  assert.ok(await ink(paper))
  await page.waitForFunction(
    () =>
      document.querySelector('#thumbs canvas').getContext('2d').getImageData(0, 0, 1, 1).data[3] ===
      255,
  )
  assert.ok(await ink(thumbs.first()))
  const before = await paper.boundingBox()
  assert.ok(Math.abs(before.width / before.height - 16 / 9) < 0.01)
  await page.click('#zoomIn')
  assert.ok((await paper.boundingBox()).width > before.width)
  await page.click('#next')
  assert.equal(await text(), '午后的渡口\n乘渡船到对岸，在树荫下稍作停留。\nRiver Ferry')
  await page.click('#find')
  await page.fill('#query', '演讲备注')
  assert.equal(await page.textContent('#matchCount'), '0 / 0')
  await page.fill('#query', 'South Gate')
  assert.equal(await page.inputValue('#page'), '3')
  assert.equal(await text(), '回程与日落\n沿西岸步行 2.5 公里，从南门返回。\nSouth Gate')
  await page.keyboard.press('Escape')
  await thumbs.first().click()
  assert.equal(await text(), first)
  const upload = (name, buffer) =>
    page.locator('#file').setInputFiles({ name, buffer, mimeType: mime['.ppt'] })
  await upload('新版.PPT', edited())
  await page.locator('#filename').filter({ hasText: '新版.PPT' }).waitFor()
  assert.match(await text(), /^回程与日落/)
  await page.click('#next')
  assert.equal(await text(), 'River Walk\n新路线')
  await page.click('#next')
  assert.equal(await text(), first)
  for (const [options, reason] of [
    [{ encrypted: true }, /加密/],
    [{ truncated: true }, /损坏/],
    [{ loop: true }, /损坏/],
    [{ index: 2 }, /损坏/],
    [{ extra: 298 }, /300 页/],
  ]) {
    await upload('异常.ppt', edited(options))
    await page.locator('#error').waitFor()
    assert.match(await page.textContent('#error'), reason)
    assert.equal(await text(), first)
    assert.equal(await page.inputValue('#page'), '3')
    await page.keyboard.press('Escape')
  }
  await upload('密集.ppt', edited({ text: '沿河步行\r'.repeat(9) + '第10处' }))
  await page.locator('#filename').filter({ hasText: '密集.ppt' }).waitFor()
  await page.click('#find')
  await page.fill('#query', '第10处')
  assert.equal(await page.inputValue('#page'), '2')
  assert.ok(
    await paper.evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some(
        (r, i) => i % 4 === 0 && r === 255 && pixels[i + 1] === 189 && pixels[i + 2] === 82,
      )
    }),
    '缩小文字后，最后一行的查找高亮应留在文本框内',
  )
  await page.keyboard.press('Escape')
  await upload('恢复.ppt', pptSample())
  await page.locator('#filename').filter({ hasText: '恢复.ppt' }).waitFor()
  assert.equal(await page.inputValue('#page'), '1')
  assert.equal(await text(), first)
}
