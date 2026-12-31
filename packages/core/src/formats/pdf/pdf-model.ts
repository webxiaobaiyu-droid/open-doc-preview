import type { Row } from '../../model/model.js'

export type PdfRgb = [number, number, number]
export type PdfMatrix = [number, number, number, number, number, number]

export type PdfPathCommand =
  | ['M', number, number]
  | ['L', number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z']

export interface PdfPath {
  commands: PdfPathCommand[]
}

export type PdfFillRule = 'nonzero' | 'evenodd'

export interface PdfPathOp {
  type: 'path'
  path: PdfPath
  fill: PdfRgb | null
  fillAlpha: number
  fillRule: PdfFillRule
  stroke: PdfRgb | null
  strokeAlpha: number
  lineWidth: number
  lineCap: number
  lineJoin: number
  miterLimit: number
  dash: number[]
  dashOffset: number
}

export interface PdfClipOp {
  type: 'clip'
  path: PdfPath
  evenOdd: boolean
}

export interface PdfImageOp {
  type: 'image'
  image: number
  transform: PdfMatrix
  alpha: number
}

export interface PdfGlyphOp {
  type: 'glyph'
  text: string
  matrix: PdfMatrix
  fontSize: number
  family: string
  weight: number
  italic: boolean
  color: PdfRgb
  alpha: number
  mode: number
  symbol?: 'wingdings' | 'webdings'
  strokeColor?: PdfRgb
  strokeAlpha?: number
  strokeWidth?: number
  lineCap?: number
  lineJoin?: number
  miterLimit?: number
}

export interface PdfShadingStop {
  offset: number
  color: PdfRgb
}

export interface PdfShadingOp {
  type: 'shading'
  x0: number
  y0: number
  x1: number
  y1: number
  stops: PdfShadingStop[]
  extend: [boolean, boolean]
  alpha: number
}

export type PdfOp =
  | { type: 'save' }
  | { type: 'restore' }
  | PdfClipOp
  | PdfPathOp
  | PdfImageOp
  | PdfGlyphOp
  | PdfShadingOp

export type PdfImageResource =
  | { kind: 'rgba'; width: number; height: number; rgba: Uint8Array }
  | {
      kind: 'jpeg'
      width: number
      height: number
      bytes: Uint8Array
      alpha?: Uint8Array
      matte?: PdfRgb
    }
  | {
      kind: 'jpx'
      width: number
      height: number
      bytes: Uint8Array
      alpha?: Uint8Array
      matte?: PdfRgb
    }

export interface PdfImageSource {
  readonly width: number
  readonly height: number
  decode(): PdfImageResource | null
}

export interface PdfParsedPage {
  width: number
  height: number
  rows: Row[]
  ops: PdfOp[]
  images: number[]
}

export interface PdfBookmark {
  label: string
  level: number
  index: number
}

export interface PdfParsedDocument {
  pages: PdfParsedPage[]
  images: PdfImageSource[]
  bookmarks: PdfBookmark[]
}

export const identityMatrix: PdfMatrix = [1, 0, 0, 1, 0, 0]

// 行向量约定：点先经过 A 再经过 B，等价于 matMul(A, B)。
export function matMul(A: PdfMatrix, B: PdfMatrix): PdfMatrix {
  return [
    A[0] * B[0] + A[1] * B[2],
    A[0] * B[1] + A[1] * B[3],
    A[2] * B[0] + A[3] * B[2],
    A[2] * B[1] + A[3] * B[3],
    A[4] * B[0] + A[5] * B[2] + B[4],
    A[4] * B[1] + A[5] * B[3] + B[5],
  ]
}

export function matTranslate(x: number, y: number): PdfMatrix {
  return [1, 0, 0, 1, x, y]
}

export function matScale(x: number, y: number): PdfMatrix {
  return [x, 0, 0, y, 0, 0]
}

export function matApply(M: PdfMatrix, x: number, y: number): [number, number] {
  return [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]]
}

export function copyPath(path: PdfPath): PdfPath {
  return {
    commands: path.commands.map(command =>
      command[0] === 'Z' ? ['Z'] : ([...command] as PdfPathCommand),
    ),
  }
}
