import type { Cell, Sheet, Range, CellHit, GridState } from './sheet.js'
import { paintGrid, address, numericOverflow } from './grid-paint.js'

type Axis = ReturnType<typeof axis>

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

interface SheetIndex {
  columns: Axis
  lines: Axis
  rows: Map<number, IndexedCell[]>
  sorted?: number[]
}

interface Point {
  x: number
  y: number
  distance?: number
}

export interface GridView {
  sheet: Sheet
  index: SheetIndex
  selected: Range
  match: boolean
  col: Viewport
  row: Viewport
  scale: number
  width: number
  height: number
  dpr: number
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const indexes = new WeakMap<Sheet, SheetIndex>()

// 前缀和记录未缩放的行列边界。缩放只改变视口，可以复用同一份索引。
function axis(sizes: number[], count: number, tail: number, max: number) {
  const end = Math.min(max, count + Math.ceil(40000 / tail))
  const offsets = new Float64Array(end + 1)
  for (let i = 0; i < end; i++) {
    offsets[i + 1] = offsets[i] + (sizes[i] ?? tail)
  }

  function at(pixel: number) {
    // 取结束边界严格大于 pixel 的第一项，恰好跳过连续的零宽列或零高行。
    let lo = 0
    let hi = end
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (offsets[mid + 1] <= pixel) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    return lo
  }

  return { offsets, at, end, used: offsets[count], tail }
}

function indexSheet(sheet: Sheet) {
  if (!indexes.has(sheet)) {
    const rows = new Map<number, IndexedCell[]>()
    for (const [key, cell] of sheet.cells) {
      if (!cell.text && !cell.fill && !Object.keys(cell.borders || {}).length) {
        continue
      }
      const [r, c] = key.split(',').map(Number)
      if (!rows.has(r)) {
        rows.set(r, [])
      }
      rows.get(r)!.push({ c, cell })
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
            edge?.bottom ||
            sheet.cells.get(r2 + ',' + c)?.borders?.bottom ||
            source.borders?.bottom,
        },
      }
      const entry = { c: merge.c, cell, merge }
      for (let r = merge.r; r <= merge.r2; r++) {
        if (!rows.has(r)) {
          rows.set(r, [])
        }
        rows.get(r)!.push(entry)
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
    indexes.set(sheet, {
      columns: axis(sheet.widths, sheet.cols, 64, 16384),
      lines: axis(sheet.heights, sheet.rows, 20, 1048576),
      rows,
    })
  }
  return indexes.get(sheet)!
}

// 复用绘制索引，跳过被合并区覆盖的值和实际没有可见宽高的格子。
// BIFF 与 XML 的记录顺序不一定是阅读顺序。每张表只在首次查找时排序。
export function findCells(sheets: Sheet[], term: string) {
  const hits: CellHit[] = []
  if (!term) {
    return hits
  }
  const query = term.toLowerCase()
  for (const [sheet, model] of sheets.entries()) {
    const index = indexSheet(model)
    const xs = index.columns.offsets
    const ys = index.lines.offsets
    index.sorted ??= [...index.rows.keys()].sort((a, b) => a - b)
    for (const r of index.sorted) {
      for (const { c, cell, merge } of index.rows.get(r)!) {
        if (
          (merge && merge.r !== r) ||
          !cell.text ||
          cell.bar?.hideValue ||
          ys[(merge?.r2 ?? r) + 1] === ys[r] ||
          xs[(merge?.c2 ?? c) + 1] === xs[c]
        ) {
          continue
        }
        if (cell.text.toLowerCase().includes(query)) {
          hits.push({ sheet, name: model.name, address: address(c, r), r, c })
        }
      }
    }
  }
  return hits
}

// 冻结区和滚动区共用工作表坐标。绘制时减去各区的滚动量，命中测试时再加回。
function viewport(
  axis: Axis,
  origin: number,
  extent: number,
  scale: number,
  scroll: number,
  freeze: number,
) {
  const { offsets, at, used, end, tail } = axis
  const size = Math.max(0, extent - origin) / scale
  // 冻结后若只剩 32 个 CSS 像素或更少，临时取消这一轴的冻结以保留滚动空间。
  const frozen = offsets[freeze] < size - 32 / scale ? offsets[freeze] : 0
  const limit = used <= size ? 0 : Math.min(offsets[end], used + 2 * tail) - size
  const position = clamp(scroll, 0, limit)
  const bands: Band[] = []

  function band(start: number, stop: number, delta: number) {
    if (stop <= start) {
      return
    }
    const from = start + delta
    const to = stop + delta
    const indices = []
    for (let i = at(from); i < end && offsets[i] < to;) {
      indices.push(i)
      i = offsets[i + 1] === offsets[i + 2] ? at(offsets[i + 1]) : i + 1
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

  return { offsets, bands, frozen, origin, position, size, limit, hit }
}

export function createGrid(container: HTMLElement, onZoom: (value: number) => void = () => {}) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;touch-action:none;user-select:none;outline-offset:-2px'
  canvas.tabIndex = 0
  const value = document.createElement('output')
  value.className = 'cellValue'
  container.append(canvas, value)
  const ctx = canvas.getContext('2d', { alpha: false })!
  const pointers = new Map<number, Point>()
  let sheet: Sheet | undefined
  let index: SheetIndex
  let selected: Range
  let match: boolean
  let col: Viewport
  let row: Viewport
  let scale = 1
  let width: number
  let height: number
  let dpr: number
  let frame = 0
  let glide = 0
  let drag: Point
  let moving = false
  let vx = 0
  let vy = 0
  let last = 0

  function draw() {
    frame = 0
    // 改画布尺寸会清空像素。与重绘放在同一帧，避免查找栏展开时闪过空白页。
    if (canvas.width !== Math.round(width * dpr)) {
      canvas.width = Math.round(width * dpr)
    }
    if (canvas.height !== Math.round(height * dpr)) {
      canvas.height = Math.round(height * dpr)
    }
    if (sheet && width && height) {
      paintGrid(ctx, { sheet, index, selected, match, col, row, scale, width, height, dpr })
    }
  }

  function refresh(x = col?.position || 0, y = row?.position || 0) {
    if (!sheet) {
      return
    }
    const gutter = Math.max(28, 10 + String(sheet.rows).length * 7)
    col = viewport(index.columns, gutter, width, scale, x, sheet.freezeCols || 0)
    row = viewport(index.lines, 20, height, scale, y, sheet.freezeRows || 0)
    if (!frame) {
      frame = requestAnimationFrame(draw)
    }
  }

  function resize() {
    width = container.clientWidth
    height = container.clientHeight
    dpr = Math.min(devicePixelRatio, Math.sqrt(16000000 / Math.max(1, width * height)))
    refresh()
    if (match) {
      revealSelection()
    }
  }

  const observer = new ResizeObserver(resize)
  observer.observe(container)

  function select(r: number, c: number) {
    if (!sheet) {
      return
    }
    match = false
    const merge = sheet.merges.find(m => m.r <= r && m.r2 >= r && m.c <= c && m.c2 >= c)
    selected = merge || { r, c, r2: r, c2: c }
    const cell = sheet.cells.get(selected.r + ',' + selected.c)
    const width = index.columns.offsets[selected.c2 + 1] - index.columns.offsets[selected.c]
    value.hidden = !cell || !numericOverflow(ctx, cell, width)
    value.textContent = value.hidden ? '' : (cell?.text ?? '')
    canvas.setAttribute(
      'aria-label',
      sheet.name + ' ' + address(selected.c, selected.r) + ' ' + (cell?.text || '').slice(0, 200),
    )
  }

  function revealSelection() {
    function reveal(axis: Viewport, start: number, end: number) {
      const a = axis.offsets[start]
      const b = axis.offsets[end + 1]
      if (a < axis.frozen) {
        // 跨冻结线的合并格需要把滚动区的首段也带回视口。
        return b > axis.frozen ? 0 : axis.position
      }
      return Math.min(a - axis.frozen, Math.max(axis.position, b - axis.size))
    }
    refresh(reveal(col, selected.c, selected.c2), reveal(row, selected.r, selected.r2))
  }

  function highlight(hit: CellHit | null) {
    if (hit) {
      stop()
      select(hit.r, hit.c)
      match = true
      revealSelection()
    } else if (match) {
      match = false
      refresh()
    }
  }

  function stop() {
    cancelAnimationFrame(glide)
    glide = vx = vy = 0
  }

  function show(value: Sheet, state: Partial<GridState> = {}) {
    stop()
    pointers.clear()
    sheet = value
    index = indexSheet(sheet)
    scale = clamp((state?.zoom || 100) / 100, 0.1, 3)
    const active = state?.activeCell || sheet.activeCell || { r: 0, c: 0 }
    select(active.r, active.c)
    resize()
    refresh(state?.x || 0, state?.y || 0)
    onZoom(Math.round(scale * 100))
  }

  function getState() {
    return (
      sheet && {
        zoom: scale * 100,
        x: col.position,
        y: row.position,
        activeCell: { r: selected.r, c: selected.c },
      }
    )
  }

  // 补偿手势中心的移动和缩放，尽量让同一个工作表坐标始终位于双指中心。
  function zoom(percent: number, center?: Point, previous = center) {
    if (!sheet) {
      return
    }
    stop()
    const next = clamp(percent / 100, 0.1, 3)

    function shift(axis: Viewport, key: 'x' | 'y') {
      if (!center || !previous || previous[key] < axis.origin + axis.frozen * scale) {
        return axis.position
      }
      return (
        axis.position + (previous[key] - axis.origin) / scale - (center[key] - axis.origin) / next
      )
    }

    const x = shift(col, 'x')
    const y = shift(row, 'y')
    scale = next
    refresh(x, y)
    if (match && !center) {
      revealSelection()
    }
    onZoom(Math.round(scale * 100))
  }

  function fit() {
    if (!sheet) {
      return
    }
    zoom(index.columns.used ? Math.floor((100 * (width - col.origin)) / index.columns.used) : 100)
    if (!match) {
      refresh(0, row.position)
    }
  }

  // 方向键跳过隐藏行列，每个合并区域只停一次。
  canvas.onkeydown = event => {
    if (!sheet || event.metaKey || event.ctrlKey || event.altKey) {
      return
    }
    const { key } = event
    const dx = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft')
    const dy = Number(key === 'ArrowDown') - Number(key === 'ArrowUp')
    if (!dx && !dy) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    stop()

    function step(axis: Axis, start: number, end: number, direction: number) {
      if (!direction) {
        return start
      }
      let i = direction > 0 ? end + 1 : start - 1
      while (i >= 0 && i < axis.end && axis.offsets[i] === axis.offsets[i + 1]) {
        i += direction
      }
      const viewport = axis === index.lines ? row : col
      // 表尾补出的空白行列可能超出滚动范围，不能把选区移到不可见的位置。
      return i < 0 || i >= axis.end || axis.offsets[i] >= viewport.limit + viewport.size ? start : i
    }

    select(
      step(index.lines, selected.r, selected.r2, dy),
      step(index.columns, selected.c, selected.c2, dx),
    )

    revealSelection()
  }

  function point(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  canvas.addEventListener(
    'wheel',
    event => {
      if (!sheet) {
        return
      }
      event.preventDefault()
      stop()
      const delta = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1
      if (event.ctrlKey || event.metaKey) {
        zoom(scale * 100 * Math.exp(-event.deltaY * delta * 0.006), point(event))
        return
      }
      const swap = event.shiftKey && !event.deltaX
      refresh(
        col.position + ((swap ? event.deltaY : event.deltaX) * delta) / scale,
        row.position + ((swap ? 0 : event.deltaY) * delta) / scale,
      )
    },
    { passive: false },
  )

  function gesture(): Point {
    const [a, b] = pointers.values()
    if (!b) {
      return a
    }
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
  }

  canvas.onpointerdown = event => {
    if (!sheet || event.button !== 0 || pointers.size >= 2) {
      return
    }
    stop()
    if (event.isTrusted) {
      canvas.setPointerCapture(event.pointerId)
    }
    drag = point(event)
    pointers.set(event.pointerId, drag)
    moving = pointers.size === 2
    last = performance.now()
  }
  canvas.onpointermove = event => {
    if (!pointers.has(event.pointerId)) {
      return
    }
    const prev = gesture()
    const now = point(event)
    if (!moving && Math.hypot(now.x - drag.x, now.y - drag.y) < 4) {
      return
    }
    pointers.set(event.pointerId, now)
    moving = true
    if (pointers.size === 2) {
      const center = gesture()
      if (prev.distance && center.distance) {
        zoom((scale * 100 * center.distance) / prev.distance, center, prev)
      }
    } else {
      const dx = (prev.x - now.x) / scale
      const dy = (prev.y - now.y) / scale
      const dt = Math.max(8, performance.now() - last)
      vx = vx * 0.5 + (dx / dt) * 0.5
      vy = vy * 0.5 + (dy / dt) * 0.5
      refresh(col.position + dx, row.position + dy)
    }
    last = performance.now()
  }

  function coast(now: number) {
    const dt = clamp(now - last, 1, 40)
    const friction = Math.exp(-dt / 240)
    const x = col.position
    const y = row.position
    refresh(x + vx * dt, y + vy * dt)
    vx = x === col.position ? 0 : vx * friction
    vy = y === row.position ? 0 : vy * friction
    last = now
    if (Math.hypot(vx, vy) * scale > 0.02) {
      glide = requestAnimationFrame(coast)
    }
  }

  canvas.onpointercancel = canvas.onpointerup = event => {
    if (!pointers.delete(event.pointerId) || pointers.size || event.type === 'pointercancel') {
      return
    }
    if (!moving) {
      const r = row.hit(drag.y)
      const c = col.hit(drag.x)
      if (r >= 0 && r < index.lines.end && c >= 0 && c < index.columns.end) {
        select(r, c)
        refresh()
      }
    } else if (event.pointerType === 'touch' && performance.now() - last < 90) {
      glide = requestAnimationFrame(coast)
    }
  }

  function destroy() {
    stop()
    cancelAnimationFrame(frame)
    observer.disconnect()
    value.remove()
    canvas.remove()
    sheet = undefined
  }

  return { show, getState, zoom, fit, highlight, destroy }
}
