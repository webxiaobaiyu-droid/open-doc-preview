import { PreviewError } from '@open-doc-preview/core/errors'
import type { Mark, Page, Workbook, ParsedDocument } from '@open-doc-preview/core/model'
import type { PdfDocument } from '../renderers/pdf/pdf.js'
import type { ImageDocument } from '../renderers/image/image.js'
import type { ArticleDocument } from '../renderers/text/extra.js'
import type { PreviewResult } from '@open-doc-preview/sdk'
import type { Format } from '@open-doc-preview/core/file-limits'
import { MiB, defaults } from '@open-doc-preview/core/file-limits'
import { layoutBatches } from '../layout/layout.js'
import { pictureStore } from '../renderers/image/picture-store.js'

export type Pictures = ReturnType<typeof pictureStore>
export type Content =
  | { kind: 'sheets'; book: Workbook }
  | { kind: 'article'; article: ArticleDocument }
  | { kind: 'pages'; pages: Page[]; pdf?: PdfDocument; image?: boolean; word: boolean }

export interface Prepared {
  content: Content
  result: PreviewResult
  pictures?: Pictures | undefined
  destroy(): void
}

// 解析器已将不同格式归为三种视图。宿主回执和画面从同一次排版结果生成。
export async function prepare(
  doc: ParsedDocument | PdfDocument | ArticleDocument | ImageDocument,
  format: Format,
  signal: AbortSignal,
  first: (page: Page) => void,
  mark?: Mark,
  limits = defaults,
  sliceMs = 8,
  onProgress?: (fraction: number) => void,
): Promise<Prepared> {
  let pictures: Pictures | undefined
  function destroy() {
    pictures?.close()
    pictures = undefined
    if ('format' in doc) {
      doc.destroy()
    }
  }
  try {
    signal.throwIfAborted()
    mark?.('parse')
    const { warnings } = doc
    let content: Content
    let result: PreviewResult
    if ('sheets' in doc && (format === 'xls' || format === 'xlsx' || format === 'csv')) {
      content = { kind: 'sheets', book: doc }
      result = {
        format,
        engine: 'js',
        warnings,
        sheets: doc.sheets.map(sheet => sheet.name),
      }
    } else if ('format' in doc && format === doc.format) {
      if (!('pages' in doc)) {
        content = { kind: 'article', article: doc }
        result = { format: doc.format, engine: 'js', warnings }
      } else if (doc.format === 'pdf') {
        content = { kind: 'pages', pages: doc.pages, pdf: doc, word: false }
        result = { format: 'pdf', engine: 'js', warnings, pages: doc.pages.length }
      } else {
        content = { kind: 'pages', pages: doc.pages, word: false, image: true }
        result = { format: doc.format, engine: 'js', warnings, pages: 1 }
      }
    } else if (
      !('format' in doc) &&
      !('sheets' in doc) &&
      (format === 'doc' || format === 'docx' || format === 'ppt' || format === 'pptx')
    ) {
      const pages =
        'pages' in doc
          ? doc.pages
          : await layoutBatches(doc, {
              active: () => !signal.aborted,
              limits,
              sliceMs,
              onProgress,
              onFirst(page) {
                first(page)
                mark?.('preview')
              },
            })
      signal.throwIfAborted()
      if (!pages?.length) {
        throw new PreviewError('文档没有可预览的页面')
      }
      content = { kind: 'pages', pages, word: !('pages' in doc) }
      result = {
        format,
        engine: 'js',
        pages: pages.length,
        warnings,
      }
    } else {
      throw new PreviewError('文档内容与格式不符')
    }
    mark?.('layout')
    signal.throwIfAborted()
    if ('images' in doc && doc.images.length) {
      const pages = content.kind === 'pages' ? content.pages : []
      const lazy =
        pages.length > 1 &&
        (doc.images.length > 3 ||
          doc.images.some(image => image.bytes && image.bytes.length >= 8 * MiB))
      pictures = pictureStore(doc, lazy, limits.maxImagePixels)
      // 原生位图解码不能中断，关闭队列可让迟到的位图一返回就释放。
      const close = () => {
        pictures?.close()
        pictures = undefined
      }
      signal.addEventListener('abort', close, { once: true })
      try {
        await pictures.prepare(pages[0])
      } finally {
        signal.removeEventListener('abort', close)
      }
    }
    signal.throwIfAborted()
    mark?.('decode')
    return { content, result, pictures, destroy }
  } catch (error) {
    destroy()
    throw error
  }
}
