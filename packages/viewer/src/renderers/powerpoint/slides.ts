import type { Page, Box, Fill, Shape } from '@open-doc-preview/core/model'

type FilledBox = Box & { fill?: Fill | null | undefined }

// DrawingML 与 OfficeArt 的角度均以顺时针为正。组合旋转叠加在子对象的变换外层。
export function rotateRows(page: Page, start: number, box: Box, degrees: number) {
  if (!degrees || degrees % 360 === 0) {
    return
  }
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const rotation = new DOMMatrix()
    .translate(x, y)
    .rotate(degrees % 360)
    .translate(-x, -y)
  for (let i = start; i < page.rows.length; i++) {
    const row = page.rows[i]
    if (!row) {
      continue
    }
    const { a, b, c, d, e, f } = row.transform
      ? rotation.multiply(new DOMMatrix(row.transform))
      : rotation
    row.transform = [a, b, c, d, e, f]
  }
}

export function slideFill(ctx: CanvasRenderingContext2D, { x, y, width, height, fill }: FilledBox) {
  if (!fill || typeof fill !== 'object') {
    return fill ?? 'transparent'
  }
  // 端点为矩形四角在线性渐变轴上的最远投影。scaled 角度在单位正方形中定义。
  const angle = (fill.angle * Math.PI) / 180
  const dx = Math.cos(angle) * (fill.scaled ? width : 1)
  const dy = Math.sin(angle) * (fill.scaled ? height : 1)
  const span = (Math.abs(dx * width) + Math.abs(dy * height)) / (2 * (dx * dx + dy * dy))
  if (!(width > 0 && height > 0 && Number.isFinite(span))) {
    return fill.stops[0]?.color ?? 'transparent'
  }
  const cx = x + width / 2
  const cy = y + height / 2
  const gradient = ctx.createLinearGradient(
    cx - span * dx,
    cy - span * dy,
    cx + span * dx,
    cy + span * dy,
  )
  for (const stop of fill.stops) {
    gradient.addColorStop(stop.position, stop.color)
  }
  return gradient
}

// 图形、文字和图片按 spTree 中的先后顺序绘制，后出现的对象可以覆盖前面的对象。
export function paintShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  const { x, y, width, height, type, fill, stroke, weight } = shape
  ctx.save()
  ctx.beginPath()
  if (type === 'ellipse') {
    ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI)
  } else if (type === 'roundRect') {
    ctx.roundRect(x, y, width, height, Math.min(width, height) / 6)
  } else if (type === 'line') {
    ctx.moveTo(x, shape.reverse ? y + height : y)
    ctx.lineTo(x + width, shape.reverse ? y : y + height)
  } else if (type === 'triangle') {
    ctx.moveTo(x + width / 2, y)
    ctx.lineTo(x + width, y + height)
    ctx.lineTo(x, y + height)
    ctx.closePath()
  } else {
    ctx.rect(x, y, width, height)
  }
  if (fill && type !== 'line') {
    ctx.fillStyle = slideFill(ctx, shape)
    ctx.fill()
  }
  if (stroke && weight) {
    ctx.strokeStyle = stroke
    ctx.lineWidth = weight
    ctx.stroke()
  }
  ctx.restore()
}
