import type { Section, Paper, Paragraph, Block, Rule, Stroke } from '../../model/model.js'
import type { Part } from './doc-binary.js'
import { check, i16, properties, u8, u16, u32 } from './doc-binary.js'

export interface DocSection extends Section {
  limit: number
}

type Bounds = { header: number; headerEnd: number; box: number; limit: number }

type ReadStory = (start: number, end: number) => Block[]

const regions = [
  'headereven',
  'headerdefault',
  'footereven',
  'footerdefault',
  'headerfirst',
  'footerfirst',
]
const dimensions = new Map<number, keyof Paper>([
  [0xb01f, 'width'],
  [0xb020, 'height'],
  [0xb021, 'left'],
  [0xb022, 'right'],
  [0x9023, 'top'],
  [0x9024, 'bottom'],
])

// Plcfsed 给出每节的 CP 范围和 WordDocument 内的 SEPX。末节范围可延伸到其他子文档。
export function sectionsOf(word: Uint8Array, part: Part, bodyLength: number): DocSection[] {
  const sed = part(6)
  if (!sed.length) {
    return [{ limit: bodyLength }]
  }
  const n = (sed.length - 4) / 16
  check(Number.isInteger(n) && n > 0 && n <= 4096)
  const sections: DocSection[] = []
  const evenOdd = !!((part(31)[0] ?? 0) & 1)
  for (let i = 0; i < n; i++) {
    const limit = Math.min(bodyLength, u32(sed, 4 * i + 4))
    check(limit > u32(sed, i * 4))
    const pos = u32(sed, 4 * (n + 1) + 12 * i + 2)
    const page = { width: 816, height: 1056, left: 120, right: 120, top: 96, bottom: 96 }
    const section: DocSection = { limit, page, evenOdd, header: 48, footer: 48 }
    let grid = false
    let pitch = 24
    let restart = false
    let number = 1
    if (pos !== 0xffffffff) {
      const end = pos + 2 + u16(word, pos)
      check(end <= word.length)
      for (const [op, v] of properties(word.subarray(pos + 2, end))) {
        const dimension = dimensions.get(op)
        if (dimension) {
          page[dimension] = Math.abs(i16(v)) / 15
        }
        if (op === 0x3009) {
          section.type = ['continuous', 'continuous', 'nextPage', 'evenPage', 'oddPage'][u8(v)]
        }
        if (op === 0x300a) {
          section.titlePage = !!v[0]
        }
        if (op === 0xb017) {
          section.header = u16(v) / 15
        }
        if (op === 0xb018) {
          section.footer = u16(v) / 15
        }
        if (op === 0x3011) {
          restart = !!v[0]
        }
        if (op === 0x501c) {
          number = u16(v)
        }
        if (op === 0x5032) {
          grid = !!u16(v)
        }
        if (op === 0x9031) {
          pitch = i16(v) / 15
        }
      }
    }
    if (restart) {
      section.startNumber = number
    }
    if (grid && pitch > 0) {
      section.pitch = pitch
    }
    check(page.width - page.left - page.right > 1 && page.height - page.top - page.bottom > 1)
    sections.push(section)
    if (limit === bodyLength) {
      break
    }
  }
  check(sections.at(-1)?.limit === bodyLength)
  return sections
}

// 页眉故事中前六个范围是脚注/尾注分隔符。其后每节六种页眉页脚分别向前继承。
// 以形状 ID 将页码文本框连回页脚中的锚点，避免正文末尾混入缓存页码。
export function readHeaders(sections: DocSection[], part: Part, base: Bounds, read: ReadStory) {
  const paragraphs = (a: number, b: number) =>
    read(a, b).filter(block => block.type === 'paragraph')
  const hdd = part(11)
  const shapes = part(41)
  const boxes = part(58)
  const anchors = new Map<number, [number, number]>()
  const boxByShape = new Map<number, [number, number]>()
  const ns = (shapes.length - 4) / 30
  const nb = (boxes.length - 4) / 26
  if (Number.isInteger(ns) && Number.isInteger(nb)) {
    for (let i = 0; i < nb; i++) {
      boxByShape.set(u32(boxes, 4 * (nb + 1) + 22 * i + 14), [
        u32(boxes, 4 * i),
        u32(boxes, 4 * i + 4),
      ])
    }
    for (let i = 0; i < ns; i++) {
      const box = boxByShape.get(u32(shapes, 4 * (ns + 1) + 26 * i))
      if (box) {
        anchors.set(base.header + u32(shapes, 4 * i), box)
      }
    }
  }
  let refs: Record<string, Paragraph[]> = {}
  for (const [i, section] of sections.entries()) {
    refs = { ...refs }
    for (const [j, key] of regions.entries()) {
      const at = 4 * (6 + 6 * i + j)
      if (at + 8 > hdd.length) {
        break
      }
      const begin = base.header + u32(hdd, at)
      const end = base.header + u32(hdd, at + 4)
      if (begin >= end || end > base.headerEnd) {
        continue
      }
      const box = anchors.get(begin)
      if (box && box[1] > box[0] && base.box + box[1] <= base.limit) {
        refs[key] = paragraphs(base.box + box[0], base.box + box[1] - 1).map(p => ({
          ...p,
          align: 'center',
        }))
      } else {
        refs[key] = paragraphs(begin, end - 1)
      }
    }
    section.refs = refs
  }
}

// OfficeArtDggInfo 包含 DggContainer，后跟带故事标记的 DgContainer。
// 这里只提取直线形状的线型和粗细，按 PlcSpaMom 中的 CP、相对位置锚定到段落。
export function lineShapes(spa: Uint8Array, drawings: Uint8Array) {
  const lines = new Map<number, Rule>()
  const n = (spa.length - 4) / 30
  if (!Number.isInteger(n) || n <= 0 || n > 20000 || drawings.length < 8) {
    return lines
  }
  const strokes = new Map<number, Stroke>()
  let records = 0
  function read(start: number, limit: number, depth: number) {
    if (depth > 12) {
      return
    }
    let id
    for (let pos = start; pos + 8 <= limit;) {
      const flags = u16(drawings, pos)
      const type = u16(drawings, pos + 2)
      const size = u32(drawings, pos + 4)
      pos += 8
      const end = pos + size
      if (end > limit || ++records > 50000) {
        return
      }
      if ((flags & 15) === 15) {
        read(pos, end, depth + 1)
      }
      if (type === 0xf00a && size >= 8 && flags >>> 4 === 20) {
        id = u32(drawings, pos)
        strokes.set(id, { width: 1, color: '#000000' })
      }
      if (type === 0xf00b && id) {
        const stroke = strokes.get(id)!
        for (let j = 0; j < flags >>> 4 && pos + 6 <= end; j++, pos += 6) {
          const key = u16(drawings, pos) & 0x3fff
          const value = u32(drawings, pos + 2)
          if (key === 0x1cb) {
            stroke.width = Math.min(100, value / 9525)
          }
          if (key === 0x1c0 && value < 0x1000000) {
            stroke.color =
              'rgb(' + (value & 255) + ',' + ((value >>> 8) & 255) + ',' + (value >>> 16) + ')'
          }
          if (key === 0x1cd && value > 0 && value < 4) {
            const unit = stroke.width / (value === 1 ? 3 : 5)
            stroke.strokes = [unit * (value === 3 ? 3 : 1), unit, unit * (value === 2 ? 3 : 1)]
          }
        }
      }
      pos = end
    }
  }
  const offset = 9 + u32(drawings, 4)
  if (drawings[offset - 1] === 0) {
    read(offset, drawings.length, 0)
  }
  for (let i = 0; i < n; i++) {
    const pos = 4 * (n + 1) + 26 * i
    const stroke = strokes.get(u32(spa, pos))
    if (!stroke) {
      continue
    }
    const x = (u32(spa, pos + 4) | 0) / 15
    const y = (u32(spa, pos + 8) | 0) / 15
    const width = (u32(spa, pos + 12) | 0) / 15 - x
    const height = (u32(spa, pos + 16) | 0) / 15 - y
    if (width > 0 && width <= 4096 && Math.abs(height) < 1) {
      lines.set(u32(spa, 4 * i), { x, y, width, stroke })
    }
  }
  return lines
}
