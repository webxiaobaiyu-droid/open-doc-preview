import type { Table, Paragraph, Line, Borders, Sides, Stroke, Budget, Engine } from './model.js'
import type { Flow } from './layout.js'
import { addLine, measureParagraph } from './text.js'

interface Position {
  col: number
  colSpan: number
  start: number
  end: number
  borders?: Borders
}

interface CellLine extends Line {
  top: number
}

interface Cell extends Position {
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
  align?: string
  fill?: string
}

interface Row {
  header?: boolean
  exact: boolean
  height: number
  cells: Cell[]
}

interface Group {
  start: number
  height: number
  ends: number[]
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
  frame?: Borders & { top: Stroke; bottom: Stroke }
  borders?: Borders
  pageBreakBefore?: never
  before?: never
}

const EPS = 1e-7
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
  const edges = [x + (table.offsetX || 0)]
  for (const weight of weights) {
    edges.push(edges.at(-1)! + weight * factor)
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
  const rows: Row[] = table.rows.map(row => ({
    header: row.header,
    height: Math.max(1, row.minHeight || 0),
    exact: row.exactHeight && row.minHeight > 0,
    cells: [],
  }))
  let above = new Map<number, Cell>()
  for (const [index, row] of table.rows.entries()) {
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
      if (table.legacyRowHeight && row.minHeight && !rows[index].exact) {
        rows[index].height = Math.max(rows[index].height, row.minHeight + pad.top + pad.bottom)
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
        const cell: Cell = {
          ...source,
          ...position,
          borders,
          padding: pad,
          paragraphs: [...source.paragraphs],
          x: edges[col],
          width: edges[col + colSpan] - edges[col],
          lines: [],
          inset: 0,
          top: 0,
          height: 0,
          contentHeight: 0,
        }
        rows[index].cells.push(cell)
        if (source.vMerge === 'restart') {
          active.set(col, cell)
        }
      }
      col += colSpan
    }
    above = active
  }
  const groups: Group[] = []
  const pageHeight = budget.pageHeight ?? 2048
  let count = 0
  let headerHeight = 0
  for (let start = 0; start < rows.length;) {
    let end = start + 1
    let header = true
    const cells: Cell[] = []
    for (let i = start; i < end; i++) {
      header &&= !!rows[i].header
      for (const cell of rows[i].cells) {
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
    const offsets = [0]
    for (let i = start; i < end; i++) {
      offsets.push(offsets.at(-1)! + rows[i].height)
    }
    for (const cell of cells) {
      cell.top = offsets[cell.start - start]
      cell.height = offsets[cell.end - start] - cell.top
      const extra = Math.max(0, cell.height - cell.contentHeight)
      const dy = cell.align === 'center' ? extra / 2 : cell.align === 'bottom' ? extra : 0
      if (table.offsetX != null && cell.end > cell.start + 1) {
        cell.mergeOffset = dy
      }
      for (const line of cell.lines) {
        line.top += cell.top + dy
      }
    }
    const height = offsets.at(-1)!
    groups.push({
      start,
      height,
      ends: offsets.slice(1),
      cells,
      rows: rows.slice(start, end),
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

// 逐列向上寻找不穿过文字的分页点。若退到片段起点，保留原切点，由 emit 处理跨界文字。
function splitAt(group: Group, start: number, limit: number) {
  if (limit >= group.height - EPS) {
    return group.height
  }
  let cut = limit
  for (let pass = 0; pass < 16; pass++) {
    const before = cut
    for (const cell of group.cells) {
      if (cell.top >= cut || cell.top + cell.height <= cut) {
        continue
      }
      for (let i = cell.lines.length - 1; i >= 0; i--) {
        const line = cell.lines[i]
        if (line.top >= cut - EPS) {
          continue
        }
        if (line.top + line.height > cut + EPS) {
          cut = line.top
        }
        break
      }
    }
    if (cut <= start + EPS) {
      return limit
    }
    if (cut === before) {
      break
    }
  }
  return cut
}

// 末行无法上移时，将它及后续内容一起推到下页。空间不足时只能增高合并范围内的可伸缩行。
function deferLine(group: Group, cell: Cell, line: CellLine, cut: number) {
  if (line.height > group.bodyHeight + EPS) {
    return false
  }
  const offset = cut - line.top
  const last = cell.lines.at(-1)!
  const extra = last.top + last.height + offset + cell.padding.bottom - cell.top - cell.height
  if (extra > EPS) {
    const index = group.ends.findIndex((end, i) => end > cut + EPS && !group.rows[i].exact)
    const edge = group.ends[index]
    if (index < 0 || edge > cell.top + cell.height + EPS) {
      return false
    }
    for (const other of group.cells) {
      if (other.top >= edge - EPS) {
        other.top += extra
        for (const item of other.lines) {
          item.top += extra
        }
      } else if (other.top + other.height >= edge - EPS) {
        other.height += extra
      }
    }
    for (let i = index; i < group.ends.length; i++) {
      group.ends[i] += extra
    }
    group.height += extra
  }
  for (let i = cell.lines.indexOf(line); i < cell.lines.length; i++) {
    cell.lines[i].top += offset
  }
  return true
}

function emit(
  group: Group,
  flow: Flow,
  start = 0,
  end = group.height,
  borders?: Borders,
  repeated = false,
) {
  const base = flow.y - start
  const firstRow = start ? group.start + group.ends.findIndex(y => y > start + EPS) : group.start
  for (const cell of group.cells) {
    const top = Math.max(start, cell.top)
    const bottom = Math.min(end, cell.top + cell.height)
    if (bottom <= top + EPS) {
      continue
    }
    const box = {
      x: flow.paper.left + cell.x,
      y: base + top,
      width: cell.width,
      height: bottom - top,
    }
    // 首尾格的独立边框只属于它们实际所在的页。分页截面使用表的外边框，
    // 续页已有重复表头时，表头下方仍使用内部横线。
    const edges = { ...cell.borders }
    if (top > cell.top + EPS) {
      const continuation = cell.continuations?.[firstRow - cell.start - 1]
      if (continuation) {
        edges.left = continuation.left
        edges.right = continuation.right
      }
      edges.top = (repeated ? borders?.insideH : borders?.top) ?? continuation?.top ?? edges.top
    }
    if (bottom < cell.top + cell.height - EPS) {
      edges.bottom = borders?.bottom ?? borders?.insideH ?? edges.bottom
    }
    flow.page.cells.push({ ...box, fill: cell.fill, borders: edges })
    // DOC 的合并格跨页时，按首个可见片段做纵向对齐。容不下的文字从格顶
    // 开始顺排，余行留给下一页，避免短标签从合并区域的第二页才开始出现。
    if (cell.mergeOffset && top === cell.top && bottom < cell.top + cell.height - EPS) {
      const extra = Math.max(0, box.height - cell.contentHeight)
      const shift = cell.mergeOffset - (cell.align === 'center' ? extra / 2 : extra)
      for (const line of cell.lines) {
        line.top -= shift
      }
    }
    // 按行顶所在的左闭右开区间分配文字，避免分页点上的同一行被绘制两次。
    const lines = cell.lines.filter(line => line.top + EPS >= top && line.top + EPS < bottom)
    if (!lines.length) {
      continue
    }
    // 分页点可能穿过合并单元格的居中文字。整组上移才能保留原行距，避免末行与前一行重叠。
    const last = lines.at(-1)!
    let shift = 0
    if (bottom < cell.top + cell.height - EPS && last.top + last.height > bottom + EPS) {
      const overlap = last.top + last.height - bottom
      if (overlap <= lines[0].top - top + EPS) {
        shift = overlap
      } else if (deferLine(group, cell, last, end)) {
        lines.pop()
      }
    }
    for (const line of lines) {
      const y = base + line.top - shift
      flow.charge(line.items.length)
      addLine(flow.page, line, box.x + cell.inset, y, box)
    }
  }
  flow.y += end - start
}

// 首行高于整页时一定要拆分，只预留表头和首行开头所需的空间，避免整表被推到下页。
export function tableStartHeight(table: MeasuredTable, height: number) {
  const { groups, headerHeight, count } = table
  const first = groups[count]
  if (!first || headerHeight >= height - 1) {
    return Math.min(groups[0]?.ends[0] || 0, height)
  }
  if (headerHeight + first.ends[0] <= height + EPS) {
    return headerHeight + first.ends[0]
  }
  const firstLines = first.cells.filter(c => c.top === 0 && c.lines.length).map(c => c.lines[0])
  // 短标签可能在超高行中部垂直居中，按最早能排完首行的列来估算起始高度。
  const required = firstLines.length
    ? Math.max(32, Math.min(...firstLines.map(l => l.top + l.height)))
    : 32
  return headerHeight + Math.min(required, height - headerHeight)
}

export function placeTable(table: MeasuredTable, flow: Flow, engine: Engine) {
  const { groups } = table
  const frame =
    table.frame && 3 * (table.frame.top.width + table.frame.bottom.width) < flow.height
      ? table.frame
      : null
  // DOC 表格跨页后在每段首尾重新绘制外边框。普通格线已各占半个线宽，
  // 仅扣除新增的宽度，且在换页前恢复正文下边距。
  const topExtra = frame ? Math.max(0, frame.top.width - (frame.insideH?.width || 0) / 2) : 0
  const bottomExtra = frame ? Math.max(0, frame.bottom.width - (frame.insideH?.width || 0) / 2) : 0
  const reserve = frame ? bottomExtra + frame.bottom.width : 0
  const height = flow.height - topExtra - reserve
  let first = true
  let firstCell = 0
  function begin() {
    if (!frame) {
      return
    }
    firstCell = flow.page.cells.length
    flow.y += first ? frame.top.width / 2 : topExtra
    flow.bottom += reserve
  }
  function finish(last: boolean) {
    if (!frame) {
      return
    }
    const cells = flow.page.cells
    const top = cells[firstCell]?.y
    for (let i = firstCell; i < cells.length; i++) {
      const c = cells[i]
      if (!first && Math.abs(c.y - top) < EPS) {
        c.borders = { ...c.borders, top: frame.top }
      }
      if (!last && Math.abs(c.y + c.height - flow.y) < EPS) {
        c.borders = { ...c.borders, bottom: frame.bottom }
      }
    }
    flow.y += last ? frame.bottom.width / 2 : bottomExtra
    flow.bottom -= reserve
    first = false
  }
  // 全表都是表头，或表头将占满整页时，停止重复，确保正文能继续向下排。
  const repeat = table.count < groups.length && table.headerHeight < height - 1
  const count = repeat ? table.count : 0
  const headerHeight = repeat ? table.headerHeight : 0

  function headers() {
    begin()
    for (let i = 0; i < count; i++) {
      emit(groups[i], flow)
    }
  }

  if (
    flow.used &&
    flow.remaining + EPS < tableStartHeight(table, height) + reserve + (frame?.top.width || 0) / 2
  ) {
    flow.next()
  }
  headers()
  for (let i = count; i < groups.length; i++) {
    const group = groups[i]
    // 每组在一页内只输出一个片段，让合并单元格保留连续的底色、边框和垂直对齐。
    let start = 0
    let rowTop = 0

    function breakAt(end: number) {
      if (end > start + EPS) {
        emit(group, flow, start, end, table.borders, !!count)
      }
      start = end
      finish(false)
      flow.next()
      headers()
    }

    for (let row = 0; row < group.ends.length; row++) {
      const remaining = flow.remaining - (rowTop - start)
      const fits = engine.fit_rows(remaining, height, group.ends[row] - rowTop, headerHeight)
      if (fits === 0 || (fits === 2 && remaining + EPS < Math.min(32, height - headerHeight))) {
        breakAt(rowTop)
      }
      // 只有新页也容不下的表格行，才需要在行内寻找文字之间的分页点。
      while (group.ends[row] > start + flow.remaining + EPS) {
        breakAt(splitAt(group, Math.max(rowTop, start), start + flow.remaining))
      }
      rowTop = group.ends[row]
    }
    emit(group, flow, start, group.height, table.borders, !!count)
  }
  finish(true)
}
