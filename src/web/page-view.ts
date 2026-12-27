import { createWordPrint } from './word-print.js'
import { wordNavigation, type PagePosition } from './word-navigation.js'
import { createWordText } from './word-text.js'
import type { pictureStore } from './docx-images.js'
import type { Highlights, Page } from './model.js'
import { paint } from './paint.js'
import { revealMatch } from './search.js'

export type ZoomMode = 'auto' | 'manual' | 'fit'

// 同一文档的不同节可以横竖混排。只在窗口或缩放变化时读取一次视口尺寸。
export function measureView(workspace: HTMLElement, mode: ZoomMode, percent: number) {
  const style = getComputedStyle(workspace)
  const padding = parseFloat(style.paddingTop)
  const width =
    workspace.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const height = workspace.clientHeight - padding - parseFloat(style.paddingBottom)
  return {
    padding,
    height,
    scale(page: Page, slide = false) {
      let value = percent
      if (mode !== 'manual') {
        value = Math.floor((width * 100) / page.width)
        if (mode === 'auto') {
          value = Math.min(value, 100)
          if (slide) {
            value = Math.min(value, Math.floor((height * 100) / page.height))
          }
        }
      }
      return Math.max(10, Math.min(200, Math.round(value)))
    },
  }
}

interface WordOptions {
  workspace: HTMLElement
  paper: HTMLCanvasElement
  pages: Page[]
  pictures?: ReturnType<typeof pictureStore>
  highlights: (index: number) => Highlights | undefined
  select: (index: number, percent: number) => void
  warn: (warnings: string[]) => void
}

export function createWordView({
  workspace,
  paper,
  pages,
  pictures,
  highlights,
  select,
  warn,
}: WordOptions) {
  const stack = document.createElement('div')
  stack.id = 'wordPages'
  paper.replaceWith(stack)
  const canvases = new Map<number, HTMLCanvasElement>()
  let positions: PagePosition[] = []
  let current = 0
  let lastTop = 0
  let padding = 0
  let height = 0
  let frame = 0
  const printer = createWordPrint(pages, pictures)
  const navigation = wordNavigation(pages, workspace, () => positions, readingPage, render)
  const text = createWordText(stack, pages, navigation.link)

  // 页间距取上下内边距的大小。二分查找以页间空隙的中点为界。
  function pageAt(y: number) {
    let low = 0
    let high = positions.length - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (y < positions[mid + 1].top - padding / 2) {
        high = mid
      } else {
        low = mid + 1
      }
    }
    return low
  }

  function release(index: number, canvas: HTMLCanvasElement) {
    pictures?.hide(canvas)
    canvas.remove()
    canvas.width = canvas.height = 0
    canvases.delete(index)
  }

  function position(canvas: HTMLCanvasElement, index: number) {
    const { top, height, percent } = positions[index]
    canvas.style.top = top + 'px'
    canvas.style.height = height + 'px'
    canvas.style.width = pages[index].width * (percent / 100) + 'px'
  }

  function mount(index: number) {
    const existing = canvases.get(index)
    if (existing) {
      return existing
    }
    const canvas = index === 0 ? paper : document.createElement('canvas')
    canvas.width = canvas.height = 0
    canvas.hidden = false
    canvas.dataset.index = String(index)
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', '第 ' + (index + 1) + ' 页')
    position(canvas, index)
    canvases.set(index, canvas)
    // 向上回滚时也让 DOM 与页序一致。
    const next = [...stack.querySelectorAll('canvas')].find(c => Number(c.dataset.index) > index)
    stack.insertBefore(canvas, next ?? null)
    return canvas
  }

  function draw(index: number, redraw: boolean, promote = false) {
    const canvas = mount(index)
    const fresh = !canvas.width
    if (!fresh && !redraw && !promote) {
      return
    }
    const page = pages[index]
    const paintPage = () => paint(canvas, page, positions[index].percent / 100, highlights(index))
    if (fresh || redraw) {
      paintPage()
    }
    if (pictures?.lazy && (fresh || index === current)) {
      pictures.watch(
        canvas,
        page,
        () => {
          paintPage()
          if (pictures.warnings.length) {
            warn(pictures.warnings)
          }
        },
        index === current ? 'current' : 'page',
      )
    }
  }

  // 文档总高度由分页数据确定，画布的创建、移除和图片加载都不改变滚动范围。
  function render(index: number, redraw = false, reveal = false) {
    const previous = canvases.get(current)
    if (previous && current !== index) {
      previous.removeAttribute('id')
      previous.removeAttribute('aria-describedby')
    }
    const changed = current !== index || !previous
    current = index
    const active = mount(index)
    if (changed) {
      active.id = 'paper'
      active.setAttribute('aria-describedby', 'pageText')
    }
    if (reveal) {
      revealMatch(highlights(index), workspace, active, pages[index])
    }
    lastTop = workspace.scrollTop
    const start = lastTop - padding
    const end = start + workspace.clientHeight
    // 普通页面提前绘制视口外一小段。大图只为实际可见的纸张保留原尺寸位图。
    const buffer = pictures?.lazy ? 0 : 96
    const first = pageAt(start - buffer + padding / 2 + 0.5)
    const last = pageAt(end + buffer - padding / 2 - 0.5)
    for (const [i, canvas] of canvases) {
      if (i !== index && (i < first || i > last)) {
        release(i, canvas)
      }
    }
    // 先释放离屏位图，再把可用的细节像素额度分配给当前页。
    draw(index, redraw, changed)
    for (let i = first; i <= last; i++) {
      if (i !== index) {
        draw(i, redraw)
      }
    }
    text.update(positions, canvases)
    if (changed || redraw || reveal) {
      select(index, positions[index].percent)
    }
  }

  function readingPage() {
    const top = workspace.scrollTop
    // 跳页、缩放和查找已同步定位，浏览器后发的 scroll 不应覆盖指定页。
    if (top === lastTop || !positions.length) {
      return current
    }
    // 视口增高会自动收短滚动范围。浏览器将位置压到新边界时，仍保留所选页。
    if (top < lastTop && top + workspace.clientHeight >= workspace.scrollHeight - 1) {
      return current
    }
    if (top <= 0) {
      return 0
    }
    return top + workspace.clientHeight >= workspace.scrollHeight - 1
      ? pages.length - 1
      : pageAt(top + height / 2)
  }

  function onScroll() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0
        if (workspace.scrollTop !== lastTop) {
          render(readingPage())
        }
      })
    }
  }
  workspace.addEventListener('scroll', onScroll)

  return {
    resize(view: ReturnType<typeof measureView>, reveal = false) {
      // 滚动和工具栏操作可能发生在同一帧，先读取实际位置。
      const index = readingPage()
      const old = positions[index]
      const offset = old && workspace.scrollTop - old.top
      const anchor = old && (offset + height / 2) / old.height
      height = view.height
      padding = view.padding
      let top = 0
      positions = pages.map(page => {
        const percent = view.scale(page)
        const position = { top, height: page.height * (percent / 100), percent }
        top += position.height + padding
        return position
      })
      stack.style.height = top - padding + 'px'
      // 旧画布若仍在新文末之外，浏览器会在滚动定位后再次修正 scrollTop。
      for (const [i, canvas] of canvases) {
        position(canvas, i)
      }
      const page = positions[index]
      // 页首保持对齐，其余位置以阅读区中心的页内相对位置为锚点。
      const y =
        old && Math.abs(offset) > 1
          ? (anchor >= 0 && anchor <= 1 ? anchor : 0.5) * page.height - height / 2
          : 0
      workspace.scrollTo(old ? workspace.scrollLeft : 0, page.top + y)
      render(index, true, reveal)
    },
    go(index: number, redraw: boolean) {
      const page = positions[index]
      workspace.scrollTo(0, page.top - Math.max(0, (height - page.height) / 2))
      render(index, redraw, true)
    },
    redraw() {
      render(readingPage(), true)
    },
    destroy() {
      workspace.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
      printer.destroy()
      text.destroy()
      navigation.destroy()
      for (const [i, canvas] of canvases) {
        release(i, canvas)
      }
      paper.id = 'paper'
      paper.setAttribute('aria-describedby', 'pageText')
      paper.style.top = ''
      delete paper.dataset.index
      paper.hidden = true
      stack.replaceWith(paper)
    },
  }
}
