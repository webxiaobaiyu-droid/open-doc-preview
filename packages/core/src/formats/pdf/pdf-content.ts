import { PreviewError } from '../../shared/errors.js'
import { countLabel } from '../../shared/file-limits.js'
import type { Row } from '../../model/model.js'
import type { PdfFile } from './pdf-document.js'
import {
  PdfName,
  PdfStream,
  PdfString,
  isPdfArray,
  isPdfDict,
  isPdfName,
  pdfName,
  pdfNumber,
  parseValue,
  PdfTokenStream,
  PdfTokenizer,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'
import { loadPdfFont, type PdfFont, type PdfFontCache } from './pdf-fonts.js'
import { createPdfImageSource, inlineImageStream } from './pdf-images.js'
import {
  copyPath,
  matMul,
  matScale,
  matTranslate,
  type PdfGlyphOp,
  type PdfImageSource,
  type PdfMatrix,
  type PdfOp,
  type PdfPath,
  type PdfRgb,
} from './pdf-model.js'

interface GraphicsState {
  ctm: PdfMatrix
  fill: PdfRgb
  stroke: PdfRgb
  fillAlpha: number
  strokeAlpha: number
  lineWidth: number
  lineCap: number
  lineJoin: number
  miterLimit: number
  dash: number[]
  dashOffset: number
  font: PdfFont | undefined
  fontSize: number
  charSpace: number
  wordSpace: number
  hScale: number
  leading: number
  rise: number
  renderMode: number
  resources: PdfDict | undefined
}

interface ContentContext {
  doc: PdfFile
  ops: PdfOp[]
  images: PdfImageSource[]
  imageCache: Map<PdfStream, number>
  fontCache: PdfFontCache
  rows: RowCollector
  budget: { left: number; max: number }
  maxPixels: number
}

interface RowState {
  row: Row
  originX: number
  originY: number
  ux: number
  uy: number
  localYx: number
  localYy: number
  width: number
  fontPx: number
}

const maxOperands = 20000

function normalizeText(text: string): string {
  return text.replace(/[⺀-⿕]/gu, char => char.normalize('NFKC'))
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function rgb(r: number, g: number, b: number): PdfRgb {
  return [
    Math.max(0, Math.min(255, Math.round(clampUnit(r) * 255))),
    Math.max(0, Math.min(255, Math.round(clampUnit(g) * 255))),
    Math.max(0, Math.min(255, Math.round(clampUnit(b) * 255))),
  ]
}

function cmykRgb(c: number, m: number, y: number, k: number): PdfRgb {
  return rgb((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
}

class RowCollector {
  readonly rows: Row[] = []
  private current: RowState | undefined

  add(
    text: string,
    baseX: number,
    baseY: number,
    ux: number,
    uy: number,
    fontPx: number,
    width: number,
    font: PdfFont,
  ) {
    if (!text || !(fontPx > 0)) {
      return
    }
    const localYx = -uy
    const localYy = ux
    let state = this.current
    if (state) {
      const dot = state.ux * ux + state.uy * uy
      const rx = baseX - state.originX
      const ry = baseY - state.originY
      const localY = rx * state.localYx + ry * state.localYy
      const localX = rx * state.ux + ry * state.uy
      const gap = localX - state.width
      const toleranceY = Math.max(state.fontPx * 0.25, 1e-7)
      const toleranceGap = Math.max(state.fontPx * 0.5, 1e-7)
      if (
        dot > 0.9995 &&
        Math.abs(localY) <= toleranceY &&
        gap > -toleranceGap &&
        gap <= toleranceGap
      ) {
        if (fontPx > state.row.height) {
          state.row.height = fontPx
          state.row.y = -0.8 * fontPx
          state.fontPx = fontPx
        }
        state.row.items.push({
          text,
          font: '32px ' + font.family,
          color: '#000',
          x: localX,
          width,
        })
        state.width = localX + width
        return
      }
    }
    const row: Row = {
      items: [
        {
          text,
          font: '32px ' + font.family,
          color: '#000',
          x: 0,
          width,
        },
      ],
      y: -0.8 * fontPx,
      height: fontPx,
      baseline: 0,
      transform: [ux, uy, -uy, ux, baseX, baseY],
    }
    this.rows.push(row)
    state = {
      row,
      originX: baseX,
      originY: baseY,
      ux,
      uy,
      localYx,
      localYy,
      width,
      fontPx,
    }
    this.current = state
  }
}

function cloneState(state: GraphicsState): GraphicsState {
  return { ...state, dash: state.dash.slice() }
}

function emptyPath(): PdfPath {
  return { commands: [] }
}

function numberValue(value: PdfValue | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nameValue(value: PdfValue | undefined): string | undefined {
  return value instanceof PdfName ? value.name : undefined
}

function stringValue(value: PdfValue | undefined): PdfString | undefined {
  return value instanceof PdfString ? value : undefined
}

function arrayNumbers(doc: PdfFile, value: PdfValue | undefined): number[] {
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

type PdfFunctionEval = (input: number) => number[]

function parsePdfFunction(
  doc: PdfFile,
  value: PdfValue | undefined,
  depth = 0,
): PdfFunctionEval | undefined {
  if (depth > 4) {
    return undefined
  }
  const resolved = doc.resolve(value)
  const dict = resolved instanceof PdfStream ? resolved.dict : resolved
  if (!isPdfDict(dict)) {
    return undefined
  }
  const type = pdfNumber(doc.resolve(dict.get('FunctionType')))
  const domain = arrayNumbers(doc, dict.get('Domain'))
  const d0 = domain[0] ?? 0
  const d1 = domain[1] ?? 1
  const span = d1 - d0 || 1
  if (type === 2) {
    const c0 = arrayNumbers(doc, dict.get('C0'))
    const c1 = arrayNumbers(doc, dict.get('C1'))
    const size = Math.max(c0.length, c1.length, 1)
    const from: number[] = []
    const to: number[] = []
    for (let i = 0; i < size; i++) {
      const start = c0[i] ?? 0
      from.push(start)
      to.push(c1[i] ?? start)
    }
    const exponent = pdfNumber(doc.resolve(dict.get('N'))) ?? 1
    return input => {
      const x = Math.max(0, Math.min(1, (input - d0) / span))
      const factor = exponent === 1 ? x : Math.pow(x, exponent)
      return from.map((start, i) => start + (to[i]! - start) * factor)
    }
  }
  if (type === 3) {
    const list = doc.resolve(dict.get('Functions'))
    if (!isPdfArray(list)) {
      return undefined
    }
    const funcs: PdfFunctionEval[] = []
    for (const item of list) {
      const fn = parsePdfFunction(doc, item, depth + 1)
      if (!fn) {
        return undefined
      }
      funcs.push(fn)
    }
    if (!funcs.length) {
      return undefined
    }
    const bounds = arrayNumbers(doc, dict.get('Bounds'))
    const encode = arrayNumbers(doc, dict.get('Encode'))
    return input => {
      const t = Math.max(d0, Math.min(d1, input))
      let index = 0
      while (index < funcs.length - 1 && t >= (bounds[index] ?? d1)) {
        index++
      }
      const lower = index === 0 ? d0 : (bounds[index - 1] ?? d0)
      const upper = index === funcs.length - 1 ? d1 : (bounds[index] ?? d1)
      const start = encode[index * 2] ?? 0
      const end = encode[index * 2 + 1] ?? 1
      const ratio = upper > lower ? (t - lower) / (upper - lower) : 0
      return funcs[index]!(start + ratio * (end - start))
    }
  }
  return undefined
}

function functionBreakpoints(
  doc: PdfFile,
  value: PdfValue | undefined,
  depth = 0,
): { bounds: number[]; nonlinear: boolean } {
  if (depth > 4) {
    return { bounds: [], nonlinear: true }
  }
  const resolved = doc.resolve(value)
  const dict = resolved instanceof PdfStream ? resolved.dict : resolved
  if (!isPdfDict(dict)) {
    return { bounds: [], nonlinear: true }
  }
  const type = pdfNumber(doc.resolve(dict.get('FunctionType')))
  if (type === 2) {
    const exponent = pdfNumber(doc.resolve(dict.get('N'))) ?? 1
    return { bounds: [], nonlinear: exponent !== 1 }
  }
  if (type === 3) {
    const list = doc.resolve(dict.get('Functions'))
    let nonlinear = false
    if (isPdfArray(list)) {
      for (const item of list) {
        nonlinear = functionBreakpoints(doc, item, depth + 1).nonlinear || nonlinear
      }
    }
    return { bounds: arrayNumbers(doc, dict.get('Bounds')), nonlinear }
  }
  return { bounds: [], nonlinear: true }
}

function shadingSpace(
  doc: PdfFile,
  value: PdfValue | undefined,
  resources: PdfDict | undefined,
  depth = 0,
): 'gray' | 'rgb' | 'cmyk' {
  const resolved = doc.resolve(value)
  const name = pdfName(resolved)
  if (name) {
    switch (name) {
      case 'DeviceGray':
      case 'G':
      case 'CalGray':
        return 'gray'
      case 'DeviceCMYK':
      case 'CMYK':
        return 'cmyk'
      case 'DeviceRGB':
      case 'RGB':
      case 'CalRGB':
      case 'Lab':
        return 'rgb'
      default: {
        if (resources && depth < 2) {
          const named = doc.resolve(resources.get('ColorSpace'))
          if (isPdfDict(named) && named.has(name)) {
            return shadingSpace(doc, named.get(name), resources, depth + 1)
          }
        }
        return 'rgb'
      }
    }
  }
  if (isPdfArray(resolved)) {
    const kind = pdfName(doc.resolve(resolved[0]))
    if (kind === 'ICCBased') {
      const profile = doc.resolve(resolved[1])
      const components =
        profile instanceof PdfStream ? pdfNumber(doc.resolve(profile.dict.get('N'))) : undefined
      return components === 1 ? 'gray' : components === 4 ? 'cmyk' : 'rgb'
    }
    if (kind === 'CalGray') {
      return 'gray'
    }
    if (kind === 'CalRGB' || kind === 'Lab') {
      return 'rgb'
    }
  }
  return 'rgb'
}

function shadingRgb(space: 'gray' | 'rgb' | 'cmyk', values: number[]): PdfRgb {
  if (space === 'gray') {
    const value = values[0] ?? 0
    return rgb(value, value, value)
  }
  if (space === 'cmyk') {
    return cmykRgb(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0, values[3] ?? 0)
  }
  return rgb(values[0] ?? 0, values[1] ?? 0, values[2] ?? 0)
}

interface ParsedShading {
  coords: [number, number, number, number]
  stops: { offset: number; color: PdfRgb }[]
  extend: [boolean, boolean]
}

function parseShading(
  doc: PdfFile,
  value: PdfValue | undefined,
  resources: PdfDict | undefined,
): ParsedShading | undefined {
  const resolved = doc.resolve(value)
  const dict = resolved instanceof PdfStream ? resolved.dict : resolved
  if (!isPdfDict(dict)) {
    return undefined
  }
  if (pdfNumber(doc.resolve(dict.get('ShadingType'))) !== 2) {
    return undefined
  }
  const coords = arrayNumbers(doc, dict.get('Coords'))
  if (coords.length < 4) {
    return undefined
  }
  const fnValue = dict.get('Function')
  const fn = parsePdfFunction(doc, fnValue)
  if (!fn) {
    return undefined
  }
  const space = shadingSpace(doc, dict.get('ColorSpace'), resources)
  const { bounds, nonlinear } = functionBreakpoints(doc, fnValue)
  const offsets = new Set<number>([0, 1])
  for (const bound of bounds) {
    if (bound > 0 && bound < 1) {
      offsets.add(bound)
    }
  }
  if (nonlinear) {
    for (let i = 0; i <= 64; i++) {
      offsets.add(i / 64)
    }
  }
  const sorted = [...offsets].sort((a, b) => a - b)
  const stops = sorted.map(offset => ({ offset, color: shadingRgb(space, fn(offset)) }))
  const extendRaw = doc.resolve(dict.get('Extend'))
  const extend: [boolean, boolean] = isPdfArray(extendRaw)
    ? [doc.resolve(extendRaw[0]) === true, doc.resolve(extendRaw[1]) === true]
    : [false, false]
  return {
    coords: [coords[0]!, coords[1]!, coords[2]!, coords[3]!],
    stops,
    extend,
  }
}

function matrixValue(doc: PdfFile, value: PdfValue | undefined): PdfMatrix | undefined {
  const values = arrayNumbers(doc, value)
  if (values.length >= 6) {
    return [values[0]!, values[1]!, values[2]!, values[3]!, values[4]!, values[5]!]
  }
  return undefined
}

function pageClipPath(ctm: PdfMatrix, bbox: number[]): PdfPath | undefined {
  if (bbox.length < 4) {
    return undefined
  }
  const [x0, y0, x1, y1] = bbox
  const points: [number, number][] = [
    [x0!, y0!],
    [x1!, y0!],
    [x1!, y1!],
    [x0!, y1!],
  ]
  const commands: PdfPath['commands'] = []
  points.forEach(([x, y], index) => {
    const cx = ctm[0] * x + ctm[2] * y + ctm[4]
    const cy = ctm[1] * x + ctm[3] * y + ctm[5]
    commands.push(index === 0 ? ['M', cx, cy] : ['L', cx, cy])
  })
  commands.push(['Z'])
  return { commands }
}

export class PdfContentInterpreter {
  private state: GraphicsState
  private stack: GraphicsState[] = []
  private path: PdfPath = emptyPath()
  private pendingClip: { path: PdfPath; evenOdd: boolean } | undefined
  private currentPoint: [number, number] | undefined
  private subpathStart: [number, number] | undefined
  private textMatrix: PdfMatrix = [1, 0, 0, 1, 0, 0]
  private textLineMatrix: PdfMatrix = [1, 0, 0, 1, 0, 0]

  constructor(
    private readonly context: ContentContext,
    initialState: GraphicsState,
    private readonly collectText: boolean,
  ) {
    this.state = initialState
  }

  execute(bytes: Uint8Array, depth: number) {
    const tokenizer = new PdfTokenizer(bytes, 0)
    const tokens = new PdfTokenStream(tokenizer)
    const operands: PdfValue[] = []
    while (true) {
      const next = tokens.peek()
      if (next.type === 'eof') {
        break
      }
      if (next.type === 'keyword') {
        const token = tokens.next()
        const operator = token.type === 'keyword' ? token.value : ''
        if (operator === 'BI') {
          const stream = this.readInlineImage(tokens, tokenizer)
          operands.length = 0
          if (stream) {
            this.paintImageStream(stream)
          }
          continue
        }
        this.applyOperator(operator, operands, depth)
        operands.length = 0
      } else {
        operands.push(parseValue(tokens, false))
        if (operands.length > maxOperands) {
          operands.splice(0, operands.length - maxOperands)
        }
      }
    }
  }

  private readInlineImage(tokens: PdfTokenStream, tokenizer: PdfTokenizer): PdfStream | undefined {
    const dict: PdfDict = new Map()
    while (true) {
      const next = tokens.peek()
      if (next.type === 'eof') {
        return undefined
      }
      if (next.type === 'keyword' && next.value === 'ID') {
        tokens.next()
        break
      }
      if (next.type !== 'name') {
        tokens.next()
        continue
      }
      const key = tokens.next()
      const keyName = key.type === 'name' ? key.value : ''
      const valueToken = tokens.peek()
      if (valueToken.type === 'keyword') {
        const keywordToken = tokens.next()
        const keyword = keywordToken.type === 'keyword' ? keywordToken.value : ''
        if (keyword === 'ID') {
          break
        }
        if (keyword === 'true') {
          dict.set(keyName, true)
        } else if (keyword === 'false') {
          dict.set(keyName, false)
        } else if (keyword === 'null') {
          dict.set(keyName, null)
        }
        continue
      }
      dict.set(keyName, parseValue(tokens, false))
    }
    tokens.clearBuffer()
    const bytes = tokenizer.bytes
    let start = tokenizer.pos
    if (bytes[start] === 13) {
      start++
      if (bytes[start] === 10) {
        start++
      }
    } else if (
      bytes[start] === 10 ||
      bytes[start] === 32 ||
      bytes[start] === 9 ||
      bytes[start] === 12 ||
      bytes[start] === 0
    ) {
      start++
    }
    let end = -1
    for (let i = start; i + 1 < bytes.length; i++) {
      if (bytes[i] !== 69 || bytes[i + 1] !== 73) {
        continue
      }
      const before = bytes[i - 1]
      const after = bytes[i + 2]
      const beforeOk =
        before === undefined ||
        before === 0 ||
        before === 9 ||
        before === 10 ||
        before === 12 ||
        before === 13 ||
        before === 32
      const afterOk =
        after === undefined ||
        after === 0 ||
        after === 9 ||
        after === 10 ||
        after === 12 ||
        after === 13 ||
        after === 32 ||
        after === 47 ||
        after === 91 ||
        after === 93 ||
        after === 60 ||
        after === 62
      if (beforeOk && afterOk) {
        end = i
        break
      }
    }
    if (end < 0) {
      end = bytes.length
    }
    let rawEnd = end
    if (rawEnd > start && bytes[rawEnd - 1] === 10) {
      rawEnd--
      if (bytes[rawEnd - 1] === 13) {
        rawEnd--
      }
    } else if (rawEnd > start && bytes[rawEnd - 1] === 13) {
      rawEnd--
    }
    tokenizer.pos = Math.min(bytes.length, end + 2)
    return inlineImageStream(dict, bytes.subarray(start, Math.max(start, rawEnd)))
  }

  private applyOperator(operator: string, operands: PdfValue[], depth: number) {
    const { doc } = this.context
    const state = this.state
    switch (operator) {
      case 'q':
        this.stack.push(cloneState(state))
        this.context.ops.push({ type: 'save' })
        return
      case 'Q':
        if (this.stack.length) {
          this.state = this.stack.pop()!
          this.context.ops.push({ type: 'restore' })
        }
        return
      case 'cm': {
        const values = operands.map(numberValue)
        if (values.length >= 6 && values.slice(-6).every(value => value !== undefined)) {
          const m: PdfMatrix = [
            values[values.length - 6]!,
            values[values.length - 5]!,
            values[values.length - 4]!,
            values[values.length - 3]!,
            values[values.length - 2]!,
            values[values.length - 1]!,
          ]
          state.ctm = matMul(m, state.ctm)
        }
        return
      }
      case 'w': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.lineWidth = Math.max(0, value)
        }
        return
      }
      case 'J': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.lineCap = Math.max(0, Math.min(2, Math.floor(value)))
        }
        return
      }
      case 'j': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.lineJoin = Math.max(0, Math.min(2, Math.floor(value)))
        }
        return
      }
      case 'M': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.miterLimit = Math.max(0, value)
        }
        return
      }
      case 'd': {
        const array = doc.resolve(operands.at(-2))
        if (isPdfArray(array)) {
          const dash: number[] = []
          for (const item of array) {
            const value = pdfNumber(doc.resolve(item))
            if (value !== undefined) {
              dash.push(Math.max(0, value))
            }
          }
          state.dash = dash
        }
        const phase = numberValue(operands.at(-1))
        if (phase !== undefined) {
          state.dashOffset = phase
        }
        return
      }
      case 'g':
      case 'G': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          const color = rgb(value, value, value)
          if (operator === 'g') {
            state.fill = color
          } else {
            state.stroke = color
          }
        }
        return
      }
      case 'rg':
      case 'RG': {
        const values = operands.slice(-3).map(numberValue)
        if (values.length === 3 && values.every(value => value !== undefined)) {
          const color = rgb(values[0]!, values[1]!, values[2]!)
          if (operator === 'rg') {
            state.fill = color
          } else {
            state.stroke = color
          }
        }
        return
      }
      case 'k':
      case 'K': {
        const values = operands.slice(-4).map(numberValue)
        if (values.length === 4 && values.every(value => value !== undefined)) {
          const color = cmykRgb(values[0]!, values[1]!, values[2]!, values[3]!)
          if (operator === 'k') {
            state.fill = color
          } else {
            state.stroke = color
          }
        }
        return
      }
      case 'sc':
      case 'scn':
      case 'SC':
      case 'SCN': {
        const values = operands
          .map(numberValue)
          .filter((value): value is number => value !== undefined)
        let color: PdfRgb | undefined
        if (values.length === 1) {
          color = rgb(values[0]!, values[0]!, values[0]!)
        } else if (values.length === 3) {
          color = rgb(values[0]!, values[1]!, values[2]!)
        } else if (values.length === 4) {
          color = cmykRgb(values[0]!, values[1]!, values[2]!, values[3]!)
        }
        if (color) {
          if (operator === 'sc' || operator === 'scn') {
            state.fill = color
          } else {
            state.stroke = color
          }
        }
        return
      }
      case 'gs': {
        const name = nameValue(operands.at(-1))
        if (!name) {
          return
        }
        const extDict = this.resourceDictionary('ExtGState')?.get(name)
        const ext = doc.resolve(extDict)
        if (!isPdfDict(ext)) {
          return
        }
        const applyNumber = (key: string, target: (value: number) => void) => {
          const value = pdfNumber(doc.resolve(ext.get(key)))
          if (value !== undefined) {
            target(value)
          }
        }
        applyNumber('ca', value => {
          state.fillAlpha = clampUnit(value)
        })
        applyNumber('CA', value => {
          state.strokeAlpha = clampUnit(value)
        })
        applyNumber('LW', value => {
          state.lineWidth = Math.max(0, value)
        })
        applyNumber('LC', value => {
          state.lineCap = Math.max(0, Math.min(2, Math.floor(value)))
        })
        applyNumber('LJ', value => {
          state.lineJoin = Math.max(0, Math.min(2, Math.floor(value)))
        })
        applyNumber('ML', value => {
          state.miterLimit = Math.max(0, value)
        })
        return
      }
      case 'sh': {
        const name = nameValue(operands.at(-1))
        if (!name) {
          return
        }
        const shadingDict = this.resourceDictionary('Shading')
        const shading = shadingDict
          ? parseShading(doc, shadingDict.get(name), state.resources)
          : undefined
        if (!shading) {
          return
        }
        const [x0, y0, x1, y1] = shading.coords
        const dx = x1 - x0
        const dy = y1 - y0
        if (!(dx * dx + dy * dy > 0)) {
          return
        }
        const ctm = state.ctm
        const startX = ctm[0] * x0 + ctm[2] * y0 + ctm[4]
        const startY = ctm[1] * x0 + ctm[3] * y0 + ctm[5]
        const det = ctm[0] * ctm[3] - ctm[1] * ctm[2]
        let endX = ctm[0] * x1 + ctm[2] * y1 + ctm[4]
        let endY = ctm[1] * x1 + ctm[3] * y1 + ctm[5]
        if (Math.abs(det) > 1e-12) {
          const gx = (ctm[3] * dx - ctm[1] * dy) / det
          const gy = (-ctm[2] * dx + ctm[0] * dy) / det
          const g2 = gx * gx + gy * gy
          if (g2 > 1e-18) {
            const scale = (dx * dx + dy * dy) / g2
            endX = startX + gx * scale
            endY = startY + gy * scale
          }
        }
        this.context.ops.push({
          type: 'shading',
          x0: startX,
          y0: startY,
          x1: endX,
          y1: endY,
          stops: shading.stops,
          extend: shading.extend,
          alpha: state.fillAlpha,
        })
        return
      }
      case 'm':
      case 'l': {
        const x = numberValue(operands.at(-2))
        const y = numberValue(operands.at(-1))
        if (x === undefined || y === undefined) {
          return
        }
        const point: [number, number] = [x, y]
        const [cx, cy] = this.transform(x, y)
        if (operator === 'm') {
          this.path.commands.push(['M', cx, cy])
          this.subpathStart = point
        } else {
          if (!this.currentPoint) {
            this.path.commands.push(['M', cx, cy])
            this.subpathStart = point
          } else {
            this.path.commands.push(['L', cx, cy])
          }
        }
        this.currentPoint = point
        return
      }
      case 'c': {
        const values = operands.slice(-6).map(numberValue)
        if (values.length === 6 && values.every(value => value !== undefined)) {
          const p1 = this.transform(values[0]!, values[1]!)
          const p2 = this.transform(values[2]!, values[3]!)
          const p3 = this.transform(values[4]!, values[5]!)
          this.path.commands.push(['C', p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]])
          this.currentPoint = [values[4]!, values[5]!]
        }
        return
      }
      case 'v': {
        const values = operands.slice(-4).map(numberValue)
        if (
          values.length === 4 &&
          values.every(value => value !== undefined) &&
          this.currentPoint
        ) {
          const p1 = this.transform(this.currentPoint[0], this.currentPoint[1])
          const p2 = this.transform(values[0]!, values[1]!)
          const p3 = this.transform(values[2]!, values[3]!)
          this.path.commands.push(['C', p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]])
          this.currentPoint = [values[2]!, values[3]!]
        }
        return
      }
      case 'y': {
        const values = operands.slice(-4).map(numberValue)
        if (values.length === 4 && values.every(value => value !== undefined)) {
          const p1 = this.transform(values[0]!, values[1]!)
          const p3 = this.transform(values[2]!, values[3]!)
          this.path.commands.push(['C', p1[0], p1[1], p3[0], p3[1], p3[0], p3[1]])
          this.currentPoint = [values[2]!, values[3]!]
        }
        return
      }
      case 'h':
        this.path.commands.push(['Z'])
        if (this.subpathStart) {
          this.currentPoint = this.subpathStart
        }
        return
      case 're': {
        const values = operands.slice(-4).map(numberValue)
        if (values.length === 4 && values.every(value => value !== undefined)) {
          const x = values[0]!
          const y = values[1]!
          const w = values[2]!
          const h = values[3]!
          const points: [number, number][] = [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ]
          points.forEach(([px, py], index) => {
            const [cx, cy] = this.transform(px, py)
            this.path.commands.push(index === 0 ? ['M', cx, cy] : ['L', cx, cy])
          })
          this.path.commands.push(['Z'])
          this.currentPoint = [x, y]
          this.subpathStart = [x, y]
        }
        return
      }
      case 'W':
      case 'W*':
        this.pendingClip = { path: copyPath(this.path), evenOdd: operator === 'W*' }
        return
      case 'S':
      case 's': {
        if (operator === 's') {
          this.path.commands.push(['Z'])
        }
        this.emitPaint(false, true, false)
        return
      }
      case 'f':
      case 'F':
      case 'f*': {
        this.emitPaint(true, false, operator === 'f*')
        return
      }
      case 'B':
      case 'B*':
      case 'b':
      case 'b*': {
        if (operator.startsWith('b')) {
          this.path.commands.push(['Z'])
        }
        this.emitPaint(true, true, operator.endsWith('*'))
        return
      }
      case 'n': {
        if (this.pendingClip) {
          this.context.ops.push({
            type: 'clip',
            path: this.pendingClip.path,
            evenOdd: this.pendingClip.evenOdd,
          })
          this.pendingClip = undefined
        }
        this.resetPath()
        return
      }
      case 'BT':
        this.textMatrix = [1, 0, 0, 1, 0, 0]
        this.textLineMatrix = [1, 0, 0, 1, 0, 0]
        return
      case 'ET':
        return
      case 'Tf': {
        const name = nameValue(operands.at(-2))
        const size = numberValue(operands.at(-1))
        if (name) {
          const fonts = this.resourceDictionary('Font')
          const font = fonts ? loadPdfFont(doc, fonts.get(name), this.context.fontCache) : undefined
          state.font = font
        }
        if (size !== undefined) {
          state.fontSize = size
        }
        return
      }
      case 'Tc': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.charSpace = value
        }
        return
      }
      case 'Tw': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.wordSpace = value
        }
        return
      }
      case 'Tz': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.hScale = value / 100
        }
        return
      }
      case 'TL': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.leading = value
        }
        return
      }
      case 'Tr': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.renderMode = Math.max(0, Math.min(7, Math.floor(value)))
        }
        return
      }
      case 'Ts': {
        const value = numberValue(operands.at(-1))
        if (value !== undefined) {
          state.rise = value
        }
        return
      }
      case 'Td':
      case 'TD': {
        const tx = numberValue(operands.at(-2))
        const ty = numberValue(operands.at(-1))
        if (tx !== undefined && ty !== undefined) {
          if (operator === 'TD') {
            state.leading = -ty
          }
          this.textLineMatrix = matMul(matTranslate(tx, ty), this.textLineMatrix)
          this.textMatrix = this.textLineMatrix
        }
        return
      }
      case 'Tm': {
        const values = operands.slice(-6).map(numberValue)
        if (values.length === 6 && values.every(value => value !== undefined)) {
          const matrix: PdfMatrix = [
            values[0]!,
            values[1]!,
            values[2]!,
            values[3]!,
            values[4]!,
            values[5]!,
          ]
          this.textMatrix = matrix
          this.textLineMatrix = matrix
        }
        return
      }
      case 'T*':
        this.textLineMatrix = matMul(matTranslate(0, -state.leading), this.textLineMatrix)
        this.textMatrix = this.textLineMatrix
        return
      case 'Tj': {
        const string = stringValue(operands.at(-1))
        if (string) {
          this.showText(string.bytes, depth)
        }
        return
      }
      case 'TJ': {
        const array = operands.at(-1)
        if (!isPdfArray(array)) {
          return
        }
        for (const item of array) {
          if (item instanceof PdfString) {
            this.showText(item.bytes, depth)
          } else if (typeof item === 'number') {
            const advance = (-item / 1000) * state.fontSize * state.hScale
            this.textMatrix = matMul(matTranslate(advance, 0), this.textMatrix)
          }
        }
        return
      }
      case "'": {
        const string = stringValue(operands.at(-1))
        this.textLineMatrix = matMul(matTranslate(0, -state.leading), this.textLineMatrix)
        this.textMatrix = this.textLineMatrix
        if (string) {
          this.showText(string.bytes, depth)
        }
        return
      }
      case '"': {
        const word = numberValue(operands.at(-3))
        const character = numberValue(operands.at(-2))
        const string = stringValue(operands.at(-1))
        if (word !== undefined) {
          state.wordSpace = word
        }
        if (character !== undefined) {
          state.charSpace = character
        }
        this.textLineMatrix = matMul(matTranslate(0, -state.leading), this.textLineMatrix)
        this.textMatrix = this.textLineMatrix
        if (string) {
          this.showText(string.bytes, depth)
        }
        return
      }
      case 'Do': {
        const name = nameValue(operands.at(-1))
        if (!name) {
          return
        }
        const selected = this.resourceDictionary('XObject')?.get(name)
        const stream = doc.resolve(selected)
        if (!(stream instanceof PdfStream)) {
          return
        }
        const subtype = pdfName(doc.resolve(stream.dict.get('Subtype')))
        if (subtype === 'Image') {
          this.paintImageStream(stream)
        } else if (subtype === 'Form') {
          this.paintForm(stream, depth + 1)
        }
        return
      }
      default:
        return
    }
  }

  private transform(x: number, y: number): [number, number] {
    const ctm = this.state.ctm
    return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]
  }

  private resetPath() {
    this.path = emptyPath()
    this.currentPoint = undefined
    this.subpathStart = undefined
    this.pendingClip = undefined
  }

  private emitPaint(fill: boolean, stroke: boolean, evenOdd: boolean) {
    const state = this.state
    if (this.pendingClip) {
      this.context.ops.push({
        type: 'clip',
        path: this.pendingClip.path,
        evenOdd: this.pendingClip.evenOdd,
      })
      this.pendingClip = undefined
    }
    if (this.path.commands.length) {
      const transformScale = Math.sqrt(
        Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2]),
      )
      this.context.ops.push({
        type: 'path',
        path: this.path,
        fill: fill ? state.fill : null,
        fillAlpha: state.fillAlpha,
        fillRule: evenOdd ? 'evenodd' : 'nonzero',
        stroke: stroke ? state.stroke : null,
        strokeAlpha: state.strokeAlpha,
        lineWidth: state.lineWidth * transformScale,
        lineCap: state.lineCap,
        lineJoin: state.lineJoin,
        miterLimit: state.miterLimit,
        dash: state.dash.map(value => value * transformScale),
        dashOffset: state.dashOffset * transformScale,
      })
    }
    this.path = emptyPath()
    this.currentPoint = undefined
    this.subpathStart = undefined
  }

  private resourceDictionary(name: string): PdfDict | undefined {
    const resources = this.state.resources
    if (!resources) {
      return undefined
    }
    const value = this.context.doc.resolve(resources.get(name))
    return isPdfDict(value) ? value : undefined
  }

  private paintImageStream(stream: PdfStream) {
    const { doc, images, imageCache } = this.context
    let index = imageCache.get(stream)
    if (index === undefined) {
      const resource = createPdfImageSource(
        doc,
        stream,
        this.state.resources,
        this.context.maxPixels,
      )
      if (!resource) {
        imageCache.set(stream, -1)
        return
      }
      index = images.length
      images.push(resource)
      imageCache.set(stream, index)
    }
    if (index < 0) {
      return
    }
    const transform = matMul([1, 0, 0, -1, 0, 1], this.state.ctm)
    this.context.ops.push({
      type: 'image',
      image: index,
      transform,
      alpha: this.state.fillAlpha,
    })
  }

  private paintForm(stream: PdfStream, depth: number) {
    if (depth > 8) {
      return
    }
    const { doc } = this.context
    let data: Uint8Array
    try {
      data = doc.getStreamData(stream)
    } catch {
      return
    }
    const childState = cloneState(this.state)
    const formMatrix = matrixValue(doc, stream.dict.get('Matrix'))
    if (formMatrix) {
      childState.ctm = matMul(formMatrix, this.state.ctm)
    }
    const resourcesValue = doc.resolve(stream.dict.get('Resources'))
    if (isPdfDict(resourcesValue)) {
      childState.resources = resourcesValue
    }
    this.context.ops.push({ type: 'save' })
    const bbox = arrayNumbers(doc, stream.dict.get('BBox'))
    const clip = pageClipPath(childState.ctm, bbox)
    if (clip) {
      this.context.ops.push({ type: 'clip', path: clip, evenOdd: false })
    }
    const child = new PdfContentInterpreter(this.context, childState, this.collectText)
    child.execute(data, depth)
    this.context.ops.push({ type: 'restore' })
  }

  private textMetrics() {
    const tsm0 = matMul(this.textMatrix, this.state.ctm)
    const scaleX = Math.hypot(tsm0[0], tsm0[1])
    const scaleY = Math.hypot(tsm0[2], tsm0[3])
    return { tsm0, scaleX, scaleY }
  }

  private showText(bytes: Uint8Array, depth: number) {
    const font = this.state.font
    if (!font) {
      return
    }
    const state = this.state
    const { tsm0, scaleX, scaleY } = this.textMetrics()
    if (!(scaleX > 0) || !(scaleY > 0)) {
      return
    }
    const ux = tsm0[0] / scaleX
    const uy = tsm0[1] / scaleX
    const fontPx = Math.abs(state.fontSize) * scaleY
    const glyphs = font.decode(bytes)
    const spacing = state.charSpace !== 0 || state.wordSpace !== 0
    const standardRun =
      !font.isType3 && !spacing && state.renderMode !== 3 && state.renderMode !== 7
    let offsetUser = 0
    let runText = ''
    let runOffset = 0
    const flushRun = () => {
      if (runText) {
        this.emitStandardGlyph(runText, font, tsm0, runOffset, fontPx)
        runText = ''
      }
    }
    for (const glyph of glyphs) {
      const advance =
        (glyph.advance * state.fontSize + state.charSpace + (glyph.isSpace ? state.wordSpace : 0)) *
        state.hScale
      const advanceCss = advance * scaleX
      const baselineShift = offsetUser * scaleX
      const baseX = tsm0[4] + ux * baselineShift
      const baseY = tsm0[5] + uy * baselineShift
      const text = normalizeText(glyph.text)
      if (this.collectText && text) {
        this.context.budget.left -= text.length
        if (this.context.budget.left < 0) {
          throw new PreviewError(
            'PDF 文字量超出限制，最多支持 ' + countLabel(this.context.budget.max) + '个字符',
          )
        }
        this.context.rows.add(text, baseX, baseY, ux, uy, fontPx, Math.abs(advanceCss), font)
      }
      if (fontPx >= 0.05 && glyph.text) {
        if (font.isType3) {
          if (glyph.charProc) {
            const tsm = matMul(matTranslate(offsetUser, 0), tsm0)
            const glyphMatrix = matMul(
              font.fontMatrix,
              matMul(
                matScale(state.fontSize * state.hScale, state.fontSize),
                matMul(matTranslate(0, state.rise), tsm),
              ),
            )
            this.renderType3Glyph(glyph.charProc, glyphMatrix, depth + 1)
          }
        } else if (standardRun) {
          if (!runText) {
            runOffset = offsetUser
          }
          runText += text || glyph.text
        } else {
          const tsm = matMul(matTranslate(offsetUser, 0), tsm0)
          const matrix = matMul(
            matScale(state.hScale, -1),
            matMul(matTranslate(0, state.rise), tsm),
          )
          const strokeOnly = state.renderMode === 1 || state.renderMode === 5
          const hasStroke = strokeOnly || state.renderMode === 2 || state.renderMode === 6
          this.context.ops.push({
            type: 'glyph',
            text: text || glyph.text,
            matrix,
            fontSize: state.fontSize,
            family: font.family,
            weight: font.weight,
            italic: font.italic,
            color: strokeOnly ? state.stroke : state.fill,
            alpha: strokeOnly ? state.strokeAlpha : state.fillAlpha,
            mode: state.renderMode,
            ...(font.symbol ? { symbol: font.symbol } : {}),
            ...(hasStroke
              ? {
                  strokeColor: state.stroke,
                  strokeAlpha: state.strokeAlpha,
                  strokeWidth:
                    state.lineWidth *
                    Math.sqrt(Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2])),
                  lineCap: state.lineCap,
                  lineJoin: state.lineJoin,
                  miterLimit: state.miterLimit,
                }
              : {}),
          })
        }
      } else if (standardRun) {
        flushRun()
      }
      offsetUser += advance
    }
    if (standardRun) {
      flushRun()
    }
    this.textMatrix = matMul(matTranslate(offsetUser, 0), this.textMatrix)
  }

  private emitStandardGlyph(
    text: string,
    font: PdfFont,
    tsm0: PdfMatrix,
    offsetUser: number,
    fontPx: number,
  ) {
    if (fontPx < 0.05 || this.state.renderMode === 3 || this.state.renderMode === 7) {
      return
    }
    const tsm = matMul(matTranslate(offsetUser, 0), tsm0)
    const matrix = matMul(
      matScale(this.state.hScale, -1),
      matMul(matTranslate(0, this.state.rise), tsm),
    )
    const strokeOnly = this.state.renderMode === 1 || this.state.renderMode === 5
    const hasStroke = strokeOnly || this.state.renderMode === 2 || this.state.renderMode === 6
    const op: PdfGlyphOp = {
      type: 'glyph',
      text,
      matrix,
      fontSize: this.state.fontSize,
      family: font.family,
      weight: font.weight,
      italic: font.italic,
      color: strokeOnly ? this.state.stroke : this.state.fill,
      alpha: strokeOnly ? this.state.strokeAlpha : this.state.fillAlpha,
      mode: this.state.renderMode,
      ...(font.symbol ? { symbol: font.symbol } : {}),
      ...(hasStroke
        ? {
            strokeColor: this.state.stroke,
            strokeAlpha: this.state.strokeAlpha,
            strokeWidth:
              this.state.lineWidth *
              Math.sqrt(
                Math.abs(
                  this.state.ctm[0] * this.state.ctm[3] - this.state.ctm[1] * this.state.ctm[2],
                ),
              ),
            lineCap: this.state.lineCap,
            lineJoin: this.state.lineJoin,
            miterLimit: this.state.miterLimit,
          }
        : {}),
    }
    this.context.ops.push(op)
  }

  private renderType3Glyph(stream: PdfStream, glyphMatrix: PdfMatrix, depth: number) {
    if (depth > 8) {
      return
    }
    const { doc } = this.context
    let data: Uint8Array
    try {
      data = doc.getStreamData(stream)
    } catch {
      return
    }
    const childState = cloneState(this.state)
    childState.ctm = glyphMatrix
    this.context.ops.push({ type: 'save' })
    const child = new PdfContentInterpreter(this.context, childState, false)
    child.execute(data, depth)
    this.context.ops.push({ type: 'restore' })
  }
}

export function createContentState(resources: PdfDict | undefined, ctm: PdfMatrix): GraphicsState {
  return {
    ctm,
    fill: [0, 0, 0],
    stroke: [0, 0, 0],
    fillAlpha: 1,
    strokeAlpha: 1,
    lineWidth: 1,
    lineCap: 0,
    lineJoin: 0,
    miterLimit: 10,
    dash: [],
    dashOffset: 0,
    font: undefined,
    fontSize: 12,
    charSpace: 0,
    wordSpace: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    renderMode: 0,
    resources,
  }
}

export function interpretPageContent(
  doc: PdfFile,
  content: Uint8Array,
  resources: PdfDict | undefined,
  ctm: PdfMatrix,
  context: {
    ops: PdfOp[]
    images: PdfImageSource[]
    imageCache: Map<PdfStream, number>
    fontCache: PdfFontCache
    budget: { left: number; max: number }
    maxPixels: number
  },
): Row[] {
  const rows = new RowCollector()
  const fullContext: ContentContext = { ...context, doc, rows }
  const interpreter = new PdfContentInterpreter(
    fullContext,
    createContentState(resources, ctm),
    true,
  )
  interpreter.execute(content, 0)
  return rows.rows
}

void isPdfName
void matScale
void matTranslate
