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
  strokes?: [number, number, number] | undefined
}

export type Sides<T> = Record<'top' | 'bottom' | 'left' | 'right', T>

export type Borders = Partial<
  Sides<Stroke | undefined> & { insideH: Stroke | undefined; insideV: Stroke | undefined }
>

export type Fill =
  string | { angle: number; scaled: boolean; stops: { position: number; color: string }[] }

export interface Shape extends Box {
  type: string
  fill?: Fill | null | undefined
  stroke?: string | null | undefined
  weight?: number | undefined
  reverse?: boolean | undefined
}

export interface PaintedCell extends Box {
  fill?: Fill | undefined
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
  blanks?: string | undefined
  categoryTitle?: string | undefined
  valueTitle?: string | undefined
  categories: string[]
  series: Series[]
  ticks: number[]
  min: number
  max: number
}

export interface MetafileFont {
  size: number
  face: string
  bold?: boolean | undefined
  italic?: boolean | undefined
  symbol?: boolean | undefined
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
  bytes?: Media | undefined
  display?: Size | undefined
  bitmap?: ImageBitmap | undefined
  chart?: Chart | undefined
  metafile?: Metafile | undefined
}

export interface Resources {
  images: Picture[]
  warnings: string[]
}

export interface Navigation {
  link?: string | undefined
  bookmarks?: string[] | undefined
}

interface Spacing {
  squeeze?: number | undefined
  reserve?: number | undefined
  gap?: number | undefined
  minimumGap?: number | undefined
}

export interface Glyph extends Navigation, Spacing {
  text: string
  font: string
  color: string
  x: number
  width: number
  fit?: number | undefined
  dy?: number | undefined
  leader?: string | undefined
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
  clip?: Box | undefined
  region?: 'header' | 'footer' | undefined
  transform?: [number, number, number, number, number, number] | undefined
  shape?: Shape | undefined
  cells?: PaintedCell[] | undefined
}

export interface Page extends Size {
  rows: Row[]
  cells: PaintedCell[]
}

export type Highlights = Map<Row, (Box & { active: boolean })[]>

export interface Budget {
  glyphs: number
  pageHeight?: number | undefined
  paper?: Paper | undefined
}

export interface TextStyle {
  size?: number | undefined
  bold?: boolean | undefined
  italic?: boolean | undefined
  hidden?: boolean | undefined
  script?: number | undefined
  spacing?: number | undefined
  color?: string | undefined
  font?: string | undefined
  latinFont?: string | undefined
  highAnsi?: string | undefined
  picture?: number | undefined
}

export interface Anchor {
  from: string
  align?: string | undefined
  x: number
  above: number
  below: number
}

export interface Marker {
  align?: string | null | undefined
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
  styleId?: string | undefined
  numId?: string | undefined
  ilvl?: number | string | undefined
  align?: string | undefined
  line?: number | undefined
  lineRule?: 'auto' | 'exact' | 'atLeast' | undefined
  before?: number | undefined
  after?: number | undefined
  left?: number | undefined
  right?: number | undefined
  indent?: number | undefined
  indentChars?: number | undefined
  keepNext?: boolean | undefined
  keepLines?: boolean | undefined
  pageBreakBefore?: boolean | undefined
  widowControl?: boolean | undefined
  inTable?: boolean | undefined
  rowEnd?: boolean | undefined
  docFormat?: boolean | undefined
  legacyFonts?: boolean | undefined
  markStyle?: TextStyle | undefined
  autoSpaceDE?: boolean | undefined
  autoSpaceDN?: boolean | undefined
  adjustRight?: boolean | undefined
  contextualSpacing?: boolean | undefined
  snap?: boolean | undefined
  pitch?: number | undefined
  gridUnit?: number | undefined
  rightTab?: { position: number; leader?: string | undefined } | undefined
  bottomBorder?: number | undefined
  rule?: Rule | undefined
}

export interface Paragraph extends ParagraphStyle {
  type: 'paragraph'
  runs: Run[]
}

export interface TableStyle {
  align?: string | undefined
  width?: number | string | undefined
  padding?: Partial<Sides<number>> | undefined
  borders?: Borders | undefined
}

export interface TableCell extends TableStyle {
  paragraphs: Paragraph[]
  colSpan?: number | undefined
  vMerge?: string | undefined
  fill?: string | undefined
}

export interface TableRow {
  header?: boolean | undefined
  minHeight: number
  exactHeight: boolean
  cells: TableCell[]
}

export interface Table extends TableStyle {
  type: 'table'
  grid: number[]
  rows: TableRow[]
  legacyRowHeight?: boolean | undefined
  offsetX?: number | undefined
  floating?: { y: number } | undefined
}

export type Block = Paragraph | Table

export type Paper = Size & Sides<number>

export interface Section {
  page?: Paper | undefined
  start?: number | undefined
  end?: number | undefined
  type?: string | undefined
  pitch?: number | undefined
  titlePage?: boolean | undefined
  evenOdd?: boolean | undefined
  startNumber?: number | undefined
  header?: number | undefined
  footer?: number | undefined
  refs?: Record<string, Paragraph[]> | undefined
}

export interface WordDocument extends Resources {
  blocks: Block[]
  page?: Paper | undefined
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
