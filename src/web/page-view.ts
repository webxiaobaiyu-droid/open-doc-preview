import type { DisplayOptions } from '../sdk/index.js'
import type { PdfDocument } from './pdf.js'
import { createWordPrint } from './word-print.js'
import { wordNavigation } from './word-navigation.js'
import { createWordText } from './word-text.js'
import type { pictureStore } from './picture-store.js'
import type { Highlights, Page } from './model.js'
import { paint } from './paint.js'
import { revealMatch } from './search.js'
import { pagePositions, type measureView } from './page-geometry.js'

export { measureView, type ZoomMode } from './page-geometry.js'

interface PageOptions {
  word?: boolean
  pdf?: PdfDocument | undefined
  options?: DisplayOptions
  workspace: HTMLElement
  paper: HTMLCanvasElement
  pages: Page[]
  pictures?: ReturnType<typeof pictureStore> | undefined
  highlights: (index: number) => Highlights | undefined
  select: (index: number, percent: number) => void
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
  select,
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
  const navigation = word
    ? wordNavigation(pages, workspace, positions.at, readingPage, render)
    : undefined
  const text = navigation ? createWordText(stack, positions.at, navigation.link) : undefined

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
    const scale = positions.at(index).percent / 100
    if (pdf) {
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
    if (changed || redraw || reveal) {
      select(index, positions.at(index).percent)
    }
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
      if (word && options.showPrint !== false) {
        printer ??= createWordPrint(pages, pictures)
      } else {
        printer?.destroy()
        printer = undefined
      }
      // 滚动和工具栏操作可能发生在同一帧，先读取实际位置。
      const index = readingPage()
      const next = positions.resize(view, index, workspace.scrollTop)
      stack.style.height = next.height + 'px'
      // 旧画布若仍在新文末之外，浏览器会在滚动定位后再次修正 scrollTop。
      for (const [i, canvas] of canvases) {
        position(canvas, i)
      }
      workspace.scrollTo(next.initial ? 0 : workspace.scrollLeft, next.scrollTop)
      render(index, true, reveal)
    },
    go(index: number, redraw: boolean) {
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
      paper.hidden = true
      stack.replaceWith(paper)
    },
  }
}

// 保留原来的 Word 模块入口。
export { createPageView as createWordView }
