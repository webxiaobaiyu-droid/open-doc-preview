import { PreviewError } from '../../shared/errors.js'
import { openCfb } from '../../shared/cfb.js'
import { defaults, checkFileSize } from '../../shared/file-limits.js'

export type Stream = ReturnType<typeof records>

export type PptRecord = ReturnType<Stream['at']>

export interface PptBudget {
  units: number
  boxes: number
  glyphs: number
  lines: number
  objects: number
}

export interface TextBox {
  title: boolean
  text: string
}

// MS-PPT 的记录头占 8 字节。recLen 不含记录头，子记录不能跨过父记录的末尾。
function check(valid: unknown): asserts valid {
  if (!valid) {
    throw new PreviewError('PPT 演示文稿损坏，记录或幻灯片引用无效')
  }
}

function records(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u32 = (i: number) => view.getUint32(i, true)
  let remaining = 150000
  function at(offset: number, limit = bytes.length) {
    if (--remaining < 0) {
      throw new PreviewError('PPT 记录过多')
    }
    const start = offset + 8
    check(start <= limit)
    const length = u32(offset + 4)
    const end = start + length
    check(end <= limit)
    const header = u32(offset)
    return { start, end, length, type: header >>> 16, instance: (header >> 4) & 0xfff }
  }
  function* children(parent: PptRecord, onDamage?: () => void) {
    for (let i = parent.start; i < parent.end;) {
      // 图片目录可以单独降级。其内部长度失效时止于最后一条完整记录，不跨界猜测下一个起点。
      if (onDamage && (i + 8 > parent.end || u32(i + 4) > parent.end - i - 8)) {
        onDamage()
        return
      }
      const record = at(i, parent.end)
      yield record
      i = record.end
    }
  }
  return { bytes, view, u32, at, children }
}

// 从 Current User 指向的最近一次保存开始，按编辑链向前补齐未改动的对象。
// 流中可能同时保留多个历史版本，直接顺序扫描会显示重复或已删除的页面。
function directory(user: Uint8Array, stream: Stream) {
  const header = records(user)
  const current = header.at(0)
  check(current.type === 4086 && current.length >= 20)
  const token = header.u32(current.start + 4)
  if (token === 0xf3d1c4df) {
    throw new PreviewError('暂不支持加密的 PPT 文件')
  }
  check(token === 0xe391c05f)
  const { at, u32 } = stream
  const offsets = new Map<number, number>()
  let edit = header.u32(current.start + 8)
  let documentId
  let revisions = 0
  let remaining = 100000
  while (edit) {
    const record = at(edit)
    const { start, length } = record
    check(record.type === 4085 && length >= 28)
    if (length >= 32 && u32(start + 28)) {
      throw new PreviewError('暂不支持加密的 PPT 文件')
    }
    if (++revisions > 256) {
      throw new PreviewError('PPT 保存版本过多')
    }
    documentId ??= u32(start + 16)
    const table = at(u32(start + 12), edit)
    check(table.type === 6002 || table.type === 6001)
    let i = table.start
    while (i < table.end) {
      check(i + 4 <= table.end)
      const entry = u32(i)
      i += 4
      const id = entry & 0xfffff
      const count = entry >>> 20
      check(count && id && i + count * 4 <= table.end)
      remaining -= count
      if (remaining < 0) {
        throw new PreviewError('PPT 对象引用过多')
      }
      for (let n = 0; n < count; n++, i += 4) {
        if (!offsets.has(id + n)) {
          offsets.set(id + n, u32(i))
        }
      }
    }
    const previous = u32(start + 8)
    check(previous < edit)
    edit = previous
  }
  function resolve(id: number, type: number) {
    const offset = offsets.get(id)
    check(offset !== undefined)
    const record = at(offset)
    check(record.type === type)
    return record
  }
  check(documentId !== undefined)
  return { document: resolve(documentId, 1000), slide: (id: number) => resolve(id, 1006) }
}

const unicode = new TextDecoder('utf-16le')

function textRecord(stream: Stream, record: PptRecord, boxes: TextBox[], budget: PptBudget) {
  const { type, start, end, length } = record
  if (type === 3999) {
    check(length === 4)
    if (++budget.boxes > 15000) {
      throw new PreviewError('PPT 文本框过多')
    }
    const kind = stream.u32(start)
    boxes.push({ title: kind === 0 || kind === 6, text: '' })
  } else if (type === 4000 || type === 4008) {
    const box = boxes.at(-1)
    check(box && (type === 4008 || length % 2 === 0))
    budget.units += type === 4008 ? length : length / 2
    if (budget.units > 300000) {
      throw new PreviewError('PPT 文本过长')
    }
    const bytes = stream.bytes.subarray(start, end)
    let text = ''
    if (type === 4000) {
      text = unicode.decode(bytes)
    } else {
      // TextBytesAtom 省去了每个 UTF-16 码元的零高字节。
      for (let i = 0; i < bytes.length; i += 4096) {
        text += String.fromCharCode(...bytes.subarray(i, i + 4096))
      }
    }
    box.text += text
  }
}

function slideList(stream: Stream, document: PptRecord, budget: PptBudget, maxPages: number) {
  const slides: { id: number; outline: TextBox[] }[] = []
  let size
  let drawing
  for (const part of stream.children(document)) {
    if (part.type === 1035) {
      drawing = part
    }
    if (part.type === 1001) {
      check(part.length >= 8)
      // 母版单位是 1/576 英寸，按每英寸 96 像素换算。
      const width = stream.u32(part.start) / 6
      const height = stream.u32(part.start + 4) / 6
      check(width >= 96 && height >= 96 && width <= 5376 && height <= 5376)
      size = { width, height }
    }
    // SlideListWithText 的实例 1 和 2 分别属于母版和备注。
    if (part.type !== 4080 || part.instance !== 0) {
      continue
    }
    for (const record of stream.children(part)) {
      if (record.type === 1011) {
        check(record.length >= 20)
        if (slides.length >= maxPages) {
          throw new PreviewError('PPT 最多支持 ' + maxPages + ' 页')
        }
        slides.push({ id: stream.u32(record.start), outline: [] })
      } else {
        const slide = slides.at(-1)
        if (slide) {
          textRecord(stream, record, slide.outline, budget)
        }
      }
    }
  }
  check(size && slides.length)
  return { size, slides, drawing }
}

// 大纲仅按 OutlineTextRefAtom 的索引取用。备注和未被任何可见对象引用的副本不加入正文。
export function readBoxes(
  stream: Stream,
  items: PptRecord[],
  outline: TextBox[],
  referenced: Set<number>,
  budget: PptBudget,
) {
  const boxes: TextBox[] = []
  for (const item of items) {
    for (const record of stream.children(item)) {
      if (record.type === 3998) {
        check(record.length === 4)
        const index = stream.u32(record.start)
        const box = outline[index]
        check(box && !referenced.has(index))
        referenced.add(index)
        boxes.push({ ...box })
      } else {
        textRecord(stream, record, boxes, budget)
      }
    }
  }
  return boxes.filter(box => box.text.trim())
}

export function readPptRecords(bytes: Uint8Array, limits = defaults) {
  checkFileSize('ppt', bytes.length, limits)
  const file = openCfb(bytes, limits.fileLimitsMiB.ppt)
  const source = file.get('PowerPoint Document')
  const user = file.get('Current User')
  if (!source || !user) {
    throw new PreviewError('未找到 PPT 演示文稿，请检查文件格式和扩展名')
  }
  const stream = records(source)
  const directoryIndex = directory(user, stream)
  const budget = {
    units: 0,
    boxes: 0,
    glyphs: 0,
    maxCharacters: limits.maxCharacters,
    lines: 0,
    objects: 0,
  }
  const { size, slides, drawing } = slideList(
    stream,
    directoryIndex.document,
    budget,
    limits.maxPages,
  )
  const seen = new Set<number>()
  const pages = slides.map(({ id, outline }) => {
    const slide = directoryIndex.slide(id)
    check(!seen.has(slide.start))
    seen.add(slide.start)
    return { slide, outline }
  })
  return { stream, size, pages, drawing, pictures: file.get('Pictures'), budget }
}
