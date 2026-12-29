import { resetTextMetrics } from '../../layout/text/text-metrics.js'
import { PreviewError } from '@open-doc-preview/core/errors'
import type {
  Space,
  Page,
  Engine,
  Fill,
  Picture,
  Presentation,
  Box,
} from '@open-doc-preview/core/model'
import { defaults } from '@open-doc-preview/core/file-limits'
import { archive, main, type Archive } from '@open-doc-preview/core/pptx-parts'
import {
  colors,
  fillStyle,
  templates,
  placeholder,
  simplified,
  type Color,
  type Template,
} from '@open-doc-preview/core/pptx-theme'
import { createLayoutEngine } from '@open-doc-preview/core/flow'
import {
  attr,
  child,
  clamp,
  flag,
  list,
  number,
  refId,
  type relationships,
} from '@open-doc-preview/core/xlsx-xml'
import { slideText } from './slide-text.js'
import { rotateRows } from './slides.js'
import { slideTable } from './slide-table.js'

export type { Color } from '@open-doc-preview/core/pptx-theme'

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
  layout?: Template | undefined
  master?: Template | undefined
  color: Color
  fill: (node: Element | undefined) => Fill | undefined
  pkg: Archive
  links: ReturnType<typeof relationships>
  warnings: Set<string>
}

const emu = 9525
const unsupported = '部分图形、图表或多媒体暂未显示'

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
    throw new PreviewError('幻灯片对象尺寸无效')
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
    throw new PreviewError('幻灯片组合图形嵌套超过 16 层')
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
      throw new PreviewError('幻灯片对象过多')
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
    // 子对象采用组内坐标，先按 chOff / chExt 映射至父画布，再对本组新增的绘制行统一旋转。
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

export function parsePptx(bytes: Uint8Array, limits = defaults): Presentation {
  const engine = createLayoutEngine()
  resetTextMetrics()
  const warnings = new Set<string>()
  const pkg = archive(bytes, warnings, limits)
  const presentation = pkg.xml(main, 'presentation')
  if (!presentation) {
    throw new PreviewError('未找到 PPTX 演示文稿，请检查文件格式')
  }
  const size = child(presentation, 'sldSz')
  const width = size ? number(size, 'cx') / emu : 960
  const height = size ? number(size, 'cy') / emu : 720
  if (Math.min(width, height) < 1 || Math.max(width, height) > 5376) {
    throw new PreviewError('幻灯片尺寸无效或过大')
  }
  const ids = list(child(presentation, 'sldIdLst'), 'sldId')
  if (!ids.length || ids.length > limits.maxPages) {
    throw new PreviewError('演示文稿为空或超过 ' + limits.maxPages + ' 页')
  }
  const refs = pkg.links(main)
  const pages = []
  const seen = new Set<string>()
  const template = templates(pkg)
  const budget = {
    glyphs: 0,
    maxCharacters: limits.maxCharacters,
    objects: 0,
    paragraphs: 0,
    breaks: 0,
    cells: 0,
  }
  for (const id of ids) {
    // p:sldId 同时有 id 与 r:id。只有带命名空间的关系标识符指向幻灯片部件。
    const link = Array.from(id.attributes).find(a => a.localName === 'id' && a.namespaceURI)
    const ref = refs.byId.get(link?.value ?? '')
    if (ref?.type !== 'slide' || !ref.path.startsWith('ppt/slides/') || seen.has(ref.path)) {
      throw new PreviewError('幻灯片引用缺失或重复')
    }
    seen.add(ref.path)
    const root = pkg.xml(ref.path, 'sld')
    const content = child(root, 'cSld')
    const tree = child(content, 'spTree')
    if (!tree) {
      throw new PreviewError('演示文稿缺少幻灯片内容')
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
