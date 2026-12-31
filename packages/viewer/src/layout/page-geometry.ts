import type { DisplayOptions } from '@open-doc-preview/sdk'
import { PreviewError } from '@open-doc-preview/core/errors'
import type { Page } from '@open-doc-preview/core/model'

export type ZoomMode = 'auto' | 'manual' | 'fit'

// 同一文档的不同节可以横竖混排。只在窗口或缩放变化时读取一次视口尺寸。
export function measureView(
  workspace: HTMLElement,
  mode: ZoomMode,
  percent: number,
  image = false,
) {
  const style = getComputedStyle(workspace)
  const padding = parseFloat(style.paddingTop)
  const width =
    workspace.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const height = workspace.clientHeight - padding - parseFloat(style.paddingBottom)
  return {
    padding,
    width,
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
      // 大图在手机上常需缩到 10% 以下才能看全。自动和适宽模式不改变手动缩放范围。
      const minimum = image && mode !== 'manual' ? 1 : 10
      return Math.max(minimum, Math.min(200, Math.round(value)))
    },
  }
}

export interface PagePosition {
  page: Page
  top: number
  height: number
  percent: number
}

// 缩放后一次性重建坐标，画布、文字层和书签都从同一份记录取得页面与位置。
export function pagePositions(pages: Page[], slide = false, options: DisplayOptions = {}) {
  let gap = 0
  let positions: PagePosition[] = []
  let height = 0
  let padding = 0

  function at(index: number) {
    const position = positions[index]
    if (!position) {
      throw new PreviewError('文档页码超出范围')
    }
    return position
  }

  // 默认页间距与工作区内边距一致。二分查找以页间空隙的中点为界。
  function pageAt(y: number) {
    let low = 0
    let high = positions.length - 1
    while (low < high) {
      const mid = (low + high) >> 1
      if (y < at(mid + 1).top - gap / 2) {
        high = mid
      } else {
        low = mid + 1
      }
    }
    return low
  }

  function resize(view: ReturnType<typeof measureView>, index: number, scrollTop: number) {
    // 页首保持对齐，其余位置以阅读区中心的页内相对位置为锚点。
    const old = positions[index]
    const offset = old ? scrollTop - old.top : 0
    const anchor = old ? (offset + height / 2) / old.height : 0
    height = view.height
    padding = view.padding
    gap = options.pageGap ?? padding
    let top = 0
    positions = pages.map(page => {
      const percent = view.scale(page, slide)
      const position = { page, top, height: page.height * (percent / 100), percent }
      if (options.continuous !== false) {
        top += position.height + gap
      }
      return position
    })
    const position = at(index)
    const y =
      Math.abs(offset) > 1
        ? (anchor >= 0 && anchor <= 1 ? anchor : 0.5) * position.height - height / 2
        : 0
    return {
      height: options.continuous === false ? position.height : top - gap,
      scrollTop: position.top + y,
      initial: !old,
    }
  }

  function visible(scrollTop: number, clientHeight: number, lazy: boolean) {
    // 普通页面提前绘制视口外一小段。大图只为实际可见的纸张保留原尺寸位图。
    const start = scrollTop - padding
    const end = start + clientHeight
    const buffer = lazy ? 0 : (options.preloadPx ?? 96)
    return {
      first: pageAt(start - buffer + gap / 2 + 0.5),
      last: pageAt(end + buffer - gap / 2 - 0.5),
    }
  }

  function readingPage(workspace: HTMLElement, lastTop: number, current: number) {
    const top = workspace.scrollTop
    // 跳页、缩放和查找已同步定位，浏览器后发的 scroll 不应覆盖指定页。
    if (options.continuous === false || top === lastTop || !positions.length) {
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

  function pageTop(index: number) {
    const page = at(index)
    return page.top - Math.max(0, (height - page.height) / 2)
  }
  return { at, resize, visible, readingPage, pageTop, pageAt }
}

export { pagePositions as wordPositions }
