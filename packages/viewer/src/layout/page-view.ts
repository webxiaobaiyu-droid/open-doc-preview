import type { DisplayOptions } from '@open-doc-preview/sdk'
import type { PdfDocument } from '../renderers/pdf/pdf.js'
import { createWordPrint } from '../features/print/word-print.js'
import { wordNavigation, type WordLocation } from '../renderers/word/word-navigation.js'
import { createPageText } from '../renderers/word/word-text.js'
import type { pictureStore } from '../renderers/image/picture-store.js'
import type { Highlights, Page } from '@open-doc-preview/core/model'
import { paint } from '../renderers/paint.js'
import { revealMatch } from '../features/search/search.js'
import { pagePositions, type measureView } from './page-geometry.js'

export { measureView, type ZoomMode } from './page-geometry.js'

export interface PageAnchor {
  index: number
  x: number
  y: number
  clientX: number
  clientY: number
}

interface PageOptions {
  word?: boolean
  pdf?: PdfDocument | undefined
  options?: DisplayOptions
  workspace: HTMLElement
  paper: HTMLCanvasElement
  pages: Page[]
  pictures?: ReturnType<typeof pictureStore> | undefined
  highlights: (index: number) => Highlights | undefined
  pageMark?: (index: number) => 'active' | 'secondary' | undefined
  select: (index: number, percent: number) => void
  read?: ((index: number, y: number) => void) | undefined
  warn: (warnings: string[]) => void
}

export function createPageView({
  word = true,
  pdf,
  options = {},
  workspace,
  paper,
  pages,
  pictures,
  highlights,
  pageMark,
  select,
  read,
  warn,
}: PageOptions) {
  const stack = document.createElement('div')
  stack.id = word ? 'wordPages' : 'documentPages'
  stack.className = 'pageStack'
  paper.replaceWith(stack)
  const canvases = new Map<number, HTMLCanvasElement>()
  const positions = pagePositions(pages, !word && !pdf, options)
  let current = 0
  let lastTop = 0
  let frame = 0
  let printer: ReturnType<typeof createWordPrint> | undefined
  const readingPage = () => positions.readingPage(workspace, lastTop, current)
  let target: WordLocation | undefined
  const navigation = word
    ? wordNavigation(pages, workspace, location, (next, returning) => {
        target = returning ? next.target : next
        move(next, returning ? 0 : 24, false)
      })
    : undefined
  const text = navigation || pdf ? createPageText(stack, positions.at, navigation?.link) : undefined

  function location() {
    const index = readingPage()
    const { top, percent } = positions.at(index)
    // 视口跨页时，上边缘可能位于所选页之前。
    return {
      index,
      target: workspace.scrollTop === lastTop ? target : undefined,
      x: (Math.max(0, workspace.scrollLeft) * 100) / percent,
      y: ((workspace.scrollTop - top) * 100) / percent,
    }
  }

  function move({ index, x, y }: WordLocation, inset: number, redraw: boolean) {
    const { top, percent, height } = positions.at(index)
    if (options.continuous === false) {
      stack.style.height = height + 'px'
      mount(index)
    }
    workspace.scrollTo((x * percent) / 100 - inset, top + (y * percent) / 100 - inset)
    render(index, redraw)
  }

  function release(index: number, canvas: HTMLCanvasElement) {
    pdf?.hide(canvas)
    pictures?.hide(canvas)
    canvas.remove()
    canvas.width = canvas.height = 0
    canvases.delete(index)
  }

  function position(canvas: HTMLCanvasElement, index: number) {
    const { top, height, percent, page } = positions.at(index)
    canvas.style.top = top + 'px'
    canvas.style.height = height + 'px'
    canvas.style.width = page.width * (percent / 100) + 'px'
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
    const { page } = positions.at(index)
    const mark = pageMark?.(index)
    if (mark) {
      canvas.dataset.citation = mark
    } else {
      delete canvas.dataset.citation
    }
    const scale = positions.at(index).percent / 100
    if (pdf) {
      canvas.classList.remove('textPage')
      if (fresh || redraw) {
        pdf.render(canvas, index, scale, highlights(index))
      }
      return
    }
    const paintPage = () =>
      paint(canvas, page, positions.at(index).percent / 100, highlights(index))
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
    const single = options.continuous === false
    if (single) {
      stack.style.height = positions.at(index).height + 'px'
    }
    const active = mount(index)
    if (changed) {
      active.id = 'paper'
      active.setAttribute('aria-describedby', 'pageText')
    }
    if (reveal) {
      revealMatch(highlights(index), workspace, active, positions.at(index).page)
    }
    lastTop = workspace.scrollTop
    const { first, last } = single
      ? { first: index, last: index }
      : positions.visible(lastTop, workspace.clientHeight, !!pictures?.lazy)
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
    text?.update(canvases)
    if (read) {
      const { top, percent } = positions.at(index)
      // 末页不一定能把目标滚到视口顶部。手动滚动之前保留明确选中的标题。
      const atEnd = lastTop > 0 && lastTop + workspace.clientHeight >= workspace.scrollHeight - 1
      const y = atEnd ? Infinity : ((lastTop - top + 25) * 100) / percent
      read(index, target?.index === index ? target.y : y)
    }
    if (changed || redraw || reveal) {
      select(index, positions.at(index).percent)
    }
  }

  function onScroll() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0
        if (workspace.scrollTop !== lastTop) {
          target = undefined
          render(readingPage())
        }
      })
    }
  }
  workspace.addEventListener('scroll', onScroll)

  return {
    follow: navigation?.follow,
    position(this: void) {
      const { index, x, y } = location()
      return { page: index + 1, x, y }
    },
    restore(this: void, index: number, x: number, y: number) {
      target = undefined
      move({ index, x, y }, 0, true)
    },
    // 两指中心可能落在邻页，横竖混排时每页的自动比例也不同。
    pinchAt(clientX: number, clientY: number) {
      const index =
        options.continuous === false
          ? current
          : positions.pageAt(clientY - stack.getBoundingClientRect().top)
      const { percent, page } = positions.at(index)
      const box = mount(index).getBoundingClientRect()
      return {
        surface: stack,
        scale: percent,
        page,
        anchor: { index, x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height },
      }
    },
    resize(view: ReturnType<typeof measureView>, reveal = false, anchor?: PageAnchor) {
      if (word && options.showPrint !== false) {
        printer ??= createWordPrint(pages, options, pictures)
      } else {
        printer?.destroy()
        printer = undefined
      }
      // 滚动和工具栏操作可能发生在同一帧，先读取实际位置。
      const index = anchor?.index ?? readingPage()
      if (anchor || workspace.scrollTop !== lastTop) {
        target = undefined
      }
      const next = positions.resize(view, index, workspace.scrollTop)
      stack.style.height = next.height + 'px'
      // 旧画布若仍在新文末之外，浏览器会在滚动定位后再次修正 scrollTop。
      for (const [i, canvas] of canvases) {
        position(canvas, i)
      }
      if (anchor) {
        const box = mount(index).getBoundingClientRect()
        workspace.scrollBy(
          box.left + box.width * anchor.x - anchor.clientX,
          box.top + box.height * anchor.y - anchor.clientY,
        )
        render(index, true)
      } else if (target && target.index === index) {
        move(target, 24, true)
      } else {
        workspace.scrollTo(next.initial ? 0 : workspace.scrollLeft, next.scrollTop)
        render(index, true, reveal)
      }
    },
    go(index: number, redraw: boolean) {
      target = undefined
      workspace.scrollTo(0, positions.pageTop(index))
      render(index, redraw, true)
    },
    redraw() {
      render(readingPage(), true)
    },
    destroy() {
      workspace.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
      printer?.destroy()
      text?.destroy()
      navigation?.destroy()
      for (const [i, canvas] of canvases) {
        release(i, canvas)
      }
      paper.id = 'paper'
      paper.setAttribute('aria-describedby', 'pageText')
      paper.style.top = ''
      delete paper.dataset.index
      delete paper.dataset.citation
      paper.hidden = true
      stack.replaceWith(paper)
    },
  }
}

// 保留原来的 Word 模块入口。
export { createPageView as createWordView }
