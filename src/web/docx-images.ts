import type { ImageRun, Picture, Media, Chart, Size, Page, Resources } from './model.js'
import { xmlPart, type Parts } from './docx-parts.js'
import { readChart } from './chart.js'
import { inflateSync } from './fflate.js'

type Callback = (() => void) | null

type Targets = Map<Picture, Size>

interface Job {
  images: Picture[]
  targets?: Targets
  next: number
  done: Callback
}

const emu = 9525 // 每英寸 914400 EMU，按 96 px 换算后每个 CSS 像素对应 9525 EMU。
const element = (parent: Element | undefined, name: string) =>
  Array.from(parent?.children || []).find(n => n.localName === name)

// 上下环绕的图片按锚点顺序排入正文。只支持相对段落或行向下偏移，避免回头移动已排好的文字。
function topBottom(frame: Element) {
  const wrap = element(frame, 'wrapTopAndBottom')
  if (!wrap || ['1', 'true'].includes(frame.getAttribute('simplePos') ?? '')) {
    return
  }
  const horizontal = element(frame, 'positionH')
  const vertical = element(frame, 'positionV')
  const from = horizontal?.getAttribute('relativeFrom') || 'column'
  if (
    !['column', 'margin', 'page'].includes(from) ||
    !['paragraph', 'line'].includes(vertical?.getAttribute('relativeFrom') || 'paragraph')
  ) {
    return
  }
  const align = element(horizontal, 'align')?.textContent.trim()
  const offset = (node: Element | undefined) =>
    Number(element(node, 'posOffset')?.textContent ?? 0) / emu
  const x = offset(horizontal)
  const y = offset(vertical)
  if (align && !['left', 'right', 'center'].includes(align)) {
    return
  }
  if (element(vertical, 'align') || !Number.isFinite(x + y) || y < 0) {
    return
  }
  const distance = (key: string) => Number(wrap.getAttribute(key) ?? frame.getAttribute(key)) / emu
  const above = Math.max(y, distance('distT'))
  const below = Math.max(0, distance('distB'))
  if (Number.isFinite(above + below)) {
    return { from, align, x, above, below }
  }
}

// 仅解析包内的图片和图表，忽略外部链接，避免预览本地文件时发起额外的网络请求。
export function pictureReader(parts: Parts, warnings: Set<string>) {
  const paths = new Map<string, string>()
  const images = new Map<string, Picture>()
  const charts = new Map<string, Chart | undefined>()
  const rels = xmlPart(parts, 'word/_rels/document.xml.rels')
  if (rels) {
    const xml = new TextDecoder().decode(rels)
    if (/<!DOCTYPE/i.test(xml)) {
      throw Error('不支持包含 DTD 的文档')
    }
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
    for (const rel of root.children) {
      const type = rel.getAttribute('Type')?.split('/').at(-1)
      if (
        !['image', 'chart'].includes(type ?? '') ||
        rel.getAttribute('TargetMode') === 'External'
      ) {
        continue
      }
      const target = rel.getAttribute('Target') || ''
      const path = target.startsWith('/')
        ? target.slice(1)
        : 'word/' + (target.startsWith('./') ? target.slice(2) : target)
      if (parts[path] && (type === 'chart' ? /^word\/charts\//i : /^word\/media\//i).test(path)) {
        paths.set(type + ':' + rel.getAttribute('Id'), path)
      }
    }
  }

  function read(node: Element) {
    const frame = node.firstElementChild
    const extent = frame?.getElementsByTagNameNS('*', 'extent')[0]
    const chart = frame?.getElementsByTagNameNS('*', 'chart')[0]
    const ref = chart || frame?.getElementsByTagNameNS('*', 'blip')[0]
    const id = Array.from(ref?.attributes || []).find(
      a => a.localName === (chart ? 'id' : 'embed'),
    )?.value
    const path = paths.get((chart ? 'chart:' : 'image:') + id)
    const width = Number(extent?.getAttribute('cx')) / emu
    const height = Number(extent?.getAttribute('cy')) / emu
    if (
      !frame ||
      !['inline', 'anchor'].includes(frame.localName) ||
      !path ||
      !(width > 0 && height > 0 && Number.isFinite(width + height))
    ) {
      warnings.add(chart ? '图表缺失、尺寸无效或为外链' : '部分图片或图形暂未显示')
      return
    }
    // 同一资源可能以不同尺寸出现。每个位置独立保存尺寸和锚点，图像数据按路径共享。
    let image: Picture
    if (chart) {
      if (!charts.has(path)) {
        const data = xmlPart(parts, path)
        charts.set(path, data && readChart(data, warnings))
      }
      const data = charts.get(path)
      if (!data) {
        return
      }
      image = { chart: data }
    } else {
      const bytes = parts[path]
      if (!bytes || typeof bytes === 'boolean') {
        return
      }
      image = images.get(path) ?? { bytes }
      images.set(path, image)
    }
    const picture: ImageRun = { width, height, image }
    if (frame.localName === 'anchor') {
      picture.anchor = topBottom(frame)
      if (!picture.anchor) {
        warnings.add('部分浮动图片的环绕或定位暂不支持，已按行内图片展示')
      }
    }
    return picture
  }

  return { read, images: images.values() }
}

function pageImages(page: Page, targets?: Targets, canvas?: HTMLCanvasElement | null) {
  const seen = new Set<Picture>()
  const ratio =
    targets && canvas
      ? ((parseFloat(canvas.style.width) || 116) * Math.min(2, devicePixelRatio)) / page.width
      : 1
  for (const row of page.rows) {
    for (const item of row.items) {
      if (item.image?.bytes) {
        seen.add(item.image)
        if (targets) {
          const prev = targets.get(item.image)
          targets.set(item.image, {
            width: Math.max(prev?.width || 1, Math.ceil(item.width * ratio)),
            height: Math.max(prev?.height || 1, Math.ceil(item.height * ratio)),
          })
        }
      }
    }
  }
  return [...seen]
}

// 缩略图虽小，DOCX 的像素额度仍然按原始尺寸扣减。无法判断尺寸的格式
// 走原尺寸解码路径，再根据浏览器返回的实际像素计数。
function sourcePixels(bytes: Uint8Array) {
  if (bytes.length < 24) {
    return 0
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    data.getUint32(0) === 0x89504e47 &&
    data.getUint32(4) === 0x0d0a1a0a &&
    data.getUint32(12) === 0x49484452
  ) {
    return data.getUint32(16) * data.getUint32(20)
  }
  if (data.getUint16(0) === 0xffd8) {
    // JPEG SOF 段。遇到图像扫描数据、截断或未支持的标记即停止。
    for (let pos = 2; pos + 9 <= bytes.length && bytes[pos] === 255;) {
      const type = bytes[pos + 1]
      const len = data.getUint16(pos + 2)
      if (type === 0xda || type === 0xd9 || len < 2 || pos + 2 + len > bytes.length) {
        break
      }
      if (type >= 0xc0 && type <= 0xc3 && len >= 7) {
        return data.getUint16(pos + 5) * data.getUint16(pos + 7)
      }
      pos += 2 + len
    }
  }
  return 0
}

// counted 记录整份文档已计入像素上限的图片，resident 只记录当前保留的位图。
// 离屏释放位图时不退还额度，翻回原页重新解码也不重复扣减。
export function pictureStore({ images, warnings }: Resources, lazy = false) {
  let remaining = 32000000
  const compact = lazy
  // DOC 扫描页的源位图往往远大于纸面尺寸。按各图的纸面面积分摊整份文档的
  // 解码额度，避免前几张高分辨率扫描件耗尽配额。其他格式仍按原始尺寸解码。
  const area = lazy
    ? images.reduce((sum, image) => {
        const box = image.display
        return box ? sum + box.width * box.height : sum
      }, 0)
    : 0
  // 长扫描文档单独预留四分之一额度给当前页，避免 200% 时仍放大低分辨率缩略图。
  // 基础额度按图扣除一次，额外像素只随可见正文保留，离屏后可以复用。
  let detail = area * 4 > remaining ? remaining / 4 : 0
  remaining -= detail
  const scale = area ? Math.min(2, Math.sqrt(remaining / area)) : 0
  let closed = false
  let running = false
  let paused = false
  const counted = new WeakMap<Picture, number>()
  const previews = new WeakSet<Picture>()
  const resident = new Map<Picture, number>()
  const views = new Map<HTMLCanvasElement | null, Job>()
  let current: HTMLCanvasElement | null = null
  let scratch: Uint8Array | undefined
  let lastPart: Media | undefined
  let idle: number | undefined

  function releaseScratch() {
    clearTimeout(idle)
    scratch = lastPart = undefined
  }

  // 解码串行执行，构造 Blob 时浏览器已复制输入。下一幅图可以直接覆盖
  // 这块临时区。缩略图和正文连续读取同一部件时，连第二次解压也可省去。
  function imageData(bytes: Media) {
    if (bytes instanceof Uint8Array) {
      return bytes
    }
    if (!bytes.packed.length) {
      throw Error('图片解压大小异常')
    }
    clearTimeout(idle)
    if (!scratch || scratch.length < bytes.length) {
      scratch = new Uint8Array(bytes.length)
    }
    const out = scratch.subarray(0, bytes.length)
    if (lastPart !== bytes) {
      lastPart = undefined
      const result = inflateSync(bytes.packed, { out })
      if (result.length !== bytes.length) {
        throw Error('图片解压大小异常')
      }
      lastPart = bytes
    }
    return out
  }

  function release(image: Picture) {
    detail += resident.get(image) || 0
    resident.delete(image)
    previews.delete(image)
    image.bitmap?.close()
    delete image.bitmap
  }

  async function decode(image: Picture, target?: Size) {
    const known = counted.get(image) || 0
    try {
      if (!known && remaining <= 0) {
        throw Error()
      }
      if (!image.bytes) {
        return
      }
      const bytes = imageData(image.bytes)
      const box = image.display
      const base =
        scale &&
        box &&
        Math.max(1, Math.floor(box.width * scale)) * Math.max(1, Math.floor(box.height * scale))
      const ratio =
        !target && base && box && detail
          ? Math.min(2, Math.sqrt((base + detail) / (box.width * box.height)))
          : scale
      const original = base || (target ? sourcePixels(bytes) : 0)
      if (original > remaining + known) {
        throw Error()
      }
      let size = base &&
        box && {
          width: Math.max(1, Math.floor(box.width * ratio)),
          height: Math.max(1, Math.floor(box.height * ratio)),
        }
      const small = target && original > target.width * target.height
      if (small) {
        size = target
      }
      const blob = new Blob([
        bytes.buffer instanceof ArrayBuffer
          ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : bytes.slice(),
      ])
      const bitmap = size
        ? await createImageBitmap(blob, {
            resizeWidth: size.width,
            resizeHeight: size.height,
            resizeQuality: 'high',
          })
        : await createImageBitmap(blob)
      // createImageBitmap 无法中途取消。若等待期间文档已关闭，立即释放刚返回的位图。
      if (closed) {
        return bitmap.close()
      }
      const pixels = bitmap.width * bitmap.height
      const cost = original || pixels
      const extra = Math.max(0, pixels - cost)
      if (cost > remaining + known || extra > detail) {
        bitmap.close()
        throw Error()
      }
      if (cost > known) {
        remaining -= cost - known
        counted.set(image, cost)
      }
      detail -= extra
      resident.set(image, extra)
      if (small || (target && base)) {
        previews.add(image)
      }
      image.bitmap = bitmap
    } catch {
      if (closed) {
        return
      }
      const message = '部分图片损坏、格式不支持或超过预览上限'
      if (!warnings.includes(message)) {
        warnings.push(message)
      }
      delete image.bytes
    } finally {
      if (scratch) {
        // 只覆盖相邻几帧内的连续请求。阅读停顿时不让大缓冲随文档常驻。
        clearTimeout(idle)
        idle = setTimeout(releaseScratch, 150)
      }
      // 懒加载需保留原始字节，供位图释放后按需重新解码。
      if (!lazy) {
        delete image.bytes
      }
    }
  }

  function trim() {
    const keep = new Set<Picture>()
    for (const view of views.values()) {
      // 已画好的缩略图由自己的小画布保留，无需再保留解码后的位图。
      if (view.targets && !view.done) {
        continue
      }
      for (const image of view.images) {
        keep.add(image)
      }
    }
    for (const image of resident.keys()) {
      if (keep.has(image)) {
        continue
      }
      release(image)
    }
  }

  // 每次解码一张，优先处理仍在视口中的正文，再处理缩略图。
  async function pump() {
    if (running || paused || closed) {
      return
    }
    running = true
    try {
      while (!paused && !closed) {
        const main = views.get(current)
        const jobs = [...views.values()]
        const job = main?.done
          ? main
          : (jobs.find(view => view.done && !view.targets) ?? jobs.find(view => view.done))
        if (!job?.done) {
          break
        }
        const image = job.images[job.next++]
        if (image) {
          if (!job.targets && previews.has(image)) {
            release(image)
          }
          if (!image.bitmap && image.bytes) {
            await decode(image, job.targets?.get(image))
            trim()
          }
        } else {
          const done = job.done
          job.done = null
          done()
          if (compact) {
            trim()
          }
        }
      }
    } finally {
      running = false
      trim()
    }
  }

  return {
    lazy,
    warnings,
    async prepare(firstPage?: Page) {
      for (const image of lazy && firstPage ? pageImages(firstPage) : images) {
        if (closed) {
          break
        }
        await decode(image)
      }
      if (!lazy) {
        releaseScratch()
      }
    },
    // 幻灯片共用 null，连续正文按画布分别订阅。两者首次绘制后只补画缺失的图片。
    watch(
      key: HTMLCanvasElement | null,
      page: Page,
      done: Callback,
      kind: 'current' | 'page' | 'thumbnail' = key ? 'thumbnail' : 'current',
    ) {
      const targets = compact && kind === 'thumbnail' ? new Map<Picture, Size>() : undefined
      const images = pageImages(page, targets, key)
      if (kind === 'current') {
        current = key
        // 小比例下可能同时显示多张扫描页。放大后，用离屏页归还的额度恢复当前页细节。
        for (const image of images) {
          const { display, bitmap } = image
          if (detail && display && bitmap && !previews.has(image)) {
            const ratio = Math.min(
              2,
              Math.sqrt((bitmap.width * bitmap.height + detail) / (display.width * display.height)),
            )
            if (Math.floor(display.width * ratio) > bitmap.width) {
              release(image)
            }
          }
        }
      }
      if (kind !== 'thumbnail' && images.every(i => i.bitmap && !previews.has(i))) {
        done = null
      }
      views.set(key, { images, targets, next: 0, done })
      trim()
      pump()
      return !!done
    },
    hide(key: HTMLCanvasElement) {
      if (key === current) {
        current = null
      }
      if (views.delete(key)) {
        trim()
      }
    },
    pause(value: boolean) {
      paused = value
      if (paused) {
        releaseScratch()
      }
      if (!paused && lazy) {
        pump()
      }
    },
    close() {
      closed = true
      current = null
      releaseScratch()
      views.clear()
      for (const image of resident.keys()) {
        release(image)
      }
      resident.clear()
      for (const image of images) {
        delete image.bytes
      }
    },
  }
}

// 保留整包解码入口，供无需按页加载的调用方使用。
export function decodePictures(doc: Resources) {
  return pictureStore(doc).prepare()
}
