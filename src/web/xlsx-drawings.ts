import type { Picture, Chart } from './model.js'
import type { Archive, SheetPart } from './xlsx.js'
import { readChart } from './chart.js'
import { child, maxCols, maxRows, number, refId, relationships } from './xlsx-xml.js'

type Axis = ReturnType<typeof axis>

const emu = 9525 // 每英寸 914400 EMU，按 96 CSS px 换算。
const skipped = '部分图片或图形未显示，支持工作簿内嵌的 PNG 和 JPEG'
const noChart = '图表引用失效或指向外链，无法预览'
const dir = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)
const rels = (path: string) => dir(path) + '_rels/' + path.slice(dir(path).length) + '.rels'

// 按需累加行高或列宽，把锚点转换为网格坐标。隐藏行列的尺寸为 0，必须保留。
function axis(sizes: number[], fallback: number, limit: number, name: string) {
  const offsets = [0]

  function advance() {
    const i = offsets.length - 1
    offsets.push(offsets[i] + (sizes[i] ?? fallback))
  }

  function at(marker: Element | undefined) {
    const index = Number(child(marker, name)?.textContent)
    if (!Number.isInteger(index) || index < 0 || index >= limit) {
      return NaN
    }
    while (offsets.length <= index) {
      advance()
    }
    return offsets[index] + Number(child(marker, name + 'Off')?.textContent || 0) / emu
  }

  function cover(pixel: number) {
    while (offsets.length <= limit && offsets.at(-1)! < pixel) {
      advance()
    }
    return offsets.length - 1
  }

  return { at, cover }
}

function frame(anchor: Element, columns: Axis, rows: Axis) {
  // 绝对锚点用 pos 定位，单格和双格锚点用 from。双格锚点还需用 to 反推尺寸。
  const pos = child(anchor, 'pos')
  const from = child(anchor, 'from')
  const to = child(anchor, 'to')
  const ext = child(anchor, 'ext')
  const x = pos ? number(pos, 'x') / emu : columns.at(from)
  const y = pos ? number(pos, 'y') / emu : rows.at(from)
  const width = to ? columns.at(to) - x : number(ext, 'cx') / emu
  const height = to ? rows.at(to) - y : number(ext, 'cy') / emu
  if (
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    Number.isSafeInteger(Math.ceil(x + y + width + height))
  ) {
    return { x, y, width, height }
  }
}

export function readDrawings(
  { load, xml, bytes }: Archive,
  parts: SheetPart[],
  warnings: Set<string>,
) {
  if (!parts.length) {
    return []
  }

  function links(path: string) {
    return relationships(xml(rels(path), 'Relationships'), dir(path)).byId
  }

  // 沿工作表、绘图、媒体的引用逐层批量加载，每层只扫描一次压缩包。
  load(parts.map(part => rels(part.path)))
  const sources = []
  for (const part of parts) {
    const link = links(part.path).get(part.id ?? '')
    if (link?.type === 'drawing') {
      sources.push({ ...part, path: link.path })
    } else {
      warnings.add(skipped)
    }
  }
  load(sources.flatMap(({ path }) => [path, rels(path)]))
  const pending = []
  let budget = 10000
  for (const { sheet, path, defaultWidth, defaultHeight } of sources) {
    const drawing = xml(path, 'wsDr')
    const byId = links(path)
    if (!drawing) {
      warnings.add(skipped)
    }
    const columns = axis(sheet.widths, defaultWidth, maxCols, 'col')
    const rows = axis(sheet.heights, defaultHeight, maxRows, 'row')
    for (const anchor of drawing?.children ?? []) {
      if (--budget < 0) {
        throw Error('工作簿图形过多')
      }
      const pic = child(anchor, 'pic')
      const blip = child(child(pic, 'blipFill'), 'blip')
      const chart = child(anchor, 'graphicFrame')?.getElementsByTagNameNS('*', 'chart')[0]
      const link = byId.get((chart ? refId(chart) : refId(blip, 'embed')) ?? '')
      const box = frame(anchor, columns, rows)
      if (!box || link?.type !== (chart ? 'chart' : 'image')) {
        warnings.add(chart ? noChart : skipped)
        continue
      }
      sheet.cols = Math.max(sheet.cols, columns.cover(box.x + box.width))
      sheet.rows = Math.max(sheet.rows, rows.cover(box.y + box.height))
      pending.push({ sheet, box, ...link })
    }
  }
  load(pending.map(item => item.path))
  const images = new Map<string, Picture>()
  const charts = new Map<string, Chart | undefined>()
  for (const { sheet, box, path, type } of pending) {
    const data = bytes(path)
    if (!data) {
      warnings.add(type === 'chart' ? noChart : skipped)
    } else if (type === 'chart') {
      if (!charts.has(path)) {
        charts.set(path, readChart(data, warnings))
      }
      const chart = charts.get(path)
      if (chart) {
        sheet.drawings.push({ ...box, chart })
      }
    } else {
      const image = images.get(path) ?? { bytes: data }
      images.set(path, image)
      sheet.drawings.push({ ...box, image })
    }
  }
  return [...images.values()]
}
