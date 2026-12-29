import { PreviewError } from '@open-doc-preview/core/errors'
import type { Page, Picture, Box, Space } from '@open-doc-preview/core/model'
import type { Stream, PptRecord, PptBudget } from '@open-doc-preview/core/ppt-records'
import { blip, properties } from '@open-doc-preview/core/officeart'
import { rotateRows } from './slides.js'

type Library = ReturnType<typeof pictureLibrary>

type AddText = (items: PptRecord[], box?: Box) => void

interface Art {
  props: Map<number, number>
  text: PptRecord[]
  flags: number
  type: number
  box?: Box | undefined
  origin?: Box | undefined
  angle: number
  hidden: boolean
}

// 每份保存版本有自己的 BStore，图片属性从 1 开始引用。只解码可见对象实际使用的图片。
export function pictureLibrary(
  stream: Stream,
  drawing: PptRecord | undefined,
  pictures: Uint8Array | undefined,
  warnings: Set<string>,
) {
  const refs: PptRecord[] = []
  const cache = new Map<number, Picture | null>()
  const images: Picture[] = []
  const onDamage = () => warnings.add('PPT 图片目录损坏，部分图片未显示')
  function visit(parent: PptRecord, type: number) {
    for (const part of stream.children(parent, onDamage)) {
      if (part.type !== type) {
        continue
      }
      if (type === 0xf001) {
        for (const entry of stream.children(part, onDamage)) {
          refs.push(entry)
        }
      } else {
        visit(part, 0xf001)
      }
    }
  }
  if (drawing) {
    visit(drawing, 0xf000)
  }
  function get(index: number) {
    if (cache.has(index)) {
      return cache.get(index)
    }
    const entry = refs[index - 1]
    const data = entry && blip(stream.bytes, entry.start - 8, entry.end, pictures)
    if (!data || images.length >= 1000) {
      warnings.add('部分 PPT 图片缺失、损坏或超过上限，只显示内嵌的 PNG 和 JPEG')
      cache.set(index, null)
      return
    }
    const image = { bytes: data }
    images.push(image)
    cache.set(index, image)
    return image
  }
  return { images, get }
}

function coordinates(view: DataView, record: PptRecord) {
  const { start, length, type } = record
  if (length !== 8 && length !== 16) {
    return
  }
  const n = (i: number) =>
    length === 8 ? view.getInt16(start + 2 * i, true) : view.getInt32(start + 4 * i, true)
  // PPT ClientAnchor 为上、左、右、下，OfficeArt ChildAnchor 和 FSPGR 为左、上、右、下。
  const x = n(type === 0xf010 ? 1 : 0)
  const y = n(type === 0xf010 ? 0 : 1)
  return { x, y, width: n(2) - x, height: n(3) - y }
}

function place(rect: Box | undefined, parent: Space | undefined) {
  if (!rect || !parent) {
    return
  }
  const x = parent.x + rect.x * parent.sx
  const y = parent.y + rect.y * parent.sy
  const width = rect.width * parent.sx
  const height = rect.height * parent.sy
  if (width >= 0 && height >= 0 && Math.abs(x) + Math.abs(y) + width + height <= 100000) {
    return { x, y, width, height }
  }
}

function groupSpace(box: Box | undefined, origin: Box | undefined) {
  if (box?.width && box.height && origin && origin.width > 0 && origin.height > 0) {
    const sx = box.width / origin.width
    const sy = box.height / origin.height
    return { x: box.x - origin.x * sx, y: box.y - origin.y * sy, sx, sy }
  }
}

function rgb(value: number | undefined, scheme: number[], fallback: string) {
  if (value == null) {
    return fallback
  }
  if (value & 0x08000000) {
    value = scheme[value & 255]
  }
  if (value == null || value >>> 24) {
    return fallback
  }
  return (
    '#' +
    [value & 255, (value >>> 8) & 255, value >>> 16]
      .map(n => n.toString(16).padStart(2, '0'))
      .join('')
  )
}

function enabled(value: number | undefined, mask: number, fallback: boolean) {
  return value != null && value & (mask << 16) ? !!(value & mask) : fallback
}

const shapes = new Map([
  [1, 'rect'],
  [2, 'roundRect'],
  [3, 'ellipse'],
  [5, 'triangle'],
  [20, 'line'],
  [32, 'line'],
  [202, 'rect'],
])

function paintObject(
  page: Page,
  art: Art,
  library: Library,
  scheme: number[],
  warnings: Set<string>,
) {
  const { box, type, flags, props } = art
  if (!box) {
    return
  }
  const picture = props.get(0x104) || props.get(0x186)
  if (picture || type === 75) {
    const image = library.get(picture ?? 0)
    if (image && box.width && box.height) {
      page.rows.push({
        y: box.y,
        height: box.height,
        baseline: box.y + box.height,
        items: [{ ...box, image }],
      })
    }
    return
  }
  const kind = shapes.get(type)
  if (!kind) {
    if (type || !art.text.length) {
      warnings.add('部分 PPT 自定义图形未显示')
    }
    return
  }
  const fill = enabled(props.get(0x1bf), 16, props.has(0x181))
    ? rgb(props.get(0x181), scheme, '#FFFFFF')
    : null
  const stroke = enabled(props.get(0x1ff), 8, props.has(0x1c0) || kind === 'line')
    ? rgb(props.get(0x1c0), scheme, '#263349')
    : null
  const weight = Math.min(100, (props.get(0x1cb) ?? 12700) / 9525)
  const reverse = !!(flags & 0x40) !== !!(flags & 0x80)
  if (fill || stroke) {
    page.rows.push({
      y: box.y,
      height: box.height,
      baseline: box.y,
      shape: { ...box, type: kind, fill, stroke, weight, reverse },
      items: [],
    })
  }
}

function readShape(
  stream: Stream,
  part: PptRecord,
  parent: Space | undefined,
  warnings: Set<string>,
) {
  const art: Art = { angle: 0, hidden: false, props: new Map(), text: [], flags: 0, type: 0 }
  for (const item of stream.children(part)) {
    const { type, start, end, length, instance } = item
    if (type === 0xf00a && length >= 8) {
      art.type = instance
      art.flags = stream.u32(start + 4)
    } else if (type === 0xf009) {
      art.origin = coordinates(stream.view, item)
    } else if (type === 0xf010 || type === 0xf00f) {
      art.box = place(coordinates(stream.view, item), parent)
      if (!art.box) {
        warnings.add('部分 PPT 对象坐标无效')
      }
    } else if (type === 0xf00d) {
      art.text.push(item)
    } else if (type === 0xf00b || type === 0xf121 || type === 0xf122) {
      const values = properties(stream.bytes, instance, start, end)
      if (!values) {
        warnings.add('部分 PPT 图形属性损坏')
        continue
      }
      for (const [key, value] of values) {
        art.props.set(key, value)
      }
    }
  }
  art.angle = ((art.props.get(4) ?? 0) | 0) / 65536
  // OfficeArt 对接近四分之一圈的旋转交换锚框宽高。还原到旋转前的矩形再排字并围绕中心旋转。
  if (art.box && Math.abs(Math.round(art.angle / 90)) % 2 === 1) {
    const { x, y, width, height } = art.box
    const shift = (width - height) / 2
    art.box = { x: x + shift, y: y - shift, width: height, height: width }
  }
  art.hidden = !!(art.flags & 8) || enabled(art.props.get(0x3bf), 2, false)
  return art
}

// 仅进入当前页的 PPDrawing，按 SpContainer 顺序追加行，图形内的文本和图片共享旋转中心。
export function slideDrawing(
  stream: Stream,
  slide: PptRecord,
  page: Page,
  library: Library,
  budget: PptBudget,
  warnings: Set<string>,
  addText: AddText,
) {
  const scheme: number[] = []
  const parts = [...stream.children(slide)]
  const palette = parts.find(part => part.type === 2032 && part.instance === 1 && part.length >= 32)
  if (palette) {
    for (let i = 0; i < 8; i++) {
      scheme.push(stream.u32(palette.start + 4 * i))
    }
  }
  function visit(container: PptRecord, parent: Space | undefined, depth: number) {
    if (depth > 32) {
      throw new PreviewError('PPT 组合图形嵌套过深')
    }
    const start = page.rows.length
    let group
    for (const item of stream.children(container)) {
      if (item.type === 0xf002 || item.type === 0xf003) {
        visit(item, parent, depth + 1)
        continue
      }
      if (item.type !== 0xf004) {
        continue
      }
      if (++budget.objects > 20000) {
        throw new PreviewError('PPT 图形对象超过 2 万个')
      }
      const art = readShape(stream, item, parent, warnings)
      const { flags, props, box, hidden } = art
      if (flags & 0x400) {
        // 背景通常在 SpgrContainer 后面，以独立背景层处理，避免盖住前面的正文。
        if (!hidden && props.has(0x181)) {
          const fill = rgb(props.get(0x181), scheme, '#FFFFFF')
          page.cells.push({ x: 0, y: 0, width: page.width, height: page.height, fill, borders: {} })
        }
        continue
      }
      if (flags & 1) {
        if (hidden) {
          return
        }
        if (!(flags & 4)) {
          group = art
          parent = groupSpace(box, art.origin)
          if (!parent) {
            warnings.add('部分 PPT 组合图形坐标缺失')
          }
        }
        continue
      }
      if (hidden) {
        continue
      }
      const first = page.rows.length
      if (box) {
        paintObject(page, art, library, scheme, warnings)
      }
      if (art.text.length) {
        addText(art.text, box)
      }
      if (box) {
        rotateRows(page, first, box, art.angle)
      }
    }
    if (group?.box) {
      rotateRows(page, start, group.box, group.angle)
    }
  }
  for (const item of parts) {
    if (item.type === 1036) {
      visit(item, { x: 0, y: 0, sx: 1 / 6, sy: 1 / 6 }, 0)
    }
  }
}
