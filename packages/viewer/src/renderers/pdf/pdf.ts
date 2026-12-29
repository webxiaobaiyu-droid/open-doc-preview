import { PreviewError, abortReason } from '@open-doc-preview/core/errors'
import type { Highlights, Page, Row } from '@open-doc-preview/core/model'
import type { PageViewport, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { AnnotationMode, getDocument, GlobalWorkerOptions, PasswordException } from 'pdfjs-dist'
import { checkFileSize, defaults, countLabel } from '@open-doc-preview/core/file-limits'

const cssScale = 96 / 72
const asset = (path: string) => new URL('./pdf-assets/' + path + '/', import.meta.url).href
GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href

type TextContent = Awaited<ReturnType<PDFPageProxy['getTextContent']>>
type TextItem = Extract<TextContent['items'][number], { str: string }>

// PDF 文字原点在基线上。先把页旋转、裁剪和文字矩阵合并，再在行内坐标中计算命中范围。
function textRow(
  item: TextItem,
  style: TextContent['styles'][string] | undefined,
  view: PageViewport,
  ctx: CanvasRenderingContext2D,
): Row {
  const matrix = new DOMMatrix(view.transform).multiply(new DOMMatrix(item.transform))
  const vertical = style?.vertical || item.dir === 'ttb'
  const angle = Math.atan2(matrix.b, matrix.a) + (vertical ? Math.PI / 2 : 0)
  const sin = Math.sin(angle)
  const cos = Math.cos(angle)
  const height = Math.hypot(matrix.c, matrix.d)
  const width = (vertical ? item.height : item.width) * view.scale * view.userUnit
  const ascent = (style?.ascent || 0.8) * height
  // PDF.js 给出的是整段宽度。按字形的相对宽度分配行内坐标，避免命中一个字就高亮整行。
  const font = '32px ' + (style?.fontFamily || 'sans-serif')
  ctx.font = font
  // 部分打印程序把“文”等汉字映射成康熙部首。只归一化部首，保留全角标点和数字。
  const normalized = item.str.replace(/[⺀-⿕]/gu, char => char.normalize('NFKC'))
  const items = Array.from(normalized, text => ({
    text,
    font,
    color: '#000',
    x: 0,
    width: vertical ? 1 : ctx.measureText(text).width,
  }))
  const total = items.reduce((sum, part) => sum + part.width, 0)
  let x = 0
  for (const part of items) {
    part.width = total ? (part.width * width) / total : width / items.length
    part.x = item.dir === 'rtl' ? width - x - part.width : x
    x += part.width
  }
  return {
    items,
    y: -ascent,
    height,
    baseline: 0,
    transform: [cos, sin, -sin, cos, matrix.e, matrix.f],
  }
}

function isTextChunk(value: unknown): value is Pick<TextContent, 'items' | 'styles'> {
  return (
    !!value &&
    typeof value === 'object' &&
    'items' in value &&
    Array.isArray(value.items) &&
    'styles' in value &&
    !!value.styles &&
    typeof value.styles === 'object'
  )
}

async function readText(
  source: PDFPageProxy,
  view: PageViewport,
  ctx: CanvasRenderingContext2D,
  budget: { left: number; max: number },
  signal: AbortSignal,
): Promise<Row[]> {
  const rows: Row[] = []
  const styles = new Map<string, TextContent['styles'][string]>()
  // PDF.js 的 streamTextContent 声明没有标注分块类型。只消费与 getTextContent 共用的字段。
  const stream: ReadableStream<unknown> = source.streamTextContent()
  const reader = stream.getReader()
  try {
    while (true) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) {
        return rows
      }
      if (!isTextChunk(value)) {
        throw new PreviewError('PDF 文本数据无效')
      }
      for (const [name, style] of Object.entries(value.styles)) {
        styles.set(name, style)
      }
      for (const item of value.items) {
        if (!('str' in item) || !item.str) {
          continue
        }
        budget.left -= item.str.length
        if (budget.left < 0) {
          throw new PreviewError(
            'PDF 文字量超出限制，最多支持 ' + countLabel(budget.max) + '个字符',
          )
        }
        rows.push(textRow(item, styles.get(item.fontName), view, ctx))
      }
    }
  } finally {
    reader.releaseLock()
  }
}

function highlight(canvas: HTMLCanvasElement, page: Page, highlights: Highlights) {
  const ctx = canvas.getContext('2d')!
  ctx.save()
  ctx.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0)
  ctx.globalCompositeOperation = 'multiply'
  for (const [row, boxes] of highlights) {
    ctx.save()
    if (row.transform) {
      ctx.transform(...row.transform)
    }
    for (const box of boxes) {
      ctx.fillStyle = box.active ? '#ffbd52' : '#ffeb98'
      ctx.fillRect(box.x, box.y, box.width, box.height)
    }
    ctx.restore()
  }
  ctx.restore()
}

export interface PdfDocument {
  format: 'pdf'
  pages: Page[]
  warnings: string[]
  render(
    canvas: HTMLCanvasElement,
    index: number,
    scale: number,
    highlights?: Highlights,
    thumbnail?: boolean,
  ): void
  hide(canvas: HTMLCanvasElement): void
  destroy(): void
}

// 正文按可见画布分别渲染。缩略图显式指定低分辨率，当前页切换不会改变相邻页的清晰度。
function resolution(page: Page, scale: number, thumbnail: boolean) {
  const { width, height } = page
  const limit = thumbnail ? 21_000 : 12_750_000
  const ratio = Math.min(
    scale * Math.min(window.devicePixelRatio, 2),
    Math.sqrt(limit / (width * height)),
    8192 / Math.max(width, height),
  )
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  }
}

function paintError(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  ctx.reset()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#913528'
  ctx.textAlign = 'center'
  ctx.font = Math.min(24, canvas.width / 12) + 'px sans-serif'
  ctx.fillText('无法绘制此页', canvas.width / 2, canvas.height / 2)
}

function renderer(sources: PDFPageProxy[], pages: Page[]) {
  const tasks = new Map<HTMLCanvasElement, RenderTask>()
  const canvases = new Set<HTMLCanvasElement>()
  const cover = document.createElement('canvas')
  let closed = false

  function release(canvas: HTMLCanvasElement) {
    const task = tasks.get(canvas)
    tasks.delete(canvas)
    task?.cancel()
    canvases.delete(canvas)
    canvas.width = canvas.height = 0
  }

  async function draw(
    canvas: HTMLCanvasElement,
    index: number,
    size: ReturnType<typeof resolution>,
    marks?: Highlights,
  ) {
    const source = sources[index]
    const page = pages[index]
    if (!source || !page) {
      throw new PreviewError('PDF 页码超出范围')
    }
    canvases.add(canvas)
    canvas.width = size.width
    canvas.height = size.height
    const viewport = source.getViewport({ scale: cssScale })
    const task = source.render({
      canvas,
      viewport,
      transform: [size.width / viewport.width, 0, 0, size.height / viewport.height, 0, 0],
      annotationMode: AnnotationMode.DISABLE,
    })
    tasks.set(canvas, task)
    try {
      await task.promise
      if (tasks.get(canvas) === task && marks) {
        highlight(canvas, page, marks)
      }
    } catch (error) {
      // 离屏回收、缩放或新查找已撤销旧任务，迟到的结果不能覆盖新画面。
      if (tasks.get(canvas) === task) {
        if (canvas === cover) {
          throw error
        }
        paintError(canvas)
      }
    } finally {
      if (tasks.get(canvas) === task) {
        tasks.delete(canvas)
      }
      source.cleanup()
    }
  }

  return {
    async prepare(first: Page) {
      await draw(cover, 0, resolution(first, 1, false))
    },
    render(
      this: void,
      canvas: HTMLCanvasElement,
      index: number,
      scale: number,
      marks?: Highlights,
      thumbnail = false,
    ) {
      const page = pages[index]
      if (closed || !page) {
        return
      }
      const size = resolution(page, scale, thumbnail)
      release(canvas)
      canvas.style.width = page.width * scale + 'px'
      canvas.style.height = page.height * scale + 'px'
      if (!thumbnail && index === 0 && cover.width) {
        if (cover.width === size.width && cover.height === size.height) {
          canvases.add(canvas)
          canvas.width = cover.width
          canvas.height = cover.height
          canvas.getContext('2d')!.drawImage(cover, 0, 0)
          release(cover)
          if (marks) {
            highlight(canvas, page, marks)
          }
          return
        }
        release(cover)
      }
      void draw(canvas, index, size, marks).catch(() => {
        if (!closed && canvases.has(canvas) && !tasks.has(canvas)) {
          paintError(canvas)
        }
      })
    },
    hide: release,
    destroy() {
      closed = true
      for (const canvas of canvases) {
        release(canvas)
      }
    },
  }
}

export async function parsePdf(
  bytes: Uint8Array,
  signal: AbortSignal,
  ownsBytes = false,
  limits = defaults,
): Promise<PdfDocument> {
  checkFileSize('pdf', bytes.byteLength, limits)
  signal.throwIfAborted()
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
    throw new PreviewError('文件内容与 PDF 格式不符，或文件已损坏')
  }
  const load = getDocument({
    // Worker 接管完整的独占缓冲区。借用的字节或较大缓冲区中的切片只复制所选范围。
    data: ownsBytes && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice(),
    cMapUrl: asset('cmaps'),
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
    maxImageSize: limits.maxImagePixels,
    canvasMaxAreaInBytes: 128_000_000,
    stopAtErrors: true,
    disableWorkerRendering: true,
  })
  const pages: Page[] = []
  const sources: PDFPageProxy[] = []
  const view = renderer(sources, pages)
  function destroy() {
    if (!load.destroyed) {
      view.destroy()
      void load.destroy().catch(() => {})
    }
  }
  async function prepare() {
    const doc = await load.promise
    if (doc.numPages < 1 || doc.numPages > limits.maxPages) {
      throw new PreviewError('PDF 页数无效，最多支持 ' + limits.maxPages + ' 页')
    }
    const budget = { left: limits.maxCharacters, max: limits.maxCharacters }
    const ctx = document.createElement('canvas').getContext('2d')!
    for (let index = 1; index <= doc.numPages; index++) {
      signal.throwIfAborted()
      const source = await doc.getPage(index)
      const viewport = source.getViewport({ scale: cssScale })
      const { width, height } = viewport
      if (!(width > 0 && height > 0 && width <= 32768 && height <= 32768)) {
        throw new PreviewError('PDF 页面尺寸无效或过大')
      }
      const rows = await readText(source, viewport, ctx, budget, signal)
      sources.push(source)
      const page = { width, height, rows, cells: [] }
      pages.push(page)
      if (index === 1) {
        await view.prepare(page)
      }
    }
  }
  let cancel: () => void
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(abortReason(signal))
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    await Promise.race([prepare(), aborted])
    signal.throwIfAborted()
    const warnings = pages.some(page => !page.rows.length) ? ['部分页面无可查找文字'] : []
    return { format: 'pdf', pages, warnings, render: view.render, hide: view.hide, destroy }
  } catch (error) {
    destroy()
    signal.throwIfAborted()
    if (error instanceof PasswordException) {
      throw new PreviewError('PDF 需要密码，暂不支持打开加密文件', {
        code: 'PASSWORD_REQUIRED',
      })
    }
    if (error instanceof PreviewError) {
      throw error
    }
    throw new PreviewError('无法读取 PDF，请检查文件是否损坏', { cause: error })
  } finally {
    signal.removeEventListener('abort', cancel!)
  }
}
