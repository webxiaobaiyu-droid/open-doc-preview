import type { Stroke } from '@open-doc-preview/core/model'
import { address, type Band, type GridView, type Viewport } from './grid-index.js'
import type { Cell, Range } from '@open-doc-preview/core/sheet'
import { paintChart } from '../chart.js'

export { address } from './grid-index.js'

type CellBox = ReturnType<typeof visibleBoxes>[number]

const green = '#009b59'
const rule = '#d9dce1'
const metrics = new WeakMap<
  Cell,
  { width: number; font: string; lines: string[]; longest: number; lineHeight: number }
>()
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })

function clip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
}

function textLayout(ctx: CanvasRenderingContext2D, cell: Cell, width: number) {
  // 按未缩放的宽度缓存换行结果，缩放和滚动不会改变单元格的可用宽度。
  const cached = metrics.get(cell)
  if (cached?.width === width) {
    return cached
  }
  const size = cell.size || 14
  const family = String(cell.font || 'Calibri').replace(/["\\\r\n]/g, '')
  const font =
    (cell.italic ? 'italic ' : '') +
    (cell.bold ? 'bold ' : '') +
    size +
    'px "' +
    family +
    '", Arial, "PingFang SC", sans-serif'
  ctx.font = font
  const lines = []
  // CSV 多行字段只度量显示范围和额外一行以判断溢出，查找及复制仍取完整文本。
  for (const paragraph of cell.text.split(/\r?\n/, cell.lineLimit)) {
    if (cell.number !== undefined || !cell.wrap || ctx.measureText(paragraph).width <= width) {
      lines.push(paragraph)
      continue
    }
    let line = ''
    let total = 0
    for (const { segment } of segmenter.segment(paragraph)) {
      const advance = ctx.measureText(segment).width
      if (line && total + advance > width) {
        lines.push(line)
        line = ''
        total = 0
      }
      line += segment
      total += advance
    }
    lines.push(line)
  }
  let longest = 0
  for (const line of lines) {
    longest = Math.max(longest, ctx.measureText(line).width)
  }
  const result = { width, font, lines, longest, lineHeight: size * 1.25 }
  metrics.set(cell, result)
  return result
}

export function textOverflow(
  ctx: CanvasRenderingContext2D,
  cell: Cell,
  width: number,
  height: number,
) {
  const { longest, lines, lineHeight } = textLayout(ctx, cell, width - 5)
  return longest > width - 5 || lines.length * lineHeight > height - 2
}

// 数字可适当压缩，过窄时只画溢出标记。选中时由网格另行显示完整值。
export function numericOverflow(ctx: CanvasRenderingContext2D, cell: Cell, width: number) {
  return cell.number !== undefined && textLayout(ctx, cell, width - 5).longest * 0.65 > width - 5
}

function drawText(ctx: CanvasRenderingContext2D, box: CellBox, unit: number) {
  const { cell, x, y, w, h, left, right } = box
  const { lines, font, longest, lineHeight } = textLayout(ctx, cell, w - 5)
  const center = cell.align === 'center'
  const end = cell.align === 'right'
  const tx = center ? x + w / 2 : end ? x + w - 2.5 : x + 2.5
  const height = lines.length * lineHeight
  const offset =
    cell.vertical === 'top' ? 1 : cell.vertical === 'center' ? (h - height) / 2 : h - height - 1
  const baseline = y + Math.max(0, offset) + lineHeight * 0.5
  const crop = longest > w - 5 || height > h - 2
  if (crop) {
    const start = end || center ? left : x
    const stop = end ? x + w : right
    clip(ctx, start + unit / 2, y, stop - start - unit, h)
  }
  ctx.font = font
  ctx.fillStyle = cell.color || '#090909'
  ctx.textAlign = center ? 'center' : end ? 'right' : 'left'
  for (const [i, line] of lines.entries()) {
    if (i * lineHeight >= h) {
      break
    }
    if (cell.number === undefined) {
      ctx.fillText(line, tx, baseline + i * lineHeight)
    } else {
      const text = numericOverflow(ctx, cell, w) ? '###' : line
      ctx.fillText(text, tx, baseline + i * lineHeight, Math.max(1, w - 5))
    }
  }
  if (crop) {
    ctx.restore()
  }
}

function border(
  ctx: CanvasRenderingContext2D,
  side: Stroke | undefined,
  x: number,
  y: number,
  dx: number,
  dy: number,
  unit: number,
) {
  if (!side?.width) {
    return
  }
  const thickness = Math.max(1, Math.round(side.width / unit)) * unit
  const left = Math.round((x - (dx ? 0 : thickness / 2)) / unit) * unit
  const top = Math.round((y - (dy ? 0 : thickness / 2)) / unit) * unit
  ctx.fillStyle = side.color || '#000'
  ctx.fillRect(left, top, dx || thickness, dy || thickness)
}

// 逐行二分定位可见列，左右各多取一个相邻项，保留从屏幕外溢入的文字。
// 跨行合并区域在每个窗格内只画一次，其他窗格仍需绘制各自可见的部分。
function visibleBoxes(view: GridView, xb: Band, yb: Band) {
  const { index, col, row } = view
  const xs = col.offset
  const ys = row.offset
  const first = xb.indices[0]
  const last = xb.indices.at(-1)
  if (first === undefined || last === undefined) {
    return []
  }
  const seen = new Set<Range>()
  const boxes = []
  for (const r of yb.indices) {
    const entries = index.rows.get(r)
    if (!entries) {
      continue
    }
    let lo = 0
    let hi = entries.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((entries[mid]?.c ?? Infinity) < first) {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    for (let i = Math.max(0, lo - 1); i < entries.length; i++) {
      const entry = entries[i]
      if (!entry) {
        continue
      }
      const { c, cell, merge } = entry
      if (merge && seen.has(merge)) {
        continue
      }
      if (merge) {
        seen.add(merge)
      }
      const x = xs(c) - xb.delta
      const y = ys(merge?.r ?? r) - yb.delta
      const w = xs((merge?.c2 ?? c) + 1) - xs(c)
      const h = ys((merge?.r2 ?? r) + 1) - ys(merge?.r ?? r)
      if (!w || !h) {
        continue
      }
      const overflow = !merge && !cell.wrap && cell.number === undefined
      const prev = entries[i - 1]
      const next = entries[i + 1]
      const left = overflow ? (prev ? xs((prev.merge?.c2 ?? prev.c) + 1) - xb.delta : xb.start) : x
      const right = overflow ? (next ? xs(next.c) - xb.delta : xb.stop) : x + w
      boxes.push({ x, y, w, h, cell, merge, left, right })
      if (c > last) {
        break
      }
    }
  }
  return boxes
}

function drawPane(ctx: CanvasRenderingContext2D, view: GridView, xb: Band, yb: Band, unit: number) {
  const { sheet, col, row, selected, scale } = view
  const xs = col.offset
  const ys = row.offset
  const width = xb.stop - xb.start
  const height = yb.stop - yb.start
  clip(ctx, xb.start, yb.start, width, height)
  if (sheet.showGridLines !== false) {
    ctx.fillStyle = rule
    for (const c of xb.indices) {
      ctx.fillRect(Math.round((xs(c + 1) - xb.delta) / unit) * unit, yb.start, unit, height)
    }
    for (const r of yb.indices) {
      ctx.fillRect(xb.start, Math.round((ys(r + 1) - yb.delta) / unit) * unit, width, unit)
    }
  }
  const boxes = visibleBoxes(view, xb, yb)
  for (const { x, y, w, h, cell, merge } of boxes) {
    if (cell.fill || merge) {
      ctx.fillStyle = cell.fill || 'white'
      const inset = !cell.fill && sheet.showGridLines !== false ? unit : 0
      ctx.fillRect(x + inset, y + inset, Math.max(0, w - inset), Math.max(0, h - inset))
    }
  }
  for (const box of boxes) {
    const bar = box.cell.bar
    if (bar) {
      ctx.fillStyle = bar.color
      const span = Math.max(0, box.w - 4)
      ctx.fillRect(
        box.x + 2 + span * Math.min(bar.start, bar.end),
        box.y + 2,
        span * Math.abs(bar.end - bar.start),
        Math.max(0, box.h - 4),
      )
    }
    if (box.cell.text && !bar?.hideValue) {
      drawText(ctx, box, unit)
    }
    const {
      x,
      y,
      w,
      h,
      cell: { borders },
    } = box
    if (!borders) {
      continue
    }
    border(ctx, borders.left, x, y, 0, h, unit)
    border(ctx, borders.top, x, y, w, 0, unit)
    border(ctx, borders.right, x + w, y, 0, h, unit)
    border(ctx, borders.bottom, x, y + h, w, 0, unit)
  }
  // 跨冻结线的图形按窗格分别平移和裁剪。保留小数坐标，避免缩放后边缘错位。
  for (const drawing of sheet.drawings || []) {
    const x = drawing.x - xb.delta
    const y = drawing.y - yb.delta
    const { width, height, image, chart } = drawing
    if (x >= xb.stop || y >= yb.stop || x + width <= xb.start || y + height <= yb.start) {
      continue
    }
    if (chart) {
      paintChart(ctx, chart, x, y, width, height)
    } else if (image?.bitmap) {
      ctx.drawImage(image.bitmap, x, y, width, height)
    }
  }
  // 引用与普通选区独立，手动移动选区、跨冻结线滚动时仍保留整组合并格标记。
  for (const { r, c, r2, c2, active } of view.citations) {
    const x = xs(c) - xb.delta
    const y = ys(r) - yb.delta
    const w = xs(c2 + 1) - xs(c)
    const h = ys(r2 + 1) - ys(r)
    if (x < xb.stop && y < yb.stop && x + w > xb.start && y + h > yb.start) {
      ctx.fillStyle = active ? '#ffae0080' : '#ffdf0059'
      ctx.fillRect(x, y, w, h)
    }
  }
  const { r, c, r2, c2 } = selected
  const w = xs(c2 + 1) - xs(c)
  const h = ys(r2 + 1) - ys(r)
  if (w && h) {
    const x = xs(c) - xb.delta
    const y = ys(r) - yb.delta
    if (view.match && !view.citations.length) {
      ctx.fillStyle = '#ffbf004d'
      ctx.fillRect(x, y, w, h)
    } else if (view.multiple) {
      ctx.fillStyle = '#009b591a'
      ctx.fillRect(x, y, w, h)
    }
    ctx.lineWidth = 2 / scale
    ctx.strokeStyle = view.match ? '#d96b00' : green
    const inset = Math.min(w / 4, h / 4, 1 / scale)
    ctx.strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset)
  }
  ctx.restore()
}

function drawRuler(
  ctx: CanvasRenderingContext2D,
  axis: Viewport,
  horizontal: boolean,
  view: GridView,
) {
  const { col, row, scale, selected, dpr } = view
  const thickness = horizontal ? row.origin : col.origin
  const { offset, origin, size, position, frozen, limit } = axis
  const length = size * scale
  const pixel = 1 / dpr
  ctx.font = '11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  for (const band of axis.bands) {
    const begin = origin + band.start * scale
    const span = (band.stop - band.start) * scale
    if (horizontal) {
      clip(ctx, begin, 0, span, thickness)
    } else {
      clip(ctx, 0, begin, thickness, span)
    }
    for (const i of band.indices) {
      const start = origin + (offset(i) - band.delta) * scale
      const extent = (offset(i + 1) - offset(i)) * scale
      const middle = start + extent / 2
      const end = Math.round((start + extent) * dpr) / dpr
      const highlight = horizontal
        ? i >= selected.c && i <= selected.c2
        : i >= selected.r && i <= selected.r2
      if (highlight) {
        ctx.fillStyle = '#e0f2e9'
        if (horizontal) {
          ctx.fillRect(start, 0, extent, thickness)
        } else {
          ctx.fillRect(0, start, thickness, extent)
        }
      }
      ctx.fillStyle = rule
      if (horizontal) {
        ctx.fillRect(end, 0, pixel, thickness)
      } else {
        ctx.fillRect(0, end, thickness, pixel)
      }
      if (extent < 12) {
        continue
      }
      ctx.fillStyle = highlight ? '#007748' : '#363c42'
      if (horizontal) {
        ctx.fillText(address(i), middle, thickness / 2, extent - 2)
      } else {
        ctx.fillText(String(i + 1), thickness / 2, middle, thickness - 4)
      }
    }
    ctx.restore()
  }
  ctx.fillStyle = rule
  if (horizontal) {
    ctx.fillRect(0, row.origin - pixel, view.width, pixel)
  } else {
    ctx.fillRect(col.origin - pixel, 0, pixel, view.height)
  }
  if (frozen) {
    ctx.fillStyle = '#8d9aa7'
    if (horizontal) {
      ctx.fillRect(origin + frozen * scale, 0, pixel, view.height)
    } else {
      ctx.fillRect(0, origin + frozen * scale, view.width, pixel)
    }
  }
  if (limit > 0 && length > 40) {
    const thumb = Math.max(24, (length * size) / (size + limit))
    const track = origin + (position / limit) * (length - thumb)
    ctx.fillStyle = '#49576166'
    if (horizontal) {
      ctx.fillRect(track, view.height - 5, thumb, 3)
    } else {
      ctx.fillRect(view.width - 5, track, 3, thumb)
    }
  }
}

export function paintGrid(ctx: CanvasRenderingContext2D, view: GridView) {
  const { col, row, scale, width, height, dpr } = view
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  ctx.textBaseline = 'middle'
  ctx.save()
  ctx.translate(col.origin, row.origin)
  ctx.scale(scale, scale)
  // 缩放后网格线仍占一个画布像素。恢复变换再绘制行列标题，使字号不随表格缩放。
  for (const xb of col.bands) {
    for (const yb of row.bands) {
      drawPane(ctx, view, xb, yb, 1 / (scale * dpr))
    }
  }
  ctx.restore()
  ctx.fillStyle = '#f6f7f9'
  ctx.fillRect(0, 0, width, row.origin)
  ctx.fillRect(0, 0, col.origin, height)
  drawRuler(ctx, col, true, view)
  drawRuler(ctx, row, false, view)
}
