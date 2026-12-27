import assert from 'node:assert/strict'
import { xlsSample } from '../examples/xls.mjs'
import { openCfb } from '../web/cfb.js'
import { parseXls } from '../web/xls.js'
import { makeCfb } from './cfb.mjs'

const names = ['客流记录', '点位说明']

// 使用 Calc 实际导出的 BIFF8 工作簿，避免仅用读取器配套的合成记录自证。
function checkSample() {
  const { sheets, active, images, warnings } = parseXls(xlsSample())
  assert.deepEqual(
    sheets.map(sheet => sheet.name),
    names,
  )
  assert.equal(active, 0)
  assert.deepEqual(images, [])
  assert.deepEqual(warnings, ['公式显示上次保存的结果'])
  const [main, notes] = sheets
  assert.deepEqual([main.rows, main.cols], [11, 5])
  assert.deepEqual(main.widths, [165, 165, 165, 165, 165])
  assert.deepEqual(main.heights.slice(0, 3).map(Math.round), [51, 35, 31])
  assert.deepEqual(main.merges, [
    { r: 0, c: 0, r2: 0, c2: 4 },
    { r: 10, c: 0, r2: 10, c2: 1 },
  ])
  const heading = main.cells.get('0,0')
  assert.equal(heading.text, '滨河步道 · 每日客流')
  assert.equal(heading.fill, '#164461')
  assert.equal(heading.color, '#FFFFFF')
  assert.equal(heading.bold, true)
  assert.equal(heading.align, 'center')
  const row = index => main.widths.map((_, c) => main.cells.get(index + ',' + c).text)
  assert.deepEqual(row(2), ['2026-05-01', '白鹭桥', '462', '781', '1,243'])
  assert.deepEqual(row(9), ['2026-05-02', '柳湾码头', '412', '537', '949'])
  assert.deepEqual(row(10), ['两日合计', '', '3,265', '5,217', '8,482'])
  assert.equal(notes.cells.get('2,2').text, '南侧桥头的步行入口')
  assert.equal(notes.merges.length, 12)
}

export function words(...values) {
  const out = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => out.writeUInt16LE(value, i * 2))
  return out
}

export function record(id, ...parts) {
  const data = Buffer.concat(parts)
  return Buffer.concat([words(id, data.length), data])
}

const bof = type => record(0x0809, words(0x0600, type), Buffer.alloc(12))
const eof = record(0x000a)
const label = (r, c, i) => record(0x00fd, words(r, c, 0, i, 0))

// 合成难以通过常规界面构造的续接记录和异常边界，仍走完整的 CFB、BIFF 入口。
export function file(globals, cells = []) {
  const tab = record(0x0085, Buffer.alloc(6), Buffer.from([1, 0, 65]))
  const head = Buffer.concat([bof(5), ...globals, tab, eof])
  head.writeUInt32LE(head.length, head.length - tab.length)
  return makeCfb({ Book: Buffer.concat([head, bof(16), ...cells, eof]) })
}

function checkRecords() {
  const sst = record(0x00fc, words(2, 0, 2, 0, 4), Buffer.from([8, 1, 0, 65, 66]))
  const continued = record(0x003c, Buffer.from([1]), Buffer.from('中文', 'utf16le'), words(0))
  const last = record(0x003c, words(0, 2), Buffer.from([0, 67, 233]))
  const formula = (r, kind, code) =>
    record(6, words(r, 0, 0, kind, code, 0, 0xffff), Buffer.alloc(8))
  const xf = format => record(0x00e0, words(0, format), Buffer.alloc(16))
  const sample = file(
    [sst, continued, last, record(0x0022, words(1)), xf(0), xf(14)],
    [
      label(0, 0, 0),
      label(1, 0, 1),
      formula(2, 1, 1),
      formula(3, 2, 7),
      formula(4, 0, 0),
      record(0x04bc, Buffer.alloc(10)),
      record(0x0207, words(2), Buffer.from([1]), Buffer.from('缓存', 'utf16le')),
      record(0x027e, words(5, 0, 0, ((-1234 << 2) | 3) & 0xffff, 0xffff)),
      record(0x027e, words(6, 0, 0, 0, 0x4004)),
      record(0x0203, words(7, 0, 1), Buffer.alloc(8)),
      record(0x0205, words(8, 0, 0, 0)),
      record(0x0204, words(9, 0, 0, 2), Buffer.from([1]), Buffer.from('行内', 'utf16le')),
      bof(0x20),
      label(0, 0, 1),
      eof,
      record(0x023e, words(8), Buffer.alloc(16)),
      record(0x0041, words(0, 2, 2, 0, 2)),
      record(0x001d, Buffer.from([2]), words(5, 0), Buffer.alloc(10)),
    ],
  )
  const sheet = parseXls(sample).sheets[0]
  assert.deepEqual(
    [...sheet.cells.values()].map(cell => cell.text),
    ['AB中文', 'Cé', 'TRUE', '#DIV/0!', '缓存', '-12.34', '2.5', '1/1/04', 'FALSE', '行内'],
  )
  assert.equal(sheet.showGridLines, false)
  assert.equal(sheet.freezeRows, 2)
  assert.deepEqual(sheet.activeCell, { r: 5, c: 0 })

  // 隐藏表占据原来的第二个标签。交换可见标签的物理顺序后，活动页仍按标签索引定位。
  const stream = Buffer.from(openCfb(xlsSample()).get('Workbook'))
  const tabs = []
  for (let pos = 0; stream.readUInt16LE(pos) !== 10; pos += 4 + stream.readUInt16LE(pos + 2)) {
    const id = stream.readUInt16LE(pos)
    if (id === 0x0085) {
      tabs.push(pos + 4)
    }
    if (id === 0x003d) {
      stream.writeUInt16LE(2, pos + 14)
    }
  }
  const reordered = parseXls(makeCfb({ Workbook: stream }))
  assert.equal(reordered.active, 1)
  const first = Buffer.from(stream.subarray(tabs[0], tabs[0] + 16))
  stream.copy(stream, tabs[0], tabs[2], tabs[2] + 16)
  first.copy(stream, tabs[2])
  const book = parseXls(makeCfb({ Workbook: stream }))
  assert.deepEqual(
    book.sheets.map(s => s.name),
    ['点位说明', '客流记录'],
  )
  assert.equal(book.sheets[book.active].cells.get('10,4').text, '8,482')
  stream.writeUInt32LE(stream.readUInt32LE(tabs[0]), tabs[2])
  assert.throws(() => parseXls(makeCfb({ Workbook: stream })), /损坏/)
}

const encrypted = file([record(0x002f, Buffer.alloc(6))])

function checkLimits() {
  const max = 16 * 1024 * 1024
  const data = Buffer.alloc(max + 1)
  data.set(xlsSample())
  assert.equal(parseXls(data.subarray(0, max)).sheets.length, 2)
  assert.throws(() => parseXls(data), /XLS.*16 MB/)
  assert.throws(() => parseXls(encrypted), /加密/)
  assert.throws(() => parseXls(makeCfb({ WordDocument: Buffer.alloc(64) })), /XLS/)
  assert.throws(() => parseXls(file([record(0x00fc, words(0, 3, 0, 3))])), /共享字符串过多/)
  assert.throws(
    () => parseXls(file([record(0x00fc, words(1, 0, 1, 0, 9), Buffer.from([1]))])),
    /损坏/,
  )
  assert.throws(() => parseXls(file([], [label(0, 0, 1)])), /损坏/)
  assert.throws(() => parseXls(file([], [record(0x0203, words(0, 0, 0))])), /损坏/)
  assert.throws(
    () => parseXls(file([], [record(0x00e5, words(1, 0, 65535, 0, 255))])),
    /合并区域过大/,
  )
  const fullRow = record(0x00be, words(0, 0), Buffer.alloc(512), words(255))
  assert.throws(() => parseXls(file([], Array(587).fill(fullRow))), /15 万个单元格/)
}

async function checkGrid(page) {
  await page.click('#legacy summary')
  await page.click('#xlsDemo')
  const canvas = page.locator('#grid canvas')
  await canvas.waitFor({ state: 'visible' })
  const tabs = page.locator('#sheetTabs button')
  assert.deepEqual(await tabs.allTextContents(), names)
  assert.equal(await page.textContent('#engine'), 'XLS')
  assert.match(await page.textContent('#help'), /公式显示上次保存的结果/)
  const selection = () => canvas.getAttribute('aria-label')
  assert.equal(await selection(), '客流记录 A1 滨河步道 · 每日客流')
  // 在实际画布内检查标题底色和文字，点击合并区的末列也应选中 A1。
  const header = await canvas.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const pixels = el.getContext('2d').getImageData(40, 25, 800, 40).data
    let navy = 0
    let white = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 22 && pixels[i + 1] === 68 && pixels[i + 2] === 97) {
        navy++
      }
      if (pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 255) {
        white++
      }
    }
    return { navy, white }
  })
  assert.ok(header.navy > 25000 && header.white > 50)
  await canvas.click({ position: { x: 720, y: 40 } })
  assert.equal(await selection(), '客流记录 A1 滨河步道 · 每日客流')
  await canvas.click({ position: { x: 720, y: 370 } })
  assert.equal(await selection(), '客流记录 E11 8,482')
  await page.click('#zoomIn')
  await tabs.last().click()
  assert.equal(await selection(), '点位说明 A1 滨河步道 · 观察点位')
  await canvas.click({ position: { x: 720, y: 120 } })
  assert.equal(await selection(), '点位说明 C3 南侧桥头的步行入口')
  await tabs.first().click()
  assert.equal(await selection(), '客流记录 E11 8,482')
  assert.equal(await page.textContent('#zoom'), '110%')

  const upload = buffer =>
    page.setInputFiles('#file', { name: '本地.XLS', mimeType: 'application/vnd.ms-excel', buffer })
  await upload(encrypted)
  await page.locator('#error').waitFor({ state: 'visible' })
  assert.match(await page.textContent('#error'), /加密/)
  assert.equal(await selection(), '客流记录 E11 8,482')
  await upload(xlsSample())
  await page.locator('#filename').filter({ hasText: '本地.XLS' }).waitFor()
  assert.equal(await page.isHidden('#error'), true)
  assert.equal(await selection(), '客流记录 A1 滨河步道 · 每日客流')
}

export async function checkXls(page) {
  checkSample()
  checkRecords()
  checkLimits()
  await checkGrid(page)
}
