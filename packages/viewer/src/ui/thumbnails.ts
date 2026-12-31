import type { Page } from '@open-doc-preview/core/model'
import type { PdfDocument } from '../renderers/pdf/pdf.js'
import type { Pictures } from '../documents/prepare.js'
import { paint } from '../renderers/paint.js'
import { byId } from './dom.js'

// 只滚动侧栏，避开顶部固定的导航按钮，不改变 iframe 宿主页面的位置。
export function revealInSidebar(side: HTMLElement, button: Element | undefined) {
  if (side.hidden || !button || !button.getClientRects().length) {
    return
  }
  const rect = button.getBoundingClientRect()
  const area = side.getBoundingClientRect()
  const top = area.top + (parseFloat(getComputedStyle(side).scrollPaddingTop) || 0)
  if (rect.top < top || rect.bottom > area.bottom) {
    side.scrollTop += rect.top < top ? rect.top - top : rect.bottom - area.bottom
  }
}

export function createThumbnails(
  pages: Page[],
  go: (index: number) => void,
  showWarnings: (items: string[]) => void,
  pictures?: Pictures,
  pdf?: PdfDocument,
) {
  const side = document.querySelector('aside')!
  const thumbs = byId('thumbs')
  let current = -1
  function revealThumbnail() {
    if (!thumbs.hidden) {
      revealInSidebar(side, thumbs.children[current])
    }
  }

  // 提前绘制侧栏视口附近的缩略图。长文档滚出视口后释放画布，避免内存随页数增长。
  const observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        const canvas = entry.target
        if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) {
          continue
        }
        if (!entry.isIntersecting) {
          pdf?.hide(canvas)
          pictures?.hide(canvas)
          if (pages.length > 12) {
            canvas.width = canvas.height = 0
          }
          continue
        }
        const index = Number(canvas.dataset.index)
        const page = pages[index]
        if (!page) {
          continue
        }
        if (pdf) {
          pdf.render(canvas, index, thumbnailScale(page), undefined, true)
          continue
        }
        const draw = () => paint(canvas, page, thumbnailScale(page))
        if (pictures?.lazy) {
          pictures.watch(canvas, page, () => {
            draw()
            if (pictures?.warnings.length) {
              showWarnings(pictures.warnings)
            }
          })
        } else {
          draw()
          if (pages.length <= 12) {
            observer.unobserve(canvas)
          }
        }
      }
    },
    { root: side, rootMargin: '200px' },
  )

  function thumbnailScale(page: Page) {
    return Math.min(116 / page.width, 178 / page.height)
  }

  function buildThumbnails() {
    observer.disconnect()
    thumbs.replaceChildren()
    pages.forEach((page, i) => {
      const button = document.createElement('button')
      button.setAttribute('aria-label', '第 ' + (i + 1) + ' 页')
      button.onclick = () => {
        go(i)
      }
      const canvas = document.createElement('canvas')
      const ratio = thumbnailScale(page)
      // 长文档只预留 CSS 尺寸。进入侧栏可见范围后，paint 再分配实际像素。
      canvas.width = pages.length > 12 ? 0 : Math.round(page.width * ratio)
      canvas.height = pages.length > 12 ? 0 : Math.round(page.height * ratio)
      // 固定 CSS 尺寸，清空离屏画布的像素后，滚动条长度和各页位置仍保持不变。
      canvas.style.width = page.width * ratio + 'px'
      canvas.style.height = page.height * ratio + 'px'
      canvas.dataset.index = String(i)
      button.append(canvas, String(i + 1))
      thumbs.append(button)
      observer.observe(canvas)
    })
  }

  buildThumbnails()
  return {
    reveal: revealThumbnail,
    redrawImage() {
      const canvas = thumbs.querySelector('canvas')
      const page = pages[0]
      if (canvas && page) {
        paint(canvas, page, thumbnailScale(page))
        revealThumbnail()
      }
    },
    select(index: number) {
      thumbs.children[current]?.removeAttribute('aria-current')
      current = index
      thumbs.children[current]?.setAttribute('aria-current', 'page')
      revealThumbnail()
    },
    destroy() {
      observer.disconnect()
      for (const canvas of thumbs.querySelectorAll('canvas')) {
        pdf?.hide(canvas)
        pictures?.hide(canvas)
        canvas.width = canvas.height = 0
      }
      thumbs.replaceChildren()
    },
  }
}
