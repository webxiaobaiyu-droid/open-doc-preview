import type { PdfFile } from './pdf-document.js'
import {
  PdfStream,
  isPdfArray,
  isPdfDict,
  isPdfName,
  pdfBytesToString,
  pdfName,
  pdfNumber,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'
import type { PdfMatrix } from './pdf-model.js'

export interface PdfGlyph {
  code: number
  text: string
  advance: number
  isSpace: boolean
  charProc: PdfStream | undefined
}

export interface PdfFont {
  subtype: string
  baseFont: string
  family: string
  weight: number
  italic: boolean
  isType3: boolean
  fontMatrix: PdfMatrix
  ascent: number
  descent: number
  codeBytes: 1 | 2
  symbol?: 'wingdings' | 'webdings'
  decode(bytes: Uint8Array): PdfGlyph[]
}

export type PdfFontCache = Map<PdfDict, PdfFont>

const winAnsiExtra: Record<number, string> = {
  0x80: '€',
  0x82: '‚',
  0x83: 'ƒ',
  0x84: '„',
  0x85: '…',
  0x86: '†',
  0x87: '‡',
  0x88: 'ˆ',
  0x89: '‰',
  0x8a: 'Š',
  0x8b: '‹',
  0x8c: 'Œ',
  0x8e: 'Ž',
  0x91: '‘',
  0x92: '’',
  0x93: '“',
  0x94: '”',
  0x95: '•',
  0x96: '–',
  0x97: '—',
  0x98: '˜',
  0x99: '™',
  0x9a: 'š',
  0x9b: '›',
  0x9c: 'œ',
  0x9e: 'ž',
  0x9f: 'Ÿ',
}

const glyphNames: Record<string, string> = {
  space: ' ',
  exclam: '!',
  quotedbl: '"',
  numbersign: '#',
  dollar: '$',
  percent: '%',
  ampersand: '&',
  quotesingle: "'",
  parenleft: '(',
  parenright: ')',
  asterisk: '*',
  plus: '+',
  comma: ',',
  hyphen: '-',
  period: '.',
  slash: '/',
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  colon: ':',
  semicolon: ';',
  less: '<',
  equal: '=',
  greater: '>',
  question: '?',
  at: '@',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  asciicircum: '^',
  underscore: '_',
  grave: '`',
  braceleft: '{',
  bar: '|',
  braceright: '}',
  asciitilde: '~',
  bullet: '•',
  endash: '–',
  emdash: '—',
  quoteleft: '‘',
  quoteright: '’',
  quotedblleft: '“',
  quotedblright: '”',
  ellipsis: '…',
  trademark: '™',
  copyright: '©',
  registered: '®',
  degree: '°',
  plusminus: '±',
  multiply: '×',
  divide: '÷',
  minus: '−',
  periodcentered: '·',
  nbspace: ' ',
  fi: 'fi',
  fl: 'fl',
  ffi: 'ffi',
  ffl: 'ffl',
  Euro: '€',
}

function glyphNameText(name: string | undefined): string | undefined {
  if (!name) {
    return undefined
  }
  const direct = glyphNames[name]
  if (direct !== undefined) {
    return direct
  }
  if (name.length === 1) {
    return name
  }
  return undefined
}

function encodingText(code: number, differences: Map<number, string>): string | undefined {
  const name = differences.get(code)
  if (name) {
    const mapped = glyphNameText(name)
    if (mapped !== undefined) {
      return mapped
    }
  }
  const special = winAnsiExtra[code]
  if (special) {
    return special
  }
  if (code >= 32 && code !== 127) {
    return String.fromCharCode(code)
  }
  return undefined
}

const helveticaWidths = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]

const helveticaBoldWidths = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]

function standardWidth(baseFont: string, code: number): number {
  const lower = baseFont.toLowerCase()
  if (lower.includes('courier') || lower.includes('mono')) {
    return 600
  }
  if (lower.includes('times') || lower.includes('serif')) {
    if (code === 32) {
      return 250
    }
    if (code === 105 || code === 108 || code === 46 || code === 44) {
      return 278
    }
    if (code >= 65 && code <= 90) {
      return 667
    }
    if (code >= 97 && code <= 122) {
      return 500
    }
    return 500
  }
  const index = code - 32
  if (index >= 0 && index < helveticaWidths.length) {
    const bold = /bold|black|heavy/i.test(baseFont)
    return (bold ? helveticaBoldWidths : helveticaWidths)[index] ?? 556
  }
  return 556
}

function decodeUtf16Be(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    text += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!)
  }
  if (bytes.length === 1) {
    text += String.fromCharCode(bytes[0]!)
  }
  return text
}

function parseHexBytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, '')
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2).padEnd(2, '0'), 16))
  }
  return Uint8Array.from(bytes)
}

function hexCode(text: string): number {
  let value = 0
  for (const byte of parseHexBytes(text)) {
    value = value * 256 + byte
  }
  return value
}

function incrementUtf16(text: string, delta: number): string {
  const data = Uint8Array.from({ length: text.length * 2 }, (_, index) => {
    const code = text.charCodeAt(Math.floor(index / 2))
    return index % 2 === 0 ? code >> 8 : code & 0xff
  })
  let carry = delta
  for (let i = data.length - 1; i >= 0 && carry > 0; i--) {
    const value = data[i]! + (carry & 0xff)
    data[i] = value & 0xff
    carry = (carry >> 8) + (value >> 8)
  }
  return decodeUtf16Be(data)
}

export function parseToUnicode(data: Uint8Array): Map<number, string> {
  const text = pdfBytesToString(data)
  const map = new Map<number, string>()
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const body = block[1] ?? ''
    const pairs = [...body.matchAll(/<([0-9a-fA-F\s]+)>/g)].map(match => match[1] ?? '')
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      map.set(hexCode(pairs[i]!), decodeUtf16Be(parseHexBytes(pairs[i + 1]!)))
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1] ?? ''
    const pattern =
      /<([0-9a-fA-F\s]+)>\s*<([0-9a-fA-F\s]+)>\s*(?:<([0-9a-fA-F\s]+)>|\[([\s\S]*?)\])/g
    for (const match of body.matchAll(pattern)) {
      const low = hexCode(match[1] ?? '')
      const high = hexCode(match[2] ?? '')
      if (match[3] !== undefined) {
        const destination = decodeUtf16Be(parseHexBytes(match[3]))
        for (let code = low; code <= high && code - low < 65536; code++) {
          map.set(code, incrementUtf16(destination, code - low))
        }
      } else {
        const list = [...(match[4] ?? '').matchAll(/<([0-9a-fA-F\s]+)>/g)].map(
          item => item[1] ?? '',
        )
        for (let i = 0; i <= high - low && i < list.length; i++) {
          map.set(low + i, decodeUtf16Be(parseHexBytes(list[i]!)))
        }
      }
    }
  }
  return map
}

function numbers(doc: PdfFile, value: PdfValue | undefined): number[] {
  const resolved = doc.resolve(value)
  if (!isPdfArray(resolved)) {
    return []
  }
  const out: number[] = []
  for (const item of resolved) {
    const number = pdfNumber(doc.resolve(item))
    if (number !== undefined) {
      out.push(number)
    }
  }
  return out
}

function fontMatrixOf(doc: PdfFile, dict: PdfDict): PdfMatrix {
  const values = numbers(doc, dict.get('FontMatrix'))
  if (values.length >= 6) {
    return [values[0]!, values[1]!, values[2]!, values[3]!, values[4]!, values[5]!]
  }
  return [0.001, 0, 0, 0.001, 0, 0]
}

function differencesOf(doc: PdfFile, dict: PdfDict): Map<number, string> {
  const result = new Map<number, string>()
  const encoding = doc.resolve(dict.get('Encoding'))
  if (!isPdfDict(encoding)) {
    return result
  }
  const differences = doc.resolve(encoding.get('Differences'))
  if (!isPdfArray(differences)) {
    return result
  }
  let code = 0
  for (const item of differences) {
    const resolved = doc.resolve(item)
    if (typeof resolved === 'number') {
      code = Math.floor(resolved)
    } else if (isPdfName(resolved)) {
      result.set(code, resolved.name)
      code++
    }
  }
  return result
}

function widthsOf(doc: PdfFile, dict: PdfDict): { first: number; widths: number[] } {
  const first = Math.floor(pdfNumber(doc.resolve(dict.get('FirstChar'))) ?? 0)
  return { first, widths: numbers(doc, dict.get('Widths')) }
}

function descriptorOf(doc: PdfFile, dict: PdfDict): PdfDict | undefined {
  const descriptor = doc.resolve(dict.get('FontDescriptor'))
  return isPdfDict(descriptor) ? descriptor : undefined
}

function fontMeta(
  doc: PdfFile,
  dict: PdfDict,
): {
  baseFont: string
  family: string
  weight: number
  italic: boolean
  ascent: number
  descent: number
  symbol?: 'wingdings' | 'webdings'
} {
  const rawName = pdfName(doc.resolve(dict.get('BaseFont'))) ?? ''
  const baseFont = rawName.replace(/^[A-Z]{6}\+/, '')
  const descriptor = descriptorOf(doc, dict)
  const lower = baseFont.toLowerCase()
  const symbol = lower.includes('wingding')
    ? 'wingdings'
    : lower.includes('webding')
      ? 'webdings'
      : undefined
  const family =
    lower.includes('courier') || lower.includes('mono')
      ? 'monospace'
      : lower.includes('simsun') || lower.includes('song') || lower.includes('ming')
        ? 'SimSun, "Songti SC", serif'
        : lower.includes('times') || lower.includes('serif')
          ? 'serif'
          : lower.includes('arial')
            ? 'Arial, sans-serif'
            : lower.includes('helvetica')
              ? 'Helvetica, Arial, sans-serif'
              : lower.includes('verdana')
                ? 'Verdana, sans-serif'
                : lower.includes('tahoma')
                  ? 'Tahoma, Verdana, sans-serif'
                  : lower.includes('yahei')
                    ? '"Microsoft YaHei", "PingFang SC", sans-serif'
                    : lower.includes('simhei')
                      ? 'SimHei, "Heiti SC", "PingFang SC", sans-serif'
                      : 'sans-serif'
  const descriptorWeight = descriptor
    ? pdfNumber(doc.resolve(descriptor.get('FontWeight')))
    : undefined
  const weight =
    descriptorWeight !== undefined && descriptorWeight >= 600
      ? 700
      : /bold|black|heavy|semibold/i.test(baseFont)
        ? 700
        : 400
  const flags = descriptor ? (pdfNumber(doc.resolve(descriptor.get('Flags'))) ?? 0) : 0
  const italicAngle = descriptor ? (pdfNumber(doc.resolve(descriptor.get('ItalicAngle'))) ?? 0) : 0
  const italic = italicAngle !== 0 || (flags & 64) !== 0 || /italic|oblique/i.test(baseFont)
  const ascentRaw = descriptor ? pdfNumber(doc.resolve(descriptor.get('Ascent'))) : undefined
  const descentRaw = descriptor ? pdfNumber(doc.resolve(descriptor.get('Descent'))) : undefined
  const ascent = ascentRaw !== undefined && ascentRaw > 0 ? ascentRaw / 1000 : 0.8
  const descent = descentRaw !== undefined && descentRaw < 0 ? -descentRaw / 1000 : 0.2
  return { baseFont, family, weight, italic, ascent, descent, ...(symbol ? { symbol } : {}) }
}

export function loadPdfFont(
  doc: PdfFile,
  value: PdfValue | undefined,
  cache: PdfFontCache,
): PdfFont | undefined {
  const resolved = doc.resolve(value)
  if (!isPdfDict(resolved)) {
    return undefined
  }
  const cached = cache.get(resolved)
  if (cached) {
    return cached
  }
  const subtype = pdfName(doc.resolve(resolved.get('Subtype'))) ?? 'Type1'
  const meta = fontMeta(doc, resolved)
  const toUnicode = (() => {
    const stream = doc.resolve(resolved.get('ToUnicode'))
    if (!(stream instanceof PdfStream)) {
      return new Map<number, string>()
    }
    try {
      return parseToUnicode(doc.getStreamData(stream))
    } catch {
      return new Map<number, string>()
    }
  })()
  const differences = differencesOf(doc, resolved)
  const { first, widths } = widthsOf(doc, resolved)
  const descriptor = descriptorOf(doc, resolved)
  const missingWidth = descriptor
    ? (pdfNumber(doc.resolve(descriptor.get('MissingWidth'))) ?? 0)
    : 0
  const fontMatrix = fontMatrixOf(doc, resolved)
  const isType3 = subtype === 'Type3'

  let font: PdfFont
  if (isType3) {
    const charProcsRaw = resolved.get('CharProcs')
    const charProcsDict = doc.resolve(charProcsRaw)
    const charProcs = isPdfDict(charProcsDict) ? charProcsDict : undefined
    font = {
      subtype,
      ...meta,
      isType3: true,
      fontMatrix,
      codeBytes: 1,
      decode(bytes) {
        const glyphs: PdfGlyph[] = []
        for (const code of bytes) {
          const widthUnits = widths[code - first] ?? missingWidth
          const advance = widthUnits * (fontMatrix[0] || 0.001)
          const name = differences.get(code)
          let charProc: PdfStream | undefined
          if (name && charProcs) {
            const proc = doc.resolve(charProcs.get(name))
            charProc = proc instanceof PdfStream ? proc : undefined
          }
          let text = toUnicode.get(code) ?? glyphNameText(name)
          if (text === undefined && code >= 32 && code < 127) {
            text = String.fromCharCode(code)
          }
          glyphs.push({ code, text: text ?? '', advance, isSpace: code === 32, charProc })
        }
        return glyphs
      },
    }
  } else if (subtype === 'Type0') {
    const descendantList = doc.resolve(resolved.get('DescendantFonts'))
    const descendant =
      isPdfArray(descendantList) && descendantList[0]
        ? (() => {
            const item = doc.resolve(descendantList[0])
            return isPdfDict(item) ? item : undefined
          })()
        : undefined
    const defaultWidth = descendant ? (pdfNumber(doc.resolve(descendant.get('DW'))) ?? 1000) : 1000
    const cidWidths = new Map<number, number>()
    if (descendant) {
      const w = doc.resolve(descendant.get('W'))
      if (isPdfArray(w)) {
        let i = 0
        while (i < w.length) {
          const firstCode = pdfNumber(doc.resolve(w[i]))
          if (firstCode === undefined) {
            break
          }
          i++
          const next = doc.resolve(w[i])
          if (isPdfArray(next)) {
            for (let j = 0; j < next.length; j++) {
              const width = pdfNumber(doc.resolve(next[j]))
              if (width !== undefined) {
                cidWidths.set(firstCode + j, width)
              }
            }
            i++
          } else {
            const lastCode = pdfNumber(next) ?? firstCode
            const width = pdfNumber(doc.resolve(w[i + 1])) ?? defaultWidth
            for (let code = firstCode; code <= lastCode && code - firstCode < 65536; code++) {
              cidWidths.set(code, width)
            }
            i += 2
          }
        }
      }
    }
    font = {
      subtype,
      ...meta,
      isType3: false,
      fontMatrix,
      codeBytes: 2,
      decode(bytes) {
        const glyphs: PdfGlyph[] = []
        for (let i = 0; i + 1 < bytes.length; i += 2) {
          const code = (bytes[i]! << 8) | bytes[i + 1]!
          const width = cidWidths.get(code) ?? defaultWidth
          const text = toUnicode.get(code) ?? ''
          glyphs.push({
            code,
            text,
            advance: width / 1000,
            isSpace: false,
            charProc: undefined,
          })
        }
        return glyphs
      },
    }
  } else {
    const hasWidths = widths.length > 0
    font = {
      subtype,
      ...meta,
      isType3: false,
      fontMatrix,
      codeBytes: 1,
      decode(bytes) {
        const glyphs: PdfGlyph[] = []
        for (const code of bytes) {
          const width = hasWidths
            ? (widths[code - first] ?? missingWidth)
            : standardWidth(meta.baseFont, code)
          const text =
            toUnicode.get(code) ??
            encodingText(code, differences) ??
            (code >= 32 && code < 127 ? String.fromCharCode(code) : '')
          glyphs.push({
            code,
            text,
            advance: width / 1000,
            isSpace: code === 32,
            charProc: undefined,
          })
        }
        return glyphs
      },
    }
  }
  cache.set(resolved, font)
  return font
}
