import { address, visibleCells } from '../../renderers/excel/grid-index.js'
import type { Content } from '../../documents/prepare.js'
import { PreviewError } from '@open-doc-preview/core/errors'

export interface Line {
  label: string
  text: string
}
export interface Difference {
  left: Line | undefined
  right: Line | undefined
  changed: boolean
}

// 按排版行、文章段落或可见单元格取值。忽略页眉、页脚和被合并格覆盖的值。
export function linesOf(content: Content) {
  const lines: Line[] = []
  if (content.kind === 'sheets') {
    for (const { name, r, c, text } of visibleCells(content.book.sheets)) {
      lines.push({ label: name + '!' + address(c, r), text })
    }
  } else if (content.kind === 'pages') {
    for (const [i, page] of content.pages.entries()) {
      for (const row of page.rows) {
        if (!row.region) {
          const text = row.items.map(item => item.text).join('')
          if (text) {
            lines.push({ label: '第 ' + (i + 1) + ' 页', text })
          }
        }
      }
    }
  } else {
    // 两份 JSON 按相同缩进逐行比较，不受当前阅读模式和文件自身排版影响。
    const source = content.article.json?.text() ?? content.article.searchText()
    for (const [i, text] of source.split(/\r\n?|\n/).entries()) {
      lines.push({ label: String(i + 1), text })
    }
  }
  if (!lines.some(line => line.text.trim())) {
    throw new PreviewError('没有可对比的文字。图片与扫描页需要先提取文字。')
  }
  return lines
}

// 表格按工作表名和地址匹配，插入或删除单元格不会让其余数据错位。
export function compareCells(a: Line[], b: Line[]): Difference[] {
  const next = new Map(b.map(line => [line.label, line]))
  const output: Difference[] = []
  for (const left of a) {
    const right = next.get(left.label)
    next.delete(left.label)
    output.push({ left, right, changed: left.text !== right?.text })
  }
  for (const right of next.values()) {
    output.push({ left: undefined, right, changed: true })
  }
  return output
}

// 在不同段落间寻找最近的相同行，单次最多向前看 64 行，避免大文档的平方级矩阵。
export function compareLines(a: Line[], b: Line[]): Difference[] {
  const output: Difference[] = []
  let i = 0
  let j = 0
  function append(left: Line | undefined, right: Line | undefined) {
    output.push({ left, right, changed: left?.text !== right?.text })
  }
  let endA = a.length
  let endB = b.length
  while (i < endA && j < endB && a[i]!.text === b[j]!.text) {
    append(a[i++], b[j++])
  }
  while (endA > i && endB > j && a[endA - 1]!.text === b[endB - 1]!.text) {
    endA--
    endB--
  }
  while (i < endA && j < endB) {
    if (a[i]!.text === b[j]!.text) {
      append(a[i++], b[j++])
      continue
    }
    const upcoming = new Map<string, number>()
    for (let k = Math.min(j + 64, endB) - 1; k >= j; k--) {
      upcoming.set(b[k]!.text, k)
    }
    let left = Math.min(endA, i + 32)
    let right = Math.min(endB, j + 32)
    let distance = 128
    for (let k = i; k < Math.min(endA, i + 64) && k - i < distance; k++) {
      const at = upcoming.get(a[k]!.text)
      if (at !== undefined && k - i + at - j < distance) {
        left = k
        right = at
        distance = k - i + at - j
      }
    }
    while (i < left || j < right) {
      append(i < left ? a[i++] : undefined, j < right ? b[j++] : undefined)
    }
  }
  while (i < endA) {
    append(a[i++], undefined)
  }
  while (j < endB) {
    append(undefined, b[j++])
  }
  while (i < a.length) {
    append(a[i++], b[j++])
  }
  return output
}
