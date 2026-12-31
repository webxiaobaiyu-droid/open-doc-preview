import type { PdfFile } from './pdf-document.js'
import type { PdfBookmark } from './pdf-model.js'
import {
  isPdfArray,
  isPdfDict,
  isPdfString,
  pdfBytesToString,
  pdfName,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'

// 标题使用 PDF 文本字符串，不能沿用页面内容流的字体或字形映射。
const accents = '˘ˇˆ˙˝˛˚˜'
const special = '•†‡…—–ƒ⁄‹›−‰„“”‘’‚™ﬁﬂŁŒŠŸŽıłœšž�€'
function title(value: PdfValue): string {
  if (!isPdfString(value) || value.bytes.length > 4096) {
    return ''
  }
  const { bytes } = value
  let text = ''
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(bytes)
  } else if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(bytes)
  } else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    text = new TextDecoder().decode(bytes)
  } else {
    for (const c of bytes) {
      if (c >= 0x18 && c <= 0x1f) {
        text += accents[c - 0x18]
      } else if (c >= 0x80 && c <= 0xa0) {
        text += special[c - 0x80]
      } else {
        text += String.fromCharCode(c)
      }
    }
  }
  const clean = text.replace(/\p{Cc}|\s+/gu, ' ').trim()
  return clean.length > 256 ? Array.from(clean).slice(0, 255).join('') + '…' : clean
}

const maxNodes = 2000
const maxDepth = 32
const modes = new Set(['XYZ', 'Fit', 'FitH', 'FitV', 'FitR', 'FitB', 'FitBH', 'FitBV'])

// 命名目标按原始字节匹配。只有遇到命名书签时才会遍历 Names/Dests 名称树。
function namedDestinations(doc: PdfFile, catalog: PdfDict) {
  const names = doc.resolve(catalog.get('Names'))
  const found = new Map<string, PdfValue>()
  const seen = new Set<PdfDict>()
  let remaining = maxNodes * 2
  function visit(value: PdfValue | undefined, depth: number) {
    if (depth >= maxDepth || --remaining < 0) {
      return
    }
    const node = doc.resolve(value)
    if (!isPdfDict(node) || seen.has(node)) {
      return
    }
    seen.add(node)
    const pairs = doc.resolve(node.get('Names'))
    if (isPdfArray(pairs)) {
      for (let i = 0; i + 1 < pairs.length && --remaining >= 0; i += 2) {
        const key = doc.resolve(pairs[i])
        if (isPdfString(key) && key.bytes.length <= 512) {
          found.set(pdfBytesToString(key.bytes), pairs[i + 1]!)
        }
      }
    }
    const kids = doc.resolve(node.get('Kids'))
    if (isPdfArray(kids) && depth + 1 < maxDepth) {
      for (const kid of kids) {
        if (remaining <= 0) {
          break
        }
        visit(kid, depth + 1)
      }
    }
  }
  if (isPdfDict(names)) {
    visit(names.get('Dests'), 0)
  }
  return found
}

export function readPdfBookmarks(
  doc: PdfFile,
  catalog: PdfDict | undefined,
  pages: { dict: PdfDict }[],
): PdfBookmark[] {
  const root = doc.resolve(catalog?.get('Outlines'))
  if (!catalog || !isPdfDict(root)) {
    return []
  }
  const pageIndex = new Map(pages.map(({ dict }, index) => [dict, index]))
  let names: Map<string, PdfValue> | undefined
  function destination(item: PdfDict): number | undefined {
    let dest = doc.resolve(item.get('Dest'))
    if (!dest) {
      const action = doc.resolve(item.get('A'))
      if (!isPdfDict(action) || pdfName(doc.resolve(action.get('S'))) !== 'GoTo') {
        return
      }
      dest = doc.resolve(action.get('D'))
    }
    const key = pdfName(dest)
    if (key !== undefined) {
      const dict = doc.resolve(catalog?.get('Dests'))
      dest = isPdfDict(dict) ? doc.resolve(dict.get(key)) : null
    } else if (isPdfString(dest) && dest.bytes.length <= 512) {
      names ??= namedDestinations(doc, catalog!)
      dest = doc.resolve(names.get(pdfBytesToString(dest.bytes)))
    }
    if (isPdfDict(dest)) {
      dest = doc.resolve(dest.get('D'))
    }
    if (!isPdfArray(dest) || !modes.has(pdfName(doc.resolve(dest[1])) ?? '')) {
      return
    }
    // 只接受当前页面树里的对象。跳页时不应用 PDF 指定的缩放、坐标或后续动作。
    const page = doc.resolve(dest[0])
    return isPdfDict(page) ? pageIndex.get(page) : undefined
  }

  const result: PdfBookmark[] = []
  const seen = new Set<PdfDict>()
  function visit(first: PdfValue | undefined, depth: number, level: number) {
    let item = doc.resolve(first)
    while (isPdfDict(item) && seen.size < maxNodes && !seen.has(item)) {
      seen.add(item)
      const index = destination(item)
      const label = index === undefined ? '' : title(doc.resolve(item.get('Title')))
      const usable = index !== undefined && !!label
      if (usable) {
        result.push({ index, level, label })
      }
      // 无目标的分组也可能有可用的子书签，不为它创建空按钮。
      if (depth + 1 < maxDepth) {
        visit(item.get('First'), depth + 1, usable ? level + 1 : level)
      }
      item = doc.resolve(item.get('Next'))
    }
  }
  visit(root.get('First'), 0, 0)
  return result
}
