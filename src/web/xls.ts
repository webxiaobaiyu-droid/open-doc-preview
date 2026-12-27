import type { Picture, Workbook, Borders } from './model.js'
import type { Cell, SheetBudget } from './sheet.js'
import { u16, u32, requireValid, characters, shortString } from './xls-binary.js'
import { conditionReader } from './xls-conditions.js'
import { drawingReader, pictureReader } from './xls-drawings.js'
import { openCfb } from './cfb.js'
import { checkFileSize } from './file-limits.js'
import { formatNumber, palette } from './xlsx-format.js'
import { clamp } from './xlsx-xml.js'

type Next = () => { id: number; data: DataView }

type Visit = (id: number, data: DataView, next: Next) => void

type Nested = (id: number, data: DataView) => void

interface Font {
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: number
}

export interface Tab {
  index: number
  name: string
  type: number
  hidden: boolean
  offset: number
  end: number
}

export interface Book extends SheetBudget {
  active?: number
  strings?: string[]
  date1904: boolean
  artBudget: number
  objectBudget: number
  pointBudget: number
  localRefs: number[]
  pictures: (Picture | undefined)[]
  images: Set<Picture>
  colors: string[]
  formats: Map<number, string>
  styles: ReturnType<typeof readStyles>
}

// Excel 97–2003 的 Workbook 流使用 BIFF8。记录只在所属的全局区或工作表内读取，
// 不以字节扫描代替记录边界，不运行宏、计算公式或访问外部链接。
function readStream(
  stream: DataView,
  offset: number,
  end: number,
  type: number,
  visit: Visit,
  nested?: Nested,
) {
  function next() {
    requireValid(offset + 4 <= end)
    const id = u16(stream, offset)
    const size = u16(stream, offset + 2)
    offset += 4
    requireValid(size <= 8224 && offset + size <= end)
    const data = new DataView(stream.buffer, stream.byteOffset + offset, size)
    offset += size
    if (id === 0x002f) {
      throw Error('不支持加密的 XLS 工作簿')
    }
    return { id, data }
  }

  const first = next()
  if (first.id !== 0x0809 || u16(first.data) !== 0x0600) {
    throw Error('仅支持 Excel 97–2003 的 BIFF8 工作簿')
  }
  requireValid(u16(first.data, 2) === type)
  // 工作表中可嵌入独立的图表子流。它也含 BOF/EOF，不能结束外层工作表。
  let depth = 1
  while (depth) {
    const { id, data } = next()
    if (id === 0x0809) {
      depth++
      if (depth === 2) {
        nested?.(id, data)
      }
    } else if (id === 0x000a) {
      if (depth === 2) {
        nested?.(id, data)
      }
      depth--
    } else if (depth === 1) {
      visit(id, data, next)
    } else if (depth === 2) {
      nested?.(id, data)
    }
  }
  return offset
}

// SST、Label 和公式的 String 可跨 Continue 记录。仅在字符中间续接时存在新的
// 宽窄标志。富文本样式和拼音扩展按字节跳过，不能把它们当成下一条字符串。
function strings(data: DataView, next: Next, offset: number, count: number) {
  function more() {
    const part = next()
    requireValid(part.id === 0x003c && part.data.byteLength > 0)
    data = part.data
    offset = 0
  }

  const values = []
  let budget = 8000000
  for (let i = 0; i < count; i++) {
    if (offset === data.byteLength) {
      more()
    }
    let length = u16(data, offset)
    const flags = data.getUint8(offset + 2)
    offset += 3
    budget -= length
    requireValid(length <= 32767 && budget >= 0)
    let skip = 0
    if (flags & 8) {
      skip = 4 * u16(data, offset)
      offset += 2
    }
    if (flags & 4) {
      skip += u32(data, offset)
      offset += 4
    }
    let wide = flags & 1
    let value = ''
    while (length > 0) {
      if (offset === data.byteLength) {
        more()
        wide = data.getUint8(offset++) & 1
      }
      const take = Math.min(length, (data.byteLength - offset) >> wide)
      requireValid(take > 0)
      value += characters(data, offset, take, wide)
      length -= take
      offset += take << wide
    }
    while (skip > 0) {
      if (offset === data.byteLength) {
        more()
      }
      const take = Math.min(skip, data.byteLength - offset)
      offset += take
      skip -= take
    }
    values.push(value)
  }
  return values
}

function readStyles(book: Book, fonts: (Font | undefined)[], records: DataView[]) {
  const color = (id: number | undefined) => '#' + (book.colors[id ?? -1] || '000000')
  return records.map(data => {
    const font = fonts[u16(data)] || fonts[0]
    const align = data.getUint8(6)
    const borders: Borders = {}
    const lines = u16(data, 10)
    for (const [i, side] of (['left', 'right', 'top', 'bottom'] as const).entries()) {
      const line = (lines >> (i * 4)) & 15
      if (line) {
        const index = (u16(data, i < 2 ? 12 : 14) >> ((i % 2) * 7)) & 127
        const width = [5, 6].includes(line) ? 3 : [2, 8, 10, 12].includes(line) ? 2 : 1
        borders[side] = { width, color: color(index) }
      }
    }
    return {
      format: u16(data, 2),
      cell: {
        ...font,
        color: color(font?.color),
        fill: u32(data, 14) >>> 26 === 1 ? color(u16(data, 18) & 127) : undefined,
        align: [undefined, 'left', 'center', 'right'][align & 7],
        vertical: ['top', 'center'][(align >> 4) & 7] || 'bottom',
        wrap: !!(align & 8),
        borders,
      },
    }
  })
}

function readGlobals(stream: DataView, book: Book) {
  const pictures = pictureReader(book)
  const tabs: Tab[] = []
  const fonts: (Font | undefined)[] = []
  const records: DataView[] = []
  const end = readStream(stream, 0, stream.byteLength, 0x0005, (id, data, next) => {
    pictures.read(id, data)
    switch (id) {
      case 0x0085: // BoundSheet8，标签顺序与流中的物理顺序可能不同。
        requireValid(tabs.length < 65535)
        tabs.push({
          index: tabs.length,
          end: stream.byteLength,
          offset: u32(data),
          hidden: !!(data.getUint8(4) & 3),
          type: data.getUint8(5),
          name: shortString(data, 6),
        })
        break
      case 0x003d: // Window1
        book.active ??= u16(data, 10)
        break
      case 0x0022:
        book.date1904 = !!u16(data)
        break
      case 0x00fc: {
        // SST
        const count = u32(data, 4)
        if (count > 150000) {
          throw Error('工作簿共享字符串过多')
        }
        requireValid(!book.strings && count <= u32(data))
        book.strings = strings(data, next, 8, count)
        break
      }
      case 0x041e: {
        // Format
        const format = strings(data, next, 2, 1)[0]
        if (format.length <= 256) {
          book.formats.set(u16(data), format)
        }
        break
      }
      case 0x0031: // Font，编号 4 为保留项。
        requireValid(fonts.length < 1024)
        if (fonts.length === 4) {
          fonts.push(undefined)
        }
        fonts.push({
          font: shortString(data, 14).slice(0, 100),
          size: clamp(u16(data) / 15, 1, 160),
          color: u16(data, 4),
          bold: u16(data, 6) >= 600,
          italic: !!(u16(data, 2) & 2),
        })
        break
      case 0x00e0: // XF
        requireValid(records.length < 4096 && data.byteLength >= 20)
        records.push(data)
        break
      case 0x0092: // Palette
        requireValid(u16(data) <= 56)
        for (let i = 0; i < u16(data); i++) {
          book.colors[i + 8] = [2, 3, 4]
            .map(p =>
              data
                .getUint8(i * 4 + p)
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')
            .toUpperCase()
        }
        break
    }
  })
  book.styles = readStyles(book, fonts, records)
  pictures.finish()
  // 按物理位置限定每个子流，防止重复或越界的表引用放大解析工作量。
  let boundary = stream.byteLength
  for (const tab of [...tabs].sort((a, b) => b.offset - a.offset)) {
    requireValid(tab.offset >= end && tab.offset < boundary)
    tab.end = boundary
    boundary = tab.offset
  }
  return tabs
}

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

function readSheet(stream: DataView, tab: Tab, book: Book) {
  const cells = new Map<string, Cell>()
  const conditions = conditionReader(book, cells)
  const objects = drawingReader(book, tab, cells)
  const merges: import('./sheet.js').Range[] = []
  const widths: number[] = []
  const heights: number[] = []
  let rows = 1
  let cols = 1
  let defaultWidth = 64
  let defaultHeight = 20
  let showGridLines = true
  let frozen = false
  let freezeCols = 0
  let freezeRows = 0
  let pane = 3
  let activeCell = { r: 0, c: 0 }
  let pending: { r: number; c: number; xf: number } | undefined
  let dialog = false

  function extend(r: number, c: number) {
    requireValid(c < 256)
    rows = Math.max(rows, r + 1)
    cols = Math.max(cols, c + 1)
  }

  function put(
    r: number,
    c: number,
    xf: number,
    value: string | number | undefined,
    align = 'left',
  ) {
    extend(r, c)
    if (--book.cellsLeft < 0) {
      throw Error('工作簿超过 15 万个单元格')
    }
    const style = book.styles[xf] || book.styles[0]
    let text = value
    if (typeof value === 'number') {
      requireValid(Number.isFinite(value))
      text = formatNumber(String(value), style?.format, book.formats, book.date1904)
      align = 'right'
    }
    requireValid(typeof text === 'string')
    book.characters -= text.length
    if (book.characters < 0) {
      throw Error('工作簿文字内容过多')
    }
    const cell: Cell = { ...style?.cell, text, align: style?.cell.align || align }
    if (typeof value === 'number') {
      cell.number = value
    }
    cells.set(r + ',' + c, cell)
  }

  function readCell(id: number, data: DataView, next: Next) {
    const r = u16(data)
    const c = u16(data, 2)
    const xf = u16(data, 4)
    switch (id) {
      case 0x00fd: // LabelSst
        put(r, c, xf, book.strings?.[u32(data, 6)])
        break
      case 0x0204: // Label
      case 0x00d6: // RString
        put(r, c, xf, strings(data, next, 6, 1)[0])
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

  function visit(id: number, data: DataView, next: Next) {
    objects.read(id, data)
    if (pending && id === 0x0207) {
      // String，前面可能还有共享公式或数组记录。
      put(pending.r, pending.c, pending.xf, strings(data, next, 0, 1)[0])
      pending = undefined
      return
    }
    if (pending && ![0x04bc, 0x0221, 0x0236, 0x003c].includes(id)) {
      book.warnings.add('部分公式没有缓存结果')
      pending = undefined
    }
    switch (id) {
      case 0x0081: // WsBool
        dialog = !!(u16(data) & 16)
        break
      case 0x023e: // Window2
        frozen = !!(u16(data) & 8)
        showGridLines = !!(u16(data) & 2)
        break
      case 0x0041: // Pane
        if (frozen) {
          freezeCols = u16(data)
          freezeRows = u16(data, 2)
          pane = data.getUint8(8)
          extend(freezeRows, freezeCols)
        }
        break
      case 0x001d: // Selection
        if (data.getUint8(0) === pane) {
          activeCell = { r: u16(data, 1), c: u16(data, 3) }
        }
        break
      case 0x0055: // DefColWidth
        defaultWidth = clamp(u16(data) * 7, 0, 1800)
        break
      case 0x0099: // StandardWidth
        defaultWidth = clamp(Math.round((u16(data) * 7) / 256), 0, 1800)
        break
      case 0x0225: // DefaultRowHeight
        defaultHeight = u16(data) & 2 ? 0 : clamp(u16(data, 2) / 15, 0, 550)
        break
      case 0x007d: {
        // ColInfo，末列 256 表示一直到表尾。
        const start = u16(data)
        const end = u16(data, 2)
        requireValid(start <= end && end <= 256)
        book.columnBudget -= end - start + 1
        if (book.columnBudget < 0) {
          throw Error('列设置过多')
        }
        const width = u16(data, 8) & 1 ? 0 : clamp(Math.round((u16(data, 4) * 7) / 256), 0, 1800)
        for (let c = start; c <= end; c++) {
          widths[c] = width
        }
        break
      }
      case 0x0208: {
        // Row，行高单位为 1/20 磅。
        const r = u16(data)
        extend(r, 0)
        const height = u16(data, 6)
        heights[r] =
          u16(data, 12) & 32 ? 0 : height & 0x8000 ? defaultHeight : clamp(height / 15, 0, 550)
        break
      }
      case 0x00e5: // MergeCells
        requireValid(data.byteLength === 2 + u16(data) * 8)
        for (let at = 2; at < data.byteLength; at += 8) {
          const r = u16(data, at)
          const r2 = u16(data, at + 2)
          const c = u16(data, at + 4)
          const c2 = u16(data, at + 6)
          requireValid(r <= r2 && c <= c2)
          extend(r2, c2)
          book.mergeBudget -= (r2 - r + 1) * (c2 - c + 1)
          if (book.mergeBudget < 0 || merges.length >= 10000) {
            throw Error('合并区域过大')
          }
          merges.push({ r, c, r2, c2 })
        }
        break
      case 0x01b0: // CondFmt
      case 0x01b1: // CF
      case 0x0879: // CondFmt12
      case 0x087a: // CF12
      case 0x087b: // CFEx
        conditions(id, data)
        break
      default:
        if (cellRecords.has(id)) {
          readCell(id, data, next)
        }
    }
  }
  readStream(stream, tab.offset, tab.end, 0x0010, visit, objects.nested)
  if (dialog) {
    return
  }
  if (pending) {
    book.warnings.add('部分公式没有缓存结果')
  }
  const drawings = objects.finish(widths, heights, defaultWidth, defaultHeight, extend)
  book.axisBudget -= rows + cols
  if (book.axisBudget < 0) {
    throw Error('工作簿累计行列数过多')
  }
  widths.length = cols
  for (let c = 0; c < cols; c++) {
    widths[c] ??= defaultWidth
  }
  for (let r = 0; r < rows; r++) {
    heights[r] ??= defaultHeight
  }
  activeCell.r = Math.min(activeCell.r, rows - 1)
  activeCell.c = Math.min(activeCell.c, cols - 1)
  return {
    name: tab.name,
    rows,
    cols,
    widths,
    heights,
    cells,
    merges,
    freezeRows,
    freezeCols,
    showGridLines,
    activeCell,
    drawings,
  }
}

const cellRecords = new Set([
  0x00fd, 0x0204, 0x00d6, 0x0203, 0x027e, 0x0205, 0x0201, 0x00bd, 0x00be, 0x0006,
])

export function parseXls(bytes: Uint8Array): Workbook {
  checkFileSize('xls', bytes.length)
  const cfb = openCfb(bytes)
  const data = cfb.get('Workbook') ?? cfb.get('Book')
  if (!data) {
    throw Error('未找到 XLS 工作簿')
  }
  const stream = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const warnings = new Set<string>()
  const book: Book = {
    warnings,
    styles: [],
    date1904: false,
    cellsLeft: 150000,
    characters: 8000000,
    mergeBudget: 1000000,
    columnBudget: 1000000,
    axisBudget: 500000,
    conditionBudget: 5000000,
    artBudget: 150000,
    objectBudget: 10000,
    pointBudget: 150000,
    localRefs: [],
    pictures: [],
    images: new Set(),
    colors: [...palette],
    formats: new Map(),
  }
  const sheets = []
  let active = 0
  try {
    const tabs: Tab[] = readGlobals(stream, book)
    for (const [index, tab] of tabs.entries()) {
      if (tab.hidden) {
        continue
      }
      const sheet = tab.type === 0 && readSheet(stream, tab, book)
      if (!sheet) {
        warnings.add('仅显示普通工作表')
        continue
      }
      if (sheets.length >= 50) {
        throw Error('当前版本最多预览 50 张工作表')
      }
      if (index === book.active) {
        active = sheets.length
      }
      sheets.push(sheet)
    }
  } catch (error) {
    if (error instanceof RangeError) {
      throw Error('XLS 工作簿记录损坏或不完整', { cause: error })
    }
    throw error
  }
  if (!sheets.length) {
    throw Error('未找到可预览的工作表')
  }
  return { sheets, active, images: [...book.images], warnings: [...warnings] }
}
