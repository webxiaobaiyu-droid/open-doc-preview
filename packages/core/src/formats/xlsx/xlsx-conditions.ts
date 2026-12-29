import type { Entry, Position, Cell, CellStyle } from '../../model/sheet.js'
import type { Book } from './xlsx.js'
import { attr, cellAddress, child, clamp, flag, list, number } from './xlsx-xml.js'

type Value = Entry['value']

type Predicate = (value: Value) => boolean

type Color = (node: Element | undefined) => string | undefined

const skipped = '部分条件格式暂未显示'

// 差异样式只覆盖显式指定的属性，未指定的字体和填充沿用原样式。
export function differentialStyles(root: Element | undefined, color: Color) {
  return list(child(root, 'dxfs'), 'dxf').map(node => {
    const font = child(node, 'font')
    const pattern = child(child(node, 'fill'), 'patternFill')
    const style: CellStyle = {}
    const ink = color(child(font, 'color'))
    if (ink) {
      style.color = ink
    }
    for (const [tag, key] of [
      ['b', 'bold'],
      ['i', 'italic'],
    ] as const) {
      const item = child(font, tag)
      if (item) {
        style[key] = !['false', '0'].includes(attr(item, 'val') ?? '')
      }
    }
    const fill = color(child(pattern, 'fgColor')) || color(child(pattern, 'bgColor'))
    if (fill) {
      style.fill = fill
    }
    return Object.keys(style).length ? style : undefined
  })
}

function compare(rule: Element) {
  // 只接受数字和带引号的字符串常量，跳过需要计算公式或解析引用的条件。
  const operator = attr(rule, 'operator')
  const args = list(rule, 'formula').map(node => {
    const value = node.textContent.trim()
    if (/^"(?:[^"]|"")*"$/.test(value)) {
      return value.slice(1, -1).replaceAll('""', '"').toLowerCase()
    }
    if (value && Number.isFinite(+value)) {
      return +value
    }
  })
  return cellComparison(operator, args[0], args[1])
}

export function cellComparison(
  operator: string | null | undefined,
  a: Value | undefined,
  b: Value | undefined,
) {
  if (!operator || a === undefined) {
    return
  }
  const operations: Record<string, Predicate> = {
    equal: v => v === a,
    notEqual: v => v !== a,
    greaterThan: v => v > a,
    greaterThanOrEqual: v => v >= a,
    lessThan: v => v < a,
    lessThanOrEqual: v => v <= a,
    between: v => v >= a && b !== undefined && v <= b,
    notBetween: v => v < a || (b !== undefined && v > b),
  }
  const operation = Object.hasOwn(operations, operator) && operations[operator]
  if (!operation) {
    return
  }
  if (['between', 'notBetween'].includes(operator) && typeof a !== typeof b) {
    return
  }
  return (v: Value) => typeof v === typeof a && operation(v)
}

function predicate(rule: Element, values: Value[]) {
  const type = attr(rule, 'type')
  if (type === 'cellIs') {
    return compare(rule)
  }
  if (type === 'duplicateValues' || type === 'uniqueValues') {
    const seen = new Set<Value>()
    const repeated = new Set<Value>()
    for (const value of values) {
      if (seen.has(value)) {
        repeated.add(value)
      }
      seen.add(value)
    }
    return (v: Value) => repeated.has(v) === (type === 'duplicateValues')
  }
  if (type === 'top10') {
    const rank = number(rule, 'rank', 10)
    const bottom = flag(attr(rule, 'bottom'))
    const sorted = values
      .filter((value): value is number => Number.isFinite(value))
      .sort((a, b) => (bottom ? a - b : b - a))
    const n = flag(attr(rule, 'percent')) ? Math.ceil((sorted.length * rank) / 100) : rank
    const threshold = sorted[clamp(n, 1, sorted.length) - 1]
    if (threshold === undefined) {
      return () => false
    }
    return (v: Value) =>
      typeof v === 'number' && Number.isFinite(v) && (bottom ? v <= threshold : v >= threshold)
  }
  const text = attr(rule, 'text')?.toLowerCase()
  if (!text) {
    return
  }
  if (type === 'containsText') {
    return (v: Value) => typeof v === 'string' && v.includes(text)
  }
  if (type === 'notContainsText') {
    return (v: Value) => typeof v === 'string' && !v.includes(text)
  }
  if (type === 'beginsWith') {
    return (v: Value) => typeof v === 'string' && v.startsWith(text)
  }
  if (type === 'endsWith') {
    return (v: Value) => typeof v === 'string' && v.endsWith(text)
  }
}

function threshold(node: Element, sorted: number[]) {
  const min = sorted[0]
  const max = sorted.at(-1)
  if (min === undefined || max === undefined) {
    return
  }
  const type = attr(node, 'type')
  if (type === 'min') {
    return min
  }
  if (type === 'max') {
    return max
  }
  const value = number(node, 'val', NaN)
  if (type === 'num') {
    return value
  }
  const p = clamp(value / 100, 0, 1)
  // percent 按数值范围取比例，percentile 按排序后的位置在相邻样本间插值。
  if (type === 'percent') {
    return min + (max - min) * p
  }
  if (type === 'percentile') {
    const i = (sorted.length - 1) * p
    const left = sorted[Math.floor(i)]
    const right = sorted[Math.ceil(i)]
    if (left !== undefined && right !== undefined) {
      return left + (right - left) * (i % 1)
    }
  }
}

function mix(a: string, b: string, fraction: number) {
  return (
    '#' +
    [1, 3, 5]
      .map(i => {
        const left = parseInt(a.slice(i, i + 2), 16)
        const right = parseInt(b.slice(i, i + 2), 16)
        return Math.round(left + (right - left) * fraction)
          .toString(16)
          .padStart(2, '0')
      })
      .join('')
      .toUpperCase()
  )
}

function visualRule(node: Element, values: Value[], color: Color) {
  const sorted = values
    .filter((value): value is number => Number.isFinite(value))
    .sort((a, b) => a - b)
  if (!sorted.length) {
    return () => undefined
  }
  const stops = list(node, 'cfvo').map(item => threshold(item, sorted) ?? NaN)
  // 色阶需要两个或三个递增的阈值，数据条只接受两个。先校验再创建每格复用的插值函数。
  const [low, middle, high] = stops
  if (
    low === undefined ||
    middle === undefined ||
    !stops.every(Number.isFinite) ||
    low > middle ||
    (high !== undefined && middle > high)
  ) {
    return
  }
  const colors = list(node, 'color').map(color)
  const [first, second, third] = colors
  if (!first) {
    return
  }
  if (node.localName === 'colorScale') {
    if (
      !second ||
      stops.length > 3 ||
      colors.length !== stops.length ||
      (high !== undefined && !third)
    ) {
      return
    }
    return (v: Value) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        return
      }
      if (high !== undefined && third && v > middle) {
        return { fill: mix(second, third, clamp((v - middle) / (high - middle || 1), 0, 1)) }
      }
      return { fill: mix(first, second, clamp((v - low) / (middle - low || 1), 0, 1)) }
    }
  }
  if (stops.length !== 2 || colors.length !== 1) {
    return
  }
  const min = clamp(number(node, 'minLength', 10), 0, 100) / 100
  const max = clamp(number(node, 'maxLength', 90), min * 100, 100) / 100
  const hideValue = ['0', 'false'].includes(attr(node, 'showValue') ?? '')
  const fraction = (n: number) => clamp((n - low) / (middle - low || 1), 0, 1)
  const start = fraction(0)
  return (v: Value) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return
    }
    const end = clamp(start + Math.sign(v) * min + (fraction(v) - start) * (max - min), 0, 1)
    return { bar: { color: first, start, end, hideValue } }
  }
}

function styleFor(rule: Element, values: Value[], book: Book) {
  const type = attr(rule, 'type')
  if (type === 'colorScale' || type === 'dataBar') {
    const node = child(rule, type)
    return node && visualRule(node, values, book.color)
  }
  const style = book.dxfs[number(rule, 'dxfId', -1)]
  const test = predicate(rule, values)
  if (style && test) {
    return (v: Value) => (test(v) ? style : undefined)
  }
}

// 只检查已读取的非空缓存值。即使 sqref 覆盖整列，也无需创建缺失的单元格。
export function applyConditions(groups: Element[], entries: Entry[], book: Book) {
  const rules = []
  for (const group of groups) {
    const ranges = (attr(group, 'sqref') || '')
      .trim()
      .split(/\s+/)
      .map(ref => {
        const [a, b = a] = ref.split(':').map(cellAddress)
        if (a && b) {
          return ({ r, c }: Position) => r >= a.r && r <= b.r && c >= a.c && c <= b.c
        }
      })
    if (!ranges.every(test => test !== undefined)) {
      book.warnings.add(skipped)
      continue
    }
    for (const rule of list(group, 'cfRule')) {
      rules.push({ rule, ranges, priority: number(rule, 'priority') })
    }
  }
  const matches = new Map<Cell, CellStyle>()
  // priority 数字越小优先级越高，放到最后应用，覆盖冲突属性。
  // 命中 stopIfTrue 时，丢弃该单元格之前累积的全部低优先级样式。
  rules.sort((a, b) => b.priority - a.priority)
  for (const { rule, ranges } of rules) {
    book.conditionBudget -= (entries.length + 1) * ranges.length
    if (book.conditionBudget < 0) {
      book.warnings.add('条件格式过多，部分规则未显示')
      break
    }
    const targets = entries.filter(entry => ranges.some(test => test(entry)))
    const style = styleFor(
      rule,
      targets.map(entry => entry.value),
      book,
    )
    if (!style) {
      book.warnings.add(skipped)
      continue
    }
    const stop = flag(attr(rule, 'stopIfTrue'))
    for (const { cell, value } of targets) {
      const change = style(value)
      if (change) {
        matches.set(cell, { ...(!stop && matches.get(cell)), ...change })
      }
    }
  }
  for (const [cell, style] of matches) {
    Object.assign(cell, style)
  }
}
