import { PreviewError } from '../../shared/errors.js'
import type { Chart } from '../../model/model.js'
import type { Book, Tab } from './xls.js'
import type { Cells, Drawing } from '../../model/sheet.js'
import { drawingAxis } from '../../model/sheet.js'
import { blip, properties } from '../../shared/officeart.js'
import { u16, u32 } from './xls-binary.js'
import { chartReader } from './xls-charts.js'

type ArtRecord = { start: number; end: number }

interface DrawingObject {
  type: number
  hasChart?: boolean
  chart?: Chart | undefined
}

const skipped = '部分 XLS 图片或对象无法显示，仅支持内嵌 PNG、JPEG 和普通折线图'

// MsoDrawingGroup / MsoDrawing 的逻辑字节流由多条 BIFF 记录拼接而成。
// 只拼接紧跟在绘图记录之后的 Continue，不能把 Obj 或 TxO 的续块混入。
function fragments(type: number, book: Book) {
  const parts: Uint8Array[] = []
  let length = 0
  let active = false
  return {
    add(id: number, data: DataView) {
      active = id === type || (active && id === 0x003c)
      if (active && data.byteLength) {
        if (parts.length >= 30000) {
          book.warnings.add(skipped)
          return
        }
        parts.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
        length += data.byteLength
      }
      return length
    },
    bytes() {
      const first = parts[0]
      if (parts.length === 1 && first) {
        return first
      }
      const bytes = new Uint8Array(length)
      let at = 0
      for (const part of parts) {
        bytes.set(part, at)
        at += part.length
      }
      return bytes
    },
  }
}

// 子记录只允许在所属容器内前进。损坏的长度不用于推断后续对象位置。
function* records(bytes: Uint8Array, book: Book, parent = { start: 0, end: bytes.length }) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  for (let at = parent.start; at < parent.end;) {
    if (--book.artBudget < 0 || at + 8 > parent.end) {
      book.warnings.add(skipped)
      break
    }
    const start = at + 8
    const end = start + u32(view, at + 4)
    if (end > parent.end) {
      book.warnings.add(skipped)
      break
    }
    yield { type: u16(view, at + 2), instance: u16(view, at) >>> 4, start, end, at }
    at = end
  }
}

export function pictureReader(book: Book) {
  const parts = fragments(0x00eb, book)
  const internal: boolean[] = []
  function read(id: number, data: DataView) {
    parts.add(id, data)
    if (id === 0x01ae && internal.length < 65536) {
      internal.push(data.byteLength === 4 && u16(data, 2) === 0x0401)
    }
    if (id === 0x0017 && data.byteLength >= 2 && !book.localRefs.length) {
      // ExternSheet 可指向本工作簿。仅记录明确限定在一张本地表内的索引。
      for (let i = 0; i < u16(data) && 8 + 6 * i <= data.byteLength; i++) {
        const at = 2 + 6 * i
        if (internal[u16(data, at)] && u16(data, at + 2) === u16(data, at + 4)) {
          book.localRefs[i] = u16(data, at + 2)
        }
      }
    }
  }
  function finish() {
    const bytes = parts.bytes()
    for (const root of records(bytes, book)) {
      if (root.type !== 0xf000) {
        continue
      }
      for (const store of records(bytes, book, root)) {
        if (store.type !== 0xf001) {
          continue
        }
        for (const item of records(bytes, book, store)) {
          if (book.pictures.length >= 1000) {
            book.warnings.add(skipped)
            return
          }
          const value = blip(bytes, item.at, item.end)
          // 图片引用从 1 开始，坏图也占一个位置，以免其他引用错位。
          book.pictures.push(value && { bytes: value })
        }
      }
    }
  }
  return { read, finish }
}

// 锚点横向为列宽的 1/1024，纵向为行高的 1/256。只累计到实际引用的行列。
function axis(sizes: number[], fallback: number, divisor: number) {
  const offsets = drawingAxis(sizes, fallback)
  return (data: DataView, at: number) => {
    const i = u16(data, at)
    return offsets.at(i) + ((sizes[i] ?? fallback) * data.getInt16(at + 2, true)) / divisor
  }
}

export function drawingReader(book: Book, tab: Tab, cells: Cells) {
  const parts = fragments(0x00ec, book)
  const objects = new Map<number, DrawingObject>()
  let current: DrawingObject | undefined
  let chart: ReturnType<typeof chartReader> | undefined
  function read(id: number, data: DataView) {
    const offset = parts.add(id, data)
    if (id !== 0x003c) {
      current = undefined
    }
    if (id === 0x005d) {
      if (
        --book.objectBudget < 0 ||
        data.byteLength < 22 ||
        u16(data) !== 0x0015 ||
        u16(data, 2) !== 18 ||
        offset == null ||
        objects.has(offset)
      ) {
        book.warnings.add(skipped)
        return
      }
      current = { type: u16(data, 4) }
      objects.set(offset, current)
    } else if (id === 0x007f) {
      book.warnings.add(skipped)
    }
  }

  function nested(id: number, data: DataView) {
    if (!current || current.type !== 5) {
      return
    }
    try {
      if (id === 0x0809 && data.byteLength >= 4 && u16(data, 2) === 0x20) {
        current.hasChart = true
        chart = chartReader(book, tab, cells)
      } else if (id === 0x000a) {
        current.chart = chart?.finish()
        chart = undefined
        current = undefined
      } else {
        chart?.read(id, data)
      }
    } catch (error) {
      book.warnings.add(
        error instanceof PreviewError ? error.message : '部分 XLS 图表数据损坏，已省略',
      )
      chart = undefined
    }
  }

  function finish(
    widths: number[],
    heights: number[],
    defaultWidth: number,
    defaultHeight: number,
    extend: (r: number, c: number) => void,
  ) {
    const bytes = parts.bytes()
    const columns = axis(widths, defaultWidth, 1024)
    const rows = axis(heights, defaultHeight, 256)
    const drawings: Drawing[] = []
    function shape(item: ArtRecord) {
      let anchor
      let picture
      for (const prop of records(bytes, book, item)) {
        if (prop.type === 0xf00b) {
          picture = properties(bytes, prop.instance, prop.start, prop.end)?.get(0x104)
        } else if (prop.type === 0xf010 && prop.end - prop.start === 18) {
          anchor = new DataView(bytes.buffer, bytes.byteOffset + prop.start, 18)
        } else if (prop.type === 0xf011) {
          // OfficeArtClientData 必须位于 Obj 前一个绘图片段的尾部。
          const object = objects.get(prop.end)
          objects.delete(prop.end)
          const image = object?.type === 8 && book.pictures[(picture ?? 0) - 1]
          const chart = object?.chart
          if (object?.hasChart && !chart) {
            // 子流解析时已提示具体的缺失缓存、损坏或图表类型问题。
            return
          }
          if (!anchor || (!image && !chart) || u16(anchor, 2) >= 256 || u16(anchor, 10) >= 256) {
            book.warnings.add(skipped)
            return
          }
          const x = columns(anchor, 2)
          const y = rows(anchor, 6)
          const width = columns(anchor, 10) - x
          const height = rows(anchor, 14) - y
          if (x < 0 || y < 0 || width <= 0 || height <= 0) {
            book.warnings.add(skipped)
            return
          }
          extend(u16(anchor, 14), u16(anchor, 10))
          if (image) {
            book.images.add(image)
            drawings.push({ x, y, width, height, image })
          } else if (chart) {
            drawings.push({ x, y, width, height, chart })
          }
        }
      }
    }
    for (const root of records(bytes, book)) {
      if (root.type === 0xf002) {
        for (const group of records(bytes, book, root)) {
          if (group.type === 0xf003) {
            for (const item of records(bytes, book, group)) {
              if (item.type === 0xf004) {
                shape(item)
              }
            }
          }
        }
      }
    }
    if (objects.size) {
      book.warnings.add(skipped)
    }
    return drawings
  }
  return { read, nested, finish }
}
