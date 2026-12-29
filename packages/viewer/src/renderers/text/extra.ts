import { articleSearch } from '../markdown/markdown-search.js'
import type { ZoomMode } from '../../layout/page-view.js'

// Markdown 和 TXT 共用可重排正文。仅 Markdown 提供目录跳转。
export interface ArticleHost {
  workspace: HTMLElement
  thumbs: HTMLElement
  setScale(percent: number): void
  compact(): void
}

export interface ArticleDocument {
  format: 'md' | 'txt'
  warnings: string[]
  mount(host: ArticleHost): void
  searchText(): string
  selection(range: Range): { start: number; end: number } | undefined
  highlight(hits: number[], length: number, selected: number): void
  zoom(percent: number, mode: ZoomMode): void
  destroy(): void
}

interface Outline {
  outline: HTMLElement
  update(workspace: HTMLElement): void
  reveal(this: void): void
}

export function createArticle(
  format: ArticleDocument['format'],
  article: HTMLElement,
  warnings: string[],
  makeOutline?: (jump: (heading: HTMLElement) => void) => Outline,
): ArticleDocument {
  const search = articleSearch(article)
  let host: ArticleHost
  const nav = makeOutline?.(heading => {
    host.compact()
    heading.focus({ preventScroll: true })
    host.workspace.scrollBy(
      0,
      heading.getBoundingClientRect().top - host.workspace.getBoundingClientRect().top - 20,
    )
  })
  // 窄屏查找时目录会先收起，再打开时同一个选中项不会再次触发 select。
  const sidebarResize = nav && new ResizeObserver(nav.reveal)
  const onScroll = () => nav?.update(host.workspace)
  return {
    format,
    warnings,
    mount(target) {
      host = target
      host.workspace.append(article)
      if (nav) {
        host.thumbs.append(nav.outline)
        host.workspace.addEventListener('scroll', onScroll)
        sidebarResize?.observe(host.thumbs.closest('aside') ?? host.thumbs)
      }
      host.workspace.scrollTo(0, 0)
      onScroll()
    },
    searchText: search.text,
    selection: search.selection,
    highlight(hits, length, selected) {
      search.highlight(hits, length, selected, host)
    },
    zoom(percent, mode) {
      const scale = mode === 'manual' ? Math.max(10, Math.min(200, Math.round(percent))) : 100
      article.style.fontSize = (16 * scale) / 100 + 'px'
      article.style.maxWidth = mode === 'fit' ? 'none' : ''
      host.setScale(scale)
      search.reveal(host.workspace)
      onScroll()
    },
    destroy() {
      sidebarResize?.disconnect()
      host?.workspace.removeEventListener('scroll', onScroll)
      search.reset()
      article.remove()
      nav?.outline.remove()
    },
  }
}
