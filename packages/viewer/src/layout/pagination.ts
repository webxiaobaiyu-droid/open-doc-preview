import type { DisplayOptions } from '@open-doc-preview/sdk'
import type { Notice } from '@open-doc-preview/sdk/protocol'
import type { Highlights } from '@open-doc-preview/core/model'
import type { Content, Pictures } from '../documents/prepare.js'
import { byId } from '../ui/dom.js'
import { createPageView, measureView, type PageAnchor, type ZoomMode } from './page-view.js'
import { createThumbnails } from '../ui/thumbnails.js'
import { createWordOutline } from '../renderers/word/word-outline.js'
import { createImageRotation } from '../renderers/image/image-rotation.js'

interface PageHost {
  paper: HTMLCanvasElement
  workspace: HTMLElement
  setScale: (percent: number) => void
  highlights: (index: number) => Highlights | undefined
  pageMark: (index: number) => 'active' | 'secondary' | undefined
  showWarnings: (items: string[]) => void
  notify: (event: Notice) => void
  indicate: (value: string) => void
  collapse: () => void
}

export function createPagination(
  { pages, word, pdf, image }: Extract<Content, { kind: 'pages' }>,
  pictures: Pictures | undefined,
  host: PageHost,
  options: DisplayOptions,
) {
  const { paper, workspace, highlights, showWarnings, notify, collapse } = host
  let current = -1
  let scale = 100
  let mode: ZoomMode = 'auto'
  const rotation = image && pages[0] ? createImageRotation(pages[0], workspace) : undefined
  byId('rotateImage').hidden = !rotation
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
  const outline =
    word || pdf?.bookmarks.length
      ? createWordOutline(
          pages,
          thumbs.reveal,
          target => {
            collapse()
            if (pdf) {
              go(target.index)
            } else {
              view.follow?.(target)
            }
          },
          pdf?.bookmarks,
        )
      : undefined
  const view = createPageView({
    word,
    pdf,
    options,
    workspace,
    paper,
    pages,
    pictures,
    highlights,
    pageMark: host.pageMark,
    read: outline?.update,
    select(index, percent) {
      setScale(percent)
      selectPage(index)
    },
    warn: showWarnings,
  })
  byId('total').textContent = String(pages.length)

  function zoom(percent: number, nextMode: ZoomMode, reveal = true, anchor?: PageAnchor) {
    mode = nextMode
    view.resize(measureView(workspace, mode, percent, image), reveal, anchor)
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
    if (current >= 0) {
      host.indicate(next + 1 + ' / ' + pages.length)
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
    view.go(next, searchChanged)
  }

  return {
    kind: 'pages' as const,
    get current() {
      return current
    },
    count: pages.length,
    outline,
    pinchAt(clientX: number, clientY: number) {
      const { page, surface, scale, anchor } = view.pinchAt(clientX, clientY)
      const automatic = measureView(workspace, 'auto', scale, image).scale(page, !word && !pdf)
      return { surface, scale, anchor, automatic }
    },
    position() {
      const position = view.position()
      if (!rotation) {
        return position
      }
      return { page: 1, ...rotation.map(position.x, position.y, mode, scale, true) }
    },
    restore(index: number, x: number, y: number) {
      const point = rotation?.map(x, y, mode, scale, false) ?? { x, y }
      view.restore(index, point.x, point.y)
    },
    rotateImage() {
      if (!rotation) {
        return
      }
      // 缩放后旋转，尽量保持当前视口中心所指向的原图细节。
      const box = workspace.getBoundingClientRect()
      const clientX = box.left + workspace.clientWidth / 2
      const clientY = box.top + workspace.clientHeight / 2
      const { anchor } = view.pinchAt(clientX, clientY)
      if (paper.clientHeight <= workspace.clientHeight) {
        anchor.y = 0.5
      }
      const degrees = rotation.rotate()
      zoom(scale, mode, false, {
        index: 0,
        x: 1 - anchor.y,
        y: anchor.x,
        clientX,
        clientY,
      })
      thumbs.redrawImage()
      host.indicate(degrees + '°')
    },
    go,
    zoom,
    reveal() {
      thumbs.reveal()
      outline?.reveal()
    },
    step(delta: number) {
      const target = current + delta
      if (target >= 0 && target < pages.length) {
        go(target)
      }
    },
    start(percent: number, initial: ZoomMode) {
      zoom(percent, initial, false)
    },
    resize() {
      zoom(scale, mode, false)
    },
    redraw() {
      view.redraw()
    },
    destroy() {
      byId('rotateImage').hidden = true
      outline?.destroy()
      thumbs.destroy()
      view.destroy()
    },
  }
}
