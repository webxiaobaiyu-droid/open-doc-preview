import OpenJPEG, { type OpenJpegModule } from './pdf-openjpeg.js'
import { PreviewError, abortReason } from '@open-doc-preview/core/errors'
import type { Highlights, Mark, Page } from '@open-doc-preview/core/model'
import { checkFileSize, defaults } from '@open-doc-preview/core/file-limits'
import {
  openPdfParser,
  type PdfBookmark,
  type PdfImageResource,
  type PdfImageSource,
  type PdfMatrix,
  type PdfParsedDocument,
  type PdfParsedPage,
  type PdfPath,
  type PdfRgb,
} from '@open-doc-preview/core/pdf-engine'

type DecodedImage = HTMLCanvasElement | ImageBitmap

const caps: CanvasLineCap[] = ['butt', 'round', 'square']
const joins: CanvasLineJoin[] = ['miter', 'round', 'bevel']
const wingdingsGlyphs: Record<string, string> = {
  l: '●',
  n: '■',
  u: '◆',
  v: '❖',
}

function rgbColor(color: PdfRgb): string {
  return 'rgb(' + color[0] + ',' + color[1] + ',' + color[2] + ')'
}

function tracePath(ctx: CanvasRenderingContext2D, path: PdfPath) {
  for (const command of path.commands) {
    switch (command[0]) {
      case 'M':
        ctx.moveTo(command[1], command[2])
        break
      case 'L':
        ctx.lineTo(command[1], command[2])
        break
      case 'C':
        ctx.bezierCurveTo(command[1], command[2], command[3], command[4], command[5], command[6])
        break
      case 'Z':
        ctx.closePath()
        break
    }
  }
}

function paintOps(
  ctx: CanvasRenderingContext2D,
  source: PdfParsedPage,
  images: (DecodedImage | null)[],
  width: number,
  height: number,
) {
  const sx = ctx.canvas.width / width
  const sy = ctx.canvas.height / height
  const pageTransform = () => ctx.setTransform(sx, 0, 0, sy, 0, 0)
  let depth = 0
  ctx.save()
  for (const op of source.ops) {
    switch (op.type) {
      case 'save':
        ctx.save()
        depth++
        break
      case 'restore':
        if (depth > 0) {
          ctx.restore()
          depth--
        }
        break
      case 'clip':
        pageTransform()
        ctx.beginPath()
        tracePath(ctx, op.path)
        ctx.clip(op.evenOdd ? 'evenodd' : 'nonzero')
        break
      case 'shading': {
        pageTransform()
        const gradient = ctx.createLinearGradient(op.x0, op.y0, op.x1, op.y1)
        for (const stop of op.stops) {
          gradient.addColorStop(Math.max(0, Math.min(1, stop.offset)), rgbColor(stop.color))
        }
        ctx.fillStyle = gradient
        ctx.globalAlpha = op.alpha
        if (!op.extend[0] || !op.extend[1]) {
          ctx.save()
          pageTransform()
          const dx = op.x1 - op.x0
          const dy = op.y1 - op.y0
          const length = Math.hypot(dx, dy)
          if (length > 1e-9) {
            const px = -dy / length
            const py = dx / length
            const extent = 1e5
            const from = op.extend[0] ? -extent : 0
            const to = op.extend[1] ? 1 + extent : 1
            const corners: [number, number][] = [
              [op.x0 + dx * from + px * extent, op.y0 + dy * from + py * extent],
              [op.x0 + dx * from - px * extent, op.y0 + dy * from - py * extent],
              [op.x0 + dx * to - px * extent, op.y0 + dy * to - py * extent],
              [op.x0 + dx * to + px * extent, op.y0 + dy * to + py * extent],
            ]
            ctx.beginPath()
            corners.forEach(([x, y], index) => {
              if (index === 0) {
                ctx.moveTo(x, y)
              } else {
                ctx.lineTo(x, y)
              }
            })
            ctx.closePath()
            ctx.clip()
          }
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
        } else {
          ctx.fillRect(0, 0, width, height)
        }
        ctx.globalAlpha = 1
        break
      }
      case 'path': {
        pageTransform()
        ctx.beginPath()
        tracePath(ctx, op.path)
        if (op.fill) {
          ctx.fillStyle = rgbColor(op.fill)
          ctx.globalAlpha = op.fillAlpha
          ctx.fill(op.fillRule)
        }
        if (op.stroke) {
          ctx.strokeStyle = rgbColor(op.stroke)
          ctx.globalAlpha = op.strokeAlpha
          ctx.lineWidth = op.lineWidth
          ctx.lineCap = caps[op.lineCap] ?? 'butt'
          ctx.lineJoin = joins[op.lineJoin] ?? 'miter'
          ctx.miterLimit = op.miterLimit
          ctx.setLineDash(op.dash)
          ctx.lineDashOffset = op.dashOffset
          ctx.stroke()
        }
        ctx.globalAlpha = 1
        break
      }
      case 'image': {
        const image = images[op.image]
        if (!image) {
          break
        }
        drawImage(ctx, op.transform, sx, sy, image, op.alpha)
        break
      }
      case 'glyph': {
        if (!op.text) {
          break
        }
        const size = Math.abs(op.fontSize)
        if (!(size > 0) || !Number.isFinite(size)) {
          break
        }
        const sign = op.fontSize < 0 ? -1 : 1
        const m = op.matrix
        ctx.setTransform(
          sx * m[0] * sign,
          sy * m[1] * sign,
          sx * m[2] * sign,
          sy * m[3] * sign,
          sx * m[4],
          sy * m[5],
        )
        let text = op.text
        let family = op.family
        if (op.symbol === 'wingdings') {
          text = [...text].map(char => wingdingsGlyphs[char] ?? char).join('')
          family = 'Arial, sans-serif'
        } else if (/^[●•]+$/u.test(text)) {
          // 系统黑体的 ● 远大于文档常用的微软雅黑字形，改用 Arial 的圆点尺寸。
          family = 'Arial, sans-serif'
        }
        ctx.font = (op.italic ? 'italic ' : '') + op.weight + ' ' + size + 'px ' + family
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'
        ctx.globalAlpha = op.alpha
        if ((op.mode & 1) === 0) {
          ctx.fillStyle = rgbColor(op.color)
          ctx.fillText(text, 0, 0)
        }
        if ((op.mode & 1) === 1 || op.mode === 2 || op.mode === 6) {
          ctx.fillStyle = rgbColor(op.strokeColor ?? op.color)
          ctx.strokeStyle = rgbColor(op.strokeColor ?? op.color)
          ctx.globalAlpha = op.strokeAlpha ?? op.alpha
          const strokeWidth = op.strokeWidth
          if (strokeWidth !== undefined && strokeWidth >= 0) {
            const det =
              sx * m[0] * sign * (sy * m[3] * sign) - sx * m[2] * sign * (sy * m[1] * sign)
            const localScale = Math.sqrt(Math.abs(det))
            ctx.lineWidth = localScale > 0 ? (sx * strokeWidth) / localScale : 1
          } else {
            ctx.lineWidth = 1
          }
          ctx.lineCap = caps[op.lineCap ?? 0] ?? 'butt'
          ctx.lineJoin = joins[op.lineJoin ?? 0] ?? 'miter'
          ctx.miterLimit = op.miterLimit ?? 10
          ctx.strokeText(text, 0, 0)
        }
        ctx.globalAlpha = 1
        break
      }
    }
  }
  while (depth > 0) {
    ctx.restore()
    depth--
  }
  ctx.restore()
}

function drawImage(
  ctx: CanvasRenderingContext2D,
  transform: PdfMatrix,
  sx: number,
  sy: number,
  image: DecodedImage,
  alpha: number,
) {
  const t = transform
  ctx.setTransform(sx * t[0], sy * t[1], sx * t[2], sy * t[3], sx * t[4], sy * t[5])
  ctx.globalAlpha = alpha
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, 1, 1)
  ctx.globalAlpha = 1
}

function paint(
  canvas: HTMLCanvasElement,
  source: PdfParsedPage,
  page: Page,
  images: (DecodedImage | null)[],
  marks?: Highlights,
) {
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  paintOps(ctx, source, images, source.width, source.height)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  if (marks) {
    highlight(canvas, page, marks)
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
  bookmarks: PdfBookmark[]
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

function closeImage(image: DecodedImage) {
  if (image instanceof HTMLCanvasElement) {
    image.width = 0
    image.height = 0
  } else {
    image.close()
  }
}

type ImageState = 'loading' | 'ready' | 'failed'

// 图片像素按需展开。同一图片流在多页和缩略图间复用解码结果，完成时通知已挂载画布重绘。
function imageCache(sources: PdfImageSource[], onChange: () => void) {
  const decoded: (DecodedImage | null)[] = []
  const states: (ImageState | undefined)[] = []
  const queue: number[] = []
  let running = false
  let closed = false

  function request(indices: readonly number[]) {
    if (closed) {
      return
    }
    for (const index of indices) {
      if (!sources[index] || states[index] !== undefined) {
        continue
      }
      states[index] = 'loading'
      queue.push(index)
    }
    if (!running && queue.length) {
      running = true
      void pump()
    }
  }

  async function pump() {
    try {
      while (!closed) {
        const index = queue.shift()
        if (index === undefined) {
          break
        }
        // 先让出事件循环，使文字和矢量骨架能够先绘制，并响应取消或切换。
        await new Promise<void>(resolve => {
          setTimeout(resolve, 0)
        })
        if (closed) {
          break
        }
        const source = sources[index]
        if (!source) {
          states[index] = 'failed'
          continue
        }
        try {
          const resource = source.decode()
          if (closed) {
            break
          }
          if (!resource) {
            states[index] = 'failed'
            continue
          }
          const image = await decodeImage(resource)
          if (closed) {
            closeImage(image)
            break
          }
          decoded[index] = image
          states[index] = 'ready'
          onChange()
        } catch {
          if (!closed) {
            states[index] = 'failed'
          }
        }
      }
    } finally {
      running = false
    }
  }

  function close() {
    closed = true
    queue.length = 0
    for (const image of decoded) {
      if (image) {
        closeImage(image)
      }
    }
    decoded.length = 0
    states.length = 0
    sources.length = 0
  }

  return { decoded, request, close }
}

interface CanvasState {
  index: number
  scale: number
  marks: Highlights | undefined
  thumbnail: boolean
}

function renderer(pages: Page[], source: Pick<PdfParsedDocument, 'pages' | 'images'>) {
  const canvases = new Map<HTMLCanvasElement, CanvasState>()
  let closed = false
  let frame = 0

  function scheduleRedraw() {
    if (closed || frame) {
      return
    }
    frame = requestAnimationFrame(() => {
      frame = 0
      if (closed) {
        return
      }
      for (const [canvas, state] of canvases) {
        draw(canvas, state, false)
      }
    })
  }

  const images = imageCache(source.images, scheduleRedraw)

  function release(canvas: HTMLCanvasElement) {
    canvases.delete(canvas)
    canvas.width = canvas.height = 0
  }

  function draw(canvas: HTMLCanvasElement, state: CanvasState, requestImages: boolean) {
    const page = pages[state.index]
    const parsedPage = source.pages[state.index]
    if (!page || !parsedPage) {
      return
    }
    const size = resolution(page, state.scale, state.thumbnail)
    canvas.style.width = page.width * state.scale + 'px'
    canvas.style.height = page.height * state.scale + 'px'
    if (canvas.width !== size.width) {
      canvas.width = size.width
    }
    if (canvas.height !== size.height) {
      canvas.height = size.height
    }
    try {
      paint(canvas, parsedPage, page, images.decoded, state.marks)
    } catch {
      paintError(canvas)
    }
    if (requestImages) {
      images.request(parsedPage.images)
    }
  }

  function render(
    canvas: HTMLCanvasElement,
    index: number,
    scale: number,
    marks?: Highlights,
    thumbnail = false,
  ) {
    if (closed) {
      return
    }
    if (!pages[index] || !source.pages[index]) {
      return
    }
    const state: CanvasState = { index, scale, marks, thumbnail }
    canvases.set(canvas, state)
    draw(canvas, state, true)
  }

  return {
    render,
    hide: release,
    destroy() {
      closed = true
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      for (const canvas of canvases.keys()) {
        canvas.width = canvas.height = 0
      }
      canvases.clear()
      images.close()
      source.pages.length = 0
    },
  }
}

function imageBlob(bytes: Uint8Array, type: string) {
  return new Blob(
    [
      bytes.buffer instanceof ArrayBuffer
        ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        : bytes.slice(),
    ],
    { type },
  )
}

function rgbaCanvas(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pixels = new Uint8ClampedArray(width * height * 4)
  pixels.set(rgba.subarray(0, pixels.length))
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, width, height), 0, 0)
  return canvas
}

let openJpegModule: Promise<OpenJpegModule> | undefined

async function createOpenJpeg(): Promise<OpenJpegModule> {
  const response = await fetch(new URL('./pdf-assets/wasm/openjpeg.wasm', import.meta.url))
  if (!response.ok) {
    throw new Error('无法加载 PDF 图像解码资源')
  }
  const wasm = await WebAssembly.compile(await response.arrayBuffer())
  let fail: (error: unknown) => void = () => {}
  const failure = new Promise<never>((_, reject) => {
    fail = reject
  })
  const module = OpenJPEG({
    instantiateWasm(imports, receive) {
      void WebAssembly.instantiate(wasm, imports).then(
        instance => receive(instance),
        error => fail(error),
      )
      return {}
    },
  })
  return Promise.race([module, failure])
}

function loadOpenJpeg(): Promise<OpenJpegModule> {
  if (!openJpegModule) {
    openJpegModule = createOpenJpeg().catch(error => {
      openJpegModule = undefined
      throw error
    })
  }
  return openJpegModule
}

async function decodeJpx(
  bytes: Uint8Array,
  width: number,
  height: number,
): Promise<HTMLCanvasElement> {
  const module = await loadOpenJpeg()
  let pointer = 0
  try {
    pointer = module._malloc(bytes.length)
    if (!pointer) {
      throw new Error('无法分配 PDF 图像解码内存')
    }
    module.writeArrayToMemory(bytes, pointer)
    delete module.errorMessages
    const status = module._jp2_decode(pointer, bytes.length, 0, false, false, 0, false)
    if (status !== 0) {
      throw new Error(module.errorMessages || 'JPEG 2000 图像解码失败')
    }
    const data = module.imageData
    module.imageData = null
    const size = width * height * 4
    if (!data || data.length < size) {
      throw new Error('JPEG 2000 图像数据无效')
    }
    return rgbaCanvas(width, height, data)
  } finally {
    module.imageData = null
    if (pointer) {
      module._free(pointer)
    }
  }
}

function applyImageAlpha(canvas: HTMLCanvasElement, alpha: Uint8Array, matte?: PdfRgb) {
  const ctx = canvas.getContext('2d')!
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const data = image.data
  const count = Math.min(alpha.length, canvas.width * canvas.height)
  for (let i = 0; i < count; i++) {
    const value = alpha[i]!
    const offset = i * 4
    if (value === 0) {
      data[offset] = 0
      data[offset + 1] = 0
      data[offset + 2] = 0
      data[offset + 3] = 0
      continue
    }
    if (matte && value < 255) {
      for (let channel = 0; channel < 3; channel++) {
        data[offset + channel] = Math.max(
          0,
          Math.min(
            255,
            Math.round(
              ((data[offset + channel] ?? 0) * 255 - (255 - value) * matte[channel]!) / value,
            ),
          ),
        )
      }
    }
    data[offset + 3] = value
  }
  ctx.putImageData(image, 0, 0)
}

async function decodeImage(resource: PdfImageResource): Promise<DecodedImage> {
  if (resource.kind === 'rgba') {
    return rgbaCanvas(resource.width, resource.height, resource.rgba)
  }
  if (resource.kind === 'jpeg') {
    const bitmap = await createImageBitmap(imageBlob(resource.bytes, 'image/jpeg'))
    if (!resource.alpha) {
      return bitmap
    }
    const canvas = document.createElement('canvas')
    canvas.width = resource.width
    canvas.height = resource.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0, resource.width, resource.height)
    bitmap.close()
    applyImageAlpha(canvas, resource.alpha, resource.matte)
    return canvas
  }
  const canvas = await decodeJpx(resource.bytes, resource.width, resource.height)
  if (resource.alpha) {
    applyImageAlpha(canvas, resource.alpha, resource.matte)
  }
  return canvas
}

export type PdfEarlyDraw = (canvas: HTMLCanvasElement, scale: number) => (() => void) | void

export interface PdfParseOptions {
  onPage?: ((count: number, total: number) => void) | undefined
  mark?: Mark | undefined
  first?: ((page: Page, draw?: PdfEarlyDraw) => void) | undefined
  sliceMs?: number | undefined
}

type Scheduler = {
  postTask: (run: () => void, options: { priority: 'background' }) => Promise<void>
}

function yieldTask(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const { scheduler } = globalThis as typeof globalThis & { scheduler?: Scheduler }
  const work =
    scheduler?.postTask?.(() => {}, { priority: 'background' }) ??
    new Promise<void>(resolve => {
      setTimeout(resolve, 0)
    })
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(abortReason(signal))
    signal.addEventListener('abort', abort, { once: true })
    void work.then(
      () => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) {
          reject(abortReason(signal))
        } else {
          resolve()
        }
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(
          signal.aborted
            ? abortReason(signal)
            : error instanceof Error
              ? error
              : new Error('无法调度任务', { cause: error }),
        )
      },
    )
  })
}

export async function parsePdf(
  bytes: Uint8Array,
  signal: AbortSignal,
  limits = defaults,
  options: PdfParseOptions = {},
): Promise<PdfDocument> {
  checkFileSize('pdf', bytes.byteLength, limits)
  signal.throwIfAborted()
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
    throw new PreviewError('文件内容与 PDF 格式不符，或文件已损坏')
  }
  let view: ReturnType<typeof renderer> | undefined
  try {
    const parser = openPdfParser(
      bytes,
      {
        maxPages: limits.maxPages,
        maxCharacters: limits.maxCharacters,
        maxImagePixels: limits.maxImagePixels,
      },
      signal,
    )
    const source = { pages: parser.pages, images: parser.images }
    const pages: Page[] = []
    const currentView = renderer(pages, source)
    view = currentView
    function addPage(parsedPage: PdfParsedPage): Page {
      const page: Page = {
        width: parsedPage.width,
        height: parsedPage.height,
        rows: parsedPage.rows,
        cells: [],
      }
      pages.push(page)
      return page
    }
    const sliceMs = Math.max(0, options.sliceMs ?? 8)
    let deadline = performance.now() + sliceMs
    let first = true
    while (parser.parsedCount < parser.pageCount) {
      signal.throwIfAborted()
      const parsedPage = parser.parseNextPage(signal)
      if (!parsedPage) {
        break
      }
      const page = addPage(parsedPage)
      options.onPage?.(parser.parsedCount, parser.pageCount)
      let forceYield = false
      if (first) {
        first = false
        if (options.first) {
          options.first(page, (canvas, scale) => {
            currentView.render(canvas, 0, scale)
            return () => currentView.hide(canvas)
          })
          options.mark?.('preview')
          forceYield = true
        }
      }
      if (parser.parsedCount < parser.pageCount && (forceYield || performance.now() >= deadline)) {
        await yieldTask(signal)
        signal.throwIfAborted()
        deadline = performance.now() + sliceMs
      }
    }
    signal.throwIfAborted()
    const warnings = pages.some(page => !page.rows.length) ? ['部分页面无可查找文字'] : []
    return {
      format: 'pdf',
      pages,
      bookmarks: parser.finish(signal).bookmarks,
      warnings,
      render: currentView.render,
      hide: currentView.hide,
      destroy: () => currentView.destroy(),
    }
  } catch (error) {
    view?.destroy()
    signal.throwIfAborted()
    if (error instanceof PreviewError) {
      throw error
    }
    throw new PreviewError('无法读取 PDF，请检查文件是否损坏', { cause: error })
  }
}
