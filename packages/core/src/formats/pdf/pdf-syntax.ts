// PDF 基础语法：名称、引用、字符串、流、字典与数组，以及供对象流和内容流共用的词法器。
export class PdfSyntaxError extends Error {}

export class PdfName {
  constructor(readonly name: string) {}
}

export class PdfRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

export class PdfString {
  constructor(readonly bytes: Uint8Array) {}
}

export class PdfStream {
  constructor(
    readonly dict: PdfDict,
    readonly raw: Uint8Array,
  ) {}
}

export type PdfDict = Map<string, PdfValue>
export type PdfArray = PdfValue[]
export type PdfValue =
  null | boolean | number | PdfName | PdfRef | PdfString | PdfArray | PdfDict | PdfStream

export function isPdfDict(value: PdfValue | undefined): value is PdfDict {
  return value instanceof Map
}

export function isPdfArray(value: PdfValue | undefined): value is PdfArray {
  return Array.isArray(value)
}

export function isPdfName(value: PdfValue | undefined): value is PdfName {
  return value instanceof PdfName
}

export function isPdfRef(value: PdfValue | undefined): value is PdfRef {
  return value instanceof PdfRef
}

export function isPdfString(value: PdfValue | undefined): value is PdfString {
  return value instanceof PdfString
}

export function isPdfStream(value: PdfValue | undefined): value is PdfStream {
  return value instanceof PdfStream
}

export function pdfName(value: PdfValue | undefined): string | undefined {
  return value instanceof PdfName ? value.name : undefined
}

export function pdfNumber(value: PdfValue | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function pdfBytesToString(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return text
}

const whitespace = new Set([0, 9, 10, 12, 13, 32])
const delimiters = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37])

function isWhitespace(byte: number | undefined) {
  return byte !== undefined && whitespace.has(byte)
}

function isDelimiter(byte: number | undefined) {
  return byte !== undefined && delimiters.has(byte)
}

function hexValue(byte: number) {
  if (byte >= 48 && byte <= 57) {
    return byte - 48
  }
  if (byte >= 65 && byte <= 70) {
    return byte - 55
  }
  if (byte >= 97 && byte <= 102) {
    return byte - 87
  }
  return -1
}

export type PdfToken =
  | { type: 'number'; value: number }
  | { type: 'name'; value: string }
  | { type: 'string'; value: PdfString }
  | { type: 'keyword'; value: string }
  | { type: 'array-open' }
  | { type: 'array-close' }
  | { type: 'dict-open' }
  | { type: 'dict-close' }
  | { type: 'eof' }

export class PdfTokenizer {
  pos = 0

  constructor(
    readonly bytes: Uint8Array,
    offset = 0,
  ) {
    this.pos = offset
  }

  skipWhitespace() {
    const { bytes } = this
    while (this.pos < bytes.length) {
      const byte = bytes[this.pos]
      if (isWhitespace(byte)) {
        this.pos++
        continue
      }
      if (byte === 37) {
        this.pos++
        while (this.pos < bytes.length && bytes[this.pos] !== 10 && bytes[this.pos] !== 13) {
          this.pos++
        }
        continue
      }
      break
    }
  }

  nextToken(): PdfToken {
    this.skipWhitespace()
    const { bytes } = this
    if (this.pos >= bytes.length) {
      return { type: 'eof' }
    }
    const byte = bytes[this.pos]!
    switch (byte) {
      case 40:
        return { type: 'string', value: new PdfString(this.readLiteralString()) }
      case 47:
        return { type: 'name', value: this.readName() }
      case 60:
        if (bytes[this.pos + 1] === 60) {
          this.pos += 2
          return { type: 'dict-open' }
        }
        return { type: 'string', value: new PdfString(this.readHexString()) }
      case 62:
        if (bytes[this.pos + 1] === 62) {
          this.pos += 2
          return { type: 'dict-close' }
        }
        break
      case 91:
        this.pos++
        return { type: 'array-open' }
      case 93:
        this.pos++
        return { type: 'array-close' }
      default:
        break
    }
    if (byte === 43 || byte === 45 || byte === 46 || (byte >= 48 && byte <= 57)) {
      const number = this.readNumber()
      if (number !== undefined) {
        return { type: 'number', value: number }
      }
    }
    return { type: 'keyword', value: this.readKeyword() }
  }

  readKeyword(): string {
    const start = this.pos
    const { bytes } = this
    while (
      this.pos < bytes.length &&
      !isWhitespace(bytes[this.pos]) &&
      !isDelimiter(bytes[this.pos])
    ) {
      this.pos++
    }
    if (this.pos === start) {
      this.pos++
    }
    return pdfBytesToString(bytes.subarray(start, this.pos))
  }

  readNumber(): number | undefined {
    const start = this.pos
    const { bytes } = this
    while (
      this.pos < bytes.length &&
      !isWhitespace(bytes[this.pos]) &&
      !isDelimiter(bytes[this.pos])
    ) {
      this.pos++
    }
    const text = pdfBytesToString(bytes.subarray(start, this.pos))
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) {
      this.pos = start
      return undefined
    }
    const value = Number(text)
    return Number.isFinite(value) ? value : undefined
  }

  private readName(): string {
    this.pos++
    const { bytes } = this
    const out: number[] = []
    while (
      this.pos < bytes.length &&
      !isWhitespace(bytes[this.pos]) &&
      !isDelimiter(bytes[this.pos])
    ) {
      const byte = bytes[this.pos++]!
      if (byte === 35 && this.pos + 1 < bytes.length) {
        const high = hexValue(bytes[this.pos]!)
        const low = hexValue(bytes[this.pos + 1]!)
        if (high >= 0 && low >= 0) {
          out.push((high << 4) | low)
          this.pos += 2
          continue
        }
      }
      out.push(byte)
    }
    return String.fromCharCode(...out)
  }

  private readLiteralString(): Uint8Array {
    this.pos++
    const { bytes } = this
    const out: number[] = []
    let depth = 1
    while (this.pos < bytes.length) {
      let byte = bytes[this.pos++]!
      if (byte === 92) {
        if (this.pos >= bytes.length) {
          break
        }
        byte = bytes[this.pos++]!
        switch (byte) {
          case 110:
            out.push(10)
            break
          case 114:
            out.push(13)
            break
          case 116:
            out.push(9)
            break
          case 98:
            out.push(8)
            break
          case 102:
            out.push(12)
            break
          case 13:
            if (bytes[this.pos] === 10) {
              this.pos++
            }
            break
          case 10:
            break
          default:
            if (byte >= 48 && byte <= 55) {
              let value = byte - 48
              for (let i = 0; i < 2; i++) {
                const next = bytes[this.pos]
                if (next === undefined || next < 48 || next > 55) {
                  break
                }
                value = value * 8 + (next - 48)
                this.pos++
              }
              out.push(value & 0xff)
            } else {
              out.push(byte)
            }
        }
        continue
      }
      if (byte === 40) {
        depth++
        out.push(byte)
        continue
      }
      if (byte === 41) {
        depth--
        if (depth === 0) {
          break
        }
        out.push(byte)
        continue
      }
      if (byte === 13) {
        if (bytes[this.pos] === 10) {
          this.pos++
        }
        out.push(10)
        continue
      }
      out.push(byte)
    }
    return Uint8Array.from(out)
  }

  private readHexString(): Uint8Array {
    this.pos++
    const { bytes } = this
    const out: number[] = []
    let high = -1
    while (this.pos < bytes.length) {
      const byte = bytes[this.pos++]!
      if (byte === 62) {
        break
      }
      if (isWhitespace(byte)) {
        continue
      }
      const value = hexValue(byte)
      if (value < 0) {
        continue
      }
      if (high < 0) {
        high = value
      } else {
        out.push((high << 4) | value)
        high = -1
      }
    }
    if (high >= 0) {
      out.push(high << 4)
    }
    return Uint8Array.from(out)
  }
}

export class PdfTokenStream {
  private buffered: PdfToken[] = []

  constructor(readonly tokenizer: PdfTokenizer) {}

  private fill(count: number) {
    while (this.buffered.length <= count) {
      const token = this.tokenizer.nextToken()
      this.buffered.push(token)
      if (token.type === 'eof') {
        break
      }
    }
  }

  peek(index = 0): PdfToken {
    this.fill(index)
    return this.buffered[index] ?? { type: 'eof' }
  }

  next(): PdfToken {
    this.fill(0)
    return this.buffered.shift() ?? { type: 'eof' }
  }

  pushBack(tokens: PdfToken[]) {
    this.buffered.unshift(...tokens)
  }

  clearBuffer() {
    this.buffered = []
  }
}

function keywordToken(stream: PdfTokenStream, value: string) {
  return stream.peek().type === 'keyword' && (stream.peek() as { value: string }).value === value
}

export function parseValue(stream: PdfTokenStream, allowRefs = true): PdfValue {
  const token = stream.next()
  switch (token.type) {
    case 'number': {
      if (allowRefs && Number.isInteger(token.value)) {
        const second = stream.peek()
        if (second.type === 'number' && Number.isInteger(second.value)) {
          stream.next()
          const third = stream.peek()
          if (third.type === 'keyword' && third.value === 'R') {
            stream.next()
            return new PdfRef(token.value, second.value)
          }
          stream.pushBack([second])
        }
      }
      return token.value
    }
    case 'name':
      return new PdfName(token.value)
    case 'string':
      return token.value
    case 'array-open': {
      const array: PdfArray = []
      while (true) {
        const next = stream.peek()
        if (next.type === 'array-close' || next.type === 'eof') {
          if (next.type === 'array-close') {
            stream.next()
          }
          break
        }
        if (next.type === 'dict-close') {
          stream.next()
          continue
        }
        array.push(parseValue(stream, allowRefs))
      }
      return array
    }
    case 'dict-open': {
      const dict: PdfDict = new Map()
      while (true) {
        const next = stream.peek()
        if (next.type === 'dict-close' || next.type === 'eof') {
          if (next.type === 'dict-close') {
            stream.next()
          }
          break
        }
        if (next.type !== 'name') {
          stream.next()
          continue
        }
        stream.next()
        if (stream.peek().type === 'dict-close') {
          dict.set(next.value, null)
          continue
        }
        dict.set(next.value, parseValue(stream, allowRefs))
      }
      return dict
    }
    case 'keyword': {
      if (token.value === 'true') {
        return true
      }
      if (token.value === 'false') {
        return false
      }
      if (token.value === 'null') {
        return null
      }
      throw new PdfSyntaxError('无效的 PDF 对象：' + token.value)
    }
    default:
      throw new PdfSyntaxError('PDF 对象不完整')
  }
}

export function parseValueFromBytes(
  bytes: Uint8Array,
  offset = 0,
): { value: PdfValue; next: number } {
  const tokenizer = new PdfTokenizer(bytes, offset)
  const stream = new PdfTokenStream(tokenizer)
  const value = parseValue(stream)
  return { value, next: tokenizer.pos }
}

export function dictionaryValue(dict: PdfDict, key: string): PdfValue | undefined {
  return dict.get(key)
}

export { keywordToken }
