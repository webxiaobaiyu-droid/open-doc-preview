import { PreviewError } from '../../shared/errors.js'
import type { Book, Tab } from './xls.js'
import { finishSheet, type Cells, type Range, type Sheet } from '../../model/sheet.js'
import { u16, requireValid } from './xls-binary.js'
import { readStream, type Next } from './xls-records.js'
import { cellReader } from './xls-cells.js'
import { conditionReader } from './xls-conditions.js'
import { drawingReader } from './xls-drawings.js'
import { clamp } from '../xlsx/xlsx-xml.js'

export function readSheet(stream: DataView, tab: Tab, book: Book): Sheet | undefined {
  const cells: Cells = new Map()
  const conditions = conditionReader(book, cells)
  const objects = drawingReader(book, tab, cells)
  const merges: Range[] = []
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
  let dialog = false

  function extend(r: number, c: number) {
    requireValid(c < 256)
    rows = Math.max(rows, r + 1)
    cols = Math.max(cols, c + 1)
  }

  const values = cellReader(book, cells, extend)

  function visit(id: number, data: DataView, next: Next) {
    objects.read(id, data)
    // 所有外层记录保持原顺序，内嵌图表的记录只交给 objects.nested。
    values.read(id, data, next)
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
          throw new PreviewError('列设置过多')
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
            throw new PreviewError('合并区域过大')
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
    }
  }
  readStream(stream, tab.offset, tab.end, 0x0010, visit, objects.nested)
  if (dialog) {
    return
  }
  values.finish()
  // 锚点依赖最终行高和列宽，绘图也可能把工作表扩展到最后一个单元格之外。
  const drawings = objects.finish(widths, heights, defaultWidth, defaultHeight, extend)
  return finishSheet(
    {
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
    },
    defaultWidth,
    defaultHeight,
    book,
  )
}
