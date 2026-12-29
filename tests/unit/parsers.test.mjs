import assert from 'node:assert/strict'
import { test } from 'node:test'
import { empty, i16, properties, u16, u32 } from '../../dist/web/doc-binary.js'
import { readBookmarks } from '../../dist/web/doc-bookmarks.js'
import { styleReader } from '../../dist/web/doc-styles.js'
import { makeTable } from '../../dist/web/doc-tables.js'
import { pixels } from '../../dist/web/docx-xml.js'
import { PreviewError } from '../../dist/web/errors.js'
import { findCells, indexSheet, viewport } from '../../dist/web/grid-index.js'
import { rangeText } from '../../dist/web/grid-copy.js'
import { drawingAxis, finishSheet, sheetBudget } from '../../dist/web/sheet.js'
import { parseXls } from '../../dist/web/xls.js'
import { file, record, words } from '../helpers/xls-sample.mjs'

// 直接核对字节、模型和坐标。浏览器回归另测这些数据最终是否正确绘制。
test('DOC 只在传入切片内读取完整的小端整数', () => {
  const bytes = Uint8Array.of(8, 0xff, 0xfe, 3, 4, 9).subarray(1, 5)
  assert.equal(u16(bytes), 0xfeff)
  assert.equal(i16(bytes), -257)
  assert.equal(u32(bytes), 0x0403feff)
  for (const read of [() => u16(bytes, -1), () => u16(bytes, 3), () => u32(bytes, 1)]) {
    assert.throws(read, PreviewError)
  }
})

test('DOC 可选属性截断时保留前面的完整属性，缺省样式仍可用', () => {
  const bold = [0x35, 0x08, 1]
  for (const tail of [
    [8, 0xd6, 2],
    [0x15, 0xc6, 255],
    [0x15, 0xc6, 255, 1],
  ]) {
    const data = Uint8Array.of(...bold, ...tail)
    assert.deepEqual([...properties(data)], [[0x0835, Uint8Array.of(1)]])
    assert.equal(styleReader(empty, empty, empty).run({}, data).bold, true)
  }
  assert.equal(styleReader(empty, empty, empty).paragraph(empty).p.widowControl, true)
})

test('DOC 大纲级别可直接指定或取消，忽略损坏的级别和普通列表级别', () => {
  const styles = styleReader(empty, empty, empty)
  const level = (...bytes) => styles.paragraph(Uint8Array.of(...bytes)).p.outlineLevel
  assert.equal(level(0, 0, 0x40, 0x26, 8), 8)
  assert.equal(level(2, 0), 1)
  assert.equal(level(2, 0, 0x40, 0x26, 9), 9)
  assert.equal(level(0, 0, 0x40, 0x26, 255), undefined)
  assert.equal(level(0, 0, 0x0a, 0x26, 1), undefined)
})

test('DOC 书签名表不完整时保留已读取的定位点', () => {
  const names = words(0xffff, 2, 0, 1, 65)
  const starts = Buffer.alloc(20)
  starts.writeUInt32LE(1)
  const warnings = new Set()
  assert.deepEqual(
    readBookmarks(i => (i === 21 ? names : starts), 10, warnings),
    [{ cp: 1, name: 'A' }],
  )
  assert.match([...warnings].join(''), /书签/)
})

test('DOC 表格没有列宽定义时仍按单元格数等分列宽', () => {
  const warnings = new Set()
  const table = makeTable([{ cells: [[], []], props: empty }], empty, warnings)
  assert.equal(table.width, '100%')
  assert.equal(table.grid.length, 2)
  assert.ok(table.grid[0] > 0 && table.grid[0] === table.grid[1])
  assert.deepEqual(
    table.rows[0].cells.map(cell => cell.colSpan),
    [1, 1],
  )
  assert.match([...warnings].join(''), /等宽/)
})

test('DOCX 过渡版 twip 和严格版显式单位都换算为 CSS 像素', () => {
  for (const unit of ['1440', '1in', '72pt', '6pc', '6pi', '2.54cm', '25.4mm']) {
    assert.ok(Math.abs(pixels(unit) - 96) < 1e-8, unit)
  }
  assert.equal(pixels('-30'), -2)
  assert.equal(pixels('12pixels', 7), 7)
  assert.equal(pixels(undefined, 9), 9)
  assert.equal(pixels('999in'), 4096)
})

test('XLS 缺少公式字符串缓存时不得把后续记录错配给前一格', () => {
  const pending = record(6, words(0, 0, 0, 0, 0, 0, 0xffff), Buffer.alloc(8))
  const number = record(0x027e, words(1, 0, 0, (42 << 2) | 2, 0))
  const late = record(0x0207, words(1), Buffer.from([0, 65]))
  const book = parseXls(file([], [pending, number, late]))
  assert.ok(book.warnings.includes('部分公式没有缓存结果'))
  const cells = book.sheets[0].cells
  assert.equal(cells.has('0,0'), false)
  assert.equal(cells.get('1,0').number, 42)
  assert.equal(cells.get('1,0').text, '42')
  assert.ok(parseXls(file([], [pending])).warnings.includes('部分公式没有缓存结果'))
})

test('工作簿按表累计行列预算，补齐缺省宽高并保留隐藏列', () => {
  const book = sheetBudget(new Set())
  book.axisBudget = 6
  const source = { rows: 2, cols: 4, widths: [40, 0, 0], heights: [0], activeCell: { r: 9, c: 9 } }
  const sheet = finishSheet(source, 60, 24, book)
  assert.deepEqual(sheet.widths, [40, 0, 0, 60])
  assert.deepEqual(sheet.heights, [0, 24])
  assert.deepEqual(sheet.activeCell, { r: 1, c: 3 })
  assert.equal(book.axisBudget, 0)
  assert.throws(() => finishSheet(source, 60, 24, book), /累计行列数/)
  assert.ok(sheetBudget(new Set()).axisBudget > 0)
})

test('锚点、冻结窗格和查找共用隐藏列的零宽边界', () => {
  const widths = [40, 0, 0, 60, 70]
  const drawings = drawingAxis(widths, 50)
  assert.equal(drawings.at(3), 40)
  assert.equal(drawings.cover(171, 6), 6)
  assert.equal(drawings.at(6), 220)
  const sheet = {
    name: '示例',
    rows: 1,
    cols: 5,
    widths,
    heights: [20],
    merges: [],
    cells: new Map([
      ['0,1', { text: '值' }],
      ['0,3', { text: '值' }],
    ]),
  }
  const { columns } = indexSheet(sheet)
  const pane = viewport(columns, 28, 228, 2, 10, 1)
  assert.equal(pane.frozen, 40)
  assert.equal(pane.hit(107), 0)
  assert.equal(pane.hit(108), 3)
  assert.deepEqual(
    pane.bands.map(band => band.indices),
    [[0], [3, 4]],
  )
  assert.deepEqual(
    findCells([sheet], '值').map(hit => hit.address),
    ['D1'],
  )
})

test('区域复制按可见行列排列，排除隐藏值和合并格覆盖内容，保护公式形态的文本', () => {
  const sheet = {
    widths: [60, 0, 60, 60],
    heights: [20, 0, 20],
    rows: 3,
    cols: 4,
    merges: [{ r: 0, c: 0, r2: 0, c2: 2 }],
    cells: new Map([
      ['0,0', { text: '标题' }],
      ['0,2', { text: '遮住' }],
      ['0,3', { text: 'a"b\nc' }],
      ['1,0', { text: '隐藏行' }],
      ['2,1', { text: '隐藏列' }],
      ['2,0', { text: '=1+1' }],
      ['2,2', { text: '-12.5' }],
      ['2,3', { text: '隐藏数值', bar: { hideValue: true } }],
    ]),
  }
  const index = indexSheet(sheet)
  assert.equal(rangeText(index, { r: 0, c: 0, r2: 2, c2: 3 }), '标题\t\t"a""b\nc"\n\'=1+1\t-12.5\t')
  assert.throws(() => rangeText(index, { r: 0, c: 0, r2: 100, c2: 99 }), /10000/)
  sheet.cells.get('0,3').text = '字'.repeat(1000001)
  assert.throws(() => rangeText(index, { r: 0, c: 3, r2: 0, c2: 3 }), /100 万/)
})
