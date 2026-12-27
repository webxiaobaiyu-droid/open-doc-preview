import type { Borders, Box, Chart, Picture } from './model.js'

// 单元格行列从 0 开始。公开事件中的工作表序号在页面入口转换为从 1 开始。
export interface Position {
  r: number
  c: number
}

export interface Range extends Position {
  r2: number
  c2: number
}

export interface CellStyle {
  font?: string
  size?: number
  bold?: boolean
  italic?: boolean
  color?: string
  fill?: string
  wrap?: boolean
  align?: string
  vertical?: string
  borders?: Borders
  bar?: { start: number; end: number; hideValue: boolean; color: string }
}

// text 是绘制和查找使用的显示值，number 保留 BIFF 图表和条件格式所需的数值。
export interface Cell extends CellStyle {
  text: string
  number?: number
}

export type Cells = Map<string, Cell>

export interface Entry extends Position {
  cell: Cell
  value: number | string
}

export type Drawing = Box & ({ image: Picture; chart?: never } | { chart: Chart; image?: never })

export interface Sheet {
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
  cellsLeft: number
  characters: number
  mergeBudget: number
  columnBudget: number
  axisBudget: number
  conditionBudget: number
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
}
