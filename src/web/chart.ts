import { PreviewError } from './errors.js'
import type { Chart, Series } from './model.js'

// DOCX、XLSX 与 PPTX 共用 DrawingML 图表解析。只读字面量和缓存值，
// 不执行公式，也不打开外部链接或内嵌工作簿。
const palette = ['#4472C4', '#ED7D31', '#70AD47', '#8064A2', '#5B9BD5', '#C45353'] as const
export const seriesColor = (index: number) => palette[index % palette.length] ?? palette[0]
const child = (node: Element | undefined | null, name: string) =>
  Array.from(node?.children ?? []).find(n => n.localName === name)
const val = (node: Element | undefined | null, name: string) =>
  child(node, name)?.getAttribute('val')
const first = (node: Element | undefined | null, name: string) =>
  node?.getElementsByTagNameNS('*', name)[0]
const label = (value: string | null | undefined) => (value || '').trim().slice(0, 128)
const numeric = (value: string | null | undefined) =>
  value?.trim() && Number.isFinite(+value) ? Number(value) : undefined

function title(parent: Element | undefined) {
  const node = child(parent, 'title')
  if (!node) {
    return ''
  }
  const text = Array.from(node.getElementsByTagNameNS('*', 't'), t => t.textContent).join('')
  return label(text || first(node, 'v')?.textContent)
}

function points(parent: Element | undefined, numbers: true): (number | null)[]

function points(parent: Element | undefined, numbers: false): (string | null)[]

function points(parent: Element | undefined, numbers: boolean) {
  const cache =
    first(parent, 'numCache') ||
    child(parent, 'numLit') ||
    (!numbers && (first(parent, 'strCache') || child(parent, 'strLit')))
  if (!cache) {
    return []
  }
  const count = numeric(val(cache, 'ptCount')) ?? 0
  if (!Number.isInteger(count) || count < 0 || count > 10000) {
    throw new PreviewError('图表数据点过多或编号异常')
  }
  // 缓存可能省略空白点。按 idx 保留空位，避免后续数值与横轴分类错位。
  const values: (string | number | null)[] = Array<string | number | null>(count).fill(null)
  for (const point of cache.children) {
    if (point.localName !== 'pt') {
      continue
    }
    const i = numeric(point.getAttribute('idx'))
    if (i == null || !Number.isInteger(i) || i < 0 || i >= 10000) {
      throw new PreviewError('图表数据点过多或编号异常')
    }
    while (i >= values.length) {
      values.push(null)
    }
    const raw = child(point, 'v')?.textContent
    values[i] = numbers ? (numeric(raw) ?? null) : label(raw)
  }
  return values
}

export function scale(axis: Element | undefined | null, series: Series[]) {
  const scaling = child(axis, 'scaling')
  let low = 0
  let high = 0
  for (const { values } of series) {
    for (const n of values) {
      if (n == null) {
        continue
      }
      low = Math.min(low, n)
      high = Math.max(high, n)
    }
  }
  const fixedMin = numeric(val(scaling, 'min'))
  const fixedMax = numeric(val(scaling, 'max'))
  const range = (fixedMax ?? high) - (fixedMin ?? low) || 1
  // 主刻度间隔缺失或不合适时，以约四段为目标，选取 1、2 或 5 乘以 10 的整数次幂作为步长。
  const unit = 10 ** Math.floor(Math.log10(range / 4))
  let step = numeric(val(axis, 'majorUnit')) ?? 0
  if (!(step > 0 && range / step <= 12)) {
    step = unit * [1, 2, 5, 10].find(n => n * unit >= range / 4)!
  }
  const min = fixedMin ?? Math.floor(low / step) * step
  const max = fixedMax ?? Math.max(min + step, Math.ceil(high / step) * step)
  if (!(max > min && Number.isFinite(max - min))) {
    throw new PreviewError('图表数值范围异常')
  }
  const ticks = []
  for (let i = 0; i <= Math.min(12, (max - min) / step + 1e-7); i++) {
    ticks.push(Number((min + i * step).toPrecision(10)))
  }
  return { min, max, ticks }
}

export function readChart(bytes: Uint8Array, warnings: Set<string>): Chart | undefined {
  try {
    const xml = new TextDecoder().decode(bytes)
    if (/<!DOCTYPE/i.test(xml)) {
      throw new PreviewError('不支持包含 DTD 的图表')
    }
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
    const chart = child(root, 'chart')
    const plot = child(chart, 'plotArea')
    if (root.localName !== 'chartSpace' || !plot) {
      throw new PreviewError('图表 XML 无法解析')
    }
    const graphs = Array.from(plot.children).filter(n => n.localName.endsWith('Chart'))
    const line = graphs[0]
    const axis = child(plot, 'valAx')
    if (
      graphs.length !== 1 ||
      line?.localName !== 'lineChart' ||
      (val(line, 'grouping') || 'standard') !== 'standard' ||
      child(child(axis, 'scaling'), 'logBase')
    ) {
      throw new PreviewError('暂不支持此类图表，当前支持普通折线图')
    }
    const categories: (string | null)[] = []
    const series: Series[] = []
    let count = 0
    let missingCategories = false
    for (const node of line.children) {
      if (node.localName !== 'ser') {
        continue
      }
      if (++count > 16) {
        throw new PreviewError('折线图系列过多')
      }
      const values = points(child(node, 'val'), true)
      if (!values.some(Number.isFinite)) {
        warnings.add('折线图缺少可用的数值缓存，已跳过对应系列')
        continue
      }
      const category = child(node, 'cat')
      const labels = points(category, false)
      if (category && !labels.some(Boolean)) {
        missingCategories = true
      }
      const length = Math.max(labels.length, values.length)
      for (let i = 0; i < length; i++) {
        categories[i] ??= labels[i] || null
      }
      const name =
        label(first(child(node, 'tx'), 'v')?.textContent) || '系列 ' + (series.length + 1)
      const rgb = first(child(child(node, 'spPr'), 'ln'), 'srgbClr')?.getAttribute('val')
      const color = /^[a-f0-9]{6}$/i.test(rgb ?? '') ? '#' + rgb : seriesColor(series.length)
      series.push({ name, color, values })
    }
    if (!series.length) {
      throw new PreviewError('折线图缺少可用的数值缓存，已跳过对应系列')
    }
    if (categories.length * series.length > 30000) {
      throw new PreviewError('折线图数据点过多')
    }
    if (missingCategories && categories.includes(null)) {
      warnings.add('折线图缺少分类缓存，已用序号代替')
    }
    for (const s of series) {
      while (s.values.length < categories.length) {
        s.values.push(null)
      }
    }
    return {
      title: title(chart),
      legend: !!child(chart, 'legend'),
      blanks: val(chart, 'dispBlanksAs') || 'gap',
      categoryTitle: title(child(plot, 'catAx') || child(plot, 'dateAx')),
      valueTitle: title(axis),
      categories: categories.map((s, i) => s ?? String(i + 1)),
      series,
      ...scale(axis, series),
    }
  } catch (error) {
    warnings.add(error instanceof PreviewError ? error.message : '图表 XML 无法解析')
  }
}

// 调用方负责文档缩放和窗格裁剪。小图表先按最小布局尺寸排版，再缩回目标大小。
export function paintChart(
  ctx: CanvasRenderingContext2D,
  chart: Chart,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (!(width > 0 && height > 0)) {
    return
  }
  const { categories, series, ticks, min, max, blanks, categoryTitle, valueTitle } = chart
  const w = Math.max(width, 300)
  const h = Math.max(height, 210)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(width / w, height / h)
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  const ink = '#34495e'
  ctx.fillStyle = ink
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.font = 'bold 14px Arial, "PingFang SC", sans-serif'
  if (chart.title) {
    ctx.fillText(chart.title, w / 2, 16, w - 20)
  }
  ctx.font = '12px Arial, "PingFang SC", sans-serif'
  const cols = Math.min(series.length, Math.max(4, Math.floor(w / 110)))
  const legends = chart.legend ? Math.ceil(series.length / cols) : 0
  const left = valueTitle ? 62 : 44
  const right = w - 26
  const top = chart.title ? 37 : 15
  const bottom = h - 28 - legends * 18 - (categoryTitle ? 18 : 0)
  const px = (i: number) =>
    left + (right - left) * (categories.length === 1 ? 0.5 : i / (categories.length - 1))
  const py = (n: number) => bottom - ((n - min) / (max - min)) * (bottom - top)
  if (categoryTitle) {
    ctx.fillText(categoryTitle, (left + right) / 2, bottom + 32, right - left)
  }
  if (valueTitle) {
    ctx.save()
    ctx.translate(12, (top + bottom) / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(valueTitle, 0, 0, bottom - top)
    ctx.restore()
  }
  const stride = Math.max(1, Math.ceil((50 * categories.length) / (right - left)))
  for (let i = 0; i < categories.length; i += stride) {
    ctx.fillText(categories[i] ?? '', px(i), bottom + 13, 48)
  }
  ctx.textAlign = 'right'
  ctx.lineWidth = 1
  for (const tick of ticks) {
    ctx.fillText(String(tick), left - 7, py(tick), 34)
    ctx.strokeStyle = '#dce3eb'
    ctx.beginPath()
    ctx.moveTo(left, py(tick))
    ctx.lineTo(right, py(tick))
    ctx.stroke()
  }
  ctx.strokeStyle = '#8293a5'
  ctx.beginPath()
  ctx.moveTo(left, top)
  ctx.lineTo(left, bottom)
  ctx.lineTo(right, bottom)
  ctx.stroke()
  ctx.textAlign = 'left'
  for (const [index, s] of series.entries()) {
    if (legends) {
      const slot = (w - 20) / cols
      const lx = 10 + (index % cols) * slot
      const ly = h - 13 - (legends - 1 - Math.floor(index / cols)) * 18
      ctx.fillStyle = s.color
      ctx.fillRect(lx, ly - 1.5, 15, 3)
      ctx.fillStyle = ink
      ctx.fillText(s.name, lx + 20, ly, slot - 25)
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(left - 3, top - 3, right - left + 6, bottom - top + 6)
    ctx.clip()
    ctx.lineWidth = 2
    ctx.strokeStyle = ctx.fillStyle = s.color
    ctx.beginPath()
    let connected = false
    // 空白点按 dispBlanksAs 处理，zero 补零，span 跨过空位连线，默认断开。
    for (const [i, n] of s.values.entries()) {
      if (n == null && blanks !== 'zero') {
        if (blanks !== 'span') {
          connected = false
        }
        continue
      }
      if (connected) {
        ctx.lineTo(px(i), py(n ?? 0))
      } else {
        ctx.moveTo(px(i), py(n ?? 0))
      }
      connected = true
    }
    ctx.stroke()
    if (categories.length <= 100) {
      for (const [i, n] of s.values.entries()) {
        if (n == null && blanks !== 'zero') {
          continue
        }
        ctx.beginPath()
        ctx.arc(px(i), py(n ?? 0), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }
  ctx.restore()
}
