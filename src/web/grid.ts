import type { Sheet, Range, CellHit, GridState } from './sheet.js'
import { paintGrid, numericOverflow } from './grid-paint.js'
import {
  address,
  clamp,
  indexSheet,
  viewport,
  type Axis,
  type SheetIndex,
  type Viewport,
} from './grid-index.js'
import { bindGridGestures, type Point } from './grid-gestures.js'

export { findCells, type GridView, type Band, type Viewport } from './grid-index.js'

export function createGrid(container: HTMLElement, onZoom: (value: number) => void = () => {}) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;touch-action:none;user-select:none;outline-offset:-2px'
  canvas.tabIndex = 0
  const value = document.createElement('output')
  value.className = 'cellValue'
  container.append(canvas, value)
  const ctx = canvas.getContext('2d', { alpha: false })!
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
  const gestures = bindGridGestures(canvas, {
    view: () => sheet && { col, row, scale, height },
    refresh,
    zoom,
    select(x, y) {
      const r = row.hit(y)
      const c = col.hit(x)
      if (r >= 0 && r < index.lines.end && c >= 0 && c < index.columns.end) {
        select(r, c)
        refresh()
      }
    },
  })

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
    const width = index.columns.offset(selected.c2 + 1) - index.columns.offset(selected.c)
    value.hidden = !cell || !numericOverflow(ctx, cell, width)
    value.textContent = value.hidden ? '' : (cell?.text ?? '')
    canvas.setAttribute(
      'aria-label',
      sheet.name + ' ' + address(selected.c, selected.r) + ' ' + (cell?.text || '').slice(0, 200),
    )
  }

  function revealSelection() {
    function reveal(axis: Viewport, start: number, end: number) {
      const a = axis.offset(start)
      const b = axis.offset(end + 1)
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
      gestures.stop()
      select(hit.r, hit.c)
      match = true
      revealSelection()
    } else if (match) {
      match = false
      refresh()
    }
  }

  function show(value: Sheet, state: Partial<GridState> = {}) {
    gestures.reset()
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
    gestures.stop()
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
    gestures.stop()

    function step(axis: Axis, start: number, end: number, direction: number) {
      if (!direction) {
        return start
      }
      let i = direction > 0 ? end + 1 : start - 1
      while (i >= 0 && i < axis.end && axis.offset(i) === axis.offset(i + 1)) {
        i += direction
      }
      const viewport = axis === index.lines ? row : col
      // 表尾补出的空白行列可能超出滚动范围，不能把选区移到不可见的位置。
      return i < 0 || i >= axis.end || axis.offset(i) >= viewport.limit + viewport.size ? start : i
    }

    select(
      step(index.lines, selected.r, selected.r2, dy),
      step(index.columns, selected.c, selected.c2, dx),
    )

    revealSelection()
  }

  function destroy() {
    gestures.reset()
    cancelAnimationFrame(frame)
    observer.disconnect()
    value.remove()
    canvas.remove()
    sheet = undefined
  }

  return { show, getState, zoom, fit, highlight, destroy }
}
