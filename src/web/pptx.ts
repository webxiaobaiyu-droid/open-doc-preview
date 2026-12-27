import type { Space, Page, Engine, Fill, Picture, Chart, Presentation, Box } from './model.js'
import { strFromU8, unzipSync } from './fflate.js'
import { readChart } from './chart.js'
import { checkFileSize, MiB } from './file-limits.js'
import { mediaViews } from './zip-media.js'
import { fallback } from './flow.js'
import { attr, child, clamp, flag, list, number, refId, relationships } from './xlsx-xml.js'
import { slideText } from './slide-text.js'
import { rotateRows } from './slides.js'
import { slideTable } from './slide-table.js'

type Reference = { type: string; path: string } | undefined

type Archive = ReturnType<typeof archive>

export type Color = ReturnType<typeof colors>

interface Placeholder {
  type: string
  transform?: Element
}

interface Template {
  root?: Element
  content?: Element
  byIndex: Map<number, Placeholder>
  byType: Map<string, Placeholder>
  links: ReturnType<typeof relationships>
}

export interface SlideBudget {
  glyphs: number
  objects: number
  paragraphs: number
  breaks: number
  cells: number
}

export interface SlideContext {
  page: Page
  engine: Engine
  budget: SlideBudget
  layout?: Template
  master?: Template
  color: Color
  fill: (node: Element | undefined) => Fill | undefined
  pkg: Archive
  links: ReturnType<typeof relationships>
  warnings: Set<string>
}

const emu = 9525
const mediaLimitMiB = 100
const main = 'ppt/presentation.xml'
const unsupported = '部分图形、图表或多媒体暂未显示'
const simplified = '部分幻灯片样式已简化'

// 排除讲者备注、嵌入程序等无关部件。解压前分别限制 XML 和位图字节，再复用 pictureStore 的像素预算。
function archive(bytes: Uint8Array, warnings: Set<string>) {
  checkFileSize('pptx', bytes.length)
  const seen = new Set<string>()
  let entries = 0
  let xmlSize = 0
  let mediaSize = 0
  let views: Map<number, Uint8Array> | undefined
  const stored = new Map<string, Uint8Array>()
  const parts = unzipSync(bytes, {
    filter({ name, originalSize, size, compression }) {
      if (++entries > 10000) {
        throw Error('演示文稿资源过多')
      }
      const media = /^ppt\/media\/[^/]+\.(png|jpe?g)$/i.test(name)
      if (
        !media &&
        name !== main &&
        name !== 'ppt/_rels/presentation.xml.rels' &&
        !/^ppt\/(slides|slideLayouts|slideMasters|theme|charts)\/(_rels\/)?[^/]+\.xml(\.rels)?$/.test(
          name,
        )
      ) {
        return false
      }
      if (seen.has(name) || (compression === 0 && size !== originalSize)) {
        throw Error('演示文稿资源重复或大小异常')
      }
      seen.add(name)
      if (media) {
        mediaSize += originalSize
        if (mediaSize > mediaLimitMiB * MiB) {
          warnings.add('图片解压总量超过 ' + mediaLimitMiB + ' MB，部分图片未显示')
          return false
        }
        // 存储模式的大图复用包内字节。压缩条目仍由解压器处理，取图时核对文件头。
        if (compression === 0 && size >= 8 * MiB) {
          views ??= mediaViews(bytes)
          const view = views.get(entries)
          if (view?.length === size) {
            stored.set(name, view)
            return false
          }
        }
      } else {
        xmlSize += originalSize
        if (originalSize > 2 * MiB || xmlSize > 12 * MiB) {
          throw Error('演示文稿 XML 过大，单个部件限 2 MB，合计限 12 MB')
        }
      }
      return true
    },
  })
  let retained = 0
  for (const view of stored.values()) {
    retained += view.length
  }
  for (const [name, view] of stored) {
    parts[name] = retained * 2 >= bytes.buffer.byteLength ? view : new Uint8Array(view)
  }

  function xml(path: string, rootName: string) {
    if (!parts[path]) {
      return
    }
    const source = strFromU8(parts[path])
    if (/<!DOCTYPE/i.test(source)) {
      throw Error('不支持包含 DTD 的演示文稿')
    }
    const root = new DOMParser().parseFromString(source, 'application/xml').documentElement
    if (root.localName !== rootName || root.getElementsByTagNameNS('*', 'parsererror').length) {
      throw Error('演示文稿 XML 无法解析')
    }
    return root
  }

  function links(path: string) {
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    const rels = xml(dir + '_rels/' + path.slice(dir.length) + '.rels', 'Relationships')
    return relationships(rels, dir)
  }

  const images = new Map<string, Picture>()
  function picture(ref: Reference) {
    if (ref?.type !== 'image' || !ref.path.startsWith('ppt/media/')) {
      return
    }
    const bytes = parts[ref.path]
    const png = bytes?.[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
    const jpeg = bytes?.[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    if (!png && !jpeg) {
      return
    }
    if (!images.has(ref.path)) {
      if (images.size >= 1000) {
        throw Error('演示文稿图片过多')
      }
      images.set(ref.path, { bytes })
    }
    return images.get(ref.path)
  }
  const charts = new Map<string, Chart | undefined>()
  let points = 0
  function chart(ref: Reference) {
    if (ref?.type !== 'chart' || !ref.path.startsWith('ppt/charts/') || !parts[ref.path]) {
      warnings.add('图表引用缺失或为外链，未显示')
      return
    }
    if (!charts.has(ref.path)) {
      charts.set(ref.path, readChart(parts[ref.path], warnings))
    }
    const data = charts.get(ref.path)
    if (data) {
      points += data.categories.length * data.series.length
      if (points > 150000) {
        throw Error('演示文稿图表数据点过多')
      }
      return { chart: data }
    }
  }
  return { xml, links, picture, chart, images }
}

const defaultColors = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '44546A',
  lt2: 'E7E6E6',
  accent1: '4472C4',
  accent2: 'ED7D31',
  accent3: 'A5A5A5',
  accent4: 'FFC000',
  accent5: '5B9BD5',
  accent6: '70AD47',
}

// PowerPoint 渐变可用同一主题色的不同亮度作色标。按文档次序应用变换，保留色相和饱和度。
function transformColor(hex: string, node: Element | undefined) {
  if (!node?.childElementCount) {
    return '#' + hex
  }
  let rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  let alpha = 1
  for (const part of node.children) {
    const op = part.localName
    const n = number(part, 'val', 100000) / 100000
    if (op === 'lumMod' || op === 'lumOff') {
      const light = (Math.max(...rgb) + Math.min(...rgb)) / 2
      const next = clamp(op === 'lumMod' ? light * n : light + n, 0, 1)
      const base = Math.min(light, 1 - light)
      const scale = base > 0 ? Math.min(next, 1 - next) / base : 0
      rgb = rgb.map(channel => next + (channel - light) * scale)
    } else if (op === 'shade' || op === 'tint') {
      const ratio = clamp(n, 0, 1)
      rgb = rgb.map(channel => channel * ratio + (op === 'tint' ? 1 - ratio : 0))
    } else if (op === 'alpha') {
      alpha = clamp(n, 0, 1)
    }
  }
  const byte = (n: number) =>
    Math.round(clamp(n, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0')
  return '#' + rgb.map(byte).join('') + (alpha < 1 ? byte(alpha) : '')
}

function colors(theme: Element | undefined, master: Element | undefined) {
  const scheme = child(child(theme, 'themeElements'), 'clrScheme')
  const palette = new Map<string, string>()
  for (const [key, fallback] of Object.entries(defaultColors)) {
    const node = child(scheme, key)?.firstElementChild
    const hex = attr(node, 'lastClr') || attr(node, 'val')
    palette.set(key, /^[0-9a-f]{6}$/i.test(hex ?? '') && hex ? hex : fallback)
  }
  const map = child(master, 'clrMap')
  for (const [slot, key] of Object.entries({ tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2' })) {
    palette.set(slot, palette.get(attr(map, slot) ?? '') || palette.get(key)!)
  }
  return (parent: Element | null | undefined, fallback?: string) => {
    const hex =
      attr(child(parent, 'srgbClr'), 'val') ||
      attr(child(parent, 'sysClr'), 'lastClr') ||
      palette.get(attr(child(parent, 'schemeClr'), 'val') || fallback || '')
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) {
      const node = child(parent, 'srgbClr') || child(parent, 'sysClr') || child(parent, 'schemeClr')
      return transformColor(hex, node)
    }
  }
}

function fillStyle(props: Element | undefined, color: Color, warnings: Set<string>) {
  const gradient = child(props, 'gradFill')
  if (!gradient) {
    return color(child(props, 'solidFill'))
  }
  const line = child(gradient, 'lin')
  const nodes = list(child(gradient, 'gsLst'), 'gs')
  if (nodes.length > 256) {
    warnings.add(simplified)
    return color(nodes[0])
  }
  const stops = nodes
    .map(stop => ({
      position: clamp(number(stop, 'pos') / 100000, 0, 1),
      color: color(stop),
    }))
    .filter((stop): stop is { position: number; color: string } => !!stop.color)
    .sort((a, b) => a.position - b.position)
  if (!line || stops.length < 2) {
    warnings.add(simplified)
    return stops[0]?.color
  }
  return { angle: (number(line, 'ang') / 60000) % 360, scaled: flag(attr(line, 'scaled')), stops }
}

function placeholder(shape: Element) {
  return child(child(child(shape, 'nvSpPr'), 'nvPr'), 'ph')
}

// 常用标题和正文占位符往往只保存 idx；位置依次从版式与母版映射，避免把占位文字当作幻灯片正文。
function templates(pkg: Archive) {
  const cache = new Map<string, Template>()
  return (path: string | undefined, name: string) => {
    if (!path) {
      return
    }
    if (cache.has(path)) {
      return cache.get(path)
    }
    const root = pkg.xml(path, name)
    const content = child(root, 'cSld')
    const byIndex = new Map<number, Placeholder>()
    const byType = new Map<string, Placeholder>()
    for (const shape of list(child(content, 'spTree'), 'sp')) {
      const ph = placeholder(shape)
      if (ph) {
        const type = attr(ph, 'type') || 'obj'
        const record = { type, transform: child(child(shape, 'spPr'), 'xfrm') }
        byIndex.set(number(ph, 'idx'), record)
        byType.set(type, record)
      }
    }
    const result = { root, content, byIndex, byType, links: pkg.links(path) }
    cache.set(path, result)
    return result
  }
}

function bounds(transform: Element | undefined, parent: Space) {
  const off = child(transform, 'off')
  const ext = child(transform, 'ext')
  if (!ext) {
    return
  }
  const x = parent.x + number(off, 'x') * parent.sx
  const y = parent.y + number(off, 'y') * parent.sy
  const width = number(ext, 'cx') * parent.sx
  const height = number(ext, 'cy') * parent.sy
  if (width < 0 || height < 0 || !(Math.abs(x) + Math.abs(y) + width + height <= 100000)) {
    throw Error('幻灯片对象尺寸无效')
  }
  return { x, y, width, height }
}

function style(
  ctx: SlideContext,
  shape: Element,
  props: Element | undefined,
  box: Box,
  transform: Element | undefined,
) {
  const { color, warnings, page } = ctx
  const type =
    attr(child(props, 'prstGeom'), 'prst') || (shape.localName === 'cxnSp' ? 'line' : 'rect')
  const refs = child(shape, 'style')
  const getColor = (node: Element | undefined, ref: string) =>
    child(node, 'noFill')
      ? null
      : color(child(node, 'solidFill')) ||
        (number(child(refs, ref), 'idx') ? color(child(refs, ref)) : null)
  const line = child(props, 'ln')
  const fill = ctx.fill(props) || getColor(props, 'fillRef')
  const stroke = getColor(line, 'lnRef')
  const weight = clamp(number(line, 'w', 12700) / emu, 0, 100)
  const reverse = flag(attr(transform, 'flipH')) !== flag(attr(transform, 'flipV'))
  if (
    child(props, 'blipFill') ||
    child(props, 'custGeom') ||
    !['rect', 'roundRect', 'ellipse', 'line', 'triangle', 'straightConnector1'].includes(type)
  ) {
    warnings.add(simplified)
  }
  if (fill || stroke) {
    page.rows.push({
      y: box.y,
      height: box.height,
      baseline: box.y,
      shape: {
        ...box,
        type: type === 'straightConnector1' ? 'line' : type,
        fill,
        stroke,
        weight,
        reverse,
      },
      items: [],
    })
  }
}

function addImage(page: Page, box: Box, image: Picture) {
  page.rows.push({
    items: [{ ...box, image }],
    baseline: box.y + box.height,
    y: box.y,
    height: box.height,
  })
}

function graphic(ctx: SlideContext, shape: Element, box: Box) {
  const data = child(child(shape, 'graphic'), 'graphicData')
  const table = child(data, 'tbl')
  const chart = child(data, 'chart')
  if (table && box.width && box.height) {
    slideTable(ctx, table, box)
  } else if (chart && box.width && box.height) {
    const image = ctx.pkg.chart(ctx.links.byId.get(refId(chart) ?? ''))
    if (image) {
      addImage(ctx.page, box, image)
    }
  } else {
    ctx.warnings.add(unsupported)
  }
}

function objects(ctx: SlideContext, tree: Element, parent: Space, depth = 0) {
  const { page, layout, master, budget, warnings, pkg, links } = ctx
  if (depth > 16) {
    throw Error('幻灯片组合图形嵌套超过 16 层')
  }
  for (const shape of tree.children) {
    const kind = shape.localName
    if (!['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame'].includes(kind)) {
      if (!['nvGrpSpPr', 'grpSpPr', 'extLst'].includes(kind)) {
        warnings.add(unsupported)
      }
      continue
    }
    if (++budget.objects > 20000) {
      throw Error('幻灯片对象过多')
    }
    const props =
      kind === 'graphicFrame' ? shape : child(shape, kind === 'grpSp' ? 'grpSpPr' : 'spPr')
    const ph = placeholder(shape)
    const inherited = ph && layout?.byIndex.get(number(ph, 'idx'))
    const type = attr(ph, 'type') || inherited?.type || (ph ? 'obj' : '')
    const slot =
      type === 'ctrTitle' ? 'title' : type === 'obj' || type === 'subTitle' ? 'body' : type
    const transform =
      child(props, 'xfrm') || inherited?.transform || master?.byType.get(slot)?.transform
    let box = bounds(transform, parent)
    const start = page.rows.length
    if (!box) {
      if (!child(shape, 'txBody')) {
        warnings.add(unsupported)
        continue
      }
      warnings.add(simplified)
      const title = type === 'title' || type === 'ctrTitle'
      box = {
        x: page.width * 0.05,
        y: page.height * (title ? 0.05 : 0.25),
        width: page.width * 0.9,
        height: page.height * (title ? 0.17 : 0.7),
      }
    }
    if (kind === 'grpSp') {
      const origin = child(transform, 'chOff')
      const size = child(transform, 'chExt')
      const sx = box.width / number(size, 'cx')
      const sy = box.height / number(size, 'cy')
      if (!(sx > 0 && sy > 0 && Number.isFinite(sx + sy))) {
        warnings.add(unsupported)
        continue
      }
      objects(
        ctx,
        shape,
        { x: box.x - number(origin, 'x') * sx, y: box.y - number(origin, 'y') * sy, sx, sy },
        depth + 1,
      )
    } else if (kind === 'graphicFrame') {
      graphic(ctx, shape, box)
    } else if (kind === 'pic') {
      const blip = child(child(shape, 'blipFill'), 'blip')
      const image = pkg.picture(links.byId.get(refId(blip, 'embed') ?? ''))
      if (!image || !box.width || !box.height) {
        warnings.add('部分图片损坏、格式不支持或为外链，未显示')
        continue
      }
      addImage(page, box, image)
    } else {
      style(ctx, shape, props, box, transform)
      slideText(ctx, shape, box, type)
    }
    rotateRows(page, start, box, number(transform, 'rot') / 60000)
  }
}

export function parsePptx(bytes: Uint8Array, engine: Engine = fallback()): Presentation {
  const warnings = new Set<string>()
  const pkg = archive(bytes, warnings)
  const presentation = pkg.xml(main, 'presentation')
  if (!presentation) {
    throw Error('未找到 PPTX 演示文稿，请检查文件格式')
  }
  const size = child(presentation, 'sldSz')
  const width = size ? number(size, 'cx') / emu : 960
  const height = size ? number(size, 'cy') / emu : 720
  if (Math.min(width, height) < 1 || Math.max(width, height) > 5376) {
    throw Error('幻灯片尺寸无效或过大')
  }
  const ids = list(child(presentation, 'sldIdLst'), 'sldId')
  if (!ids.length || ids.length > 300) {
    throw Error('演示文稿为空或超过 300 页')
  }
  const refs = pkg.links(main)
  const pages = []
  const seen = new Set<string>()
  const template = templates(pkg)
  const budget = { glyphs: 0, objects: 0, paragraphs: 0, breaks: 0, cells: 0 }
  for (const id of ids) {
    // p:sldId 同时有 id 与 r:id。只有带命名空间的关系标识符指向幻灯片部件。
    const link = Array.from(id.attributes).find(a => a.localName === 'id' && a.namespaceURI)
    const ref = refs.byId.get(link?.value ?? '')
    if (ref?.type !== 'slide' || !ref.path.startsWith('ppt/slides/') || seen.has(ref.path)) {
      throw Error('幻灯片引用缺失或重复')
    }
    seen.add(ref.path)
    const root = pkg.xml(ref.path, 'sld')
    const content = child(root, 'cSld')
    const tree = child(content, 'spTree')
    if (!tree) {
      throw Error('演示文稿缺少幻灯片内容')
    }
    const links = pkg.links(ref.path)
    const layout = template(links.byType.get('slideLayout'), 'sldLayout')
    const master = template(layout?.links.byType.get('slideMaster'), 'sldMaster')
    const theme = template(master?.links.byType.get('theme') || refs.byType.get('theme'), 'theme')
    const color = colors(theme?.root, master?.root)
    const bg = child(content, 'bg') || child(layout?.content, 'bg') || child(master?.content, 'bg')
    const fill = (props: Element | undefined) => fillStyle(props, color, warnings)
    const background = fill(child(bg, 'bgPr')) || color(child(bg, 'bgRef'))
    const page: Page = {
      width,
      height,
      rows: [],
      cells: background ? [{ x: 0, y: 0, width, height, fill: background, borders: {} }] : [],
    }
    if ((bg && !background) || child(root, 'timing') || child(root, 'transition')) {
      warnings.add(simplified)
    }
    objects({ page, engine, budget, layout, master, color, fill, pkg, links, warnings }, tree, {
      x: 0,
      y: 0,
      sx: 1 / emu,
      sy: 1 / emu,
    })
    pages.push(page)
  }
  return { pages, images: [...pkg.images.values()], warnings: [...warnings] }
}
