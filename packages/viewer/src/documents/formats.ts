import { PreviewError, failure, abortReason } from '@open-doc-preview/core/errors'
import type { Mark, WordDocument, Workbook, Presentation } from '@open-doc-preview/core/model'
import type { FirstPage } from './loading.js'
import type { WireSource } from '@open-doc-preview/sdk/protocol'
import type { OpenOptions } from '@open-doc-preview/sdk'
import type { Format } from '@open-doc-preview/core/file-limits'
import type { PdfDocument } from '../renderers/pdf/pdf.js'
import type { ImageDocument, ImageFormat } from '../renderers/image/image.js'
import type { ArticleDocument } from '../renderers/text/extra.js'
import { publicFileOrigins } from '../config/hosts.js'
import { aliases, checkFileSize, defaults, type Limits } from '@open-doc-preview/core/file-limits'

type Documents = {
  doc: WordDocument
  docx: WordDocument
  xls: Workbook
  xlsx: Workbook
  ppt: Presentation
  pptx: Presentation
  pdf: PdfDocument
  md: ArticleDocument
  txt: ArticleDocument
  json: ArticleDocument
  csv: Workbook
} & Record<ImageFormat, ImageDocument>

export type ByteProgress = (loaded: number, total?: number) => void

export interface ReaderHooks {
  onPage?: ((count: number, total: number) => void) | undefined
  layoutSliceMs?: number | undefined
  first?: FirstPage | undefined
}

type Reader<F extends Format> = (
  bytes: Uint8Array,
  mark: Mark | undefined,
  signal: AbortSignal,
  ownsBytes?: boolean,
  hooks?: ReaderHooks,
) => Documents[F] | Promise<Documents[F]>

function imageReader<F extends ImageFormat>(format: F) {
  return async (limits: Limits): Promise<Reader<F>> => {
    const { parseImage } = await import('../renderers/image/image.js')
    return (bytes, _mark, signal) => parseImage(bytes, format, signal, limits)
  }
}

// 扩展名选择读取器。ZIP 内的主部件、复合文档根流和各格式的记录由读取器继续核对。
const readers: { [F in Format]: (limits: Limits) => Promise<Reader<F>> } = {
  docx: async limits => {
    const { parseDocx } = await import('@open-doc-preview/core/docx')
    return (bytes, mark) => parseDocx(bytes, mark, limits)
  },
  doc: async limits => {
    const { parseDoc } = await import('@open-doc-preview/core/doc')
    return bytes => parseDoc(bytes, limits)
  },
  xlsx: async limits => {
    const { parseXlsx } = await import('@open-doc-preview/core/xlsx')
    return bytes => parseXlsx(bytes, limits)
  },
  xls: async limits => {
    const { parseXls } = await import('@open-doc-preview/core/xls')
    return bytes => parseXls(bytes, limits)
  },
  pptx: async limits => {
    const { parsePptx } = await import('../renderers/powerpoint/pptx.js')
    return bytes => parsePptx(bytes, limits)
  },
  ppt: async limits => {
    const { parsePpt } = await import('../renderers/powerpoint/ppt.js')
    return bytes => parsePpt(bytes, limits)
  },
  pdf: async limits => {
    const { parsePdf } = await import('../renderers/pdf/pdf.js')
    return (bytes, mark, signal, _ownsBytes, hooks) =>
      parsePdf(bytes, signal, limits, {
        mark,
        onPage: hooks?.onPage,
        first: hooks?.first,
        sliceMs: hooks?.layoutSliceMs,
      })
  },
  txt: async limits => {
    const { parseText } = await import('../renderers/text/plain-text.js')
    return bytes => parseText(bytes, limits)
  },
  json: async limits => {
    const { readJson } = await import('../renderers/text/json-view.js')
    return bytes => readJson(bytes, limits)
  },
  csv: async limits => {
    const { parseCsv } = await import('@open-doc-preview/core/csv')
    return (bytes, _mark, signal) => parseCsv(bytes, signal, limits)
  },
  png: imageReader('png'),
  jpg: imageReader('jpg'),
  gif: imageReader('gif'),
  webp: imageReader('webp'),
  bmp: imageReader('bmp'),
  md: async limits => {
    const { parseMarkdown } = await import('../renderers/markdown/markdown.js')
    return (bytes, _mark, signal) => parseMarkdown(bytes, signal, limits)
  },
}

function isFormat(value: string | undefined): value is Format {
  return !!value && Object.hasOwn(readers, value)
}

export function formatOf(name: string, size: number, limits = defaults) {
  const suffix = /[.]([a-z]+)$/i.exec(name)?.[1]?.toLowerCase()
  const extension = aliases.get(suffix ?? '') ?? suffix
  if (!isFormat(extension)) {
    throw failure(
      'UNSUPPORTED_FORMAT',
      '当前支持 Office、PDF、Markdown、TXT、JSON、CSV 和 PNG、JPEG、GIF、WebP、BMP 图片',
    )
  }
  checkFileSize(extension, size, limits)
  return { extension, load: () => readers[extension](limits) }
}

export function sourceName(
  source: WireSource,
  options: OpenOptions,
  publicOnly: boolean,
  allowedOrigins = publicFileOrigins,
) {
  if (typeof source === 'string') {
    let url
    try {
      url = new URL(source, location.href)
    } catch {
      throw failure('INVALID_URL', '文档地址无效')
    }
    if (
      !source.trim() ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      (publicOnly && !allowedOrigins.includes(url.origin))
    ) {
      throw failure('INVALID_URL', '文档地址无效或来源未获允许')
    }
    try {
      return options.fileName || decodeURIComponent(url.pathname.split('/').pop() ?? '')
    } catch {
      throw failure('INVALID_URL', '文件名编码无效')
    }
  }
  return (
    options.fileName || ('name' in source && typeof source.name === 'string' ? source.name : '')
  )
}

async function readResponse(
  response: Response,
  extension: Format,
  limits: Limits,
  report?: ByteProgress,
) {
  // 响应可能没有长度头，也可能经浏览器自动解压。实际字节数始终按格式复查。
  const length = Number(response.headers.get('content-length'))
  checkFileSize(extension, length, limits)
  if (!response.body) {
    throw failure('EMPTY_RESPONSE', '远程文档为空')
  }
  const reader = response.body.getReader()
  // 长度已知时直接写入目标缓冲，避免下载结束时再复制整份大文件。
  const target =
    Number.isSafeInteger(length) && length > 0 && !response.headers.has('content-encoding')
      ? new Uint8Array(length)
      : undefined
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      total += value.byteLength
      checkFileSize(extension, total, limits)
      report?.(total, target && total <= target.length ? target.length : undefined)
      if (target && total <= target.length) {
        target.set(value, total - value.length)
      } else {
        if (target && !chunks.length) {
          chunks.push(target.subarray(0, total - value.length))
        }
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }
  if (!total) {
    throw failure('EMPTY_RESPONSE', '远程文档为空')
  }
  if (target && !chunks.length) {
    return total === target.length ? target.buffer : target.buffer.slice(0, total)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes.buffer
}

async function download(
  url: string,
  extension: Format,
  signal: AbortSignal,
  options: OpenOptions,
  limits: Limits,
  report?: ByteProgress,
) {
  try {
    const response = await fetch(url, {
      signal,
      ...(options.headers ? { headers: options.headers } : {}),
      credentials: options.credentials ?? 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) {
      const denied = [401, 403].includes(response.status)
      throw failure(
        denied ? 'AUTH_FAILED' : 'HTTP_ERROR',
        '远程文件请求失败（' + response.status + '）',
      )
    }
    return await readResponse(response, extension, limits, report)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof PreviewError) {
      throw error
    }
    throw failure('NETWORK_ERROR', '无法下载文档，请检查网络和跨域设置')
  }
}

export async function readSource(
  file: WireSource | null,
  path: string,
  signal: AbortSignal,
  options: OpenOptions,
  extension: Format,
  limits = defaults,
  report?: ByteProgress,
) {
  if (typeof file === 'string') {
    return download(file, extension, signal, options, limits, report)
  }
  if (file instanceof ArrayBuffer) {
    return file
  }
  if (ArrayBuffer.isView(file)) {
    return new Uint8Array(file.buffer, file.byteOffset, file.byteLength)
  }
  if (!file) {
    const response = await fetch(path, { signal })
    if (!response.ok) {
      throw new PreviewError('无法加载示例文档')
    }
    return readResponse(response, extension, limits, report)
  }
  // 读取大文件时切换或取消，立刻停止读取，避免上一份 File 继续占用整块缓冲区。
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    signal.addEventListener('abort', abort, { once: true })
    reader.onloadend = () => signal.removeEventListener('abort', abort)
    reader.onabort = () => reject(abortReason(signal))
    const failed = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.onprogress = event => report?.(event.loaded, file.size)
    reader.onerror = failed
    reader.onload = () => (reader.result instanceof ArrayBuffer ? resolve(reader.result) : failed())
    reader.readAsArrayBuffer(file)
  })
}
