import type { Sides, Paragraph, TableCell, Borders, TableRow, Table } from './model.js'
import { check, empty, i16, properties, u8, u16 } from './doc-binary.js'

export interface SourceRow {
  cells: Paragraph[][]
  props: Uint8Array
}

interface IntermediateCell extends TableCell {
  last?: number
  borders: Borders
}

const hidden = { width: 0, color: '#000000' }

interface RowFormat {
  padding: Sides<number>
  overrides: Partial<Sides<number>>[]
  borders: Borders
  colors: Uint8Array[]
  shading: (string | undefined)[]
  definition?: Uint8Array | undefined
  height?: number | undefined
  header?: boolean | undefined
  align?: string | undefined
  indent?: number | undefined
  halfGap?: number | undefined
  x?: number | undefined
  y?: number | undefined
}

const sides = ['top', 'left', 'bottom', 'right'] as const
const tableSides = [...sides, 'insideH', 'insideV'] as const
const palette = [
  '#000000',
  '#000000',
  '#0000ff',
  '#00ffff',
  '#00ff00',
  '#ff00ff',
  '#ff0000',
  '#ffff00',
  '#ffffff',
  '#000080',
  '#008080',
  '#008000',
  '#800080',
  '#800000',
  '#808000',
  '#808080',
  '#c0c0c0',
]

function color(bytes: Uint8Array, pos: number) {
  if (bytes[pos + 3] === 0) {
    return (
      '#' + [...bytes.subarray(pos, pos + 3)].map(n => n.toString(16).padStart(2, '0')).join('')
    )
  }
}

// BRC80 含调色板索引，BRC 使用 4 字节 COLORREF。线宽为 1/8 磅。
function border(bytes: Uint8Array, pos: number, modern: boolean) {
  const start = modern ? pos + 4 : pos
  const type = bytes[start + 1]
  if (!type || type === 255) {
    return
  }
  const ink = modern ? color(bytes, pos) : palette[u8(bytes, pos + 2)]
  const width = u8(bytes, start) / 6
  if (type === 11 || type === 12 || type === 3) {
    const strokes: [number, number, number] =
      type === 3
        ? [width, width, width]
        : type === 11
          ? [width, width / 2, width / 2]
          : [width / 2, width / 2, width]
    return { width: strokes[0] + strokes[1] + strokes[2], color: ink || '#000000', strokes }
  }
  return { width, color: ink || '#000000' }
}

function applySides(target: Partial<Sides<number>>, mask: number, value: number) {
  for (const [i, side] of sides.entries()) {
    if (mask & (1 << i)) {
      target[side] = value
    }
  }
}

// D634 指定整行的默认内边距，D632 则仅覆盖 [itcFirst,itcLim) 的指定边。
function rowFormat(props: Uint8Array, data: Uint8Array) {
  const format: RowFormat = {
    padding: { left: 7.2, right: 7.2, top: 0, bottom: 0 },
    overrides: [],
    borders: {},
    colors: [],
    shading: [],
  }
  for (const [op, v] of properties(props, data)) {
    switch (op) {
      case 0xd608:
        format.definition = v
        break
      case 0x9407:
        format.height = i16(v) / 15
        break
      case 0x3404:
        format.header = !!v[0]
        break
      case 0x5400:
      case 0x548a:
        format.align = ['left', 'center', 'right'][u16(v)]
        break
      case 0x9601:
        format.indent = i16(v)
        break
      case 0x9602:
        format.halfGap = i16(v)
        break
      case 0x940e:
        format.x = i16(v)
        break
      case 0x940f:
        format.y = i16(v)
        break
      case 0xd605:
      case 0xd613: {
        const stride = op === 0xd605 ? 4 : 8
        if (v.length >= stride * 6) {
          tableSides.forEach((name, i) => {
            format.borders[name] = border(v, i * stride, stride === 8)
          })
        }
        break
      }
      case 0xd634:
      case 0xd632: {
        if (v.length !== 6 || v[3] !== 3) {
          break
        }
        const margin = u16(v, 4) / 15
        const mask = u8(v, 2)
        if (op === 0xd634) {
          applySides(format.padding, mask, margin)
        } else {
          for (let i = u8(v); i < Math.min(63, u8(v, 1)); i++) {
            applySides((format.overrides[i] ??= {}), mask, margin)
          }
        }
        break
      }
      case 0xd612:
      case 0xd616:
      case 0xd60c: {
        const offset = op === 0xd612 ? 0 : op === 0xd616 ? 22 : 44
        for (let pos = 0; pos + 10 <= v.length; pos += 10) {
          format.shading[offset + pos / 10] = color(v, pos + (u16(v, pos + 8) === 1 ? 0 : 4))
        }
        break
      }
      case 0xd61a:
      case 0xd61b:
      case 0xd61c:
      case 0xd61d:
        format.colors[op - 0xd61a] = v
        break
    }
  }
  return format
}

// TDefTable 为每行独立保存 n+1 个格线坐标，后面允许缺少部分或全部 TC80。
function readRow({ cells, props }: SourceRow, data: Uint8Array, warnings: Set<string>) {
  const format = rowFormat(props, data)
  const { definition = empty, height = 0, header = false } = format
  const n = cells.length
  const start = 3 + 2 * n
  const edges: number[] = []
  if (definition[0] === n && start <= definition.length) {
    for (let i = 0; i <= n; i++) {
      const x = i16(definition, 1 + 2 * i)
      if (x <= (edges.at(-1) ?? -Infinity)) {
        break
      }
      edges.push(x)
    }
  }
  const valid = edges.length === n + 1
  if (!valid) {
    warnings.add('部分 DOC 表格行缺少有效列宽，已按等宽排列')
  }
  const row: Omit<TableRow, 'cells'> & { cells: IntermediateCell[] } = {
    cells: [],
    header,
    minHeight: Math.abs(height),
    exactHeight: height < 0,
  }
  for (const [i, paragraphs] of cells.entries()) {
    const pos = start + 20 * i
    const flags = valid && pos + 20 <= definition.length ? u16(definition, pos) : 0
    const borders: Borders = {}
    if (valid && pos + 20 <= definition.length) {
      for (const [k, name] of sides.entries()) {
        const brc = border(definition, pos + 4 + k * 4, false)
        if (brc) {
          brc.color = color(format.colors[k] || empty, 4 * i) || brc.color
          borders[name] = brc
        }
      }
    }
    // TCGRF.horzMerge 为 1 表示并入左格，2 或 3 开始一组。延续格仍有自己的结束符。
    const previous = row.cells.at(-1)
    if ((flags & 3) === 1 && previous?.padding) {
      previous.last = i + 1
      previous.borders.right = borders.right
      previous.padding.right = format.overrides[i]?.right ?? format.padding.right
      continue
    }
    row.cells.push({
      paragraphs,
      last: i + 1,
      borders,
      padding: { ...format.padding, ...format.overrides[i] },
      fill: format.shading[i],
      align: ['top', 'center', 'bottom'][(flags >>> 7) & 3],
      vMerge: [undefined, 'continue', undefined, 'restart'][(flags >>> 5) & 3],
    })
  }
  return { format, edges: valid ? edges : null, row, n }
}

export function makeTable(rows: SourceRow[], data: Uint8Array, warnings: Set<string>): Table {
  const parsed = rows.map(source => readRow(source, data, warnings))
  const first = parsed[0]
  check(first)
  const { format } = first
  const points = new Set<number>()
  for (const { edges } of parsed) {
    for (const edge of edges || []) {
      points.add(edge)
    }
  }
  const positions = [...points].sort((a, b) => a - b)
  const left = positions[0] ?? 0
  const right = positions.at(-1) ?? 1
  for (const part of parsed) {
    if (!part.edges) {
      part.edges = Array.from(
        { length: part.n + 1 },
        (_, i) => left + ((right - left) * i) / part.n,
      )
      for (const edge of part.edges) {
        points.add(edge)
      }
    }
  }
  // 各行边界的并集是全表网格。横向大格不一定有合并位，跨度由两端坐标确定。
  const edges = [...points].sort((a, b) => a - b)
  const index = new Map(edges.map((edge, i) => [edge, i]))
  for (const { row, edges: local } of parsed) {
    if (!local) {
      continue
    }
    const column = (i: number) => {
      const x = local[i]
      const column = x === undefined ? undefined : index.get(x)
      check(column !== undefined)
      return column
    }
    const firstColumn = column(0)
    let start = firstColumn
    for (const cell of row.cells) {
      check(cell.last !== undefined)
      const end = column(cell.last)
      cell.colSpan = end - start
      start = end
      delete cell.last
    }
    if (firstColumn > 0) {
      row.cells.unshift({
        paragraphs: [],
        colSpan: firstColumn,
        borders: { top: hidden, bottom: hidden, left: hidden, right: hidden },
      })
    }
  }
  const grid: number[] = []
  let previous = left
  for (const edge of edges) {
    if (edge > previous) {
      grid.push((edge - previous) / 15)
    }
    previous = edge
  }
  let align = format.align || 'left'
  let offsetX =
    align === 'left'
      ? (format.indent == null ? left : format.indent - (format.halfGap || 0)) / 15
      : 0
  let floating
  if (format.y || format.x) {
    const x = format.x || 0
    align = x === -4 ? 'center' : x === -8 || x === -16 ? 'right' : 'left'
    offsetX =
      align === 'right'
        ? format.padding.right
        : align === 'center'
          ? 0
          : ((x > 0 ? x - 1 : 0) + left) / 15
    floating = { y: Math.max(0, ((format.y || 0) - 1) / 15) }
  }
  return {
    type: 'table',
    rows: parsed.map(item => item.row),
    legacyRowHeight: true,
    grid,
    width: positions.length ? (right - left) / 15 : '100%',
    align,
    offsetX,
    floating,
    borders: format.borders,
  }
}
