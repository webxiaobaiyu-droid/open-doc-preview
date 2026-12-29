import { createArticle } from './extra.js'
import { defaults } from '@open-doc-preview/core/file-limits'
import { parseText as readText } from '@open-doc-preview/core/text-encoding'

export function parseText(bytes: Uint8Array, limits = defaults) {
  const { text, warnings } = readText(bytes, limits)
  const article = document.createElement('article')
  article.id = 'plainText'
  // 只创建一个文本节点，保留空白，不解析标签、链接和 Markdown 语法。
  const body = document.createElement('div')
  body.textContent = text
  article.append(body)
  return createArticle('txt', article, warnings)
}
