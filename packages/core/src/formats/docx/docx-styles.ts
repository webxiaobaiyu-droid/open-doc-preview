import type { TextStyle, ParagraphStyle, TableStyle, Sides, Borders } from '../../model/model.js'
import { attr, child, clamp, enabled, hex, on, pixels } from './docx-xml.js'

export interface Style {
  table?: TableStyle
  paragraph?: ParagraphStyle
  text?: TextStyle
}

interface RawStyle extends Style {
  parent?: string | null | undefined
  table: TableStyle
}

// 缺省属性留给上级样式，显式关闭的属性则保留 false，才能覆盖继承的粗体等设置。
export function textProps(node: Element | undefined) {
  const props: TextStyle = {}
  const bold = child(node, 'b')
  const italic = child(node, 'i')
  if (bold) {
    props.bold = enabled(attr(bold))
  }
  if (italic) {
    props.italic = enabled(attr(italic))
  }
  // 字号以半磅记录。1 pt = 96/72 CSS px，超大字号按渲染上限截断。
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

export function paragraphProps(node: Element | undefined) {
  const props: ParagraphStyle = {}
  const outline = attr(child(node, 'outlineLvl'))?.trim()
  if (outline && /^\+?0*[0-9]$/.test(outline)) {
    // 9 表示正文，可覆盖从段落样式继承的标题级别。
    props.outlineLevel = Number(outline)
  }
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
  // 自动行距和固定行距使用不同单位。保留原值，取得实际字体行高后再换算。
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

export function readWidth(node: Element | undefined) {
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

export function readBorders(node: Element | undefined) {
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

export function readPadding(node: Element | undefined) {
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

export function tableProps(node: Element | undefined) {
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

// 边框和内边距按边继承。直接设置一侧时，不应丢掉其他三侧的样式。
export function mergeTable(base: TableStyle | undefined, override: TableStyle) {
  return {
    ...base,
    ...override,
    borders: { ...base?.borders, ...override.borders },
    padding: { ...base?.padding, ...override.padding },
  }
}

// 部分写入器只保存内置标题样式名，尤其是省略了 outlineLvl 的一级标题。
function headingStyle(name: string | null | undefined): ParagraphStyle {
  const level = /^(?:heading|标题|標題)\s*([1-9])$/i.exec(name?.trim() ?? '')?.[1]
  return level ? { outlineLevel: Number(level) - 1 } : {}
}

export function readStyles(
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
      paragraph: {
        ...headingStyle(attr(child(style, 'name')) || id),
        ...paragraphProps(child(style, 'pPr')),
      },
      text: textProps(child(style, 'rPr')),
    })
  }

  function resolve(id?: string | null): Style {
    if (!id) {
      return {}
    }
    if (!styles.has(id)) {
      return { paragraph: headingStyle(id) }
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
