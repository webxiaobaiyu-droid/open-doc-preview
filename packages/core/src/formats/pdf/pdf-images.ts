import type { PdfFile } from './pdf-document.js'
import {
  PdfStream,
  isPdfArray,
  isPdfDict,
  isPdfName,
  isPdfString,
  pdfName,
  pdfNumber,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'
import type { PdfImageResource, PdfImageSource } from './pdf-model.js'

type ColorKind = 'gray' | 'rgb' | 'cmyk'

interface BaseColorSpace {
  kind: ColorKind
  components: 1 | 3 | 4
}

interface IndexedColorSpace {
  kind: 'indexed'
  base: BaseColorSpace
  high: number
  lookup: Uint8Array
}

type ColorSpace = BaseColorSpace | IndexedColorSpace

function baseSpace(kind: ColorKind): BaseColorSpace {
  return kind === 'gray'
    ? { kind, components: 1 }
    : kind === 'rgb'
      ? { kind, components: 3 }
      : { kind, components: 4 }
}

function parseColorSpace(
  doc: PdfFile,
  value: PdfValue | undefined,
  resources: PdfDict | undefined,
  depth = 0,
): ColorSpace | undefined {
  if (depth > 4) {
    return undefined
  }
  const resolved = doc.resolve(value)
  if (isPdfName(resolved)) {
    switch (resolved.name) {
      case 'DeviceGray':
      case 'G':
      case 'CalGray':
        return baseSpace('gray')
      case 'DeviceRGB':
      case 'RGB':
      case 'CalRGB':
      case 'Lab':
        return baseSpace('rgb')
      case 'DeviceCMYK':
      case 'CMYK':
        return baseSpace('cmyk')
      default: {
        if (resources) {
          const named = doc.resolve(resources.get('ColorSpace'))
          if (isPdfDict(named)) {
            return parseColorSpace(doc, named.get(resolved.name), resources, depth + 1)
          }
        }
        return undefined
      }
    }
  }
  if (!isPdfArray(resolved)) {
    return undefined
  }
  const first = pdfName(doc.resolve(resolved[0]))
  if (first === 'ICCBased') {
    const profile = doc.resolve(resolved[1])
    if (profile instanceof PdfStream) {
      const n = pdfNumber(doc.resolve(profile.dict.get('N')))
      if (n === 1) {
        return baseSpace('gray')
      }
      if (n === 4) {
        return baseSpace('cmyk')
      }
      return baseSpace('rgb')
    }
    return baseSpace('rgb')
  }
  if (first === 'Indexed' || first === 'I') {
    const base = parseColorSpace(doc, resolved[1], resources, depth + 1) ?? baseSpace('rgb')
    if (base.kind === 'indexed') {
      return undefined
    }
    const high = Math.max(0, Math.floor(pdfNumber(doc.resolve(resolved[2])) ?? 0))
    const lookupValue = doc.resolve(resolved[3])
    let lookup: Uint8Array<ArrayBufferLike> = new Uint8Array()
    if (isPdfString(lookupValue)) {
      lookup = lookupValue.bytes
    } else if (lookupValue instanceof PdfStream) {
      try {
        lookup = doc.getStreamData(lookupValue)
      } catch {
        lookup = new Uint8Array()
      }
    }
    return { kind: 'indexed', base, high, lookup }
    // lookup 仅作为颜色表字节读取
  }
  if (first === 'CalGray') {
    return baseSpace('gray')
  }
  if (first === 'CalRGB' || first === 'Lab') {
    return baseSpace('rgb')
  }
  return undefined
}

function decodeNumbers(doc: PdfFile, value: PdfValue | undefined): number[] | undefined {
  const resolved = doc.resolve(value)
  if (!isPdfArray(resolved)) {
    return undefined
  }
  const out: number[] = []
  for (const item of resolved) {
    const number = pdfNumber(doc.resolve(item))
    if (number === undefined) {
      return undefined
    }
    out.push(number)
  }
  return out
}

function readBits(data: Uint8Array, bitOffset: number, bits: number): number {
  let value = 0
  for (let i = 0; i < bits; i++) {
    const position = bitOffset + i
    const byte = data[position >> 3] ?? 0
    value = (value << 1) | ((byte >> (7 - (position & 7))) & 1)
  }
  return value
}

function rawComponent(
  data: Uint8Array,
  rowStart: number,
  componentIndex: number,
  bits: number,
): number {
  if (bits === 8) {
    return data[rowStart + componentIndex] ?? 0
  }
  if (bits === 16) {
    const pos = rowStart + componentIndex * 2
    return ((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0)
  }
  return readBits(data, rowStart * 8 + componentIndex * bits, bits)
}

function componentValue(
  raw: number,
  bits: number,
  decode: number[] | undefined,
  component: number,
): number {
  const max = (1 << bits) - 1
  const normalized = max > 0 ? raw / max : 0
  if (decode && decode.length >= (component + 1) * 2) {
    const min = decode[component * 2]!
    const maxValue = decode[component * 2 + 1]!
    return Math.max(0, Math.min(1, min + normalized * (maxValue - min)))
  }
  return normalized
}

function colorToRgb(space: BaseColorSpace, values: number[]): [number, number, number] {
  if (space.kind === 'gray') {
    const value = Math.max(0, Math.min(255, Math.round((values[0] ?? 0) * 255)))
    return [value, value, value]
  }
  if (space.kind === 'rgb') {
    return [
      Math.max(0, Math.min(255, Math.round((values[0] ?? 0) * 255))),
      Math.max(0, Math.min(255, Math.round((values[1] ?? 0) * 255))),
      Math.max(0, Math.min(255, Math.round((values[2] ?? 0) * 255))),
    ]
  }
  const c = values[0] ?? 0
  const m = values[1] ?? 0
  const y = values[2] ?? 0
  const k = values[3] ?? 0
  return [
    Math.round((1 - c) * (1 - k) * 255),
    Math.round((1 - m) * (1 - k) * 255),
    Math.round((1 - y) * (1 - k) * 255),
  ]
}

function pixelSamples(
  data: Uint8Array,
  width: number,
  height: number,
  bits: number,
  colorSpace: BaseColorSpace | IndexedColorSpace,
  decode: number[] | undefined,
): Uint8Array {
  const components = colorSpace.kind === 'indexed' ? 1 : colorSpace.components
  const rgba = new Uint8Array(width * height * 4)
  const rowBytes = Math.ceil((width * components * bits) / 8)
  const max = (1 << bits) - 1
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes
    for (let x = 0; x < width; x++) {
      const pixelOffset = (y * width + x) * 4
      if (colorSpace.kind === 'indexed') {
        const raw = rawComponent(data, rowStart, x, bits)
        const sample =
          decode && decode.length >= 2
            ? Math.round(decode[0]! + (raw / max) * (decode[1]! - decode[0]!))
            : raw
        const index = Math.max(0, Math.min(colorSpace.high, sample))
        const baseComponents = colorSpace.base.components
        const start = index * baseComponents
        const values: number[] = []
        for (let i = 0; i < baseComponents; i++) {
          values.push((colorSpace.lookup[start + i] ?? 0) / 255)
        }
        const rgb = colorToRgb(colorSpace.base, values)
        rgba[pixelOffset] = rgb[0]
        rgba[pixelOffset + 1] = rgb[1]
        rgba[pixelOffset + 2] = rgb[2]
        rgba[pixelOffset + 3] = 255
      } else {
        const values: number[] = []
        for (let i = 0; i < colorSpace.components; i++) {
          const raw = rawComponent(data, rowStart, x * colorSpace.components + i, bits)
          values.push(componentValue(raw, bits, decode, i))
        }
        const rgb = colorToRgb(colorSpace, values)
        rgba[pixelOffset] = rgb[0]
        rgba[pixelOffset + 1] = rgb[1]
        rgba[pixelOffset + 2] = rgb[2]
        rgba[pixelOffset + 3] = 255
      }
    }
  }
  return rgba
}

function alphaMask(
  doc: PdfFile,
  value: PdfValue | undefined,
  width: number,
  height: number,
): Uint8Array | undefined {
  const mask = doc.resolve(value)
  if (!(mask instanceof PdfStream)) {
    return undefined
  }
  const maskWidth = Math.floor(pdfNumber(doc.resolve(mask.dict.get('Width'))) ?? 0)
  const maskHeight = Math.floor(pdfNumber(doc.resolve(mask.dict.get('Height'))) ?? 0)
  const bits = Math.floor(pdfNumber(doc.resolve(mask.dict.get('BitsPerComponent'))) ?? 8)
  if (maskWidth <= 0 || maskHeight <= 0 || ![1, 2, 4, 8, 16].includes(bits)) {
    return undefined
  }
  let data: Uint8Array | { kind: string; bytes: Uint8Array }
  try {
    data = doc.getImageStreamData(mask)
  } catch {
    return undefined
  }
  if (!(data instanceof Uint8Array)) {
    return undefined
  }
  const space = baseSpace('gray')
  const maskDecode = decodeNumbers(doc, mask.dict.get('Decode'))
  const rgba = pixelSamples(data, maskWidth, maskHeight, bits, space, maskDecode)
  const alpha = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(maskHeight - 1, Math.floor((y * maskHeight) / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(maskWidth - 1, Math.floor((x * maskWidth) / width))
      alpha[y * width + x] = rgba[(sy * maskWidth + sx) * 4] ?? 255
    }
  }
  return alpha
}

function matteColor(doc: PdfFile, mask: PdfStream): [number, number, number] | undefined {
  const values = decodeNumbers(doc, mask.dict.get('Matte'))
  if (!values?.length) {
    return undefined
  }
  const space =
    values.length === 1
      ? baseSpace('gray')
      : values.length === 3
        ? baseSpace('rgb')
        : values.length === 4
          ? baseSpace('cmyk')
          : undefined
  return space ? colorToRgb(space, values) : undefined
}

function getImageDictValue(dict: PdfDict, long: string, short: string): PdfValue | undefined {
  return dict.has(long) ? dict.get(long) : dict.get(short)
}

export function decodePdfImage(
  doc: PdfFile,
  stream: PdfStream,
  resources: PdfDict | undefined,
  maxPixels: number,
): PdfImageResource | null {
  const dict = stream.dict
  const width = Math.floor(pdfNumber(doc.resolve(getImageDictValue(dict, 'Width', 'W'))) ?? 0)
  const height = Math.floor(pdfNumber(doc.resolve(getImageDictValue(dict, 'Height', 'H'))) ?? 0)
  if (width <= 0 || height <= 0 || width * height > maxPixels) {
    return null
  }
  let decoded: Uint8Array | { kind: 'jpeg' | 'jpx'; bytes: Uint8Array }
  try {
    decoded = doc.getImageStreamData(stream)
  } catch {
    return null
  }
  const rawSpaceValue = getImageDictValue(dict, 'ColorSpace', 'CS')
  const colorSpace = parseColorSpace(doc, rawSpaceValue, resources) ?? baseSpace('gray')
  const maskStream = doc.resolve(dict.get('SMask'))
  const matte = maskStream instanceof PdfStream ? matteColor(doc, maskStream) : undefined
  const alpha = alphaMask(doc, dict.get('SMask'), width, height)
  if (!(decoded instanceof Uint8Array)) {
    return {
      kind: decoded.kind,
      width,
      height,
      bytes: decoded.bytes,
      ...(alpha ? { alpha } : {}),
      ...(alpha && matte ? { matte } : {}),
    }
  }
  const bits = Math.floor(
    pdfNumber(doc.resolve(getImageDictValue(dict, 'BitsPerComponent', 'BPC'))) ?? 8,
  )
  if (![1, 2, 4, 8, 16].includes(bits)) {
    return null
  }
  const decode = decodeNumbers(doc, getImageDictValue(dict, 'Decode', 'D'))
  const rgba = pixelSamples(decoded, width, height, bits, colorSpace, decode)
  if (alpha) {
    for (let i = 0; i < width * height; i++) {
      const value = alpha[i] ?? 255
      const offset = i * 4
      if (value === 0) {
        rgba[offset] = 0
        rgba[offset + 1] = 0
        rgba[offset + 2] = 0
        rgba[offset + 3] = 0
        continue
      }
      if (matte && value < 255) {
        for (let channel = 0; channel < 3; channel++) {
          rgba[offset + channel] = Math.max(
            0,
            Math.min(
              255,
              Math.round(
                ((rgba[offset + channel] ?? 0) * 255 - (255 - value) * matte[channel]!) / value,
              ),
            ),
          )
        }
      }
      rgba[offset + 3] = value
    }
  }
  return { kind: 'rgba', width, height, rgba }
}

// 解析阶段只登记图像流和尺寸，真正需要绘制时再展开像素并应用蒙版。
export function createPdfImageSource(
  doc: PdfFile,
  stream: PdfStream,
  resources: PdfDict | undefined,
  maxPixels: number,
): PdfImageSource | null {
  const dict = stream.dict
  const width = Math.floor(pdfNumber(doc.resolve(getImageDictValue(dict, 'Width', 'W'))) ?? 0)
  const height = Math.floor(pdfNumber(doc.resolve(getImageDictValue(dict, 'Height', 'H'))) ?? 0)
  if (width <= 0 || height <= 0 || width * height > maxPixels) {
    return null
  }
  return {
    width,
    height,
    decode() {
      return decodePdfImage(doc, stream, resources, maxPixels)
    },
  }
}

export function inlineImageStream(dict: PdfDict, raw: Uint8Array): PdfStream {
  const normalized: PdfDict = new Map()
  const aliases: Record<string, string> = {
    W: 'Width',
    H: 'Height',
    BPC: 'BitsPerComponent',
    CS: 'ColorSpace',
    F: 'Filter',
    DP: 'DecodeParms',
    D: 'Decode',
    IM: 'ImageMask',
    I: 'Interpolate',
  }
  for (const [key, value] of dict) {
    normalized.set(aliases[key] ?? key, value)
  }
  return new PdfStream(normalized, raw)
}
