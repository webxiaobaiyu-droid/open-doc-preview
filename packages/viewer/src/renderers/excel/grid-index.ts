import { PreviewError } from '@open-doc-preview/core/errors'
import {
  cellPosition,
  type Cell,
  type Sheet,
  type Range,
  type CellHit,
} from '@open-doc-preview/core/sheet'
import { literalSearch } from '../../features/search/search-term.js'

export type Axis = ReturnType<typeof axis>

export type Viewport = ReturnType<typeof viewport>

export interface Band {
  start: number
  stop: number
  delta: number
  indices: number[]
}

interface IndexedCell {
  c: number
  cell: Cell
  merge?: Range
}

export interface SheetIndex {
  columns: Axis
  lines: Axis
  rows: Map<number, IndexedCell[]>
  sorted?: number[]
}

export function address(c: number, r?: number) {
  let name = ''
  for (let i = c + 1; i; i = Math.floor((i - 1) / 26)) {
    name = String.fromCharCode(65 + ((i - 1) % 26)) + name
  }
  return r === undefined ? name : name + (r + 1)
}

export interface GridView {
  sheet: Sheet
  index: SheetIndex
  selected: Range
  citations: readonly (Range & { active: boolean })[]
  multiple: boolean
  match: boolean
  col: Viewport
  row: Viewport
  scale: number
  width: number
  height: number
  dpr: number
}

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))
const indexes = new WeakMap<Sheet, SheetIndex>()

// 前缀和记录未缩放的行列边界。缩放只改变视口，可以复用同一份索引。
function axis(sizes: number[], count: number, tail: number, max: number) {
  const end = Math.min(max, count + Math.ceil(40000 / tail))
  const offsets = new Float64Array(end + 1)
  let total = 0
  for (let i = 0; i < end; i++) {
    total += sizes[i] ?? tail
    offsets[i + 1] = total
  }

  // 合并区域和补出的空白行列也必须落在本轴范围内。禁止把越界坐标带入画布变换。
  function offset(index: number) {
    const value = offsets[index]
    if (value === undefined) {
      throw new PreviewError('工作表行列范围无效')
    }
    return value
  }

  function at(pixel: number) {
    // 取结束边界严格大于 pixel 的第一项，恰好跳过连续的零宽列或零高行。
    let lo = 0
    let hi = end
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (offset(mid + 1) <= pixel) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  return { offset, at, end, used: offset(count), tail }
}

export function indexSheet(sheet: Sheet): SheetIndex {
  const cached = indexes.get(sheet)
  if (cached) {
    return cached
  }
  const rows = new Map<number, IndexedCell[]>()
  function add(r: number, entry: IndexedCell) {
    const row = rows.get(r)
    if (row) {
      row.push(entry)
    } else {
      rows.set(r, [entry])
    }
  }
  for (const [key, cell] of sheet.cells) {
    if (!cell.text && !cell.fill && !Object.keys(cell.borders || {}).length) {
      continue
    }
    const { r, c } = cellPosition(key)
    add(r, { c, cell })
  }
  // 合并区域在覆盖的每行共享一个索引项，即使首行滚出视口也能找到整块区域。
  for (const merge of sheet.merges) {
    const { r, c, r2, c2 } = merge
    const source = sheet.cells.get(r + ',' + c) || { text: '' }
    // 内容取自左上角，右边框和下边框可能分别保存在最右列和最下行。
    const edge = sheet.cells.get(r2 + ',' + c2)?.borders
    const cell = {
      ...source,
      borders: {
        ...source.borders,
        right:
          edge?.right || sheet.cells.get(r + ',' + c2)?.borders?.right || source.borders?.right,
        bottom:
          edge?.bottom || sheet.cells.get(r2 + ',' + c)?.borders?.bottom || source.borders?.bottom,
      },
    }
    const entry = { c: merge.c, cell, merge }
    for (let r = merge.r; r <= merge.r2; r++) {
      add(r, entry)
    }
  }
  for (const row of rows.values()) {
    // 同列的合并区域排在前面，随后用 covered 跳过被它遮住的普通单元格。
    row.sort((a, b) => a.c - b.c || Number(!!b.merge) - Number(!!a.merge))
    let covered = -1
    let n = 0
    for (const entry of row) {
      if (entry.c <= covered || (sheet.widths[entry.c] === 0 && !entry.merge)) {
        continue
      }
      row[n++] = entry
      covered = entry.merge?.c2 ?? entry.c
    }
    row.length = n
  }
  const index = {
    columns: axis(sheet.widths, sheet.cols, 64, 16384),
    lines: axis(sheet.heights, sheet.rows, 20, 1048576),
    rows,
  }
  indexes.set(sheet, index)
  return index
}

// 复用绘制索引，跳过被合并区覆盖的值和实际没有可见宽高的格子。
// BIFF 与 XML 的记录顺序不一定是阅读顺序。每张表只在首次查找时排序。
export function* visibleCells(sheets: Sheet[]) {
  for (const [sheet, model] of sheets.entries()) {
    const index = indexSheet(model)
    const xs = index.columns.offset
    const ys = index.lines.offset
    index.sorted ??= [...index.rows.keys()].sort((a, b) => a - b)
    for (const r of index.sorted) {
      for (const { c, cell, merge } of index.rows.get(r) ?? []) {
        if (
          (merge && merge.r !== r) ||
          !cell.text ||
          cell.bar?.hideValue ||
          ys((merge?.r2 ?? r) + 1) === ys(r) ||
          xs((merge?.c2 ?? c) + 1) === xs(c)
        ) {
          continue
        }
        yield { sheet, name: model.name, r, c, text: cell.text }
      }
    }
  }
}

export function* matchingCells(
  sheets: Sheet[],
  term: string,
  prefix = '',
  suffix = '',
): Generator<CellHit & { start: number }> {
  if (!term) {
    return
  }
  const pattern = literalSearch(term, true)
  for (const { sheet, name, r, c, text } of visibleCells(sheets)) {
    pattern.lastIndex = 0
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      const start = match.index
      if (text.endsWith(prefix, start) && text.startsWith(suffix, start + term.length)) {
        yield { sheet, name, address: address(c, r), r, c, start }
        break
      }
    }
  }
}

export function findCells(sheets: Sheet[], term: string) {
  return Array.from(matchingCells(sheets, term))
}

// 冻结区和滚动区共用工作表坐标。绘制时减去各区的滚动量，命中测试时再加回。
export function viewport(
  axis: Axis,
  origin: number,
  extent: number,
  scale: number,
  scroll: number,
  freeze: number,
) {
  const { offset, at, used, end, tail } = axis
  const size = Math.max(0, extent - origin) / scale
  // 冻结后若只剩 32 个 CSS 像素或更少，临时取消这一轴的冻结以保留滚动空间。
  const frozen =
    freeze >= 0 && freeze <= end && offset(freeze) < size - 32 / scale ? offset(freeze) : 0
  const limit = used <= size ? 0 : Math.min(offset(end), used + 2 * tail) - size
  const position = clamp(scroll, 0, limit)
  const bands: Band[] = []

  function band(start: number, stop: number, delta: number) {
    if (stop <= start) {
      return
    }
    const from = start + delta
    const to = stop + delta
    const indices = []
    for (let i = at(from); i < end && offset(i) < to;) {
      indices.push(i)
      i = i + 1 < end && offset(i + 1) === offset(i + 2) ? at(offset(i + 1)) : i + 1
    }
    if (indices.length) {
      bands.push({ start, stop, delta, indices })
    }
  }

  band(0, frozen, 0)
  band(frozen, size, position)

  function hit(value: number) {
    const relative = (value - origin) / scale
    return relative < 0 ? -1 : at(relative + (relative < frozen ? 0 : position))
  }

  return { offset, bands, frozen, origin, position, size, limit, hit }
}
