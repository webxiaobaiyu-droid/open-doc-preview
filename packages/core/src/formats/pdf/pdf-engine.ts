import { PreviewError, abortReason } from '../../shared/errors.js'
import { PdfFile, PdfInvalidError, PdfPasswordError } from './pdf-document.js'
import { interpretPageContent } from './pdf-content.js'
import { readPdfBookmarks } from './pdf-bookmarks.js'
import {
  PdfStream,
  PdfSyntaxError,
  isPdfArray,
  isPdfDict,
  pdfName,
  pdfNumber,
  type PdfDict,
  type PdfValue,
} from './pdf-syntax.js'
import {
  matMul,
  type PdfBookmark,
  type PdfMatrix,
  type PdfOp,
  type PdfParsedDocument,
  type PdfParsedPage,
  type PdfImageSource,
} from './pdf-model.js'
import type { PdfFontCache } from './pdf-fonts.js'

export type {
  PdfBookmark,
  PdfImageResource,
  PdfImageSource,
  PdfMatrix,
  PdfOp,
  PdfParsedDocument,
  PdfParsedPage,
  PdfPath,
  PdfRgb,
} from './pdf-model.js'

export interface PdfParseLimits {
  maxPages: number
  maxCharacters: number
  maxImagePixels: number
}

export interface PdfParser {
  readonly pageCount: number
  readonly parsedCount: number
  readonly pages: PdfParsedPage[]
  readonly images: PdfImageSource[]
  parseNextPage(signal?: AbortSignal): PdfParsedPage | undefined
  finish(signal?: AbortSignal): PdfParsedDocument
}

interface InheritedPage {
  resources: PdfDict | undefined
  mediaBox: number[] | undefined
  cropBox: number[] | undefined
  rotate: number
}

interface PageNode {
  dict: PdfDict
  inherited: InheritedPage
}

interface PageSetup {
  dict: PdfDict
  resources: PdfDict | undefined
  width: number
  height: number
  ctm: PdfMatrix
  error: PreviewError | undefined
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

function normalizeBox(values: number[]): number[] | undefined {
  if (values.length < 4) {
    return undefined
  }
  const x0 = Math.min(values[0]!, values[2]!)
  const y0 = Math.min(values[1]!, values[3]!)
  const x1 = Math.max(values[0]!, values[2]!)
  const y1 = Math.max(values[1]!, values[3]!)
  if (!(x1 > x0 && y1 > y0)) {
    return undefined
  }
  return [x0, y0, x1, y1]
}

function rotateMatrix(degrees: number, width: number, height: number): PdfMatrix {
  switch (degrees) {
    case 90:
      return [0, 1, -1, 0, height, 0]
    case 180:
      return [-1, 0, 0, -1, width, height]
    case 270:
      return [0, -1, 1, 0, 0, width]
    default:
      return [1, 0, 0, 1, 0, 0]
  }
}

function contentBytes(doc: PdfFile, value: PdfValue | undefined): Uint8Array {
  const resolved = doc.resolve(value)
  const streams: PdfStream[] = []
  if (resolved instanceof PdfStream) {
    streams.push(resolved)
  } else if (isPdfArray(resolved)) {
    for (const item of resolved) {
      const stream = doc.resolve(item)
      if (stream instanceof PdfStream) {
        streams.push(stream)
      }
    }
  }
  if (!streams.length) {
    return new Uint8Array()
  }
  if (streams.length === 1) {
    return doc.getStreamData(streams[0]!)
  }
  const parts: Uint8Array[] = []
  let length = 0
  for (const stream of streams) {
    const data = doc.getStreamData(stream)
    parts.push(data)
    length += data.length + 1
  }
  const out = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
    out[offset++] = 10
  }
  return out
}

function pageSetup(node: PageNode): PageSetup {
  const inherited = node.inherited
  const media = inherited.mediaBox ?? [0, 0, 612, 792]
  let crop = inherited.cropBox
  if (crop) {
    const clipped = normalizeBox([
      Math.max(media[0]!, crop[0]!),
      Math.max(media[1]!, crop[1]!),
      Math.min(media[2]!, crop[2]!),
      Math.min(media[3]!, crop[3]!),
    ])
    crop = clipped ?? media
  } else {
    crop = media
  }
  const scale = 96 / 72
  const widthPdf = (crop[2]! - crop[0]!) * scale
  const heightPdf = (crop[3]! - crop[1]!) * scale
  let rotate = (((Math.round(inherited.rotate / 90) * 90) % 360) + 360) % 360
  if (rotate !== 90 && rotate !== 180 && rotate !== 270) {
    rotate = 0
  }
  const width = rotate === 90 || rotate === 270 ? heightPdf : widthPdf
  const height = rotate === 90 || rotate === 270 ? widthPdf : heightPdf
  const base: PdfMatrix = [scale, 0, 0, -scale, -crop[0]! * scale, crop[3]! * scale]
  const ctm = matMul(base, rotateMatrix(rotate, widthPdf, heightPdf))
  return {
    dict: node.dict,
    resources: inherited.resources,
    width,
    height,
    ctm,
    error:
      width > 0 && height > 0 && width <= 32768 && height <= 32768
        ? undefined
        : new PreviewError('PDF 页面尺寸无效或过大'),
  }
}

function rethrowPdfError(error: unknown, signal?: AbortSignal): never {
  if (signal?.aborted) {
    throw abortReason(signal)
  }
  if (error instanceof PreviewError) {
    throw error
  }
  if (error instanceof PdfPasswordError) {
    throw new PreviewError('PDF 需要密码，暂不支持打开加密文件', {
      code: 'PASSWORD_REQUIRED',
    })
  }
  if (error instanceof PdfInvalidError || error instanceof PdfSyntaxError) {
    throw new PreviewError('无法读取 PDF，请检查文件是否损坏', { cause: error })
  }
  throw new PreviewError('无法读取 PDF，请检查文件是否损坏', { cause: error })
}

function guardPdf<T>(signal: AbortSignal | undefined, run: () => T): T {
  try {
    signal?.throwIfAborted()
    return run()
  } catch (error) {
    return rethrowPdfError(error, signal)
  }
}

export function openPdfParser(
  bytes: Uint8Array,
  limits: PdfParseLimits,
  signal?: AbortSignal,
): PdfParser {
  return guardPdf(signal, () => {
    const doc = PdfFile.open(bytes)
    const root = doc.resolve(doc.getTrailer().get('Root'))
    const catalog = isPdfDict(root) ? root : undefined
    const pagesRoot = catalog?.get('Pages')
    if (!pagesRoot) {
      throw new PdfInvalidError('PDF 缺少页面树')
    }
    const nodes: PageNode[] = []
    const seen = new Set<PdfDict>()
    const pageLimitError = () =>
      new PreviewError('PDF 页数无效，最多支持 ' + limits.maxPages + ' 页')
    const walk = (value: PdfValue | undefined, inherited: InheritedPage, depth: number) => {
      if (depth > 64 || nodes.length > limits.maxPages) {
        throw pageLimitError()
      }
      const dict = doc.resolve(value)
      if (!isPdfDict(dict)) {
        return
      }
      if (seen.has(dict)) {
        return
      }
      seen.add(dict)
      const next: InheritedPage = {
        resources: inherited.resources,
        mediaBox: inherited.mediaBox,
        cropBox: inherited.cropBox,
        rotate: inherited.rotate,
      }
      if (dict.has('Resources')) {
        const resources = doc.resolve(dict.get('Resources'))
        if (isPdfDict(resources)) {
          next.resources = resources
        }
      }
      if (dict.has('MediaBox')) {
        const box = normalizeBox(numbers(doc, dict.get('MediaBox')))
        if (box) {
          next.mediaBox = box
        }
      }
      if (dict.has('CropBox')) {
        const box = normalizeBox(numbers(doc, dict.get('CropBox')))
        if (box) {
          next.cropBox = box
        }
      }
      if (dict.has('Rotate')) {
        const rotate = pdfNumber(doc.resolve(dict.get('Rotate')))
        if (rotate !== undefined) {
          next.rotate = rotate
        }
      }
      const type = pdfName(doc.resolve(dict.get('Type')))
      if (type === 'Pages' || (type !== 'Page' && dict.has('Kids'))) {
        const kids = doc.resolve(dict.get('Kids'))
        if (isPdfArray(kids)) {
          for (const kid of kids) {
            walk(kid, next, depth + 1)
            if (nodes.length > limits.maxPages) {
              throw pageLimitError()
            }
          }
        }
        return
      }
      nodes.push({ dict, inherited: next })
    }
    walk(pagesRoot, { resources: undefined, mediaBox: undefined, cropBox: undefined, rotate: 0 }, 0)
    if (nodes.length < 1 || nodes.length > limits.maxPages) {
      throw pageLimitError()
    }
    const setups = nodes.map(pageSetup)
    const images: PdfImageSource[] = []
    const imageCache = new Map<PdfStream, number>()
    const fontCache: PdfFontCache = new Map()
    const budget = { left: limits.maxCharacters, max: limits.maxCharacters }
    const pages: PdfParsedPage[] = []
    let bookmarks: PdfBookmark[] | undefined
    let next = 0

    function parseNext(signal?: AbortSignal): PdfParsedPage | undefined {
      if (next >= setups.length) {
        return undefined
      }
      signal?.throwIfAborted()
      const setup = setups[next]!
      if (setup.error) {
        throw setup.error
      }
      const ops: PdfOp[] = []
      const content = contentBytes(doc, setup.dict.get('Contents'))
      const rows = interpretPageContent(doc, content, setup.resources, setup.ctm, {
        ops,
        images,
        imageCache,
        fontCache,
        budget,
        maxPixels: limits.maxImagePixels,
      })
      const pageImages: number[] = []
      for (const op of ops) {
        if (op.type === 'image' && !pageImages.includes(op.image)) {
          pageImages.push(op.image)
        }
      }
      const page: PdfParsedPage = {
        width: setup.width,
        height: setup.height,
        rows,
        ops,
        images: pageImages,
      }
      pages.push(page)
      next++
      return page
    }

    return {
      get pageCount() {
        return setups.length
      },
      get parsedCount() {
        return next
      },
      pages,
      images,
      parseNextPage(signal?: AbortSignal) {
        return guardPdf(signal, () => parseNext(signal))
      },
      finish(signal?: AbortSignal) {
        return guardPdf(signal, () => {
          while (next < setups.length) {
            parseNext(signal)
          }
          // 在首屏与正文解析之后读取可选目录，同一解析器只遍历一次。
          bookmarks ??= readPdfBookmarks(doc, catalog, nodes)
          return { pages, images, bookmarks }
        })
      },
    }
  })
}

export function parsePdfDocument(
  bytes: Uint8Array,
  limits: PdfParseLimits,
  signal?: AbortSignal,
): PdfParsedDocument {
  return openPdfParser(bytes, limits, signal).finish(signal)
}
