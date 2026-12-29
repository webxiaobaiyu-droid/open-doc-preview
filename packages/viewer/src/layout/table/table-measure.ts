import { PreviewError } from '@open-doc-preview/core/errors'
import type {
  Table,
  Paragraph,
  Line,
  Borders,
  Sides,
  Stroke,
  Budget,
  Engine,
} from '@open-doc-preview/core/model'
import { measureParagraph } from '../text/text.js'

interface Position {
  col: number
  colSpan: number
  start: number
  end: number
  borders?: Borders | undefined
}

export interface CellLine extends Line {
  top: number
}

export interface Cell extends Position {
  padding: Sides<number>
  borders: Borders
  paragraphs: Paragraph[]
  width: number
  height: number
  top: number
  x: number
  lines: CellLine[]
  inset: number
  contentHeight: number
  mergeOffset?: number
  continuations?: Borders[]
  align?: string | undefined
  fill?: string | undefined
}

interface Row {
  header?: boolean | undefined
  exact: boolean
  bottom: number
  height: number
  cells: Cell[]
}

export interface Group {
  start: number
  height: number
  cells: Cell[]
  rows: Row[]
  bodyHeight: number
}

export interface MeasuredTable {
  type: 'table'
  groups: Group[]
  count: number
  headerHeight: number
  floating?: Table['floating']
  frame?: (Borders & { top: Stroke; bottom: Stroke }) | undefined
  borders?: Borders | undefined
  pageBreakBefore?: never
  before?: never
}

export const EPS = 1e-7

// 合并范围和网格都由文档内容决定。任一端越界时停止度量，避免 NaN 进入分页循环。
function boundary(values: number[], index: number) {
  const value = values[index]
  if (value === undefined || !Number.isFinite(value)) {
    throw new PreviewError('表格网格范围无效')
  }
  return value
}

const resolveWidth = (value: number | string | undefined, available: number) =>
  typeof value === 'string' ? (parseFloat(value) * available) / 100 : value
const sum = (list: number[]) => list.reduce((total, value) => total + value, 0)

// 先用单元格的建议宽度填补缺失的网格列宽，再按比例缩放到目标表宽，确保各行共用列边界。
function columns(table: Table, available: number) {
  const sizes = [...(table.grid || [])]
  for (const row of table.rows) {
    let col = 0
    for (const cell of row.cells) {
      const count = cell.colSpan || 1
      const preferred = (resolveWidth(cell.width, available) || 0) / count
      for (let i = col; i < col + count; i++) {
        sizes[i] ||= preferred
      }
      col += count
    }
  }
  const total = sum(sizes)
  const natural = total > 0 && sizes.every(Boolean) ? total : available
  // DOC 格线坐标包括单元格内边距，外缘允许伸入页边距。
  const target = resolveWidth(table.width, available) || natural
  const width = table.offsetX == null ? Math.min(available, target) : target
  const weights = sizes.map(value => value || width / sizes.length)
  const factor = width / sum(weights)
  const x =
    table.align === 'center'
      ? (available - width) / 2
      : table.align === 'right'
        ? available - width
        : 0
  let cursor = x + (table.offsetX || 0)
  const edges = [cursor]
  for (const weight of weights) {
    cursor += weight * factor
    edges.push(cursor)
  }
  return edges
}

function measureCell(
  cell: Cell,
  engine: Engine,
  budget: Budget,
  pageHeight: number,
  fixedHeight: number,
) {
  const pad = cell.padding
  const scale = Math.min(1, (cell.width * 0.8) / (pad.left + pad.right || 1))
  cell.inset = pad.left * scale
  const available = cell.width - (pad.left + pad.right) * scale
  let top = pad.top
  let after = 0
  cell.lines = []
  for (const p of cell.paragraphs) {
    const gap = Math.max(p.before || 0, after)
    top += gap
    const space =
      Math.min(pageHeight - pad.top - gap, fixedHeight - top) - pad.bottom - (p.after || 0)
    const { parts } = measureParagraph(p, available, engine, budget, Math.max(1, space))
    for (const part of parts) {
      for (const line of part) {
        if (line.items.length) {
          cell.lines.push({ ...line, top })
        }
        top += line.height
      }
    }
    after = p.after || 0
  }
  return top + after + pad.bottom
}

function bordersFor(cell: Position, table: Table, columnCount: number) {
  const outer = table.borders || {}
  const own = cell.borders || {}
  return {
    top: own.top ?? (cell.start === 0 ? outer.top : outer.insideH),
    bottom: own.bottom ?? (cell.end === table.rows.length ? outer.bottom : outer.insideH),
    left: own.left ?? (cell.col === 0 ? outer.left : outer.insideV),
    right: own.right ?? (cell.col + cell.colSpan === columnCount ? outer.right : outer.insideV),
  }
}

// 续格复用起始单元格，先收集完整的跨行关系，再计算各行高度。
function buildRows(table: Table, edges: number[]) {
  const rows: Row[] = []
  let above = new Map<number, Cell>()
  for (const [index, row] of table.rows.entries()) {
    const measured: Row = {
      header: row.header,
      height: Math.max(1, row.minHeight || 0),
      exact: row.exactHeight && row.minHeight > 0,
      bottom: 0,
      cells: [],
    }
    rows.push(measured)
    const active = new Map<number, Cell>()
    let col = 0
    for (const source of row.cells) {
      const colSpan = source.colSpan || 1
      const previous = above.get(col)
      const position = { col, colSpan, start: index, end: index + 1, borders: source.borders }
      const borders = bordersFor(position, table, edges.length - 1)
      const pad = {
        top: 0,
        bottom: 0,
        left: 7.2,
        right: 7.2,
        ...table.padding,
        ...source.padding,
      }
      // 相邻行各承担一半边框宽度。旧版最小行高还需加上边框占用和上下内边距。
      pad.top += (borders.top?.width || 0) / 2
      pad.bottom += (borders.bottom?.width || 0) / 2
      if (table.legacyRowHeight && row.minHeight && !measured.exact) {
        measured.height = Math.max(measured.height, row.minHeight + pad.top + pad.bottom)
      }
      // 只有上一行的合并区域起始列和跨度都匹配时，才把内容和下边框并入起始单元格。
      if (source.vMerge === 'continue' && previous?.colSpan === colSpan) {
        // 保留续格自己的左右边框。跨页后，新片段不一定沿用合并起点的线型。
        previous.continuations ??= []
        previous.continuations.push(borders)
        previous.end = index + 1
        for (const p of source.paragraphs) {
          if (p.runs.some(r => r.text || r.image)) {
            previous.paragraphs.push(p)
          }
        }
        previous.borders.bottom = borders.bottom
        previous.padding.bottom = pad.bottom
        active.set(col, previous)
      } else {
        const x = boundary(edges, col)
        const cell: Cell = {
          ...source,
          ...position,
          borders,
          padding: pad,
          paragraphs: [...source.paragraphs],
          x,
          width: boundary(edges, col + colSpan) - x,
          lines: [],
          inset: 0,
          top: 0,
          height: 0,
          contentHeight: 0,
        }
        measured.cells.push(cell)
        if (source.vMerge === 'restart') {
          active.set(col, cell)
        }
      }
      col += colSpan
    }
    above = active
  }
  return rows
}

// 纵向合并相连的行共用一组坐标。即使穿过合并单元格，原有行边界仍可作为分页点。
export function measureTable(
  table: Table,
  available: number,
  engine: Engine,
  budget: Budget,
  repeatHeaders = true,
): MeasuredTable {
  const initialGlyphs = budget.glyphs
  const edges = columns(table, available)
  const rows = buildRows(table, edges)
  const groups: Group[] = []
  const pageHeight = budget.pageHeight ?? 2048
  let count = 0
  let headerHeight = 0
  for (let start = 0; start < rows.length;) {
    let end = start + 1
    let header = true
    const cells: Cell[] = []
    for (let i = start; i < end; i++) {
      const row = rows[i]
      if (!row) {
        throw new PreviewError('表格合并范围无效')
      }
      header &&= !!row.header
      for (const cell of row.cells) {
        end = Math.max(end, cell.end)
        cells.push(cell)
      }
    }
    // 只有表格开头连续的表头组可以重复，后续图片的高度上限要扣除重复表头。
    const repeating = repeatHeaders && header && groups.length === count
    const bodyHeight =
      repeating || headerHeight >= pageHeight - 1 ? pageHeight : pageHeight - headerHeight
    const merged = []
    for (const cell of cells) {
      const row = rows[cell.start]
      if (!row) {
        throw new PreviewError('表格合并范围无效')
      }
      const span = cell.end > cell.start + 1 && rows.slice(cell.start, cell.end)
      const fixed = span ? span.every(r => r.exact) : row.exact
      const fixedHeight = !fixed ? Infinity : span ? sum(span.map(r => r.height)) : row.height
      cell.contentHeight = measureCell(cell, engine, budget, bodyHeight, fixedHeight)
      // 若单元格内一行内容在新页表头下也放不下，就取消重复表头并重测整张表。
      // 重测前恢复字素计数，避免同一张表被计入两次。
      if (bodyHeight < pageHeight && cell.lines.some(line => line.height > bodyHeight + EPS)) {
        budget.glyphs = initialGlyphs
        return measureTable(table, available, engine, budget, false)
      }
      if (span) {
        merged.push({ cell, span })
      } else if (!row.exact) {
        row.height = Math.max(row.height, cell.contentHeight)
      }
    }
    // 先由普通单元格确定各行高度，再把跨行内容缺少的空间均分给可伸缩行。
    for (const { cell, span } of merged) {
      const extra = cell.contentHeight - sum(span.map(row => row.height))
      const flexible = span.filter(row => !row.exact)
      if (extra > 0) {
        for (const row of flexible) {
          row.height += extra / flexible.length
        }
      }
    }
    const members = rows.slice(start, end)
    const offsets = [0]
    let height = 0
    for (const row of members) {
      height += row.height
      row.bottom = height
      offsets.push(height)
    }
    for (const cell of cells) {
      cell.top = boundary(offsets, cell.start - start)
      cell.height = boundary(offsets, cell.end - start) - cell.top
      const extra = Math.max(0, cell.height - cell.contentHeight)
      const dy = cell.align === 'center' ? extra / 2 : cell.align === 'bottom' ? extra : 0
      if (table.offsetX != null && cell.end > cell.start + 1) {
        cell.mergeOffset = dy
      }
      for (const line of cell.lines) {
        line.top += cell.top + dy
      }
    }
    groups.push({
      start,
      height,
      cells,
      rows: members,
      bodyHeight,
    })
    if (repeating) {
      headerHeight += height
      count++
    }
    start = end
  }
  const frame =
    table.offsetX != null && table.borders?.top?.strokes && table.borders?.bottom?.strokes
      ? { ...table.borders, top: table.borders.top, bottom: table.borders.bottom }
      : undefined
  return {
    type: 'table',
    groups,
    count,
    headerHeight,
    floating: table.floating,
    frame,
    borders: table.borders,
  }
}
