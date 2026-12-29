import type { Borders, Engine } from '@open-doc-preview/core/model'
import type { Flow } from '../layout.js'
import { EPS, type MeasuredTable, type Group, type Cell, type CellLine } from './table-measure.js'
import { addLine } from '../text/text.js'

export { measureTable, type MeasuredTable } from './table-measure.js'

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
      const line = cell.lines.findLast(line => line.top < cut - EPS)
      if (line && line.top + line.height > cut + EPS) {
        cut = line.top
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
  const last = cell.lines.at(-1)
  if (!last) {
    return false
  }
  const extra = last.top + last.height + offset + cell.padding.bottom - cell.top - cell.height
  if (extra > EPS) {
    const edge = group.rows.find(row => row.bottom > cut + EPS && !row.exact)?.bottom
    if (edge === undefined || edge > cell.top + cell.height + EPS) {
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
    // 分页循环也读取 row.bottom，移走一行文字后立即按新边界判断是否还需分页。
    for (const row of group.rows) {
      if (row.bottom >= edge) {
        row.bottom += extra
      }
    }
    group.height += extra
  }
  for (const item of cell.lines.slice(cell.lines.indexOf(line))) {
    item.top += offset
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
  const firstRow = start
    ? group.start + group.rows.findIndex(row => row.bottom > start + EPS)
    : group.start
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
    const first = lines[0]
    const last = lines.at(-1)
    if (!first || !last) {
      continue
    }
    // 分页点可能穿过合并单元格的居中文字。整组上移才能保留原行距，避免末行与前一行重叠。
    let shift = 0
    if (bottom < cell.top + cell.height - EPS && last.top + last.height > bottom + EPS) {
      const overlap = last.top + last.height - bottom
      if (overlap <= first.top - top + EPS) {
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
    return Math.min(groups[0]?.rows[0]?.bottom || 0, height)
  }
  const firstHeight = first.rows[0]?.bottom ?? 0
  if (headerHeight + firstHeight <= height + EPS) {
    return headerHeight + firstHeight
  }
  const firstLines = first.cells.filter(c => c.top === 0).flatMap(c => c.lines.slice(0, 1))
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
    for (const c of cells.slice(firstCell)) {
      if (!first && top !== undefined && Math.abs(c.y - top) < EPS) {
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

  const repeated = groups.slice(0, count)
  function headers() {
    begin()
    for (const group of repeated) {
      emit(group, flow)
    }
  }

  if (
    flow.used &&
    flow.remaining + EPS < tableStartHeight(table, height) + reserve + (frame?.top.width || 0) / 2
  ) {
    flow.next()
  }
  headers()
  for (const group of groups.slice(count)) {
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

    for (const row of group.rows) {
      const remaining = flow.remaining - (rowTop - start)
      const fits = engine.fitRows(remaining, height, row.bottom - rowTop, headerHeight)
      if (fits === 0 || (fits === 2 && remaining + EPS < Math.min(32, height - headerHeight))) {
        breakAt(rowTop)
      }
      // 只有新页也容不下的表格行，才需要在行内寻找文字之间的分页点。
      while (row.bottom > start + flow.remaining + EPS) {
        breakAt(splitAt(group, Math.max(rowTop, start), start + flow.remaining))
      }
      rowTop = row.bottom
    }
    emit(group, flow, start, group.height, table.borders, !!count)
  }
  finish(true)
}
