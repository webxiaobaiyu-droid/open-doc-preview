import { PreviewError } from '../../shared/errors.js'
import { checkFileSize, countLabel, defaults } from '../../shared/file-limits.js'

// BOM 是明确的编码声明。只有无 BOM 且严格 UTF-8 解码失败时才尝试中文旧编码。
export function decodeText(bytes: Uint8Array, format: 'txt' | 'csv', limits = defaults) {
  checkFileSize(format, bytes.byteLength, limits)
  const [a, b, c] = bytes
  const bom =
    a === 0xff && b === 0xfe
      ? 'utf-16le'
      : a === 0xfe && b === 0xff
        ? 'utf-16be'
        : a === 0xef && b === 0xbb && c === 0xbf
          ? 'utf-8'
          : undefined
  const warnings: string[] = []
  let text: string
  try {
    text = new TextDecoder(bom ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    if (bom) {
      throw new PreviewError('文件内容与 ' + bom.toUpperCase() + ' 编码标记不符')
    }
    try {
      text = new TextDecoder('gb18030', { fatal: true }).decode(bytes)
      warnings.push('已按 GB18030 读取，如有乱码请另存为 UTF-8')
    } catch {
      throw new PreviewError('无法识别文本编码，请另存为 UTF-8 或带 BOM 的 UTF-16')
    }
  }
  if (!text.trim()) {
    throw new PreviewError(format.toUpperCase() + ' 文件为空')
  }
  // 文本格式没有唯一的文件头。拒绝常见二进制标记和非空白控制字符。
  if (/^\s*(?:%PDF-|GIF8[79]a|RIFF....WEBP)/.test(text)) {
    throw new PreviewError('文件内容与文本格式不符')
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) {
      throw new PreviewError('文本包含无效控制字符，请检查文件格式和编码')
    }
  }
  return { text: text.replace(/\r\n?/g, '\n'), warnings }
}

export function parseText(bytes: Uint8Array, limits = defaults) {
  const { text, warnings } = decodeText(bytes, 'txt', limits)
  if (text.length > limits.maxCharacters) {
    throw new PreviewError('TXT 正文超过 ' + countLabel(limits.maxCharacters) + ' 个字符')
  }
  return { text, warnings }
}
