import { defaults } from '../../shared/file-limits.js'
import { PreviewError } from '../../shared/errors.js'
import type { Block, Section, Paper, Paragraph, Mark, WordDocument } from '../../model/model.js'
import { attr, child, clamp, on, parsePart, pixels } from './docx-xml.js'
import { readStyles, paragraphProps, textProps } from './docx-styles.js'
import { content, contextualSpacing, readParagraph, readTable } from './docx-content.js'
import { headerReader } from './docx-fields.js'
import { pictureReader } from './docx-pictures.js'
import { numberingReader } from '../../shared/word/numbering.js'
import { wordLinks } from '../../shared/word/word-links.js'
import {
  xmlPart,
  type Parts,
  bodyPart,
  stylesPart,
  settingsPart,
  numberingPart,
  readParts,
} from './docx-parts.js'

function readPage(section: Element | undefined, warnings: Set<string>) {
  const columns = child(section, 'cols')
  if (Number(attr(columns, 'num')) > 1 || (columns?.childElementCount ?? 0) > 1) {
    warnings.add('多栏正文按单栏展示')
  }
  const size = child(section, 'pgSz')
  const margins = child(section, 'pgMar')
  let width = clamp(pixels(attr(size, 'w'), 794), 240, 2048)
  let height = clamp(pixels(attr(size, 'h'), 1123), 240, 2048)
  const orientation = attr(size, 'orient')
  if (
    (orientation === 'landscape' && width < height) ||
    (orientation === 'portrait' && width > height)
  ) {
    ;[width, height] = [height, width]
  }
  const page: Paper = { width, height, left: 0, right: 0, top: 0, bottom: 0 }
  for (const [first, last, length] of [
    ['left', 'right', width],
    ['top', 'bottom', height],
  ] as const) {
    const a = Math.max(0, pixels(attr(margins, first), 88))
    const b = Math.max(0, pixels(attr(margins, last), 88))
    // 页边距过大时等比缩小两侧，为正文至少保留 96 px。
    const scale = Math.min(1, (length - 96) / (a + b || 1))
    page[first] = a * scale
    page[last] = b * scale
  }
  return page
}

export function parseDocx(bytes: Uint8Array, mark?: Mark, limits = defaults) {
  const parts = readParts(bytes, limits)
  mark?.('unzip')
  return parseParts(parts, limits.docxMediaMiB)
}

export function parseParts(parts: Parts, mediaLimitMiB = defaults.docxMediaMiB): WordDocument {
  const bodyData = xmlPart(parts, bodyPart)
  if (!bodyData) {
    throw new PreviewError('未找到 DOCX 正文')
  }
  const body = child(parsePart(bodyData, 'document'), 'body')
  if (!body) {
    throw new PreviewError('无法识别 DOCX 正文')
  }
  // 先按整个正文限制节点量，再构造段落、表格和书签模型，嵌套单元格也计入总量。
  const count = (name: string) => body.getElementsByTagNameNS(body.namespaceURI, name).length
  if (count('p') > 30000 || count('r') > 150000 || count('tc') > 20000 || count('tbl') > 2000) {
    throw new PreviewError('文档段落或表格数量超过预览上限')
  }
  const warnings = new Set<string>()
  const blocks: Block[] = []
  if (parts.mediaExceeded) {
    warnings.add('图片解压总量超过 ' + mediaLimitMiB + ' MB，部分图片未显示')
  }
  if (count('pict') || count('object')) {
    warnings.add('图片和图形暂未显示')
  }
  if (count('footnoteReference') || count('endnoteReference')) {
    warnings.add('脚注和尾注暂未显示')
  }
  const optionalPart = (name: string, root: string) => {
    const data = xmlPart(parts, name)
    return data && parsePart(data, root)
  }
  const settings = optionalPart(settingsPart, 'settings')
  const numbering = optionalPart(numberingPart, 'numbering')
  const readers = { attr, child, paragraphProps, textProps }
  const styles = {
    ...readStyles(optionalPart(stylesPart, 'styles'), settings, count('lang') > 0),
    pictures: pictureReader(parts, warnings),
    links: wordLinks(attr),
    numbering: numberingReader(numbering, warnings, readers),
  }
  const hasHeaders = count('headerReference') || count('footerReference') || undefined
  const headers =
    hasHeaders &&
    headerReader(parts, warnings, root => {
      const paragraphs: Paragraph[] = []
      // 页眉页脚单独计数，避免推进正文编号。图片关系也只在各自部件内有效，不能复用正文的同名 ID。
      const headerStyles = {
        ...styles,
        links: undefined,
        numbering: numberingReader(numbering, warnings, readers),
        pictures: {
          read() {
            warnings.add('页眉页脚图片暂未显示')
            return undefined
          },
        },
      }
      for (const block of content(root, ['p', 'tbl'])) {
        if (block.localName === 'p') {
          paragraphs.push(readParagraph(block, headerStyles))
        } else {
          warnings.add('页眉页脚表格暂未显示')
        }
      }
      return paragraphs
    })

  // 段内的 sectPr 结束当前节，所在段落也属于这一节。末节设置直接挂在 body 下。
  // 每节记录 blocks 中的半开区间 [start, end)，分页时按该范围应用纸张和页边距。
  const sections: Section[] = []

  function closeSection(node: Element | undefined) {
    const margins = child(node, 'pgMar')
    const start = attr(child(node, 'pgNumType'), 'start')
    sections.push({
      refs: headers ? headers(node) : undefined,
      titlePage: on(child(node, 'titlePg')),
      evenOdd: on(child(settings, 'evenAndOddHeaders')),
      startNumber: /^\d{1,9}$/.test(start ?? '') ? Number(start) : undefined,
      header: Math.max(0, pixels(attr(margins, 'header'), 48)),
      footer: Math.max(0, pixels(attr(margins, 'footer'), 48)),
      start: sections.at(-1)?.end ?? 0,
      end: blocks.length,
      type: attr(child(node, 'type')) || 'nextPage',
      page: readPage(node, warnings),
    })
  }

  for (const node of content(body, ['p', 'tbl'], styles.links)) {
    if (node.localName === 'p') {
      blocks.push(readParagraph(node, styles))
      const section = child(child(node, 'pPr'), 'sectPr')
      if (section) {
        closeSection(section)
      }
    } else {
      const table = readTable(node, styles, warnings)
      if (table.rows.length) {
        blocks.push(table)
      }
    }
  }
  if (!blocks.some(block => block.type === 'table' || block.runs.some(r => r.text || r.image))) {
    throw new PreviewError([...warnings, '未找到可预览的文字或表格'].join(' · '))
  }
  const last = child(body, 'sectPr')
  if (last || sections.at(-1)?.end !== blocks.length) {
    closeSection(last)
  }
  const first = sections[0]
  if (!first) {
    throw new PreviewError('无法识别 DOCX 分节')
  }
  for (const { start, end } of sections) {
    contextualSpacing(blocks.slice(start, end))
  }
  return {
    blocks,
    sections,
    page: first.page,
    images: [...styles.pictures.images],
    warnings: [...warnings],
  }
}
