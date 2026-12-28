import type { Picture, Media, Resources, Size } from './model.js'
import { defaults } from './file-limits.js'
import { inflateSync } from './fflate.js'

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
  const size = jpegSize(data)
  return size ? size.width * size.height : 0
}

// JPEG SOF 段在第一段扫描数据之前。跳过填充和 APP 等可变长度标记。
export function jpegSize(data: DataView) {
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) {
    return
  }
  let pos = 2
  while (pos + 4 <= data.byteLength && data.getUint8(pos++) === 255) {
    while (pos < data.byteLength && data.getUint8(pos) === 255) {
      pos++
    }
    if (pos + 3 > data.byteLength) {
      break
    }
    const type = data.getUint8(pos++)
    const len = data.getUint16(pos)
    if (type === 0xda || type === 0xd9 || len < 2 || pos + len > data.byteLength) {
      break
    }
    if (type >= 0xc0 && type <= 0xc3 && len >= 8) {
      return { width: data.getUint16(pos + 5), height: data.getUint16(pos + 3) }
    }
    pos += len
  }
}

export function pictureBlob(bytes: Uint8Array) {
  return new Blob([
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : bytes.slice(),
  ])
}

// counted 记录整份文档已计入像素上限的图片，resident 只记录当前保留的位图。
// 离屏释放位图时不退还额度，翻回原页重新解码也不重复扣减。
export function pictureDecoder(
  { images, warnings }: Resources,
  lazy: boolean,
  maxPixels = defaults.maxImagePixels,
) {
  let remaining = maxPixels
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
  const counted = new WeakMap<Picture, number>()
  const previews = new WeakSet<Picture>()
  const resident = new Map<Picture, number>()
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
      throw new Error('图片解压大小异常')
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
        throw new Error('图片解压大小异常')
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
      const blob = pictureBlob(bytes)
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

  function promote(images: Picture[]) {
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

  function trim(keep: Set<Picture>) {
    for (const image of resident.keys()) {
      if (!keep.has(image)) {
        release(image)
      }
    }
  }

  function close() {
    closed = true
    releaseScratch()
    for (const image of resident.keys()) {
      release(image)
    }
    for (const image of images) {
      delete image.bytes
    }
  }

  return {
    decode,
    promote,
    trim,
    releaseScratch,
    close,
    ready: (image: Picture) => !!image.bitmap && !previews.has(image),
    releasePreview(image: Picture) {
      if (previews.has(image)) {
        release(image)
      }
    },
  }
}
