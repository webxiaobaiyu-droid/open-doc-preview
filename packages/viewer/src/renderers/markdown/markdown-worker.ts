import { parseMarkdownTokens, type MarkdownRequest } from '@open-doc-preview/core/markdown-parser'
import { PreviewError } from '@open-doc-preview/core/errors'

export type { Content, Part } from '@open-doc-preview/core/markdown-parser'

// 词法分析是同步操作，取消时可直接终止独立 Worker。
self.onmessage = async ({ data }: MessageEvent<MarkdownRequest>) => {
  try {
    self.postMessage(await parseMarkdownTokens(data))
  } catch (error) {
    self.postMessage(
      error instanceof PreviewError ? error.message : '无法解析 Markdown，请检查文件内容和嵌套层数',
    )
  }
}
