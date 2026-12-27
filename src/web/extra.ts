import type { ZoomMode } from './page-view.js'

// Markdown 连续阅读没有页码。目录和可重排正文随文档一起挂载和释放。
export interface MarkdownHost {
  workspace: HTMLElement
  thumbs: HTMLElement
  setScale(percent: number): void
  compact(): void
}

export interface MarkdownDocument {
  format: 'md'
  warnings: string[]
  mount(host: MarkdownHost): void
  find(query: string, step: number): { current: number; total: number }
  zoom(percent: number, mode: ZoomMode): void
  destroy(): void
}
