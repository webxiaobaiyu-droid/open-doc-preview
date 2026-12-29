import { PreviewError } from '../../shared/errors.js'
import type { Series } from '../../model/model.js'
import type { Book, Tab } from './xls.js'
import type { Cells } from '../../model/sheet.js'
import { scale, seriesColor } from '../../shared/chart-data.js'
import { u16, shortString, characters } from './xls-binary.js'

type Range = ReturnType<typeof localRange>

interface CachedSeries {
  level: number
  values: number[]
  labels: string[]
  sources: Range[]
  name?: string
  color?: string
}

const missing = 'XLS 折线图缺少可用的数值缓存，已跳过对应系列'
const unsupported = 'XLS 图表类型暂不支持，目前仅显示普通折线图'

// BIFF8 允许同表图表省略独立的 SERIESDATA。只识别当前表内单行或单列的
// 绝对区域引用，直接取已保存的值，不执行公式，也不读取外部工作簿。
function localRange(data: DataView, book: Book, tab: Tab) {
  if (data.byteLength < 9 || data.getUint8(1) !== 2 || data.byteLength !== 8 + u16(data, 6)) {
    return
  }
  const type = data.getUint8(8)
  const area = type === 0x3b
  if ((!area && type !== 0x3a) || data.byteLength !== (area ? 19 : 15)) {
    return
  }
  const ref = u16(data, 9)
  if (book.localRefs[ref] !== tab.index) {
    return
  }
  const r = u16(data, 11)
  const r2 = area ? u16(data, 13) : r
  const c = u16(data, area ? 15 : 13)
  const c2 = area ? u16(data, 17) : c
  if (r2 >= r && c2 >= c && c2 < 256 && (r === r2 || c === c2)) {
    return { r, c, length: r2 - r + c2 - c + 1, vertical: c === c2 }
  }
}

function saved(cells: Cells, range: Range, i: number) {
  if (range && i < range.length) {
    const { r, c, vertical } = range
    return cells.get((vertical ? r + i : r) + ',' + (vertical ? c : c + i))
  }
}

// 仅处理图表自己的子流。SIIndex 区分数值和分类，缓存单元格的列号为系列序号。
export function chartReader(book: Book, tab: Tab, cells: Cells) {
  const series: CachedSeries[] = []
  let level = 0
  let current: CachedSeries | undefined
  let line = false
  let legend = false
  let section: number | undefined
  let length = 0
  let label: string | undefined
  let title = ''
  function read(id: number, data: DataView) {
    if (id === 0x1033) {
      level++
    } else if (id === 0x1034) {
      if (--level === current?.level) {
        current = undefined
      }
    } else if (id === 0x1003) {
      if (series.length >= 16) {
        throw new PreviewError('XLS 折线图系列过多')
      }
      current = { level, values: [], labels: [], sources: [] }
      series.push(current)
      length = Math.max(length, u16(data, 4), u16(data, 6))
    } else if (current && id === 0x1051 && data.getUint8(0) <= 2) {
      current.sources[data.getUint8(0)] = localRange(data, book, tab)
    } else if (id === 0x100d) {
      const text = shortString(data, 2).slice(0, 128)
      if (current) {
        current.name ??= text
      } else {
        label = text
      }
    } else if (id === 0x1025) {
      label = undefined
    } else if (id === 0x1027 && u16(data) === 1 && label) {
      title = label
    } else if (current && id === 0x1007 && !(u16(data, 8) & 1)) {
      current.color ??=
        '#' +
        [0, 1, 2]
          .map(i => data.getUint8(i).toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase()
    } else if (id === 0x1015) {
      legend = true
    } else if (id === 0x1018) {
      if (line || u16(data) & 3) {
        throw new PreviewError(unsupported)
      }
      line = true
    } else if (
      [0x1017, 0x1019, 0x101a, 0x101b, 0x103a, 0x103e, 0x103f, 0x1040, 0x104a, 0x1061].includes(id)
    ) {
      throw new PreviewError(unsupported)
    } else if (id === 0x1065) {
      section = u16(data)
    } else if ((section === 1 || section === 2) && (id === 0x0203 || id === 0x0204)) {
      const s = series[u16(data, 2)]
      const i = u16(data)
      if (!s || i >= 10000) {
        throw new PreviewError('XLS 折线图缓存编号异常')
      }
      length = Math.max(length, i + 1)
      if (id === 0x0203) {
        const value = data.getFloat64(6, true)
        if (Number.isFinite(value)) {
          if (section === 1) {
            s.values[i] = value
          } else {
            s.labels[i] = String(value)
          }
        }
      } else if (section === 2) {
        s.labels[i] = characters(data, 9, Math.min(128, u16(data, 6)), data.getUint8(8) & 1)
      }
    }
  }

  function finish() {
    if (!line) {
      throw new PreviewError(unsupported)
    }
    if (!length || !series.length) {
      throw new PreviewError(missing)
    }
    const count = length * series.length
    if (length > 10000 || count > 30000 || (book.pointBudget -= count) < 0) {
      throw new PreviewError('XLS 折线图数据点过多')
    }
    const categories: (string | undefined)[] = Array<string | undefined>(length)
    const lines: Series[] = []
    for (const [i, s] of series.entries()) {
      const values: (number | null)[] = Array<number | null>(length).fill(null)
      const [name, numbers, labels] = s.sources
      for (let j = 0; j < length; j++) {
        values[j] = s.values.length
          ? (s.values[j] ?? null)
          : (saved(cells, numbers, j)?.number ?? null)
        categories[j] ||= s.labels[j] || saved(cells, labels, j)?.text?.slice(0, 128)
      }
      if (!values.some(Number.isFinite)) {
        book.warnings.add(missing)
        continue
      }
      if (!s.values.length) {
        book.warnings.add('XLS 折线图无独立数值缓存，按同表已保存的值显示')
      }
      lines.push({
        name: s.name || saved(cells, name, 0)?.text?.slice(0, 128) || '系列 ' + (i + 1),
        color: s.color || seriesColor(i),
        values,
      })
    }
    if (lines.length) {
      if (categories.some(label => !label)) {
        book.warnings.add('XLS 折线图缺少部分分类，已用序号代替')
      }
      return {
        title,
        legend,
        categories: categories.map((x, i) => x || String(i + 1)),
        series: lines,
        ...scale(undefined, lines),
      }
    }
  }
  return { read, finish }
}
