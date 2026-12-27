import type {
  TextStyle,
  ParagraphStyle,
  TableStyle,
  Table,
  Paragraph,
  Run,
  Block,
  Section,
  Paper,
  Mark,
  WordDocument,
  Sides,
  Borders,
} from './model.js'
import { headerReader } from './docx-headers.js'
import { pictureReader } from './docx-images.js'
import { numberingReader } from './numbering.js'
import { wordLinks } from './word-links.js'
import {
  xmlPart,
  type Parts,
  bodyPart,
  stylesPart,
  settingsPart,
  numberingPart,
  readParts,
  mediaLimitMiB,
} from './docx-parts.js'
import { strFromU8 } from './fflate.js'

interface Style {
  table?: TableStyle
  paragraph?: ParagraphStyle
  text?: TextStyle
}

interface RawStyle extends Style {
  parent?: string | null
  table: TableStyle
}

type Links = ReturnType<typeof wordLinks>

type Styles = ReturnType<typeof readStyles> & {
  links?: Links
  numbering?: ReturnType<typeof numberingReader>
  pictures: Pick<ReturnType<typeof pictureReader>, 'read'>
}

const namespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const attr = (el: Element | undefined, name = 'val') => el?.getAttributeNS(el.namespaceURI, name)
const enabled = (value: string | null | undefined) => !['0', 'false', 'off'].includes(value ?? '')

function child(parent: Element | undefined, name: string) {
  for (const node of parent?.children ?? []) {
    if (node.localName === name && node.namespaceURI === parent?.namespaceURI) {
      return node
    }
  }
}

function parsePart(bytes: Uint8Array, rootName: string) {
  const xml = strFromU8(bytes)
  if (/<!DOCTYPE/i.test(xml)) {
    throw Error('不支持包含 DTD 的文档')
  }
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  if (root.localName !== rootName || !namespaces.has(root.namespaceURI ?? '')) {
    throw Error('无法识别 DOCX 文档结构')
  }
  return root
}

// 缺省属性留给上级样式，显式关闭的属性则保留 false，才能覆盖继承的粗体等设置。
function textProps(node: Element | undefined) {
  const props: TextStyle = {}
  const bold = child(node, 'b')
  const italic = child(node, 'i')
  if (bold) {
    props.bold = enabled(attr(bold))
  }
  if (italic) {
    props.italic = enabled(attr(italic))
  }
  const halfPoints = Number(attr(child(node, 'sz')))
  if (halfPoints > 0) {
    props.size = Math.min(160, (halfPoints * 2) / 3)
  }
  const color = attr(child(node, 'color'))
  if (color) {
    props.color = hex(color)
  }
  const fonts = child(node, 'rFonts')
  const font = attr(fonts, 'eastAsia')
  const latinFont = attr(fonts, 'ascii')
  const highAnsi = attr(fonts, 'hAnsi')
  if (font && font.length <= 100) {
    props.font = font
  }
  if (latinFont && latinFont.length <= 100) {
    props.latinFont = latinFont
  }
  if (highAnsi && highAnsi.length <= 100) {
    props.highAnsi = highAnsi
  }
  return props
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const hex = (value: string | null | undefined) =>
  /^[0-9a-f]{6}$/i.test(value ?? '') ? '#' + value : undefined
const on = (node: Element | undefined) => !!node && enabled(attr(node))

// 按 100% 缩放换算为 CSS 像素。无单位时 1440 twip 对应 96 px，严格版也允许显式单位。
function pixels(value: string | null | undefined, fallback = 0) {
  const parts = /^(-?\d+(?:\.\d+)?)(mm|cm|in|pt|pc|pi)?$/.exec(value ?? '')
  if (!parts) {
    return fallback
  }
  const factors: Record<string, number> = {
    mm: 96 / 25.4,
    cm: 96 / 2.54,
    in: 96,
    pt: 4 / 3,
    pc: 16,
    pi: 16,
  }
  return clamp(+parts[1] * (factors[parts[2]] ?? 1 / 15), -4096, 4096)
}

function paragraphProps(node: Element | undefined) {
  const props: ParagraphStyle = {}
  const numbering = child(node, 'numPr')
  for (const key of ['numId', 'ilvl'] as const) {
    const value = attr(child(numbering, key))
    if (value != null) {
      props[key] = value
    }
  }
  const align = attr(child(node, 'jc'))
  if (align) {
    props.align = align === 'end' ? 'right' : align
  }
  for (const key of [
    'pageBreakBefore',
    'autoSpaceDE',
    'autoSpaceDN',
    'keepNext',
    'keepLines',
    'widowControl',
    'contextualSpacing',
  ] as const) {
    const flag = child(node, key)
    if (flag) {
      props[key] = on(flag)
    }
  }
  for (const tab of child(node, 'tabs')?.children ?? []) {
    if (tab.localName === 'tab' && attr(tab) === 'right') {
      const position = pixels(attr(tab, 'pos'))
      const leaders: Record<string, string> = {
        dot: '.',
        hyphen: '-',
        underscore: '_',
        middleDot: '·',
      }
      const kind = attr(tab, 'leader')
      const leader = kind && Object.hasOwn(leaders, kind) ? leaders[kind] : undefined
      if (position > 0) {
        props.rightTab = { position, leader }
      }
    }
  }
  const spacing = child(node, 'spacing')
  const ind = child(node, 'ind')
  for (const key of ['before', 'after'] as const) {
    const value = attr(spacing, key)
    if (value != null) {
      props[key] = Math.max(0, pixels(value))
    }
  }
  const line = Number(attr(spacing, 'line'))
  const rule = attr(spacing, 'lineRule')
  if (line > 0 && Number.isFinite(line)) {
    props.line = line
  }
  if (rule === 'auto' || rule === 'exact' || rule === 'atLeast') {
    props.lineRule = rule
  }
  const left = attr(ind, 'start') ?? attr(ind, 'left')
  const right = attr(ind, 'end') ?? attr(ind, 'right')
  if (left != null) {
    props.left = pixels(left)
  }
  if (right != null) {
    props.right = pixels(right)
  }
  for (const key of ['hanging', 'firstLine'] as const) {
    const chars = attr(ind, key + 'Chars')
    const distance = attr(ind, key)
    if (chars == null && distance == null) {
      continue
    }
    const sign = key === 'hanging' ? -1 : 1
    // 绝对缩进要同时清掉继承的字符缩进。字符值以百分之一字符为单位，待字号确定后再换算。
    props.indent = sign * pixels(distance)
    props.indentChars = chars != null && Number.isFinite(+chars) ? (sign * +chars) / 100 : undefined
    break
  }
  return props
}

function readWidth(node: Element | undefined) {
  const type = attr(node, 'type')
  const value = attr(node, 'w')
  if (!value || type === 'nil' || type === 'auto') {
    return undefined
  }
  if (type === 'pct' || value.endsWith('%')) {
    // 过渡版用 4500 表示 90%，严格版可以直接写 90%。
    const pct = value.endsWith('%') ? Number(value.slice(0, -1)) : Number(value) / 50
    if (Number.isFinite(pct) && pct > 0) {
      return Math.min(pct, 100) + '%'
    }
    return undefined
  }
  const width = pixels(value)
  return width > 0 ? width : undefined
}

function readBorders(node: Element | undefined) {
  const borders: Borders = {}
  for (const side of ['top', 'bottom', 'left', 'right', 'insideH', 'insideV'] as const) {
    const alias = side === 'left' ? 'start' : side === 'right' ? 'end' : side
    const border = child(node, alias) ?? child(node, side)
    if (!border) {
      continue
    }
    const hidden = ['nil', 'none'].includes(attr(border) ?? '')
    // 边框的 w:sz 以 1/8 磅为单位，6 个单位对应 1 CSS 像素。
    borders[side] = {
      width: hidden ? 0 : clamp((Number(attr(border, 'sz')) || 6) / 6, 0, 16),
      color: hex(attr(border, 'color')) || '#000000',
    }
  }
  return borders
}

function readPadding(node: Element | undefined) {
  const padding: Partial<Sides<number>> = {}
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const alias = side === 'left' ? 'start' : side === 'right' ? 'end' : side
    const margin = child(node, alias) ?? child(node, side)
    if (!margin) {
      continue
    }
    const type = attr(margin, 'type')
    if (type === 'nil') {
      padding[side] = 0
    } else if (!type || type === 'dxa') {
      padding[side] = Math.max(0, pixels(attr(margin, 'w')))
    }
  }
  return padding
}

function tableProps(node: Element | undefined) {
  const props: TableStyle = {
    borders: readBorders(child(node, 'tblBorders')),
    padding: readPadding(child(node, 'tblCellMar')),
  }
  const align = attr(child(node, 'jc'))
  if (align) {
    props.align = align === 'end' ? 'right' : align
  }
  const width = child(node, 'tblW')
  if (width) {
    props.width = readWidth(width)
  }
  return props
}

function mergeTable(base: TableStyle | undefined, override: TableStyle) {
  return {
    ...base,
    ...override,
    borders: { ...base?.borders, ...override.borders },
    padding: { ...base?.padding, ...override.padding },
  }
}

function readStyles(
  root: Element | undefined,
  settings: Element | undefined,
  hasLanguage: boolean,
) {
  const defaults = child(root, 'docDefaults')
  const paragraph = paragraphProps(child(child(defaults, 'pPrDefault'), 'pPr'))
  const text = { size: 18, ...textProps(child(child(defaults, 'rPrDefault'), 'rPr')) }
  const styles = new Map<string, RawStyle>()
  const resolved = new Map<string, Style>()
  let defaultId: string | undefined
  let defaultTableId: string | undefined
  for (const style of root?.children ?? []) {
    if (style.localName !== 'style') {
      continue
    }
    const id = attr(style, 'styleId')
    if (!id) {
      continue
    }
    if (enabled(attr(style, 'default') || '0')) {
      if (attr(style, 'type') === 'paragraph') {
        defaultId = id
      }
      if (attr(style, 'type') === 'table') {
        defaultTableId = id
      }
    }
    styles.set(id, {
      parent: attr(child(style, 'basedOn')),
      table: tableProps(child(style, 'tblPr')),
      paragraph: paragraphProps(child(style, 'pPr')),
      text: textProps(child(style, 'rPr')),
    })
  }

  function resolve(id?: string | null | undefined) {
    if (!id || !styles.has(id)) {
      return {}
    }
    const cached = resolved.get(id)
    if (cached) {
      return cached
    }
    // 沿 basedOn 向上追溯，遇到循环或过深的继承链就停止，再从父到子逐项覆盖。
    const chain: RawStyle[] = []
    let style = styles.get(id)
    while (style && chain.length < 32 && !chain.includes(style)) {
      chain.push(style)
      style = style.parent ? styles.get(style.parent) : undefined
    }
    const result: Style & { paragraph: ParagraphStyle; text: TextStyle } = {
      paragraph: {},
      text: {},
    }
    for (const item of chain.reverse()) {
      result.table = mergeTable(result.table, item.table)
      Object.assign(result.paragraph, item.paragraph)
      Object.assign(result.text, item.text)
    }
    resolved.set(id, result)
    return result
  }

  const compat = child(settings, 'compat')
  const mode = Array.from(compat?.children ?? []).find(
    node => node.localName === 'compatSetting' && attr(node, 'name') === 'compatibilityMode',
  )
  const legacyRowHeight = !(Number(attr(mode)) >= 15)
  paragraph.legacyFonts =
    legacyRowHeight &&
    !styles.size &&
    !defaults &&
    !hasLanguage &&
    !child(settings, 'themeFontLang')
  return { paragraph, text, defaultId, defaultTableId, resolve, legacyRowHeight }
}

function appendRun(runs: Run[], run: Element, base: TextStyle, styles: Styles) {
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

function* content(parent: Element, names: string[], links?: Links, depth = 0): Generator<Element> {
  if (depth > 32) {
    throw Error('文档内容嵌套过深')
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

function readParagraph(node: Element, styles: Styles, tableStyle?: Style) {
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
function contextualSpacing(blocks: Block[]) {
  for (let i = 1; i < blocks.length; i++) {
    const a = blocks[i - 1]
    const b = blocks[i]
    if (a.type !== 'paragraph' || b.type !== 'paragraph' || a.styleId !== b.styleId) {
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

function collectCellParagraphs(
  node: Element,
  styles: Styles,
  tableStyle: Style,
  warnings: Set<string>,
  paragraphs: Paragraph[],
  depth = 0,
) {
  if (depth > 16) {
    throw Error('表格嵌套超过 16 层')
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

function readCell(node: Element, styles: Styles, tableStyle: Style, warnings: Set<string>) {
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

function readTable(node: Element, styles: Styles, warnings: Set<string>): Table {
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
    throw Error('表格列数超过 256')
  }
  for (const row of content(node, ['tr'], styles.links)) {
    const rowProps = child(row, 'trPr')
    const cells = []
    let columns = 0
    for (const tc of content(row, ['tc'], styles.links)) {
      const cell = readCell(tc, styles, style, warnings)
      columns += cell.colSpan
      if (columns > 256) {
        throw Error('表格列数超过 256')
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

export function parseDocx(bytes: Uint8Array, mark?: Mark) {
  const parts = readParts(bytes)
  mark?.('unzip')
  return parseParts(parts)
}

export function parseParts(parts: Parts): WordDocument {
  const bodyData = xmlPart(parts, bodyPart)
  if (!bodyData) {
    throw Error('未找到 DOCX 正文')
  }
  const body = child(parsePart(bodyData, 'document'), 'body')
  if (!body) {
    throw Error('无法识别 DOCX 正文')
  }
  const count = (name: string) => body.getElementsByTagNameNS(body.namespaceURI, name).length
  if (count('p') > 30000 || count('r') > 150000 || count('tc') > 20000 || count('tbl') > 2000) {
    throw Error('文档段落或表格数量超过预览上限')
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

  const optionalPart = (name: string, root: string) => {
    const data = xmlPart(parts, name)
    return data && parsePart(data, root)
  }
  const settings = optionalPart(settingsPart, 'settings')
  const numbering = optionalPart(numberingPart, 'numbering')
  const styles = {
    ...readStyles(optionalPart(stylesPart, 'styles'), settings, count('lang') > 0),
    pictures: pictureReader(parts, warnings),
    links: wordLinks(attr),
    numbering: numberingReader(numbering, warnings, { attr, child, paragraphProps, textProps }),
  }
  const hasHeaders = count('headerReference') || count('footerReference') || undefined
  const headers =
    hasHeaders &&
    headerReader(parts, warnings, parsePart, root => {
      const paragraphs: Paragraph[] = []
      // 页眉页脚单独计数，避免推进正文编号。图片关系也只在各自部件内有效，不能复用正文的同名 ID。
      const headerStyles = {
        ...styles,
        links: undefined,
        numbering: numberingReader(numbering, warnings, { attr, child, paragraphProps, textProps }),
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
    throw Error([...warnings, '未找到可预览的文字或表格'].join(' · '))
  }
  const last = child(body, 'sectPr')
  if (last || sections.at(-1)?.end !== blocks.length) {
    closeSection(last)
  }
  for (const { start, end } of sections) {
    contextualSpacing(blocks.slice(start, end))
  }
  return {
    blocks,
    sections,
    page: sections[0].page,
    images: [...styles.pictures.images],
    warnings: [...warnings],
  }
}
