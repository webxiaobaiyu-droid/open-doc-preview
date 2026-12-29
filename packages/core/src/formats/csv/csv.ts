import { PreviewError } from '../../shared/errors.js'
import { defaults } from '../../shared/file-limits.js'
import type { Workbook } from '../../model/model.js'
import { finishSheet, sheetBudget, type Sheet } from '../../model/sheet.js'
import { decodeText } from '../text/text-encoding.js'

const visibleLines = 8

export async function parseCsv(
  bytes: Uint8Array,
  signal: { throwIfAborted(): void } = new AbortController().signal,
  limits = defaults,
): Promise<Workbook> {
  signal.throwIfAborted()
  const { text, warnings } = decodeText(bytes, 'csv', limits)
  const budget = sheetBudget(new Set(warnings), limits.maxCells)
  const sheet: Sheet = {
    name: 'CSV',
    plainText: true,
    rows: 0,
    cols: 0,
    cells: new Map(),
    widths: [],
    heights: [],
    merges: [],
    freezeRows: 0,
    freezeCols: 0,
    showGridLines: true,
    activeCell: { r: 0, c: 0 },
    drawings: [],
  }
  // 直接写入稀疏网格。空字段也消耗额度，末尾换行不会产生额外记录。
  let column = 0
  let nextYield = 65536
  let i = 0
  while (i < text.length || column > 0) {
    if (i >= nextYield) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      nextYield = i + 65536
    }
    budget.countCell()
    if (column >= 16384 || sheet.rows + Math.max(sheet.cols, column + 1) >= budget.axisBudget) {
      throw new PreviewError('CSV 行列数过多，最多支持 16384 列')
    }
    const quoted = text[i] === '"'
    if (quoted) {
      i++
    }
    const start = i
    let escapes = 0
    let lines = 1
    while (i < text.length) {
      const ch = text[i]
      if (quoted && ch === '"' && text[i + 1] === '"') {
        i += 2
        escapes++
      } else if (ch === '"' || (!quoted && (ch === ',' || ch === '\n'))) {
        break
      } else {
        if (ch === '\n') {
          lines++
        }
        i++
      }
      if (i - start - escapes > 32767) {
        throw new PreviewError('CSV 单个字段超过 32767 个字符')
      }
    }
    const end = i
    if (quoted && text[i++] !== '"') {
      throw new PreviewError('CSV 第 ' + (sheet.rows + 1) + ' 条记录的引号未闭合')
    }
    const separator = text[i++]
    if (separator !== undefined && separator !== ',' && separator !== '\n') {
      throw new PreviewError('CSV 第 ' + (sheet.rows + 1) + ' 条记录的引号位置无效')
    }
    const row = sheet.rows
    if (end > start) {
      budget.characters -= end - start - escapes
      if (budget.characters < 0) {
        throw new PreviewError('CSV 字段合计超过 800 万个字符')
      }
      const raw = text.slice(start, end)
      const value = escapes ? raw.replaceAll('""', '"') : raw
      // 账号、日期、公式状文本均保持原值，复制时统一由 grid-copy 转义。
      sheet.cells.set(
        row + ',' + column,
        lines > visibleLines ? { text: value, lineLimit: visibleLines + 1 } : { text: value },
      )
      sheet.widths[column] = Math.max(
        sheet.widths[column] ?? 112,
        Math.min(360, value.length * 14 + 16),
      )
      if (lines > 1) {
        sheet.heights[row] = Math.max(
          sheet.heights[row] ?? 0,
          Math.min(visibleLines, lines) * 18 + 8,
        )
      }
    }
    column++
    if (separator !== ',') {
      sheet.cols = Math.max(sheet.cols, column)
      sheet.rows++
      column = 0
    }
  }
  finishSheet(sheet, 112, 26, budget)
  return { active: 0, sheets: [sheet], images: [], warnings }
}
