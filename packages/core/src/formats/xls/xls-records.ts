import { PreviewError } from '../../shared/errors.js'
import { characters, requireValid, u16, u32 } from './xls-binary.js'

export type Next = () => { id: number; data: DataView }

type Visit = (id: number, data: DataView, next: Next) => void

type Nested = (id: number, data: DataView) => void

// Excel 97–2003 的 Workbook 流使用 BIFF8。记录只在所属的全局区或工作表内读取，
// 不以字节扫描代替记录边界，不运行宏、计算公式或访问外部链接。
export function readStream(
  stream: DataView,
  offset: number,
  end: number,
  type: number,
  visit: Visit,
  nested?: Nested,
) {
  function next() {
    requireValid(offset + 4 <= end)
    const id = u16(stream, offset)
    const size = u16(stream, offset + 2)
    offset += 4
    // BIFF8 单条记录最多 8224 字节。跨记录的值只能由读取器显式消费 Continue。
    requireValid(size <= 8224 && offset + size <= end)
    const data = new DataView(stream.buffer, stream.byteOffset + offset, size)
    offset += size
    if (id === 0x002f) {
      throw new PreviewError('不支持加密的 XLS 工作簿')
    }
    return { id, data }
  }

  const first = next()
  if (first.id !== 0x0809 || u16(first.data) !== 0x0600) {
    throw new PreviewError('仅支持 Excel 97–2003 的 BIFF8 工作簿')
  }
  requireValid(u16(first.data, 2) === type)
  // 工作表中可嵌入独立的图表子流。它也含 BOF/EOF，不能结束外层工作表。
  let depth = 1
  while (depth) {
    const { id, data } = next()
    if (id === 0x0809) {
      depth++
      if (depth === 2) {
        nested?.(id, data)
      }
    } else if (id === 0x000a) {
      if (depth === 2) {
        nested?.(id, data)
      }
      depth--
    } else if (depth === 1) {
      visit(id, data, next)
    } else if (depth === 2) {
      nested?.(id, data)
    }
  }
  return offset
}

// SST、Label 和公式的 String 可跨 Continue 记录。仅在字符中间续接时存在新的
// 宽窄标志。富文本样式和拼音扩展按字节跳过，不能把它们当成下一条字符串。
export function readStrings(data: DataView, next: Next, offset: number, count: number) {
  function more() {
    const part = next()
    requireValid(part.id === 0x003c && part.data.byteLength > 0)
    data = part.data
    offset = 0
  }

  const values = []
  let budget = 8000000
  for (let i = 0; i < count; i++) {
    if (offset === data.byteLength) {
      more()
    }
    let length = u16(data, offset)
    const flags = data.getUint8(offset + 2)
    offset += 3
    budget -= length
    requireValid(length <= 32767 && budget >= 0)
    let skip = 0
    if (flags & 8) {
      skip = 4 * u16(data, offset)
      offset += 2
    }
    if (flags & 4) {
      skip += u32(data, offset)
      offset += 4
    }
    let wide = flags & 1
    let value = ''
    while (length > 0) {
      if (offset === data.byteLength) {
        more()
        wide = data.getUint8(offset++) & 1
      }
      const take = Math.min(length, (data.byteLength - offset) >> wide)
      requireValid(take > 0)
      value += characters(data, offset, take, wide)
      length -= take
      offset += take << wide
    }
    while (skip > 0) {
      if (offset === data.byteLength) {
        more()
      }
      const take = Math.min(skip, data.byteLength - offset)
      offset += take
      skip -= take
    }
    values.push(value)
  }
  return values
}

export function readString(data: DataView, next: Next, offset: number) {
  const [value] = readStrings(data, next, offset, 1)
  requireValid(value !== undefined)
  return value
}
