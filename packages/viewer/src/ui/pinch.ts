interface Target {
  surface: HTMLElement
  scale: number
  minimum: number
  apply(percent: number, x: number, y: number): void
}

function points(touches: TouchList) {
  const a = touches[0]
  const b = touches[1]
  if (touches.length !== 2 || !a || !b) {
    return
  }
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  }
}

// 单指交给原生滚动。双指移动时只变换现有画面，松手再重绘画布或重排正文。
export function bindPinch(
  workspace: HTMLElement,
  compact: MediaQueryList,
  signal: AbortSignal,
  begin: (x: number, y: number) => Target | undefined,
  indicate: (value: string) => void,
) {
  let finish: ((commit: boolean) => void) | undefined
  function cancel() {
    finish?.(false)
  }
  workspace.addEventListener(
    'touchstart',
    event => {
      cancel()
      if (!compact.matches || event.touches.length !== 2) {
        return
      }
      const start = points(event.touches)
      if (!start?.distance) {
        return
      }
      const target = begin(start.x, start.y)
      if (!target) {
        return
      }
      if (event.cancelable) {
        event.preventDefault()
      }
      const { surface, scale, minimum } = target
      const box = surface.getBoundingClientRect()
      surface.style.transformOrigin = start.x - box.left + 'px ' + (start.y - box.top) + 'px'
      let last = start
      let percent = scale
      const move = (event: TouchEvent) => {
        const next = points(event.touches)
        if (!next) {
          return
        }
        if (event.cancelable) {
          event.preventDefault()
        }
        last = next
        const value = Math.max(minimum, Math.min(200, (scale * next.distance) / start.distance))
        // 超大图片允许自动比例小于 10%，手动比例沿用 SDK 的下限。
        percent = value < 10 ? (value < (minimum + 10) / 2 ? minimum : 10) : Math.round(value)
        const dx = next.x - start.x
        const dy = next.y - start.y
        surface.style.transform =
          'translate(' + dx + 'px,' + dy + 'px) scale(' + value / scale + ')'
        indicate(percent + '%')
      }
      workspace.addEventListener('touchmove', move, { passive: false })
      finish = commit => {
        workspace.removeEventListener('touchmove', move)
        finish = undefined
        surface.style.transform = surface.style.transformOrigin = ''
        if (commit && last !== start) {
          target.apply(percent, last.x, last.y)
        }
      }
    },
    { signal, passive: false },
  )
  workspace.addEventListener('touchend', () => finish?.(true), { signal })
  workspace.addEventListener('touchcancel', cancel, { signal })
  window.addEventListener('resize', cancel, { signal })
  signal.addEventListener('abort', cancel, { once: true })
  return cancel
}

// 纯文本和 Markdown 缩放会重新换行。优先跟随指下的字符，没有文本时保留相对进度。
export function articleAnchor(article: HTMLElement, workspace: HTMLElement, x: number, y: number) {
  const caret = document.caretPositionFromPoint?.(x, y)
  const range = caret ? new Range() : document.caretRangeFromPoint?.(x, y)
  if (caret && range) {
    range.setStart(caret.offsetNode, caret.offset)
    range.collapse(true)
  }
  if (range && article.contains(range.startContainer) && range.getBoundingClientRect().height) {
    const offset = range.getBoundingClientRect().top - y
    return (clientY: number) =>
      workspace.scrollBy(0, range.getBoundingClientRect().top - offset - clientY)
  }
  const box = article.getBoundingClientRect()
  const fraction = (y - box.top) / box.height
  return (clientY: number) => {
    const next = article.getBoundingClientRect()
    workspace.scrollBy(0, next.top + fraction * next.height - clientY)
  }
}
