import type { TextStyle, ParagraphStyle, Run } from './model.js'

type AttrValue = string | null | undefined

interface Readers {
  attr: (node: Element | undefined, name?: string) => AttrValue
  child: (node: Element | undefined, name: string) => Element | undefined
  paragraphProps: (node: Element | undefined) => ParagraphStyle
  textProps: (node: Element | undefined) => TextStyle
}

export interface Level {
  start: number
  restart?: number | undefined
  format?: string | undefined
  pattern?: AttrValue
  style?: AttrValue
  legal?: boolean | undefined
  suffix: string
  tab?: number | undefined
  align?: AttrValue
  paragraph: ParagraphStyle
  text?: TextStyle | undefined
}

export interface List {
  node?: Element
  levels?: Level[]
  counters: (number | undefined)[]
}

type Resolver = (node: Element) => Level[]

const number = (input: AttrValue | number) =>
  /^\d{1,9}$/.test(String(input)) ? Number(input) : undefined

function letters(n: number) {
  let value = ''
  while (n > 0) {
    n--
    value = String.fromCharCode(65 + (n % 26)) + value
    n = Math.floor(n / 26)
  }
  return value || '0'
}

function roman(n: number) {
  if (n < 1 || n > 3999) {
    return String(n)
  }
  let value = ''
  for (const [step, code] of [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ] as const) {
    value += code.repeat(Math.floor(n / step))
    n %= step
  }
  return value
}

function chinese(n: number) {
  if (n < 1 || n > 9999) {
    return String(n)
  }
  const digits = '零一二三四五六七八九'
  let value = ''
  let gap = false
  for (let i = 3; i >= 0; i--) {
    const digit = Math.floor(n / 10 ** i) % 10
    if (!digit) {
      gap = !!value
      continue
    }
    if (gap) {
      value += '零'
    }
    if (digit !== 1 || i !== 1 || value) {
      value += digits[digit]
    }
    if (i) {
      value += ' 十百千'[i]
    }
    gap = false
  }
  return value
}

function format(n: number, type: string | undefined, warnings: Set<string>) {
  switch (type) {
    case 'decimal':
      return String(n)
    case 'decimalZero':
      return String(n).padStart(2, '0')
    case 'upperLetter':
      return letters(n)
    case 'lowerLetter':
      return letters(n).toLowerCase()
    case 'upperRoman':
      return roman(n)
    case 'lowerRoman':
      return roman(n).toLowerCase()
    case 'chineseCounting':
    case 'chineseCountingThousand':
      return chinese(n)
    default:
      warnings.add('部分编号格式按十进制展示')
      return String(n)
  }
}

// 将 Symbol 和 Wingdings 私用区中的常见项目符号映射成通用字符。
const bullets = new Map([
  ['\uf0b7', '•'],
  ['\uf0a7', '▪'],
  ['\uf0d8', '➢'],
  ['\uf0fc', '✓'],
])

function typedLabel(runs: Run[], label: string) {
  let prefix = ''
  for (const run of runs) {
    if (run.text == null) {
      break
    }
    prefix += run.text.slice(0, label.length + 1)
    if (prefix.length > label.length) {
      break
    }
  }
  if (!prefix.startsWith(label)) {
    return false
  }
  const next = prefix[label.length]
  // 检查编号后的分隔符，避免把年份或小数的开头误判为手写编号。
  if (/[a-z0-9]$/i.test(label)) {
    return !next || /\s/.test(next)
  }
  return !label.endsWith('.') || !next || !/\d/.test(next)
}

// 按文档顺序解析段落时推进计数，分页、重复表头和重新排版都复用已生成的编号。
export function numberingReader(
  root: Element | undefined,
  warnings: Set<string>,
  { attr, child, paragraphProps, textProps }: Readers,
) {
  // 多个 numId 可共用 abstractNum 模板，但各自维护级别覆盖项和计数器。
  const definitions = new Map<string, Level[]>()
  const lists = new Map<string, List>()
  const value = (node: Element, name: string) => attr(child(node, name))

  function level(node: Element): Level {
    const pPr = child(node, 'pPr')
    const tab = Array.from(child(pPr, 'tabs')?.children ?? []).find(t => attr(t) === 'num')
    const legal = child(node, 'isLgl')
    return {
      start: number(value(node, 'start')) ?? 1,
      restart: number(value(node, 'lvlRestart')),
      format: value(node, 'numFmt') || 'decimal',
      pattern: value(node, 'lvlText'),
      style: value(node, 'pStyle'),
      legal: !!legal && !['false', '0', 'off'].includes(attr(legal) ?? ''),
      suffix: value(node, 'suff') || 'tab',
      tab: number(attr(tab, 'pos')),
      align: value(node, 'lvlJc'),
      paragraph: paragraphProps(pPr),
      text: textProps(child(node, 'rPr')),
    }
  }

  for (const node of root?.children ?? []) {
    if (node.namespaceURI !== root?.namespaceURI) {
      continue
    }
    if (node.localName === 'abstractNum') {
      const levels: Level[] = []
      for (const item of node.children) {
        const i = number(attr(item, 'ilvl'))
        if (item.localName === 'lvl' && i != null && i < 9) {
          levels[i] = level(item)
        }
      }
      definitions.set(attr(node, 'abstractNumId') ?? '', levels)
    } else if (node.localName === 'num') {
      lists.set(attr(node, 'numId') ?? '', { node, counters: [] })
    }
  }

  function resolve(node: Element) {
    const levels = [...(definitions.get(value(node, 'abstractNumId') ?? '') || [])]
    for (const item of node.children) {
      const i = number(attr(item, 'ilvl'))
      if (item.localName !== 'lvlOverride' || i == null || !(i < 9)) {
        continue
      }
      const override = child(item, 'lvl')
      const start = number(value(item, 'startOverride'))
      if (override) {
        levels[i] = level(override)
      }
      if (start != null && levels[i]) {
        levels[i] = { ...levels[i], start }
      }
    }
    return levels
  }

  return listCounter(lists, warnings, resolve)
}

export function listCounter(lists: Map<string, List>, warnings: Set<string>, resolve?: Resolver) {
  return function next({ numId, ilvl, styleId }: ParagraphStyle, runs: Run[]) {
    if (!numId || numId === '0') {
      return
    }
    const list = lists.get(numId)
    if (list?.node && resolve) {
      list.levels ??= resolve(list.node)
    }
    const levels = list?.levels ?? []
    // 标题样式常只指定 numId。优先采用显式的 ilvl，缺失时按关联的段落样式确定层级。
    const linked = styleId && levels.findIndex(level => level?.style === styleId)
    const index = ilvl == null ? Math.max(0, linked || 0) : (number(ilvl) ?? -1)
    const current = levels[index]
    if (!list || !current) {
      warnings.add('找不到自动编号定义，已保留段落正文')
      return
    }
    const { counters } = list
    // lvlRestart 从 1 开始计数，0 表示永不重置。缺省时，遇到任一上级编号就重置该级。
    for (let i = index + 1; i < levels.length; i++) {
      const restart = levels[i]?.restart ?? i
      if (index < restart) {
        counters[i] = undefined
      }
    }
    counters[index] = counters[index] == null ? current.start : counters[index] + 1
    const { format: type, suffix, tab, align } = current
    const paragraph = {
      left: 24 * (index + 1),
      indent: -24,
      indentChars: undefined,
      ...current.paragraph,
    }
    if (type === 'none' || current.pattern === '') {
      return { paragraph }
    }
    let text = current.pattern ?? (type === 'bullet' ? '•' : '%' + (index + 1) + '.')
    if (text.length > 128) {
      warnings.add('过长的编号模板已省略')
      return { paragraph }
    }
    if (type === 'bullet') {
      text = bullets.get(text) ?? text
    } else {
      text = text.replace(/%([1-9])/g, (_, digit: string) => {
        const i = Number(digit) - 1
        if (i > index || !levels[i]) {
          return ''
        }
        return format(
          counters[i] ?? levels[i].start,
          current.legal ? 'decimal' : levels[i].format,
          warnings,
        )
      })
    }
    // 正文已写出相同编号时只省略标记，保留本段缩进和已经推进的计数。
    if (!text || typedLabel(runs, text)) {
      return { paragraph }
    }
    return {
      paragraph,
      marker: { ...current.text, text, marker: { suffix, align, tab: (tab || 0) / 15 } },
    }
  }
}
