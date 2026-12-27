import type { Notice } from '../sdk/protocol.js'
import type { Highlights } from './model.js'
import type { Content, Pictures } from './prepare.js'
import { byId } from './dom.js'
import { paint } from './paint.js'
import { createWordView, measureView, type ZoomMode } from './page-view.js'
import { createThumbnails } from './thumbnails.js'
import { revealMatch } from './search.js'

interface PageHost {
  paper: HTMLCanvasElement
  workspace: HTMLElement
  setScale: (percent: number) => void
  highlights: (index: number) => Highlights | undefined
  showWarnings: (items: string[]) => void
  notify: (event: Notice) => void
  collapse: () => void
}

export function createPagination(
  { pages, word, pdf }: Extract<Content, { kind: 'pages' }>,
  pictures: Pictures | undefined,
  host: PageHost,
) {
  const { paper, workspace, highlights, showWarnings, notify, collapse } = host
  let current = -1
  let scale = 100
  let mode: ZoomMode = 'auto'
  const thumbs = createThumbnails(
    pages,
    index => {
      go(index)
      collapse()
    },
    showWarnings,
    pictures,
    pdf,
  )
  function setScale(percent: number) {
    scale = percent
    host.setScale(percent)
  }
  const wordView = word
    ? createWordView({
        workspace,
        paper,
        pages,
        pictures,
        highlights,
        select(index, percent) {
          setScale(percent)
          selectPage(index)
        },
        warn: showWarnings,
      })
    : undefined
  byId('total').textContent = String(pages.length)

  function zoom(percent: number, nextMode: ZoomMode, reveal = true) {
    mode = nextMode
    const view = measureView(workspace, mode, percent)
    if (wordView) {
      wordView.resize(view, reveal)
      return
    }
    const page = pages[current]
    if (!page) {
      return
    }
    setScale(view.scale(page, !pdf))
    const marks = highlights(current)
    if (pdf) {
      pdf.render(paper, current, scale / 100, marks)
    } else {
      paint(paper, page, scale / 100, marks)
    }
    revealMatch(marks, workspace, paper, page)
  }

  // 滚动跨页与显式翻页共用状态同步，避免在滚动中再次跳转或改变焦点。
  function selectPage(next: number) {
    const page = pages[next]
    if (!page) {
      return
    }
    byId('page', 'input').value = String(next + 1)
    if (current === next) {
      thumbs.reveal()
      return
    }
    current = next
    thumbs.select(current)
    byId('prev', 'button').disabled = current === 0
    byId('next', 'button').disabled = current === pages.length - 1
    byId('pageText').textContent = page.rows
      .map(row => row.items.map(i => i.text).join(''))
      .filter(Boolean)
      .join('\n')
    notify({ type: 'pageChange', detail: { page: current + 1, total: pages.length } })
  }

  function go(index: number, searchChanged = false) {
    const next = Math.max(0, Math.min(pages.length - 1, index))
    if (wordView) {
      wordView.go(next, searchChanged)
    } else {
      showPage(next, scale)
    }
  }
  function showPage(index: number, percent: number) {
    selectPage(index)
    paper.setAttribute('aria-label', '第 ' + (current + 1) + ' 页')
    paper.hidden = false
    workspace.scrollTo(0, 0)
    zoom(percent, mode)
    const page = pages[index]
    if (pictures?.lazy && page) {
      pictures.watch(null, page, () => {
        if (index !== current) {
          return
        }
        paint(paper, page, scale / 100, highlights(index))
        if (pictures?.warnings.length) {
          showWarnings(pictures.warnings)
        }
      })
    }
  }

  return {
    kind: 'pages' as const,
    get current() {
      return current
    },
    count: pages.length,
    go,
    zoom,
    reveal: thumbs.reveal,
    step(delta: number) {
      const target = current + delta
      if (target >= 0 && target < pages.length) {
        go(target)
      }
    },
    start(percent: number, initial: ZoomMode) {
      mode = initial
      if (wordView) {
        zoom(percent, initial, false)
      } else {
        showPage(0, percent)
      }
    },
    resize() {
      if (wordView || mode !== 'manual') {
        zoom(scale, mode, false)
      }
    },
    redraw() {
      if (wordView) {
        wordView.redraw()
      } else {
        zoom(scale, mode)
      }
    },
    destroy() {
      thumbs.destroy()
      wordView?.destroy()
    },
  }
}
