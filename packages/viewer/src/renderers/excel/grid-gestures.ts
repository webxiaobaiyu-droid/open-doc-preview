import { clamp, type Viewport } from './grid-index.js'

export interface Point {
  x: number
  y: number
  distance?: number
}

interface GridHost {
  view: () => { col: Viewport; row: Viewport; scale: number; height: number } | undefined
  refresh: (x: number, y: number) => void
  zoom: (percent: number, center: Point, previous?: Point) => void
  select: (x: number, y: number, extend: boolean) => void
}

// 手势只持有指针和惯性状态。每次事件重新读取当前视口，切表或销毁时终止未完成的手势。
export function bindGridGestures(
  canvas: HTMLCanvasElement,
  { view, refresh, zoom, select }: GridHost,
) {
  const pointers = new Map<number, Point>()
  let glide = 0
  let drag: Point
  let moving = false
  let vx = 0
  let vy = 0
  let last = 0

  function stop() {
    cancelAnimationFrame(glide)
    glide = vx = vy = 0
  }

  function point(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  canvas.addEventListener(
    'wheel',
    event => {
      const state = view()
      if (!state) {
        return
      }
      const { scale, col, row, height } = state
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
    if (!a || !b) {
      return a ?? drag
    }
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
  }

  canvas.onpointerdown = event => {
    if (!view() || event.button !== 0 || pointers.size >= 2) {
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
    const state = view()
    if (!state || !pointers.has(event.pointerId)) {
      return
    }
    const { col, row, scale } = state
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
    const before = view()
    if (!before) {
      return
    }
    const dt = clamp(now - last, 1, 40)
    const friction = Math.exp(-dt / 240)
    const x = before.col.position
    const y = before.row.position
    refresh(x + vx * dt, y + vy * dt)
    const after = view()
    if (!after) {
      return
    }
    vx = x === after.col.position ? 0 : vx * friction
    vy = y === after.row.position ? 0 : vy * friction
    last = now
    if (Math.hypot(vx, vy) * after.scale > 0.02) {
      glide = requestAnimationFrame(coast)
    }
  }

  canvas.onpointercancel = canvas.onpointerup = event => {
    if (!pointers.delete(event.pointerId) || pointers.size || event.type === 'pointercancel') {
      return
    }
    if (!moving) {
      select(drag.x, drag.y, event.shiftKey)
    } else if (event.pointerType === 'touch' && performance.now() - last < 90) {
      glide = requestAnimationFrame(coast)
    }
  }

  function reset() {
    stop()
    pointers.clear()
  }
  return { reset, stop }
}
