import type { fallback } from './flow.js'
import type { Sheet } from './sheet.js'

export interface Space {
  x: number
  y: number
  sx: number
  sy: number
}

// JS 回退定义两套内核共用的函数签名。WASM 导出另带线性内存。
export type Engine = ReturnType<typeof fallback> & { memory?: WebAssembly.Memory }

export type Mark = (
  stage: 'read' | 'unzip' | 'parse' | 'preview' | 'layout' | 'decode' | 'paint',
  memory?: number,
) => void

// 排版坐标使用未缩放的 CSS 像素。设备像素比只在绘制时应用。
export interface Size {
  width: number
  height: number
}

export interface Box extends Size {
  x: number
  y: number
}

export interface Stroke {
  width: number
  color: string
  strokes?: [number, number, number]
}

export type Sides<T> = Record<'top' | 'bottom' | 'left' | 'right', T>

export type Borders = Partial<Sides<Stroke> & { insideH: Stroke; insideV: Stroke }>

export type Fill =
  string | { angle: number; scaled: boolean; stops: { position: number; color: string }[] }

export interface Shape extends Box {
  type: string
  fill?: Fill | null
  stroke?: string | null
  weight?: number
  reverse?: boolean
}

export interface PaintedCell extends Box {
  fill?: Fill
  borders: Borders
}

export interface Series {
  name: string
  color: string
  values: (number | null)[]
}

export interface Chart {
  title: string
  legend: boolean
  blanks?: string
  categoryTitle?: string
  valueTitle?: string
  categories: string[]
  series: Series[]
  ticks: number[]
  min: number
  max: number
}

export interface MetafileFont {
  size: number
  face: string
  bold?: boolean
  italic?: boolean
  symbol?: boolean
}

export interface Metafile extends Size {
  originX: number
  originY: number
  items: ({ x: number; y: number } & (
    | { x2: number; y2: number; font?: never }
    | { text: string; font: MetafileFont; align: number; color: string }
  ))[]
}

// 大图片可延迟解压。解码完成或关闭预览后，允许释放字节及位图。
export type Media = Uint8Array | { packed: Uint8Array; length: number }

export interface Picture {
  bytes?: Media
  display?: Size
  bitmap?: ImageBitmap
  chart?: Chart
  metafile?: Metafile
}

export interface Resources {
  images: Picture[]
  warnings: string[]
}

export interface Navigation {
  link?: string
  bookmarks?: string[]
}

interface Spacing {
  squeeze?: number
  reserve?: number
  gap?: number
  minimumGap?: number
}

export interface Glyph extends Navigation, Spacing {
  text: string
  font: string
  color: string
  x: number
  width: number
  fit?: number
  dy?: number
  leader?: string
  image?: never
}

export interface ImageItem extends Navigation, Spacing, Size {
  image: Picture
  x: number
  text?: never
}

export type Item = Glyph | ImageItem

export interface Line {
  items: Item[]
  height: number
  baseline: number
}

export interface Row extends Line {
  y: number
  clip?: Box
  region?: 'header' | 'footer'
  transform?: [number, number, number, number, number, number]
  shape?: Shape
  cells?: PaintedCell[]
}

export interface Page extends Size {
  rows: Row[]
  cells: PaintedCell[]
}

export type Highlights = Map<Row, (Box & { active: boolean })[]>

export interface Budget {
  glyphs: number
  pageHeight?: number
  paper?: Paper
}

export interface TextStyle {
  size?: number
  bold?: boolean
  italic?: boolean
  hidden?: boolean
  script?: number
  spacing?: number
  color?: string
  font?: string
  latinFont?: string
  highAnsi?: string
  picture?: number
}

export interface Anchor {
  from: string
  align?: string
  x: number
  above: number
  below: number
}

export interface Marker {
  align?: string | null
  suffix: string
  tab: number
}

export type ImageRun = Size & Navigation & { image: Picture; anchor?: Anchor }

// 页码域在排完正文后才有显示文字。文本和换行不需要图片尺寸。
type TextRun =
  | { text: string; field?: string; marker?: Marker }
  | { field: string; text?: never; marker?: never }

export type Run = TextStyle &
  Navigation &
  (
    | (TextRun & { break?: never; image?: never; anchor?: never })
    | {
        break: 'line' | 'page'
        text?: never
        field?: never
        marker?: never
        image?: never
        anchor?: never
      }
    | (ImageRun & { text?: never; field?: never; marker?: never; break?: never })
  )

export interface Rule {
  x: number
  y: number
  width: number
  stroke: Stroke
}

export interface ParagraphStyle {
  styleId?: string
  numId?: string
  ilvl?: number | string
  align?: string
  line?: number
  lineRule?: 'auto' | 'exact' | 'atLeast'
  before?: number
  after?: number
  left?: number
  right?: number
  indent?: number
  indentChars?: number
  keepNext?: boolean
  keepLines?: boolean
  pageBreakBefore?: boolean
  widowControl?: boolean
  inTable?: boolean
  rowEnd?: boolean
  docFormat?: boolean
  legacyFonts?: boolean
  markStyle?: TextStyle
  autoSpaceDE?: boolean
  autoSpaceDN?: boolean
  adjustRight?: boolean
  contextualSpacing?: boolean
  snap?: boolean
  pitch?: number
  gridUnit?: number
  rightTab?: { position: number; leader?: string }
  bottomBorder?: number
  rule?: Rule
}

export interface Paragraph extends ParagraphStyle {
  type: 'paragraph'
  runs: Run[]
}

export interface TableStyle {
  align?: string
  width?: number | string
  padding?: Partial<Sides<number>>
  borders?: Borders
}

export interface TableCell extends TableStyle {
  paragraphs: Paragraph[]
  colSpan?: number
  vMerge?: string
  fill?: string
}

export interface TableRow {
  header?: boolean
  minHeight: number
  exactHeight: boolean
  cells: TableCell[]
}

export interface Table extends TableStyle {
  type: 'table'
  grid: number[]
  rows: TableRow[]
  legacyRowHeight?: boolean
  offsetX?: number
  floating?: { y: number }
}

export type Block = Paragraph | Table

export type Paper = Size & Sides<number>

export interface Section {
  page?: Paper
  start?: number
  end?: number
  type?: string
  pitch?: number
  titlePage?: boolean
  evenOdd?: boolean
  startNumber?: number
  header?: number
  footer?: number
  refs?: Record<string, Paragraph[]>
}

export interface WordDocument extends Resources {
  blocks: Block[]
  page?: Paper
  sections: Section[]
}

export interface Presentation extends Resources {
  pages: Page[]
}

export interface Workbook extends Resources {
  sheets: Sheet[]
  active: number
}

export type ParsedDocument = WordDocument | Presentation | Workbook
