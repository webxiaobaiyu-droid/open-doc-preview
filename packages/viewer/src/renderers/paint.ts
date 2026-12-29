import type { PaintedCell, Page, Stroke, Highlights } from '@open-doc-preview/core/model'
import { paintChart } from './chart.js'
import { paintMetafile } from './word/doc-metafile.js'
import { paintShape, slideFill } from './powerpoint/slides.js'

function drawCells(ctx: CanvasRenderingContext2D, cells: PaintedCell[]) {
  for (const cell of cells) {
    if (!cell.fill) {
      continue
    }
    ctx.fillStyle = slideFill(ctx, cell)
    ctx.fillRect(cell.x, cell.y, cell.width, cell.height)
  }
  // 忽略浮点累加带来的微小坐标差异。相邻单元格完全重合的边只绘制一次，取较粗的边框。
  const edges = new Map<string, { x: number; y: number; dx: number; dy: number; style: Stroke }>()

  function edge(x: number, y: number, dx: number, dy: number, style: Stroke | undefined) {
    if (!style?.width) {
      return
    }
    const key = [x, y, dx, dy].map(v => v.toFixed(3)).join(',')
    if (style.width > (edges.get(key)?.style.width ?? 0)) {
      edges.set(key, { x, y, dx, dy, style })
    }
  }

  for (const { x, y, width, height, borders } of cells) {
    edge(x, y, width, 0, borders.top)
    edge(x, y + height, width, 0, borders.bottom)
    edge(x, y, 0, height, borders.left)
    edge(x + width, y, 0, height, borders.right)
  }
  for (const { x, y, dx, dy, style } of edges.values()) {
    ctx.strokeStyle = style.color
    function stroke(width: number, offset: number) {
      const left = x + (dy ? offset : 0)
      const top = y + (dx ? offset : 0)
      ctx.beginPath()
      ctx.lineWidth = width
      ctx.moveTo(left, top)
      ctx.lineTo(left + dx, top + dy)
      ctx.stroke()
    }
    if (style.strokes) {
      const [a, , b] = style.strokes
      stroke(a, (a - style.width) / 2)
      stroke(b, (style.width - b) / 2)
    } else {
      stroke(style.width, 0)
    }
  }
}

export function paint(
  canvas: HTMLCanvasElement,
  page: Page,
  zoom: number,
  highlights?: Highlights,
) {
  const { width, height, rows, cells } = page
  // 暗色阅读只转换文字页。照片、插画、演示背景及彩色表格保留原始色相。
  canvas.classList.toggle(
    'textPage',
    !cells.some(cell => cell.fill) &&
      !rows.some(row => row.shape || row.cells || row.items.some(item => item.image)),
  )
  // CSS 尺寸决定页面缩放，位图分辨率单独受像素预算约束，避免高分屏上的大页面占用过多内存。
  const scale = Math.min(
    zoom * Math.min(devicePixelRatio, 2),
    Math.sqrt(16000000 / (width * height)),
    16384 / Math.max(width, height),
  )
  // 双边向上取整会略超像素预算，按实际分配的宽度再约束高度。
  canvas.width = Math.max(1, Math.ceil(width * scale))
  canvas.height = Math.min(Math.ceil(height * scale), Math.floor(16000000 / canvas.width))
  canvas.style.width = width * zoom + 'px'
  canvas.style.height = height * zoom + 'px'
  const ctx = canvas.getContext('2d')!
  ctx.scale(canvas.width / width, canvas.height / height)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  drawCells(ctx, cells)
  for (const row of rows) {
    const { items, baseline, clip, transform } = row
    // 在对象自身坐标系中绘制裁剪区域、内容和高亮，后续对象继承页面坐标系。
    if (transform || clip) {
      ctx.save()
    }
    if (transform) {
      ctx.transform(...transform)
    }
    if (clip) {
      ctx.beginPath()
      ctx.rect(clip.x, clip.y, clip.width, clip.height)
      ctx.clip()
    }
    if (row.shape) {
      paintShape(ctx, row.shape)
    }
    if (row.cells) {
      drawCells(ctx, row.cells)
    }
    const ranges = highlights?.get(row)
    if (ranges) {
      for (const box of ranges) {
        ctx.fillStyle = box.active ? '#ffbd52' : '#ffeb98'
        ctx.fillRect(box.x, box.y, box.width, box.height)
      }
    }
    let font
    let color
    for (const item of items) {
      if (item.image) {
        if (item.image.metafile) {
          paintMetafile(
            ctx,
            item.image.metafile,
            item.x,
            baseline - item.height,
            item.width,
            item.height,
          )
        } else if (item.image.chart) {
          paintChart(ctx, item.image.chart, item.x, baseline - item.height, item.width, item.height)
        } else if (item.image.bitmap) {
          ctx.drawImage(item.image.bitmap, item.x, baseline - item.height, item.width, item.height)
        }
        continue
      }
      if (font !== item.font) {
        ctx.font = font = item.font
      }
      if (color !== item.color) {
        ctx.fillStyle = color = item.color
      }
      if (item.leader) {
        ctx.fillText(item.leader, item.x, baseline, item.width)
      } else if (item.fit) {
        ctx.fillText(item.text, item.x, baseline + (item.dy || 0), item.fit)
      } else {
        ctx.fillText(item.text, item.x, baseline + (item.dy || 0))
      }
    }
    if (transform || clip) {
      ctx.restore()
    }
  }
}
