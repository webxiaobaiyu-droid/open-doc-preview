import { PreviewError } from '@open-doc-preview/core/errors'
import type { TextStyle, Run, Box, Paragraph } from '@open-doc-preview/core/model'
import type { SlideContext, Color, SlideBudget } from './pptx.js'
import { addLine, measureParagraph } from '../../layout/text/text.js'
import { attr, child, clamp, flag, list, number } from '@open-doc-preview/core/xlsx-xml'

type Style = TextStyle & { align: string }

// DrawingML 字号、固定间距以百分之一磅存储，1 CSS 像素为 75 个单位。
function runStyle(node: Element | undefined, inherited: Style, color: Color) {
  const style = { ...inherited }
  if (!node) {
    return style
  }
  if (node.hasAttribute('sz')) {
    style.size = clamp(number(node, 'sz', 1800) / 75, 1, 160)
  }
  if (node.hasAttribute('b')) {
    style.bold = flag(attr(node, 'b'))
  }
  if (node.hasAttribute('i')) {
    style.italic = flag(attr(node, 'i'))
  }
  style.color = color(child(node, 'solidFill')) || style.color
  for (const [slot, key] of [
    ['ea', 'font'],
    ['latin', 'latinFont'],
  ] as const) {
    const name = attr(child(node, slot), 'typeface')
    if (name && !name.startsWith('+')) {
      style[key] = name.slice(0, 100)
    }
  }
  return style
}

function paragraph(node: Element, defaults: Style, color: Color, budget: SlideBudget) {
  const props = child(node, 'pPr')
  const style = runStyle(child(props, 'defRPr'), defaults, color)
  const runs: Run[] = []
  const bullet = attr(child(props, 'buChar'), 'char')
  if (bullet) {
    runs.push({ ...style, text: bullet.slice(0, 4) + ' ' })
  }
  for (const part of node.children) {
    if (part.localName === 'br') {
      if (++budget.breaks > 30000) {
        throw new PreviewError('幻灯片换行过多')
      }
      runs.push({ break: 'line' })
    } else if (part.localName === 'r' || part.localName === 'fld') {
      const text = child(part, 't')?.textContent
      if (text) {
        runs.push({ ...runStyle(child(part, 'rPr'), style, color), text })
      }
    }
  }
  if (!runs.length) {
    runs.push({ ...runStyle(child(node, 'endParaRPr'), style, color), text: '' })
  }
  const alignment = attr(props, 'algn') || defaults.align
  const spacing = child(props, 'lnSpc')
  const exact = number(child(spacing, 'spcPts'), 'val')
  return {
    type: 'paragraph',
    runs,
    align: alignment === 'ctr' ? 'center' : alignment === 'r' ? 'right' : 'left',
    left: number(props, 'marL') / 9525,
    indent: number(props, 'indent') / 9525,
    line: exact ? exact / 5 : (number(child(spacing, 'spcPct'), 'val', 100000) * 240) / 100000,
    lineRule: exact ? 'exact' : 'auto',
    before: number(child(child(props, 'spcBef'), 'spcPts'), 'val') / 75,
    after: number(child(child(props, 'spcAft'), 'spcPts'), 'val') / 75,
  } satisfies Paragraph
}

// 每个文本框独立断行，保留幻灯片的绝对坐标。与 Word 共用字素预算、断行引擎和查找坐标。
export function slideText(ctx: SlideContext, shape: Element, box: Box, type: string) {
  const body = child(shape, 'txBody')
  if (!body) {
    return
  }
  const { page, color, engine, budget, warnings } = ctx
  const title = type === 'title' || type === 'ctrTitle'
  const base = {
    size: title ? 40 : 24,
    font: 'Microsoft YaHei',
    latinFont: 'Arial',
    align: type === 'ctrTitle' || type === 'subTitle' ? 'ctr' : 'l',
    color: color(child(child(shape, 'style'), 'fontRef')) || color(null, 'tx1'),
  }
  const props = child(body, 'bodyPr')
  const cell = type === 'cell'
  const cellProps = cell ? child(shape, 'tcPr') : undefined
  const inset = (key: string, value: number) => {
    const source = cell ? number(cellProps, 'mar' + key.charAt(0).toUpperCase(), value) : value
    return clamp(number(props, key, source) / 9525, 0, 2000)
  }
  const left = inset('lIns', 91440)
  const top = inset('tIns', 45720)
  const width = Math.max(1, box.width - left - inset('rIns', 91440))
  const height = Math.max(1, box.height - top - inset('bIns', 45720))
  const styles = child(body, 'lstStyle')
  const lines = []
  let cursor = 0
  for (const para of list(body, 'p')) {
    if (++budget.paragraphs > 30000) {
      throw new PreviewError('幻灯片段落过多')
    }
    const level = number(child(para, 'pPr'), 'lvl') + 1
    const defaults = child(styles, 'lvl' + level + 'pPr')
    const style = runStyle(child(defaults, 'defRPr'), base, color)
    style.align = attr(defaults, 'algn') || base.align
    const p = paragraph(para, style, color, budget)
    if (!Number.isFinite(p.line + p.left + p.indent + p.before + p.after)) {
      throw new PreviewError('幻灯片文字间距无效')
    }
    const { parts } = measureParagraph(p, width, engine, budget)
    cursor += p.before
    for (const line of parts[0]) {
      lines.push({ line, offset: cursor })
      cursor += line.height
    }
    cursor += p.after
  }
  const anchor = attr(props, 'anchor') || (cell && attr(cellProps, 'anchor'))
  const shift = (height - cursor) * (anchor === 'ctr' ? 0.5 : anchor === 'b' ? 1 : 0)
  for (const { line, offset } of lines) {
    const y = box.y + top + shift + offset
    if (line.items.length && (y < -1 || y + line.height > page.height + 1)) {
      warnings.add('部分文字超出幻灯片边界')
    }
    if (cell && line.items.length && (y < box.y || y + line.height > box.y + box.height)) {
      warnings.add('部分表格文字超出单元格，按边界裁剪')
    }
    addLine(page, line, box.x + left, y, cell ? box : undefined)
  }
}
