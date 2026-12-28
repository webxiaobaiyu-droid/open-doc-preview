import { PreviewError } from './errors.js'
import { checkFileSize, defaults } from './file-limits.js'
import type { PreviewResult } from '../sdk/index.js'
import type { Page } from './model.js'
import { jpegSize, pictureBlob } from './picture-decoder.js'

export type ImageFormat = Extract<PreviewResult, { pages: 1 }>['format']
export interface ImageDocument {
  format: ImageFormat
  pages: [Page]
  warnings: string[]
  destroy(): void
}

function invalid(): never {
  throw new PreviewError('图片内容与扩展名不符，或图片已损坏')
}

// 解码前检查容器及源尺寸。GIF 还要核对各帧的边界，不能只信逻辑屏幕大小。
function gif(data: DataView) {
  const u16 = (p: number) => data.getUint16(p, true)
  const width = u16(6)
  const height = u16(8)
  const palette = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0)
  let pos = 13 + palette(data.getUint8(10))
  let frames = 0
  while (pos < data.byteLength) {
    const kind = data.getUint8(pos++)
    if (kind === 0x3b && frames) {
      return { width, height, animated: frames > 1 }
    }
    if (kind === 0x2c && pos + 10 <= data.byteLength) {
      const w = u16(pos + 4)
      const h = u16(pos + 6)
      if (!w || !h || u16(pos) + w > width || u16(pos + 2) + h > height) {
        invalid()
      }
      frames++
      pos += 10 + palette(data.getUint8(pos + 8))
    } else if (kind === 0x21) {
      pos++
    } else {
      invalid()
    }
    while (pos < data.byteLength) {
      const size = data.getUint8(pos++)
      if (!size) {
        break
      }
      pos += size
    }
  }
  return invalid()
}

function webp(data: DataView) {
  let canvas
  // 扩展 WebP 还要验证实际 VP8/VP8L 帧，防止通过较小的 VP8X 画布绕过额度。
  for (let pos = 12; pos + 8 <= data.byteLength;) {
    const type = data.getUint32(pos)
    const length = data.getUint32(pos + 4, true)
    pos += 8
    if (pos + length > data.byteLength) {
      invalid()
    }
    if (type === 0x56503858 && length === 10 && pos === 20) {
      if (data.getUint8(pos) & 2) {
        throw new PreviewError('暂不支持动态 WebP，请导出静态图片')
      }
      const dimension = (p: number) => 1 + data.getUint16(p, true) + data.getUint8(p + 2) * 65536
      canvas = { width: dimension(pos + 4), height: dimension(pos + 7) }
    } else {
      let size
      if (
        type === 0x56503820 &&
        length >= 10 &&
        (data.getUint32(pos + 2) & 0xffffff) === 0x9d012a
      ) {
        size = {
          width: data.getUint16(pos + 6, true) & 0x3fff,
          height: data.getUint16(pos + 8, true) & 0x3fff,
        }
      } else if (type === 0x5650384c && length >= 5 && data.getUint8(pos) === 0x2f) {
        const bits = data.getUint32(pos + 1, true)
        size = { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
      }
      if (size) {
        if (canvas && (canvas.width !== size.width || canvas.height !== size.height)) {
          invalid()
        }
        return size
      }
    }
    pos += length + (length & 1)
  }
  return invalid()
}

// 部分浏览器仍会解码像素数据损坏的 PNG。先逐块核对长度和 CRC，避免用空白图替换正文。
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  }
  return value
})

function png(data: DataView) {
  let animated = false
  let pixels = 0
  for (let pos = 8; pos + 12 <= data.byteLength;) {
    const length = data.getUint32(pos)
    const type = data.getUint32(pos + 4)
    const end = pos + length + 8
    if (end + 4 > data.byteLength || (pos !== 8 && type === 0x49484452)) {
      invalid()
    }
    let crc = 0xffffffff
    for (let i = pos + 4; i < end; i++) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ data.getUint8(i)) & 255]!
    }
    if (~crc >>> 0 !== data.getUint32(end)) {
      invalid()
    }
    pos = end + 4
    if (type === 0x49444154) {
      pixels += length
    } else if (type === 0x6163544c) {
      animated = true
    } else if (type === 0x49454e44) {
      if (length || !pixels || pos !== data.byteLength) {
        invalid()
      }
      return { width: data.getUint32(16), height: data.getUint32(20), animated }
    }
  }
  return invalid()
}

function header(bytes: Uint8Array, format: ImageFormat) {
  const size = bytes.length
  if (size < 14) {
    invalid()
  }
  const data = new DataView(bytes.buffer, bytes.byteOffset, size)
  const head = data.getUint32(0)
  switch (format) {
    case 'png':
      if (
        size >= 45 &&
        head === 0x89504e47 &&
        data.getUint32(4) === 0x0d0a1a0a &&
        data.getUint32(8) === 13 &&
        data.getUint32(12) === 0x49484452 &&
        data.getUint32(size - 8) === 0x49454e44
      ) {
        return png(data)
      }
      break
    case 'jpg': {
      const frame = jpegSize(data)
      if (frame && data.getUint16(size - 2) === 0xffd9) {
        return frame
      }
      break
    }
    case 'gif':
      if (head === 0x47494638 && [0x3761, 0x3961].includes(data.getUint16(4))) {
        return gif(data)
      }
      break
    case 'webp':
      if (
        head === 0x52494646 &&
        data.getUint32(8) === 0x57454250 &&
        data.getUint32(4, true) === size - 8
      ) {
        return webp(data)
      }
      break
    case 'bmp':
      if (
        size >= 54 &&
        data.getUint16(0) === 0x424d &&
        data.getUint32(2, true) === size &&
        [40, 52, 56, 108, 124].includes(data.getUint32(14, true)) &&
        [0, 3].includes(data.getUint32(30, true))
      ) {
        return { width: data.getInt32(18, true), height: Math.abs(data.getInt32(22, true)) }
      }
  }
  return invalid()
}

export async function parseImage(
  bytes: Uint8Array,
  format: ImageFormat,
  signal: AbortSignal,
  limits = defaults,
): Promise<ImageDocument> {
  signal.throwIfAborted()
  checkFileSize(format, bytes.byteLength, limits)
  const source = header(bytes, format)
  if (source.width <= 0 || source.height <= 0) {
    invalid()
  }
  if (
    Math.max(source.width, source.height) > 16384 ||
    source.width * source.height > limits.maxImagePixels
  ) {
    throw new PreviewError(
      '图片尺寸超过限制，单边最多 16384 像素，总计最多 ' + limits.maxImagePixels + ' 像素',
    )
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(pictureBlob(bytes))
  } catch (cause) {
    throw new PreviewError('图片已损坏或浏览器无法解码', { cause })
  }
  const { width, height } = bitmap
  // 浏览器可能按相机方向交换宽高。解码无法中途取消，迟到的位图由本次任务释放。
  if (
    signal.aborted ||
    !(
      (width === source.width && height === source.height) ||
      (width === source.height && height === source.width)
    )
  ) {
    bitmap.close()
    signal.throwIfAborted()
    invalid()
  }
  const item = { x: 0, width, height, image: { bitmap } }
  const page = {
    width,
    height,
    cells: [],
    rows: [{ items: [item], y: 0, height, baseline: height }],
  }
  return {
    format,
    pages: [page],
    warnings:
      'animated' in source && source.animated
        ? [format === 'gif' ? '动画图片仅显示首帧' : '动画 PNG 仅显示静态图']
        : [],
    destroy: () => bitmap.close(),
  }
}
