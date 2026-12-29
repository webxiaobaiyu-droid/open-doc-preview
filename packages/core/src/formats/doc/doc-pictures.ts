import type { Picture, Metafile, MetafileFont } from '../../model/model.js'
import { i16, u8, u16, u32 } from './doc-binary.js'
import { unzlibSync } from 'fflate/browser'
import { MiB } from '../../shared/file-limits.js'

const ansi = new TextDecoder('windows-1252')

const symbols: Partial<Record<string, string>> = {
  '-': '−',
  '´': '×',
  '¸': '÷',
  '£': '≤',
  '³': '≥',
  '¹': '≠',
  '¥': '∞',
  Ö: '√',
  å: '∑',
  ò: '∫',
}

// Symbol 字体在 WMF 里使用单字节编码，浏览器的同名字体未必提供该编码。
function symbol(c: string) {
  const code = c.charCodeAt(0)
  if (code >= 65 && code <= 90) {
    return 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ'[code - 65]
  }
  if (code >= 97 && code <= 122) {
    return 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ'[code - 97]
  }
  return symbols[c] || c
}

// 只读取 WMF 的静态预览记录。保留逻辑窗口及每段独立的字形、基线，
// 因此公式的上下标随缩放一起绘制。忽略 ESCAPE、对象数据等非绘图命令。
function readWmf(bytes: Uint8Array) {
  if (bytes.length < 18) {
    return
  }
  const start = u32(bytes) === 0x9ac6cdd7 ? 22 : 0
  if (start + 18 > bytes.length || u16(bytes, start + 2) !== 9) {
    return
  }
  const objects: (MetafileFont | null | { size?: never })[] = []
  const items: Metafile['items'] = []
  let font: MetafileFont = { size: 12, face: 'Times New Roman' }
  let color = '#000000'
  let align = 0
  let originX = 0
  let originY = 0
  let width = 0
  let height = 0
  let x = 0
  let y = 0
  let count = 0
  for (let pos = start + 18; pos + 6 <= bytes.length;) {
    const end = pos + 2 * u32(bytes, pos)
    const op = u16(bytes, pos + 4)
    if (end < pos + 6 || end > bytes.length || ++count > 8192) {
      return
    }
    const p = bytes.subarray(pos + 6, end)
    pos = end
    if (!op) {
      break
    }
    // WMF 是可选的静态预览。截断的绘图命令只跳过该预览，保留正文。
    if (
      ([0x020b, 0x020c, 0x0214, 0x0213].includes(op) && p.length < 4) ||
      ([0x012e, 0x012d, 0x01f0, 0x0521].includes(op) && p.length < 2) ||
      (op === 0x0a32 && p.length < 8)
    ) {
      return
    }
    if (op === 0x020b) {
      originX = i16(p, 2)
      originY = i16(p)
    } else if (op === 0x020c) {
      width = i16(p, 2)
      height = i16(p)
    } else if (op === 0x012e) {
      align = u16(p)
    } else if (op === 0x0209 && p.length >= 3) {
      color = '#' + [...p.subarray(0, 3)].map(n => n.toString(16).padStart(2, '0')).join('')
    } else if (op === 0x02fb || op === 0x02fa || op === 0x02fc) {
      // 字体、画笔和画刷共用对象表，删除对象后可复用编号。
      let id = objects.indexOf(null)
      if (id < 0) {
        id = objects.length
      }
      if (id > 1023) {
        return
      }
      objects[id] =
        op === 0x02fb && p.length >= 18
          ? {
              size: Math.abs(i16(p)) || 12,
              bold: u16(p, 8) >= 600,
              italic: !!p[10],
              face: ansi
                .decode(p.subarray(18, 50))
                .replace(/\0[\s\S]*/, '')
                .replace(/[^a-z0-9 -]/gi, ''),
              symbol: p[13] === 2,
            }
          : {}
    } else if (op === 0x012d) {
      const selected = objects[u16(p)]
      if (selected?.size) {
        font = selected
      }
    } else if (op === 0x01f0 && u16(p) < objects.length) {
      objects[u16(p)] = null
    } else if (op === 0x0214 || op === 0x0213) {
      const x2 = i16(p, 2)
      const y2 = i16(p)
      if (op === 0x0213) {
        items.push({ x, y, x2, y2 })
      }
      x = x2
      y = y2
    } else if (op === 0x0a32 || op === 0x0521) {
      const extended = op === 0x0a32
      const n = u16(p, extended ? 4 : 0)
      const offset = extended ? (u16(p, 6) & 6 ? 16 : 8) : 2
      const coords = extended ? 0 : 2 + n + (n % 2)
      if (!n || offset + n > p.length || coords + 4 > p.length) {
        continue
      }
      const text = ansi.decode(p.subarray(offset, offset + n))
      items.push({
        text: font.symbol || font.face === 'Symbol' ? Array.from(text, symbol).join('') : text,
        x: i16(p, coords + 2),
        y: i16(p, coords),
        font,
        align,
        color,
      })
    }
  }
  if (width && height && items.length) {
    return { width, height, originX, originY, items }
  }
}

// OfficeArtInlineSpContainer 之后是 BLIP 或含内嵌 BLIP 的 FBSE。
// 严格限定于本 PICF 的记录范围，不按正文域里的文件名或 URL 取图。
function blip(pic: Uint8Array) {
  let pos = u16(pic, 4)
  if (u16(pic, 6) === 0x66) {
    const length = pic[pos]
    if (length === undefined) {
      return
    }
    pos += 1 + length
  }
  let limit = pic.length
  for (let i = 0; i < 32 && pos + 8 <= limit; i++) {
    const instance = u16(pic, pos) >>> 4
    const type = u16(pic, pos + 2)
    const end = pos + 8 + u32(pic, pos + 4)
    pos += 8
    if (end > limit) {
      return
    }
    if (type === 0xf007 && end - pos >= 36) {
      limit = end
      pos += 36 + u8(pic, pos + 33)
      continue
    }
    if ([0xf01b, 0xf01d, 0xf01e, 0xf02a].includes(type)) {
      // recInstance 的奇偶区分一份或两份 UID。
      const payload = pos + (instance & 1 ? 32 : 16)
      if (payload < end) {
        return { type, bytes: pic.subarray(payload, end) }
      }
    }
    pos = end
  }
}

export function pictureReader(data: Uint8Array, warnings: Set<string>) {
  const images: Picture[] = []
  const cache = new Map<number, ReturnType<typeof readPicture>>()
  let remaining = 8 * MiB
  function readPicture(offset: number) {
    if (!Number.isInteger(offset) || offset < 0 || !data || offset + 68 > data.length) {
      return
    }
    const size = u32(data, offset)
    if (size < 68 || offset + size > data.length) {
      return
    }
    const pic = data.subarray(offset, offset + size)
    if (u16(pic, 4) < 68 || ![0x64, 0x66].includes(u16(pic, 6))) {
      return
    }
    // PICF 的目标宽高以 twip 计，缩放为千分比。
    const width = (i16(pic, 28) * u16(pic, 32)) / 15000
    const height = (i16(pic, 30) * u16(pic, 34)) / 15000
    const record = blip(pic)
    if (!(width > 0 && height > 0) || !record) {
      return
    }
    const { type, bytes } = record
    if (type === 0xf01b) {
      if (bytes.length < 34) {
        return
      }
      const raw = u32(bytes)
      const saved = u32(bytes, 28)
      if (!raw || raw > remaining || raw > MiB || !saved || 34 + saved > bytes.length) {
        return
      }
      remaining -= raw
      const payload = bytes.subarray(34, 34 + saved)
      let wmf: Uint8Array | undefined
      if (bytes[32] === 0) {
        try {
          wmf = unzlibSync(payload, { out: new Uint8Array(raw) })
        } catch {
          return
        }
      } else if (bytes[32] === 0xfe) {
        wmf = payload
      }
      const metafile = wmf?.length === raw && readWmf(wmf)
      if (metafile) {
        return { image: { metafile }, width, height }
      }
    } else if (bytes.length > 1) {
      const image = { bytes: bytes.subarray(1), display: { width, height } }
      images.push(image)
      return { image, width, height }
    }
  }
  function read(offset: number | undefined) {
    if (offset === undefined) {
      return
    }
    if (!cache.has(offset)) {
      const picture = cache.size < 1000 && readPicture(offset)
      if (!picture) {
        warnings.add('部分 DOC 图片或嵌入对象缺少可显示的预览或超过上限')
      }
      cache.set(offset, picture || undefined)
    }
    return cache.get(offset)
  }
  return { images, read }
}
