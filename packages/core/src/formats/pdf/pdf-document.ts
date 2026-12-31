import {
  createPdfDecodeBudget,
  decodePdfImageStream,
  decodePdfStream,
  type PdfEncodedImage,
  type PdfValueResolver,
} from './pdf-filters.js'
import {
  PdfRef,
  PdfStream,
  PdfSyntaxError,
  PdfTokenStream,
  PdfTokenizer,
  isPdfArray,
  isPdfDict,
  pdfBytesToString,
  pdfName,
  pdfNumber,
  parseValue,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'

export class PdfPasswordError extends Error {}
export class PdfInvalidError extends Error {}

interface XrefTableEntry {
  type: 1
  offset: number
  gen: number
}

interface XrefObjectEntry {
  type: 2
  stream: number
  index: number
}

type XrefEntry = XrefTableEntry | XrefObjectEntry

function asciiMatch(bytes: Uint8Array, pos: number, text: string): boolean {
  if (pos < 0 || pos + text.length > bytes.length) {
    return false
  }
  for (let i = 0; i < text.length; i++) {
    if (bytes[pos + i] !== text.charCodeAt(i)) {
      return false
    }
  }
  return true
}

function isSpace(byte: number | undefined) {
  return byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32
}

function isBoundary(byte: number | undefined) {
  return (
    byte === undefined ||
    isSpace(byte) ||
    byte === 40 ||
    byte === 41 ||
    byte === 60 ||
    byte === 62 ||
    byte === 91 ||
    byte === 93 ||
    byte === 123 ||
    byte === 125 ||
    byte === 47 ||
    byte === 37
  )
}

function skipSpaceAndComments(bytes: Uint8Array, pos: number): number {
  let p = pos
  while (p < bytes.length) {
    const byte = bytes[p]
    if (isSpace(byte)) {
      p++
      continue
    }
    if (byte === 37) {
      p++
      while (p < bytes.length && bytes[p] !== 10 && bytes[p] !== 13) {
        p++
      }
      continue
    }
    break
  }
  return p
}

function findBytes(bytes: Uint8Array, needle: string, from = 0): number {
  const first = needle.charCodeAt(0)
  for (let i = from; i <= bytes.length - needle.length; i++) {
    if (bytes[i] !== first) {
      continue
    }
    let match = true
    for (let j = 1; j < needle.length; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) {
        match = false
        break
      }
    }
    if (match) {
      return i
    }
  }
  return -1
}

function readUInt(bytes: Uint8Array, pos: number, width: number): { value: number; next: number } {
  let value = 0
  for (let i = 0; i < width; i++) {
    value = value * 256 + (bytes[pos + i] ?? 0)
  }
  return { value, next: pos + width }
}

export class PdfFile implements PdfValueResolver {
  private readonly xref = new Map<number, XrefEntry>()
  private readonly cache = new Map<number, PdfValue | null>()
  private readonly streamCache = new Map<PdfStream, Uint8Array>()
  private readonly imageCache = new Map<PdfStream, Uint8Array | PdfEncodedImage>()
  private readonly decodeBudget = createPdfDecodeBudget()
  private readonly objectStreams = new Map<number, Map<number, PdfValue | null>>()
  private readonly loading = new Set<number>()
  private trailer: PdfDict = new Map()
  private readonly seenXref = new Set<number>()

  private constructor(readonly bytes: Uint8Array) {}

  static open(bytes: Uint8Array): PdfFile {
    const file = new PdfFile(bytes)
    file.load()
    return file
  }

  private load() {
    let parsed = false
    const start = this.findStartXref()
    if (start >= 0) {
      try {
        this.loadXrefAt(start)
        parsed = this.trailer.has('Root') || this.xref.size > 0
      } catch {
        parsed = false
      }
    }
    if (!parsed || !this.trailer.has('Root')) {
      this.xref.clear()
      this.trailer = new Map()
      this.cache.clear()
      this.scanFallback()
    }
    if (this.trailer.has('Encrypt')) {
      throw new PdfPasswordError('PDF 需要密码')
    }
    if (!this.trailer.has('Root')) {
      throw new PdfInvalidError('PDF 缺少文档目录')
    }
  }

  getTrailer(): PdfDict {
    return this.trailer
  }

  private findStartXref(): number {
    const bytes = this.bytes
    const from = Math.max(0, bytes.length - 4096)
    const tail = pdfBytesToString(bytes.subarray(from))
    const matches = [...tail.matchAll(/startxref\s+(\d+)/g)]
    const last = matches.at(-1)
    if (!last?.[1]) {
      return -1
    }
    const offset = Number(last[1])
    return Number.isInteger(offset) && offset >= 0 && offset < bytes.length ? offset : -1
  }

  private loadXrefAt(offset: number) {
    if (this.seenXref.has(offset)) {
      return
    }
    this.seenXref.add(offset)
    if (offset < 0 || offset >= this.bytes.length) {
      return
    }
    const pos = skipSpaceAndComments(this.bytes, offset)
    if (asciiMatch(this.bytes, pos, 'xref') && isBoundary(this.bytes[pos + 4])) {
      this.loadClassicXref(pos + 4)
      return
    }
    this.loadXrefStreamAt(offset)
  }

  private mergeTrailer(dict: PdfDict) {
    for (const [key, value] of dict) {
      if (!this.trailer.has(key)) {
        this.trailer.set(key, value)
      }
    }
  }

  private addXref(num: number, entry: XrefEntry) {
    if (Number.isInteger(num) && num >= 0 && !this.xref.has(num)) {
      this.xref.set(num, entry)
    }
  }

  private loadClassicXref(startPos: number) {
    const tokenizer = new PdfTokenizer(this.bytes, startPos)
    let trailer: PdfDict | undefined
    while (true) {
      tokenizer.skipWhitespace()
      if (tokenizer.pos >= this.bytes.length) {
        break
      }
      if (
        asciiMatch(this.bytes, tokenizer.pos, 'trailer') &&
        isBoundary(this.bytes[tokenizer.pos + 7])
      ) {
        tokenizer.pos += 7
        const tokens = new PdfTokenStream(tokenizer)
        const value = parseValue(tokens)
        if (isPdfDict(value)) {
          trailer = value
        }
        break
      }
      const first = tokenizer.nextToken()
      const count = tokenizer.nextToken()
      if (first.type !== 'number' || count.type !== 'number') {
        throw new PdfSyntaxError('xref 表格式无效')
      }
      for (let i = 0; i < count.value; i++) {
        const offset = tokenizer.nextToken()
        const generation = tokenizer.nextToken()
        const kind = tokenizer.nextToken()
        if (
          offset.type !== 'number' ||
          generation.type !== 'number' ||
          (kind.type !== 'keyword' && kind.type !== 'name')
        ) {
          throw new PdfSyntaxError('xref 条目格式无效')
        }
        const entryKind = kind.type === 'keyword' ? kind.value : kind.value
        if (entryKind === 'n') {
          this.addXref(first.value + i, {
            type: 1,
            offset: offset.value,
            gen: generation.value,
          })
        }
      }
    }
    if (!trailer) {
      throw new PdfSyntaxError('缺少 trailer')
    }
    this.mergeTrailer(trailer)
    const xrefStm = pdfNumber(trailer.get('XRefStm'))
    if (xrefStm !== undefined && xrefStm >= 0) {
      this.loadXrefAt(xrefStm)
    }
    const prev = pdfNumber(trailer.get('Prev'))
    if (prev !== undefined && prev >= 0) {
      this.loadXrefAt(prev)
    }
  }

  private loadXrefStreamAt(offset: number) {
    const parsed = this.parseIndirectAt(offset)
    const value = parsed?.value
    if (!(value instanceof PdfStream)) {
      throw new PdfSyntaxError('xref 流无效')
    }
    const widthsValue = this.resolve(value.dict.get('W'))
    if (!isPdfArray(widthsValue)) {
      throw new PdfSyntaxError('xref 流缺少 W')
    }
    const widths = widthsValue.map(item =>
      Math.max(0, Math.floor(pdfNumber(this.resolve(item)) ?? 0)),
    )
    if (widths.length < 3) {
      throw new PdfSyntaxError('xref 流 W 无效')
    }
    const indexValue = this.resolve(value.dict.get('Index'))
    const index: number[] = []
    if (isPdfArray(indexValue)) {
      for (const item of indexValue) {
        index.push(Math.floor(pdfNumber(this.resolve(item)) ?? 0))
      }
    } else {
      const size = Math.floor(pdfNumber(this.resolve(value.dict.get('Size'))) ?? 0)
      index.push(0, size)
    }
    const data = decodePdfStream(this, value, this.decodeBudget)
    let pos = 0
    for (let section = 0; section + 1 < index.length; section += 2) {
      const first = index[section]!
      const count = index[section + 1]!
      for (let i = 0; i < count; i++) {
        if (pos >= data.length) {
          break
        }
        const type0 = widths[0]! > 0 ? readUInt(data, pos, widths[0]!) : { value: 1, next: pos }
        pos = type0.next
        const field2 = readUInt(data, pos, widths[1] ?? 0)
        pos = field2.next
        const field3 = readUInt(data, pos, widths[2] ?? 0)
        pos = field3.next
        const type = type0.value
        if (type === 0) {
          continue
        }
        if (type === 1) {
          this.addXref(first + i, { type: 1, offset: field2.value, gen: field3.value })
        } else if (type === 2) {
          this.addXref(first + i, { type: 2, stream: field2.value, index: field3.value })
        }
      }
    }
    this.mergeTrailer(value.dict)
    const prev = pdfNumber(this.resolve(value.dict.get('Prev')))
    if (prev !== undefined && prev >= 0) {
      this.loadXrefAt(prev)
    }
  }

  private scanFallback() {
    const bytes = this.bytes
    const offsets = new Map<number, number>()
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] !== 111 || bytes[i + 1] !== 98 || bytes[i + 2] !== 106) {
        continue
      }
      if (!isBoundary(bytes[i + 3])) {
        continue
      }
      let p = i - 1
      if (!isSpace(bytes[p])) {
        continue
      }
      while (isSpace(bytes[p])) {
        p--
      }
      const genEnd = p
      while (p >= 0 && bytes[p]! >= 48 && bytes[p]! <= 57) {
        p--
      }
      const genStart = p + 1
      if (genStart > genEnd || !isSpace(bytes[p])) {
        continue
      }
      while (isSpace(bytes[p])) {
        p--
      }
      const numEnd = p
      while (p >= 0 && bytes[p]! >= 48 && bytes[p]! <= 57) {
        p--
      }
      const numStart = p + 1
      if (numStart > numEnd || (p >= 0 && !isBoundary(bytes[p]))) {
        continue
      }
      const num = Number(pdfBytesToString(bytes.subarray(numStart, numEnd + 1)))
      const offset = numStart
      if (Number.isInteger(num) && num >= 0) {
        offsets.set(num, offset)
      }
      i += 2
    }
    for (const [num, offset] of offsets) {
      this.xref.set(num, { type: 1, offset, gen: 0 })
    }
    // 先尝试最后一个 trailer，再扫描对象补足目录与加密信息。
    let lastTrailer = -1
    let searchFrom = 0
    while (true) {
      const index = findBytes(bytes, 'trailer', searchFrom)
      if (index < 0) {
        break
      }
      lastTrailer = index
      searchFrom = index + 1
    }
    let foundTrailer = false
    if (lastTrailer >= 0) {
      const tokenizer = new PdfTokenizer(bytes, lastTrailer + 7)
      try {
        const value = parseValue(new PdfTokenStream(tokenizer), true)
        if (isPdfDict(value)) {
          this.mergeTrailer(value)
          foundTrailer = true
        }
      } catch {
        // 最后一个 trailer 损坏时退回对象扫描。
      }
    }
    if (!foundTrailer || !this.trailer.has('Root')) {
      for (const [num, offset] of offsets) {
        if (this.trailer.size > 0 && this.trailer.has('Root')) {
          break
        }
        try {
          const parsed = this.parseIndirectAt(offset)
          if (!parsed) {
            continue
          }
          const dict = parsed.value instanceof PdfStream ? parsed.value.dict : parsed.value
          if (!isPdfDict(dict)) {
            continue
          }
          const type = pdfName(this.resolve(dict.get('Type')))
          if (type === 'Catalog') {
            this.trailer.set('Root', new PdfRef(num, parsed.gen))
          } else if (type === 'XRef' && !this.trailer.has('Root')) {
            this.mergeTrailer(dict)
          }
        } catch {
          // 损坏对象跳过，继续扫描。
        }
      }
    }
    if (!this.trailer.has('Root')) {
      throw new PdfInvalidError('未找到 PDF 文档目录')
    }
  }

  private parseIndirectAt(
    offset: number,
    expected?: number,
  ): { num: number; gen: number; value: PdfValue } | undefined {
    if (offset < 0 || offset >= this.bytes.length) {
      return undefined
    }
    const tokenizer = new PdfTokenizer(this.bytes, offset)
    const tokens = new PdfTokenStream(tokenizer)
    const numToken = tokens.next()
    const genToken = tokens.next()
    const objToken = tokens.next()
    if (
      numToken.type !== 'number' ||
      genToken.type !== 'number' ||
      objToken.type !== 'keyword' ||
      objToken.value !== 'obj'
    ) {
      throw new PdfSyntaxError('间接对象头无效')
    }
    const num = numToken.value
    const gen = genToken.value
    if (expected !== undefined && num !== expected) {
      throw new PdfSyntaxError('间接对象编号不匹配')
    }
    let value = parseValue(tokens)
    if (isPdfDict(value)) {
      let pos = skipSpaceAndComments(this.bytes, tokenizer.pos)
      if (asciiMatch(this.bytes, pos, 'stream') && isBoundary(this.bytes[pos + 6])) {
        pos += 6
        while (this.bytes[pos] === 32 || this.bytes[pos] === 9) {
          pos++
        }
        if (this.bytes[pos] === 13) {
          pos++
          if (this.bytes[pos] === 10) {
            pos++
          }
        } else if (this.bytes[pos] === 10) {
          pos++
        }
        const dataStart = pos
        const lengthValue = this.resolve(value.get('Length'))
        const length = pdfNumber(lengthValue)
        let dataEnd: number
        if (length !== undefined && length >= 0 && dataStart + length <= this.bytes.length) {
          dataEnd = dataStart + length
        } else {
          const endIndex = findBytes(this.bytes, 'endstream', dataStart)
          if (endIndex < 0) {
            throw new PdfSyntaxError('PDF 流缺少结束标记')
          }
          dataEnd = endIndex
          if (this.bytes[dataEnd - 1] === 10) {
            dataEnd--
            if (this.bytes[dataEnd - 1] === 13) {
              dataEnd--
            }
          } else if (this.bytes[dataEnd - 1] === 13) {
            dataEnd--
          }
        }
        value = new PdfStream(value, this.bytes.subarray(dataStart, Math.max(dataStart, dataEnd)))
      }
    }
    return { num, gen, value }
  }

  private loadObjectStream(streamNumber: number, stream: PdfStream): Map<number, PdfValue | null> {
    const cached = this.objectStreams.get(streamNumber)
    if (cached) {
      return cached
    }
    const data = this.getStreamData(stream)
    const tokenizer = new PdfTokenizer(data, 0)
    const countToken = tokenizer.nextToken()
    const firstToken = tokenizer.nextToken()
    if (countToken.type !== 'number' || firstToken.type !== 'number') {
      throw new PdfSyntaxError('对象流头无效')
    }
    const count = Math.floor(countToken.value)
    const first = Math.floor(firstToken.value)
    const headers: { num: number; offset: number }[] = []
    for (let i = 0; i < count; i++) {
      const numToken = tokenizer.nextToken()
      const offsetToken = tokenizer.nextToken()
      if (numToken.type !== 'number' || offsetToken.type !== 'number') {
        break
      }
      headers.push({ num: numToken.value, offset: offsetToken.value })
    }
    const objects = new Map<number, PdfValue | null>()
    for (const header of headers) {
      const pos = first + header.offset
      if (pos < 0 || pos >= data.length) {
        continue
      }
      try {
        const nestedTokenizer = new PdfTokenizer(data, pos)
        const nestedStream = new PdfTokenStream(nestedTokenizer)
        const value = parseValue(nestedStream)
        objects.set(header.num, value)
        this.cache.set(header.num, value)
      } catch {
        objects.set(header.num, null)
      }
    }
    this.objectStreams.set(streamNumber, objects)
    return objects
  }

  getObject(num: number): PdfValue {
    if (this.cache.has(num)) {
      return this.cache.get(num) ?? null
    }
    const entry = this.xref.get(num)
    if (!entry) {
      this.cache.set(num, null)
      return null
    }
    if (this.loading.has(num)) {
      return null
    }
    this.loading.add(num)
    try {
      if (entry.type === 1) {
        const parsed = this.parseIndirectAt(entry.offset, num)
        const value = parsed?.value ?? null
        this.cache.set(num, value)
        return value
      }
      const container = this.getObject(entry.stream)
      if (!(container instanceof PdfStream)) {
        this.cache.set(num, null)
        return null
      }
      const objects = this.loadObjectStream(entry.stream, container)
      const value = objects.get(num) ?? null
      this.cache.set(num, value)
      return value
    } catch {
      this.cache.set(num, null)
      return null
    } finally {
      this.loading.delete(num)
    }
  }

  resolve(value: PdfValue | undefined): PdfValue {
    let current: PdfValue | undefined = value
    for (let depth = 0; depth < 32; depth++) {
      if (!(current instanceof PdfRef)) {
        return current ?? null
      }
      current = this.getObject(current.num)
      if (current === null) {
        return null
      }
    }
    return null
  }

  getStreamData(stream: PdfStream): Uint8Array {
    const cached = this.streamCache.get(stream)
    if (cached) {
      return cached
    }
    const data = decodePdfStream(this, stream, this.decodeBudget)
    this.streamCache.set(stream, data)
    return data
  }

  getImageStreamData(stream: PdfStream): Uint8Array | PdfEncodedImage {
    const cached = this.imageCache.get(stream)
    if (cached) {
      return cached
    }
    const data = decodePdfImageStream(this, stream, this.decodeBudget)
    this.imageCache.set(stream, data)
    return data
  }
}
