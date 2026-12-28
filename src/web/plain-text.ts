import { PreviewError } from './errors.js'
import { createArticle } from './extra.js'
import { countLabel, defaults } from './file-limits.js'
import { decodeText } from './text-encoding.js'

export function parseText(bytes: Uint8Array, limits = defaults) {
  const { text, warnings } = decodeText(bytes, 'txt', limits)
  if (text.length > limits.maxCharacters) {
    throw new PreviewError('TXT 正文超过 ' + countLabel(limits.maxCharacters) + ' 个字符')
  }
  const article = document.createElement('article')
  article.id = 'plainText'
  // 只创建一个文本节点，保留空白，不解析标签、链接和 Markdown 语法。
  const body = document.createElement('div')
  body.textContent = text
  article.append(body)
  return createArticle('txt', article, warnings)
}
