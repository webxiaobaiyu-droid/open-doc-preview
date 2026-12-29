import { PreviewError } from '../../shared/errors.js'
import type { TextStyle, Table, Paragraph, Run, Block } from '../../model/model.js'
import type { pictureReader } from './docx-pictures.js'
import type { numberingReader } from '../../shared/word/numbering.js'
import type { wordLinks } from '../../shared/word/word-links.js'
import { attr, child, clamp, hex, namespaces, on, pixels } from './docx-xml.js'
import {
  type Style,
  type readStyles,
  textProps,
  paragraphProps,
  readWidth,
  readBorders,
  readPadding,
  mergeTable,
  tableProps,
} from './docx-styles.js'

type Links = ReturnType<typeof wordLinks>

// 样式表只读。编号、书签及图片引用各自跟随当前部件的遍历顺序。
type ContentContext = ReturnType<typeof readStyles> & {
  links?: Links | undefined
  numbering?: ReturnType<typeof numberingReader> | undefined
  pictures: Pick<ReturnType<typeof pictureReader>, 'read'>
}

function appendRun(runs: Run[], run: Element, base: TextStyle, styles: ContentContext) {
  const format = child(run, 'rPr')
  const style = styles.resolve(attr(child(format, 'rStyle')))
  const props = { ...base, ...style.text, ...textProps(format) }
  for (const node of run.children) {
    if (node.namespaceURI !== run.namespaceURI) {
      continue
    }
    let item: Run | undefined
    if (node.localName === 'fldChar' || node.localName === 'instrText') {
      styles.links?.field(node)
    } else if (node.localName === 'drawing') {
      item = styles.pictures.read(node)
    } else if (node.localName === 'br' || node.localName === 'cr') {
      item = { break: attr(node, 'type') === 'page' ? 'page' : 'line' }
    } else if ('pageField' in node && typeof node.pageField === 'string') {
      item = { ...props, field: node.pageField }
    } else if (node.localName === 'tab' || node.localName === 't') {
      item = { ...props, text: node.localName === 'tab' ? '\t' : node.textContent }
    }
    if (item) {
      styles.links?.attach(item)
      runs.push(item)
    }
  }
}

// 只穿过不改变内容层次的容器。遍历所有后代会重复读取表格段落，也会混入已删除的文字和文本框。
const wrappers = new Set([
  'sdt',
  'sdtContent',
  'customXml',
  'ins',
  'moveTo',
  'hyperlink',
  'smartTag',
  'fldSimple',
  'dir',
  'bdo',
])

export function* content(
  parent: Element,
  names: string[],
  links?: Links,
  depth = 0,
): Generator<Element> {
  if (depth > 32) {
    throw new PreviewError('文档内容嵌套过深')
  }
  for (const node of parent.children) {
    if (!namespaces.has(node.namespaceURI ?? '')) {
      continue
    }
    if (names.includes(node.localName)) {
      yield node
    } else if (node.localName === 'bookmarkStart') {
      links?.mark(node)
    } else if (wrappers.has(node.localName)) {
      const leave =
        node.localName === 'hyperlink' || node.localName === 'fldSimple'
          ? links?.enter(node)
          : undefined
      yield* content(node, names, links, depth + 1)
      leave?.()
    }
  }
}

export function readParagraph(node: Element, styles: ContentContext, tableStyle?: Style) {
  const props = child(node, 'pPr')
  const styleId = attr(child(props, 'pStyle')) || styles.defaultId
  const style = styles.resolve(styleId)
  const base = { ...styles.text, ...tableStyle?.text, ...style.text }
  const runs: Run[] = []
  for (const run of content(node, ['r'], styles.links)) {
    appendRun(runs, run, base, styles)
  }
  styles.links?.finish()
  const direct = paragraphProps(props)
  const p: Paragraph = {
    type: 'paragraph',
    styleId,
    runs,
    left: 0,
    right: 0,
    indent: 0,
    before: 0,
    after: 0,
    line: undefined,
    lineRule: 'auto',
    keepNext: false,
    keepLines: false,
    pageBreakBefore: false,
    widowControl: true,
    ...styles.paragraph,
    ...tableStyle?.paragraph,
    ...style.paragraph,
    ...direct,
  }
  // 先从合并后的段落属性找到编号级别，再用段落自身的设置覆盖该级别的默认缩进。
  const list = p.numId ? styles.numbering?.(p, runs) : undefined
  if (list) {
    Object.assign(p, list.paragraph, direct)
  }
  if (!p.rightTab) {
    for (const run of runs) {
      if (run.text === '\t') {
        run.text = '    '
      }
    }
  }
  if (p.indentChars != null) {
    const em =
      textProps(child(props, 'rPr')).size || runs.find(run => run.text)?.size || base.size || 18
    p.indent = clamp(p.indentChars * em, -4096, 4096)
  }
  if (list?.marker) {
    runs.unshift({ ...base, ...textProps(child(props, 'rPr')), ...list.marker })
  }
  return p
}

// 相邻同样式段落各自决定是否取消本侧间距，排版时再取两侧剩余间距的较大值。
export function contextualSpacing(blocks: Block[]) {
  let previous: Block | undefined
  for (const b of blocks) {
    const a = previous
    previous = b
    if (a?.type !== 'paragraph' || b.type !== 'paragraph' || a.styleId !== b.styleId) {
      continue
    }
    if (a.contextualSpacing) {
      a.after = 0
    }
    if (b.contextualSpacing) {
      b.before = 0
    }
  }
}

// 嵌套表格只保留其段落。单独限制表格深度，避免每次进入新单元格都重新获得完整递归预算。
function collectCellParagraphs(
  node: Element,
  styles: ContentContext,
  tableStyle: Style,
  warnings: Set<string>,
  paragraphs: Paragraph[],
  depth = 0,
) {
  if (depth > 16) {
    throw new PreviewError('表格嵌套超过 16 层')
  }
  for (const block of content(node, ['p', 'tbl'], styles.links)) {
    if (block.localName === 'p') {
      paragraphs.push(readParagraph(block, styles, tableStyle))
    } else {
      warnings.add('嵌套表格按段落展示')
      for (const row of content(block, ['tr'], styles.links)) {
        for (const tc of content(row, ['tc'], styles.links)) {
          collectCellParagraphs(tc, styles, tableStyle, warnings, paragraphs, depth + 1)
        }
      }
    }
  }
}

function readCell(node: Element, styles: ContentContext, tableStyle: Style, warnings: Set<string>) {
  const props = child(node, 'tcPr')
  const merge = child(props, 'vMerge')
  const paragraphs: Paragraph[] = []
  collectCellParagraphs(node, styles, tableStyle, warnings, paragraphs)
  contextualSpacing(paragraphs)
  return {
    paragraphs,
    colSpan: Math.max(1, parseInt(attr(child(props, 'gridSpan')) ?? '', 10) || 1),
    vMerge: merge ? (attr(merge) === 'restart' ? 'restart' : 'continue') : undefined,
    fill: hex(attr(child(props, 'shd'), 'fill')),
    align: attr(child(props, 'vAlign')) || 'top',
    width: readWidth(child(props, 'tcW')),
    padding: readPadding(child(props, 'tcMar')),
    borders: readBorders(child(props, 'tcBorders')),
  }
}

export function readTable(node: Element, styles: ContentContext, warnings: Set<string>): Table {
  const props = child(node, 'tblPr')
  const style = styles.resolve(attr(child(props, 'tblStyle')) || styles.defaultTableId)
  const grid = []
  const rows = []
  for (const col of child(node, 'tblGrid')?.children ?? []) {
    if (col.localName === 'gridCol') {
      grid.push(Math.max(0, pixels(attr(col, 'w'))))
    }
  }
  if (grid.length > 256) {
    throw new PreviewError('表格列数超过 256')
  }
  for (const row of content(node, ['tr'], styles.links)) {
    const rowProps = child(row, 'trPr')
    const cells = []
    let columns = 0
    for (const tc of content(row, ['tc'], styles.links)) {
      const cell = readCell(tc, styles, style, warnings)
      // 合并格只占一个 tc 节点，实际列数需按 gridSpan 累加。
      columns += cell.colSpan
      if (columns > 256) {
        throw new PreviewError('表格列数超过 256')
      }
      cells.push(cell)
    }
    const height = child(rowProps, 'trHeight')
    if (cells.length) {
      rows.push({
        cells,
        header: on(child(rowProps, 'tblHeader')),
        minHeight: Math.max(0, pixels(attr(height))),
        exactHeight: attr(height, 'hRule') === 'exact',
      })
    }
  }
  return {
    type: 'table',
    grid,
    rows,
    width: undefined,
    align: 'left',
    legacyRowHeight: styles.legacyRowHeight,
    ...mergeTable(style.table, tableProps(props)),
  }
}
