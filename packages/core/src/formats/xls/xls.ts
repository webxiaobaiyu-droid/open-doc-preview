import { PreviewError } from '../../shared/errors.js'
import type { Picture, Workbook, Borders } from '../../model/model.js'
import { sheetBudget, type SheetBudget } from '../../model/sheet.js'
import { u16, u32, requireValid, shortString } from './xls-binary.js'
import { readStream, readStrings, readString } from './xls-records.js'
import { readSheet } from './xls-sheet.js'
import { pictureReader } from './xls-drawings.js'
import { openCfb } from '../../shared/cfb.js'
import { defaults, checkFileSize } from '../../shared/file-limits.js'
import { palette } from '../xlsx/xlsx-format.js'
import { clamp } from '../xlsx/xlsx-xml.js'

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
          throw new PreviewError('工作簿共享字符串过多')
        }
        requireValid(!book.strings && count <= u32(data))
        book.strings = readStrings(data, next, 8, count)
        break
      }
      case 0x041e: {
        // Format
        const format = readString(data, next, 2)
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
  // 调色板和字体记录可能晚于 XF 出现，读完整个全局区再解析样式索引。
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

export function parseXls(bytes: Uint8Array, limits = defaults): Workbook {
  checkFileSize('xls', bytes.length, limits)
  const cfb = openCfb(bytes, limits.fileLimitsMiB.xls)
  const data = cfb.get('Workbook') ?? cfb.get('Book')
  if (!data) {
    throw new PreviewError('未找到 XLS 工作簿')
  }
  const stream = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const warnings = new Set<string>()
  const book: Book = {
    ...sheetBudget(warnings, limits.maxCells),
    styles: [],
    date1904: false,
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
      if (sheets.length >= limits.maxSheets) {
        throw new PreviewError('当前版本最多预览 ' + limits.maxSheets + ' 张工作表')
      }
      if (index === book.active) {
        active = sheets.length
      }
      sheets.push(sheet)
    }
  } catch (error) {
    if (error instanceof RangeError) {
      throw new PreviewError('XLS 工作簿记录损坏或不完整', { cause: error })
    }
    throw error
  }
  if (!sheets.length) {
    throw new PreviewError('未找到可预览的工作表')
  }
  return { sheets, active, images: [...book.images], warnings: [...warnings] }
}
