import type { Borders } from '../../model/model.js'
import { palette } from './xlsx-format.js'
import { attr, child, clamp, flag, list, number } from './xlsx-xml.js'
import { differentialStyles } from './xlsx-conditions.js'

const colors =
  'FFFFFF 000000 E7E6E6 44546A 4472C4 ED7D31 A5A5A5 FFC000 5B9BD5 70AD47 0563C1 954F72'.split(' ')

// 主题色的 tint 只改变 HSL 亮度。按新旧亮度缩放各通道的偏差，保留色相和饱和度。
function tinted(hex: string, tint: number) {
  if (!tint) {
    return '#' + hex
  }
  const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  const light = (Math.min(...rgb) + Math.max(...rgb)) / 2
  const next = tint < 0 ? light * (1 + tint) : light + tint * (1 - light)
  const ratio = Math.min(next, 1 - next) / (Math.min(light, 1 - light) || 1)
  return (
    '#' +
    rgb
      .map(c =>
        Math.round(clamp(next + (c - light) * ratio, 0, 1) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

function colorReader(theme: Element | undefined, styles: Element | undefined) {
  const scheme = child(child(theme, 'themeElements'), 'clrScheme')
  const keys =
    'lt1 dk1 lt2 dk2 accent1 accent2 accent3 accent4 accent5 accent6 hlink folHlink'.split(' ')
  const slots = keys.map((key, index) => {
    const node = child(scheme, key)?.firstElementChild
    return attr(node, 'lastClr') || attr(node, 'val') || colors[index]
  })
  const indexed = list(child(child(styles, 'colors'), 'indexedColors'), 'rgbColor').map(c =>
    attr(c, 'rgb'),
  )
  return (node: Element | undefined) => {
    const index = number(node, 'indexed', -1)
    const value =
      attr(node, 'rgb') || slots[number(node, 'theme', -1)] || indexed[index] || palette[index]
    if (!value || !/^(?:[a-f0-9]{2})?[a-f0-9]{6}$/i.test(value)) {
      return undefined
    }
    return tinted(value.slice(-6), clamp(number(node, 'tint'), -1, 1))
  }
}

export function readStyles(root: Element | undefined, theme: Element | undefined) {
  const color = colorReader(theme, root)
  const formats = new Map<number, string>()
  for (const node of list(child(root, 'numFmts'), 'numFmt')) {
    const code = attr(node, 'formatCode')
    if (code && code.length <= 256) {
      formats.set(number(node, 'numFmtId'), code)
    }
  }
  const fonts = list(child(root, 'fonts'), 'font').map(node => {
    const on = (name: string) =>
      !!child(node, name) && !['0', 'false'].includes(attr(child(node, name), 'val') ?? '')
    return {
      font: (attr(child(node, 'name'), 'val') || 'Calibri').slice(0, 100),
      size: clamp((number(child(node, 'sz'), 'val', 11) * 4) / 3, 1, 160),
      color: color(child(node, 'color')) || '#000000',
      bold: on('b'),
      italic: on('i'),
    }
  })
  const fills = list(child(root, 'fills'), 'fill').map(fill => {
    const pattern = child(fill, 'patternFill')
    if (attr(pattern, 'patternType') === 'none') {
      return undefined
    }
    return color(child(pattern, 'fgColor')) || color(child(pattern, 'bgColor'))
  })
  const borders = list(child(root, 'borders'), 'border').map(border => {
    const sides: Borders = {}
    for (const name of ['top', 'bottom', 'left', 'right'] as const) {
      const side = child(border, name)
      const style = attr(side, 'style')
      if (!style || style === 'none') {
        continue
      }
      const width = style.startsWith('medium') ? 2 : ['thick', 'double'].includes(style) ? 3 : 1
      sides[name] = { width, color: color(child(side, 'color')) || '#000000' }
    }
    return sides
  })
  // 单元格的 s 指向 cellXfs。缺失的样式编号按 xfId 从 cellStyleXfs 继承，对齐设置按整个节点继承。
  const bases = list(child(root, 'cellStyleXfs'), 'xf')

  function readStyle(node?: Element) {
    const base = bases[number(node, 'xfId', -1)]
    const id = (key: string) => number(node, key, number(base, key))
    const alignment = child(node, 'alignment') ?? child(base, 'alignment')
    const horizontal = attr(alignment, 'horizontal')
    const vertical = attr(alignment, 'vertical')
    return {
      format: id('numFmtId'),
      cell: {
        ...(fonts[id('fontId')] ??
          fonts[0] ?? {
            font: 'Calibri',
            color: '#000000',
            bold: false,
            italic: false,
            size: (11 * 4) / 3,
          }),
        fill: fills[id('fillId')],
        borders: borders[id('borderId')] || {},
        align: ['left', 'right', 'center'].includes(horizontal ?? '')
          ? (horizontal ?? undefined)
          : undefined,
        vertical: ['top', 'center'].includes(vertical ?? '') ? (vertical ?? 'bottom') : 'bottom',
        wrap: flag(attr(alignment, 'wrapText')),
      },
    }
  }

  const styles = list(child(root, 'cellXfs'), 'xf').map(readStyle)
  // 缺少样式表或样式编号越界时一律用默认 XF。
  const defaultStyle = styles[0] ?? readStyle()
  return { formats, styles, defaultStyle, color, dxfs: differentialStyles(root, color) }
}
