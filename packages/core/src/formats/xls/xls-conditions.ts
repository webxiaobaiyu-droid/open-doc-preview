import { cellPosition } from '../../model/sheet.js'
import type { Book } from './xls.js'
import type { Cells, Entry, Cell, CellStyle } from '../../model/sheet.js'
import { u16, u32, shortString } from './xls-binary.js'
import { cellComparison } from '../xlsx/xlsx-conditions.js'

const skipped = '部分 XLS 条件格式暂未显示，仅支持与常量比较的单元格规则'
const operators = [
  '',
  'between',
  'notBetween',
  'equal',
  'notEqual',
  'greaterThan',
  'lessThan',
  'greaterThanOrEqual',
  'lessThanOrEqual',
]

// CF 中的操作数按 BIFF 标记编码。仅接受单个常量，绝不执行表达式或跟随引用。
function literal(data: DataView, at: number, size: number) {
  const type = data.getUint8(at)
  if (type === 0x1e && size === 3) {
    return u16(data, at + 1)
  }
  if (type === 0x1f && size === 9) {
    const value = data.getFloat64(at + 1, true)
    return Number.isFinite(value) ? value : undefined
  }
  if (type === 0x17 && size === 3 + data.getUint8(at + 1) * (1 + (data.getUint8(at + 2) & 1))) {
    return shortString(data, at + 1).toLowerCase()
  }
}

function readRule(data: DataView, book: Book) {
  const op = data.getUint8(1)
  const n = u16(data, 2)
  const m = u16(data, 4)
  const end = data.byteLength - n - m
  const interval = op === 1 || op === 2
  if (data.getUint8(0) !== 1 || !operators[op] || !n || interval !== !!m || end < 12) {
    return
  }
  const a = literal(data, end, n)
  const b = m ? literal(data, end + n, m) : undefined
  // BIFF 的区间比较允许两个端点按降序排列。
  const test =
    interval && a !== undefined && b !== undefined && a > b
      ? cellComparison(operators[op], b, a)
      : cellComparison(operators[op], a, b)
  if (!test) {
    return
  }
  const flags = u32(data, 6)
  const style: CellStyle = {}
  let at = 12
  if (flags & (1 << 25)) {
    at += u16(data, 10) & 1 ? u16(data, at) : 2
  }
  // DXFFntD 中有独立的忽略标记，未指定的属性沿用 XF 样式。
  if (flags & (1 << 26)) {
    const color = book.colors[u32(data, at + 80)]
    if (color) {
      style.color = '#' + color
    }
    if (!(u32(data, at + 88) & 2)) {
      style.italic = !!(u32(data, at + 68) & 2)
    }
    if (!u32(data, at + 100) && u16(data, at + 72) !== 0xffff) {
      style.bold = u16(data, at + 72) >= 600
    }
    at += 118
  }
  if (flags & (1 << 27)) {
    at += 8
  }
  if (flags & (1 << 28)) {
    at += 8
  }
  if (flags & (1 << 29)) {
    const pattern = u16(data, at) >>> 10
    const colors = u16(data, at + 2)
    const fg = !(flags & (1 << 17)) && book.colors[colors & 127]
    const bg = !(flags & (1 << 18)) && book.colors[(colors >> 7) & 127]
    if (pattern <= 1 && (fg || bg)) {
      // CF 实心底纹使用背景色，缺少该色时再采用前景色。
      style.fill = '#' + (bg || fg)
    } else {
      book.warnings.add(skipped)
    }
    at += 4
  }
  if (flags & (1 << 30)) {
    at += 2
  }
  // 其他差异样式（数字格式、对齐、边框、保护）仍沿用普通单元格样式。
  if (flags & 0x5a000000) {
    book.warnings.add(skipped)
  }
  if (at === end && Object.keys(style).length) {
    return { test, style }
  }
}

function ranges(data: DataView) {
  const n = u16(data, 12)
  if (!n || data.byteLength !== 14 + 8 * n) {
    return
  }
  const items = []
  for (let p = 14; p < data.byteLength; p += 8) {
    const r = u16(data, p)
    const r2 = u16(data, p + 2)
    const c = u16(data, p + 4)
    const c2 = u16(data, p + 6)
    if (r > r2 || c > c2 || c2 >= 256) {
      return
    }
    items.push({ r, r2, c, c2 })
  }
  return items
}

// 标准 BIFF8 CF 规则在单元格之后，按文件顺序首次命中优先。
export function conditionReader(book: Book, cells: Cells) {
  const matched = new Set<Cell>()
  let entries: Entry[] | undefined
  let targets: ReturnType<typeof ranges>
  let count = 0
  return (id: number, data: DataView) => {
    try {
      if (id === 0x01b0) {
        count = u16(data)
        targets = ranges(data)
        if (!targets || !count) {
          book.warnings.add(skipped)
        }
        return
      }
      if (id !== 0x01b1 || !targets || count-- <= 0) {
        book.warnings.add(skipped)
        return
      }
      const rule = readRule(data, book)
      if (!rule) {
        book.warnings.add(skipped)
        return
      }
      book.conditionBudget -= (cells.size + 1) * targets.length
      if (book.conditionBudget < 0) {
        book.warnings.add('条件格式过多，部分规则未显示')
        return
      }
      // 按已有单元格遍历，整列规则无需物化空白格。多个规则共享小写文本及位置。
      entries ??= Array.from(cells, ([key, cell]) => {
        return { ...cellPosition(key), cell, value: cell.number ?? cell.text.toLowerCase() }
      })
      for (const { r, c, cell, value } of entries) {
        if (matched.has(cell) || !cell.text) {
          continue
        }
        if (targets.some(t => r >= t.r && r <= t.r2 && c >= t.c && c <= t.c2) && rule.test(value)) {
          Object.assign(cell, rule.style)
          matched.add(cell)
        }
      }
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error
      }
      targets = undefined
      book.warnings.add(skipped)
    }
  }
}
