import { Inflate, Unzlib } from 'fflate/browser'
import {
  PdfName,
  PdfStream,
  isPdfArray,
  isPdfDict,
  isPdfName,
  pdfName,
  pdfNumber,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'

export interface PdfValueResolver {
  resolve(value: PdfValue | undefined): PdfValue
}

export type PdfImageEncoding = 'jpeg' | 'jpx'

export interface PdfEncodedImage {
  kind: PdfImageEncoding
  bytes: Uint8Array
}

// 单条 PDF 流、以及一份文档累计允许解出的字节上限。解压过程中逐块计量，
// 达到上限立刻抛错，避免压缩炸弹在检查前先完成一次巨大的内存分配。
export const PDF_STREAM_LIMIT = 128 * 1024 * 1024
export const PDF_DECODE_LIMIT = 256 * 1024 * 1024

export interface PdfDecodeBudget {
  remaining: number
}

export function createPdfDecodeBudget(): PdfDecodeBudget {
  return { remaining: PDF_DECODE_LIMIT }
}

export class PdfDecodeLimitError extends Error {}

function tooLarge(): never {
  throw new PdfDecodeLimitError('PDF 流解压结果过大')
}

function joinChunks(chunks: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function filterList(resolver: PdfValueResolver, dict: PdfDict): string[] {
  const raw = resolver.resolve(dict.get('Filter'))
  if (isPdfName(raw)) {
    return [raw.name]
  }
  if (isPdfArray(raw)) {
    const names: string[] = []
    for (const item of raw) {
      const name = pdfName(resolver.resolve(item))
      if (name) {
        names.push(name)
      }
    }
    return names
  }
  return []
}

function parameterList(
  resolver: PdfValueResolver,
  dict: PdfDict,
  count: number,
): (PdfDict | undefined)[] {
  const raw = resolver.resolve(dict.get('DecodeParms'))
  if (isPdfDict(raw)) {
    return count ? [raw] : []
  }
  if (isPdfArray(raw)) {
    return Array.from({ length: count }, (_, index) => {
      const value = resolver.resolve(raw[index])
      return isPdfDict(value) ? value : undefined
    })
  }
  return []
}

function asciiHex(data: Uint8Array, limit: number): Uint8Array {
  const capacity = Math.min(limit, Math.floor(data.length / 2) + 1)
  const out = new Uint8Array(capacity)
  let size = 0
  let high = -1
  for (const byte of data) {
    if (byte === 62) {
      break
    }
    let value = -1
    if (byte >= 48 && byte <= 57) {
      value = byte - 48
    } else if (byte >= 65 && byte <= 70) {
      value = byte - 55
    } else if (byte >= 97 && byte <= 102) {
      value = byte - 87
    }
    if (value < 0) {
      continue
    }
    if (high < 0) {
      high = value
    } else {
      if (size >= capacity) {
        tooLarge()
      }
      out[size++] = (high << 4) | value
      high = -1
    }
  }
  if (high >= 0) {
    if (size >= capacity) {
      tooLarge()
    }
    out[size++] = high << 4
  }
  return out.slice(0, size)
}

function ascii85(data: Uint8Array, limit: number): Uint8Array {
  const capacity = Math.min(limit, data.length * 4 + 4)
  const out = new Uint8Array(capacity)
  let size = 0
  const group: number[] = []
  function flush(count: number) {
    let value = 0
    for (let i = 0; i < 5; i++) {
      value = value * 85 + (group[i] ?? 84)
    }
    const bytes = [
      Math.floor(value / 16777216) & 0xff,
      Math.floor(value / 65536) & 0xff,
      Math.floor(value / 256) & 0xff,
      value & 0xff,
    ]
    if (size + count > capacity) {
      tooLarge()
    }
    for (let i = 0; i < count; i++) {
      out[size++] = bytes[i]!
    }
    group.length = 0
  }
  for (const byte of data) {
    if (byte === 126) {
      if (group.length) {
        flush(group.length - 1)
      }
      break
    }
    if (byte === 122 && group.length === 0) {
      if (size + 4 > capacity) {
        tooLarge()
      }
      out[size++] = 0
      out[size++] = 0
      out[size++] = 0
      out[size++] = 0
      continue
    }
    if (byte < 33 || byte > 117) {
      continue
    }
    group.push(byte - 33)
    if (group.length === 5) {
      flush(4)
    }
  }
  if (group.length) {
    flush(group.length - 1)
  }
  return out.slice(0, size)
}

function runLength(data: Uint8Array, limit: number): Uint8Array {
  const chunks: Uint8Array[] = []
  let size = 0
  let i = 0
  while (i < data.length) {
    const length = data[i++]!
    if (length === 128) {
      break
    }
    if (length < 128) {
      const count = Math.min(length + 1, data.length - i)
      if (size + count > limit) {
        tooLarge()
      }
      chunks.push(data.subarray(i, i + count))
      size += count
      i += count
    } else if (i < data.length) {
      const value = data[i++]!
      const count = 257 - length
      if (size + count > limit) {
        tooLarge()
      }
      chunks.push(new Uint8Array(count).fill(value))
      size += count
    }
  }
  return joinChunks(chunks, size)
}

function lzw(data: Uint8Array, earlyChange: number, limit: number): Uint8Array {
  const chunks: Uint8Array[] = []
  let size = 0
  let bitOffset = 0
  function readCode(size: number): number | undefined {
    if (bitOffset + size > data.length * 8) {
      return undefined
    }
    let value = 0
    for (let i = 0; i < size; i++) {
      const byteIndex = Math.floor((bitOffset + i) / 8)
      const bit = 7 - ((bitOffset + i) % 8)
      value = (value << 1) | ((data[byteIndex]! >> bit) & 1)
    }
    bitOffset += size
    return value
  }
  let table: Uint8Array[] = []
  let previous: Uint8Array | undefined
  let codeSize = 9
  function reset() {
    table = []
    for (let i = 0; i < 256; i++) {
      table.push(Uint8Array.of(i))
    }
    table.push(new Uint8Array(), new Uint8Array())
    previous = undefined
    codeSize = 9
  }
  reset()
  while (true) {
    const code = readCode(codeSize)
    if (code === undefined) {
      break
    }
    if (code === 256) {
      reset()
      continue
    }
    if (257 === code) {
      break
    }
    let entry = table[code]
    if (!entry) {
      if (code === table.length && previous) {
        entry = new Uint8Array(previous.length + 1)
        entry.set(previous)
        entry[previous.length] = previous[0]!
      } else {
        break
      }
    }
    size += entry.length
    if (size > limit) {
      tooLarge()
    }
    chunks.push(entry)
    if (previous && table.length < 4096) {
      const combined = new Uint8Array(previous.length + entry.length)
      combined.set(previous)
      combined.set(entry, previous.length)
      table.push(combined)
      if (table.length + earlyChange >= 1 << codeSize && codeSize < 12) {
        codeSize++
      }
    }
    previous = entry
  }
  return joinChunks(chunks, size)
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) {
    return a
  }
  return pb <= pc ? b : c
}

function predictor(data: Uint8Array, params: PdfDict): Uint8Array {
  const predictorValue = pdfNumber(params.get('Predictor')) ?? 1
  if (predictorValue <= 1) {
    return data
  }
  const colors = Math.max(1, Math.floor(pdfNumber(params.get('Colors')) ?? 1))
  const bits = Math.max(1, Math.floor(pdfNumber(params.get('BitsPerComponent')) ?? 8))
  const columns = Math.max(1, Math.floor(pdfNumber(params.get('Columns')) ?? 1))
  const rowBytes = Math.ceil((columns * colors * bits) / 8)
  if (predictorValue === 2) {
    if (bits !== 8) {
      return data
    }
    const out = data.slice()
    const rows = Math.floor(out.length / rowBytes)
    for (let row = 0; row < rows; row++) {
      const start = row * rowBytes
      for (let i = colors; i < rowBytes; i++) {
        out[start + i] = (out[start + i]! + out[start + i - colors]!) & 0xff
      }
    }
    return out
  }
  const bytesPerPixel = Math.max(1, Math.ceil((colors * bits) / 8))
  const rows = Math.floor(data.length / (rowBytes + 1))
  if (rows <= 0) {
    return data
  }
  const out = new Uint8Array(rows * rowBytes)
  let previous = new Uint8Array(rowBytes)
  for (let row = 0; row < rows; row++) {
    const source = row * (rowBytes + 1)
    const filter = data[source]!
    const target = row * rowBytes
    const current = out.subarray(target, target + rowBytes)
    for (let i = 0; i < rowBytes; i++) {
      const raw = data[source + 1 + i]!
      const left = i >= bytesPerPixel ? current[i - bytesPerPixel]! : 0
      const up = previous[i] ?? 0
      const upLeft = i >= bytesPerPixel ? (previous[i - bytesPerPixel] ?? 0) : 0
      let value = raw
      if (filter === 1) {
        value = raw + left
      } else if (filter === 2) {
        value = raw + up
      } else if (filter === 3) {
        value = raw + Math.floor((left + up) / 2)
      } else if (filter === 4) {
        value = raw + paeth(left, up, upLeft)
      } else if (filter !== 0) {
        throw new Error('未知的 PNG 预测器')
      }
      current[i] = value & 0xff
    }
    previous = current.slice()
  }
  return out
}

function inflateBounded(zlib: boolean, data: Uint8Array, limit: number): Uint8Array {
  const chunks: Uint8Array[] = []
  let size = 0
  const onData = (chunk: Uint8Array) => {
    if (!chunk.length) {
      return
    }
    size += chunk.length
    if (size > limit) {
      tooLarge()
    }
    chunks.push(chunk)
  }
  const stream = zlib ? new Unzlib(onData) : new Inflate(onData)
  if (!data.length) {
    stream.push(data, true)
  } else {
    // 小步输入。每个压块的理论最大膨胀受限，回调逐块计量；
    // 超限时只多展开一个压块，不会先按完整输出大小分配内存。
    const step = 16 * 1024
    for (let i = 0; i < data.length; i += step) {
      const end = Math.min(data.length, i + step)
      stream.push(data.subarray(i, end), end === data.length)
    }
  }
  return joinChunks(chunks, size)
}

function flate(data: Uint8Array, limit: number): Uint8Array {
  try {
    return inflateBounded(true, data, limit)
  } catch (error) {
    if (error instanceof PdfDecodeLimitError) {
      throw error
    }
  }
  return inflateBounded(false, data, limit)
}

function decodeByFilter(
  name: string,
  data: Uint8Array,
  params: PdfDict | undefined,
  limit: number,
): Uint8Array | PdfEncodedImage {
  const filter = name.replace(/^\//, '')
  switch (filter) {
    case 'FlateDecode':
    case 'Fl':
      return predictor(flate(data, limit), params ?? new Map<string, PdfValue>())
    case 'ASCIIHexDecode':
    case 'AHx':
      return asciiHex(data, limit)
    case 'ASCII85Decode':
    case 'A85':
      return ascii85(data, limit)
    case 'RunLengthDecode':
    case 'RL':
      return runLength(data, limit)
    case 'LZWDecode':
    case 'LZW': {
      const early = params ? (pdfNumber(params.get('EarlyChange')) ?? 1) : 1
      return predictor(lzw(data, early, limit), params ?? new Map<string, PdfValue>())
    }
    case 'DCTDecode':
    case 'DCT':
      return { kind: 'jpeg', bytes: data }
    case 'JPXDecode':
    case 'JPX':
      return { kind: 'jpx', bytes: data }
    case 'Crypt':
      return data
    default:
      throw new Error('不支持的 PDF 过滤器：' + filter)
  }
}

function decodeLimit(budget: PdfDecodeBudget | undefined): number {
  return budget ? Math.max(0, Math.min(PDF_STREAM_LIMIT, budget.remaining)) : PDF_STREAM_LIMIT
}

function tooMuchDecoded(): never {
  throw new PdfDecodeLimitError('PDF 解码数据总量过大')
}

export function decodePdfStream(
  resolver: PdfValueResolver,
  stream: PdfStream,
  budget?: PdfDecodeBudget,
): Uint8Array {
  const names = filterList(resolver, stream.dict)
  if (!names.length) {
    return stream.raw
  }
  const limit = decodeLimit(budget)
  if (limit <= 0) {
    tooMuchDecoded()
  }
  try {
    const params = parameterList(resolver, stream.dict, names.length)
    let data: Uint8Array = stream.raw
    for (let index = 0; index < names.length; index++) {
      const result = decodeByFilter(names[index]!, data, params[index], limit)
      if (!(result instanceof Uint8Array)) {
        throw new Error('图像数据不能作为内容流解码')
      }
      if (result.length > limit) {
        tooLarge()
      }
      data = result
    }
    if (budget) {
      budget.remaining -= data.length
    }
    return data
  } catch (error) {
    if (error instanceof PdfDecodeLimitError && budget) {
      budget.remaining = 0
    }
    throw error
  }
}

export function decodePdfImageStream(
  resolver: PdfValueResolver,
  stream: PdfStream,
  budget?: PdfDecodeBudget,
): Uint8Array | PdfEncodedImage {
  const names = filterList(resolver, stream.dict)
  if (!names.length) {
    return stream.raw
  }
  const limit = decodeLimit(budget)
  if (limit <= 0) {
    tooMuchDecoded()
  }
  try {
    const params = parameterList(resolver, stream.dict, names.length)
    let data: Uint8Array = stream.raw
    for (let index = 0; index < names.length; index++) {
      const result = decodeByFilter(names[index]!, data, params[index], limit)
      if (!(result instanceof Uint8Array)) {
        if (result.bytes.length > limit) {
          tooLarge()
        }
        if (budget) {
          budget.remaining -= result.bytes.length
        }
        return result
      }
      if (result.length > limit) {
        tooLarge()
      }
      data = result
    }
    if (budget) {
      budget.remaining -= data.length
    }
    return data
  } catch (error) {
    if (error instanceof PdfDecodeLimitError && budget) {
      budget.remaining = 0
    }
    throw error
  }
}

export function resolveDictValue(resolver: PdfValueResolver, dict: PdfDict, key: string): PdfValue {
  return resolver.resolve(dict.get(key))
}

export function nameValue(value: PdfValue): string | undefined {
  return value instanceof PdfName ? value.name : undefined
}

void isPdfName
