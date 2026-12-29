import { PreviewError } from '../../shared/errors.js'

export type Part = (index: number, tail?: boolean) => Uint8Array

// MS-DOC 中流内偏移 (FC) 和逻辑字符位置 (CP) 不可混用。
export const unicode = new TextDecoder('utf-16le', { ignoreBOM: true })
const compressed = new TextDecoder('windows-1252')

// 位运算会把越界读到的 undefined 转为 0。必需字段在此拒绝截断，缺省值由可选部件各自处理。
export function u8(bytes: Uint8Array, offset = 0) {
  const value = bytes[offset]
  check(value !== undefined)
  return value
}

export const u16 = (b: Uint8Array, i = 0) => u8(b, i) | (u8(b, i + 1) << 8)
export const i16 = (b: Uint8Array, i = 0) => (u16(b, i) << 16) >> 16
export const u32 = (b: Uint8Array, i = 0) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0
export const empty = new Uint8Array()

export function check(ok: unknown): asserts ok {
  if (!ok) {
    throw new PreviewError('DOC 文档损坏，正文索引或数据长度无效')
  }
}

// PlcPcd 按 CP 顺序列出文本片段，磁盘上的 FC 可以不连续甚至逆序。
export function readText(word: Uint8Array, clx: Uint8Array, length: number) {
  let pos = 0
  while (clx[pos] === 1) {
    check(pos + 3 <= clx.length)
    pos += 3 + u16(clx, pos + 1)
  }
  check(clx[pos] === 2 && pos + 5 <= clx.length)
  const size = u32(clx, pos + 1)
  const count = (size - 4) / 12
  pos += 5
  check(Number.isInteger(count) && count > 0 && pos + size <= clx.length && u32(clx, pos) === 0)
  if (count > 100000 || length > 1000000) {
    throw new PreviewError('DOC 正文或文本片段过多')
  }
  const offsets = new Uint32Array(length)
  const chunks = []
  let cp = 0
  for (let i = 0; i < count && cp < length; i++) {
    const end = Math.min(length, u32(clx, pos + 4 * (i + 1)))
    check(end > cp)
    const encoded = u32(clx, pos + 4 * (count + 1) + 8 * i + 2)
    const narrow = !!(encoded & 0x40000000)
    const fc = (encoded & 0x3fffffff) / (narrow ? 2 : 1)
    const unit = narrow ? 1 : 2
    const limit = fc + (end - cp) * unit
    check(Number.isInteger(fc) && fc >= 32 && limit <= word.length)
    chunks.push((narrow ? compressed : unicode).decode(word.subarray(fc, limit)))
    for (let f = fc; cp < end; cp++, f += unit) {
      offsets[cp] = f
    }
  }
  check(cp === length)
  return { text: chunks.join(''), offsets }
}

// PlcBtePapx / PlcBteChpx 的末尾是页号数组。FKP 内以 FC 范围索引属性，
// 段落以段尾的 FC 为准，字符属性则需要按每个连续范围拆分。
export function propertyReader(word: Uint8Array, index: Uint8Array, paragraph = false) {
  if (!index.length) {
    return () => empty
  }
  const count = (index.length - 4) / 8
  check(Number.isInteger(count) && count >= 0)
  let start = 0
  let end = 0
  let last: Uint8Array = empty
  return (fc: number) => {
    if (fc >= start && fc < end) {
      return last
    }
    let lo = 0
    let hi = count
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (fc < u32(index, 4 * (mid + 1))) {
        hi = mid
      } else {
        lo = mid + 1
      }
    }
    if (lo === count || fc < u32(index, 4 * lo)) {
      return empty
    }
    const page = 512 * (u32(index, 4 * (count + 1 + lo)) & 0x3fffff)
    check(page + 512 <= word.length)
    const n = u8(word, page + 511)
    check(n <= (paragraph ? 29 : 101))
    let i = 0
    while (i < n && fc >= u32(word, page + 4 * (i + 1))) {
      i++
    }
    if (i === n) {
      return empty
    }
    start = u32(word, page + 4 * i)
    end = u32(word, page + 4 * (i + 1))
    const offset = u8(word, page + 4 * (n + 1) + i * (paragraph ? 13 : 1)) * 2
    if (!offset) {
      return (last = empty)
    }
    let pos = page + offset
    const cb = u8(word, pos++)
    const size = paragraph ? (cb ? cb * 2 - 1 : u8(word, pos++) * 2) : cb
    check((!paragraph || size >= 2) && pos + size <= page + 511)
    last = word.subarray(pos, pos + size)
    return last
  }
}

// Prl 的操作数长度由 spra 决定。TDefTable 的长度是双字节且包含长度字段的第二字节。
// HugePapx 将整组属性移到 Data 流，仅展开一层以免恶意循环引用。
export function* properties(bytes: Uint8Array, data?: Uint8Array): Generator<[number, Uint8Array]> {
  let pos = 0
  while (pos + 2 < bytes.length) {
    const op = u16(bytes, pos)
    pos += 2
    let len = [1, 1, 2, 4, 2, 2, null, 3][op >>> 13]
    if (op === 0xd608 || op === 0xd606) {
      if (pos + 2 > bytes.length) {
        break
      }
      len = u16(bytes, pos) - 1
      pos += 2
    } else if (op === 0xc615 && bytes[pos] === 255) {
      const removed = bytes[pos + 1]
      if (removed === undefined) {
        break
      }
      const added = bytes[pos + 2 + 4 * removed]
      if (added === undefined) {
        break
      }
      pos++
      len = 2 + 4 * removed + 3 * added
    } else if (len == null) {
      len = u8(bytes, pos++)
    }
    if (len < 0 || pos + len > bytes.length) {
      break
    }
    const v = bytes.subarray(pos, pos + len)
    pos += len
    if (data && (op === 0x6646 || op === 0x6645)) {
      const off = u32(v)
      const size = u16(data, off)
      check(size <= 0x3fff && off + 2 + size <= data.length)
      yield* properties(data.subarray(off + 2, off + 2 + size))
    } else {
      yield [op, v]
    }
  }
}
