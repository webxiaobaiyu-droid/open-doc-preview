import { PreviewError } from './errors.js'
import type { Book } from './xls.js'
import type { Cell, Cells } from './sheet.js'
import { requireValid, u16, u32 } from './xls-binary.js'
import { readString, type Next } from './xls-records.js'
import { formatNumber } from './xlsx-format.js'

// RK 位 1 区分有符号整数和双精度数的高 30 位，位 0 表示结果再除以 100。
const packed = new DataView(new ArrayBuffer(8))

function rk(bits: number) {
  packed.setUint32(4, bits & ~3, true)
  const number = bits & 2 ? bits >> 2 : packed.getFloat64(0, true)
  return bits & 1 ? number / 100 : number
}

const errors: Record<number, string> = {
  0: '#NULL!',
  7: '#DIV/0!',
  15: '#VALUE!',
  23: '#REF!',
  29: '#NAME?',
  36: '#NUM!',
  42: '#N/A',
  43: '#GETTING_DATA',
}

function boolError(code: number, error: number | boolean) {
  return error ? errors[code] || '#ERROR!' : code ? 'TRUE' : 'FALSE'
}

const cellRecords = new Set([
  0x00fd, 0x0204, 0x00d6, 0x0203, 0x027e, 0x0205, 0x0201, 0x00bd, 0x00be, 0x0006,
])

// 字符串公式的缓存结果在随后的 String 中。每张工作表独立持有待填单元格，
// 中间只允许共享公式、数组、数据表及其续接记录，遇到其他记录就放弃这次配对。
export function cellReader(book: Book, cells: Cells, extend: (r: number, c: number) => void) {
  let pending: { r: number; c: number; xf: number } | undefined

  function put(
    r: number,
    c: number,
    xf: number,
    value: string | number | undefined,
    align = 'left',
  ) {
    extend(r, c)
    if (--book.cellsLeft < 0) {
      throw new PreviewError('工作簿超过 15 万个单元格')
    }
    const style = book.styles[xf] || book.styles[0]
    let text = value
    if (typeof value === 'number') {
      requireValid(Number.isFinite(value))
      // 文件可省略 XF。缺少样式时保留原始数值，不能套用其他单元格的格式。
      text = style
        ? formatNumber(String(value), style.format, book.formats, book.date1904)
        : String(value)
      align = 'right'
    }
    requireValid(typeof text === 'string')
    book.characters -= text.length
    if (book.characters < 0) {
      throw new PreviewError('工作簿文字内容过多')
    }
    const cell: Cell = { ...style?.cell, text, align: style?.cell.align || align }
    if (typeof value === 'number') {
      cell.number = value
    }
    cells.set(r + ',' + c, cell)
  }

  function finish() {
    if (pending) {
      book.warnings.add('部分公式没有缓存结果')
      pending = undefined
    }
  }

  function read(id: number, data: DataView, next: Next) {
    if (pending && id === 0x0207) {
      put(pending.r, pending.c, pending.xf, readString(data, next, 0))
      pending = undefined
      return
    }
    if (pending && ![0x04bc, 0x0221, 0x0236, 0x003c].includes(id)) {
      finish()
    }
    if (!cellRecords.has(id)) {
      return
    }
    const r = u16(data)
    const c = u16(data, 2)
    const xf = u16(data, 4)
    switch (id) {
      case 0x00fd: // LabelSst
        put(r, c, xf, book.strings?.[u32(data, 6)])
        break
      case 0x0204: // Label
      case 0x00d6: // RString
        put(r, c, xf, readString(data, next, 6))
        break
      case 0x0203: // Number
        put(r, c, xf, data.getFloat64(6, true))
        break
      case 0x027e: // RK
        put(r, c, xf, rk(u32(data, 6)))
        break
      case 0x0205: // BoolErr
        put(r, c, xf, boolError(data.getUint8(6), data.getUint8(7)), 'center')
        break
      case 0x0201: // Blank
        put(r, c, xf, '')
        break
      case 0x00bd: // MulRk
      case 0x00be: {
        // MulBlank
        const last = u16(data, data.byteLength - 2)
        const step = id === 0x00bd ? 6 : 2
        requireValid(last >= c && last < 256 && data.byteLength === 6 + (last - c + 1) * step)
        for (let col = c; col <= last; col++) {
          const at = 4 + (col - c) * step
          put(r, col, u16(data, at), step === 6 ? rk(u32(data, at + 2)) : '')
        }
        break
      }
      case 0x0006: {
        // Formula，只读取缓存值，不执行公式。
        requireValid(data.byteLength >= 22)
        book.warnings.add('公式显示上次保存的结果')
        if (u16(data, 12) !== 0xffff) {
          put(r, c, xf, data.getFloat64(6, true))
          break
        }
        const kind = data.getUint8(6)
        requireValid(kind <= 3)
        if (kind === 0) {
          pending = { r, c, xf }
        } else if (kind === 3) {
          put(r, c, xf, '')
        } else {
          put(r, c, xf, boolError(data.getUint8(8), kind === 2), 'center')
        }
        break
      }
    }
  }

  return { read, finish }
}
