import { countLabel, defaults } from '../shared/file-limits.js'
import { PreviewError } from '../shared/errors.js'
import type { Borders, Box, Chart, Picture } from './model.js'

// 单元格行列从 0 开始。公开事件中的工作表序号在页面入口转换为从 1 开始。
export interface Position {
  r: number
  c: number
}

export function cellAddress(ref: string | null | undefined) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref ?? '')
  if (!match?.[1] || !match[2]) {
    return undefined
  }
  // 列标按 A=1、Z=26、AA=27 累加，返回时行号和列号都转为从 0 开始。
  let col = 0
  for (const c of match[1].toUpperCase()) {
    col = col * 26 + c.charCodeAt(0) - 64
  }
  return { r: Number(match[2]) - 1, c: col - 1 }
}

export interface Range extends Position {
  r2: number
  c2: number
}

export interface CellStyle {
  font?: string | undefined
  size?: number | undefined
  bold?: boolean | undefined
  italic?: boolean | undefined
  color?: string | undefined
  fill?: string | undefined
  wrap?: boolean
  align?: string | undefined
  vertical?: string
  borders?: Borders | undefined
  bar?: { start: number; end: number; hideValue: boolean; color: string }
}

// text 是绘制和查找使用的显示值，number 保留 BIFF 图表和条件格式所需的数值。
export interface Cell extends CellStyle {
  text: string
  lineLimit?: number
  number?: number
}

export type Cells = Map<string, Cell>

// 键由两个解析器按零基行、列生成。条件格式与网格使用同一种坐标顺序。
export function cellPosition(key: string): Position {
  const comma = key.indexOf(',')
  return { r: Number(key.slice(0, comma)), c: Number(key.slice(comma + 1)) }
}

// 图形锚点可能超出当前单元格范围。只展开实际访问过的边界，隐藏行列的 0 不能用默认值替代。
export function drawingAxis(sizes: number[], fallback: number) {
  const offsets = [0]
  let end = 0
  function advance() {
    end += sizes[offsets.length - 1] ?? fallback
    offsets.push(end)
  }
  return {
    at(index: number) {
      while (offsets.length <= index) {
        advance()
      }
      return offsets[index] ?? NaN
    },
    cover(pixel: number, limit: number) {
      while (offsets.length <= limit && end < pixel) {
        advance()
      }
      return offsets.length - 1
    },
  }
}

export interface Entry extends Position {
  cell: Cell
  value: number | string
}

export type Drawing = Box & ({ image: Picture; chart?: never } | { chart: Chart; image?: never })

export interface Sheet {
  plainText?: boolean
  name: string
  rows: number
  cols: number
  widths: number[]
  heights: number[]
  cells: Cells
  merges: Range[]
  freezeRows: number
  freezeCols: number
  showGridLines: boolean
  activeCell: Position
  drawings: Drawing[]
}

export interface SheetBudget {
  warnings: Set<string>
  countCell(): void
  characters: number
  mergeBudget: number
  columnBudget: number
  axisBudget: number
  conditionBudget: number
}

// 工作簿和 CSV 共用累计上限。每次打开单独创建，不能在切表时重置。
export function sheetBudget(warnings: Set<string>, maxCells = defaults.maxCells): SheetBudget {
  let cellsLeft = maxCells
  return {
    warnings,
    countCell() {
      if (--cellsLeft < 0) {
        throw new PreviewError('工作簿超过 ' + countLabel(maxCells) + '个单元格')
      }
    },
    characters: 8000000,
    mergeBudget: 1000000,
    columnBudget: 1000000,
    axisBudget: 500000,
    conditionBudget: 5000000,
  }
}

// 绘图可能扩展工作表。确定最终边界后才补齐未指定的行高列宽，隐藏行列保留 0。
export function finishSheet(
  sheet: Sheet,
  defaultWidth: number,
  defaultHeight: number,
  book: SheetBudget,
) {
  const { rows, cols, widths, heights, activeCell } = sheet
  book.axisBudget -= rows + cols
  if (book.axisBudget < 0) {
    throw new PreviewError('工作簿累计行列数过多')
  }
  widths.length = cols
  for (let i = 0; i < cols; i++) {
    widths[i] ??= defaultWidth
  }
  for (let i = 0; i < rows; i++) {
    heights[i] ??= defaultHeight
  }
  activeCell.r = Math.min(activeCell.r, rows - 1)
  activeCell.c = Math.min(activeCell.c, cols - 1)
  return sheet
}

export interface CellHit extends Position {
  sheet: number
  name: string
  address: string
}

export interface GridState {
  zoom: number
  x?: number
  y?: number
  activeCell?: Position
  endCell?: Position | undefined
}
