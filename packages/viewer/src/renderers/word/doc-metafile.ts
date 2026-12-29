import type { Metafile } from '@open-doc-preview/core/model'

export function paintMetafile(
  ctx: CanvasRenderingContext2D,
  drawing: Metafile,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, width, height)
  ctx.clip()
  ctx.translate(x, y)
  ctx.scale(width / drawing.width, height / drawing.height)
  ctx.translate(-drawing.originX, -drawing.originY)
  for (const item of drawing.items) {
    if (item.font) {
      const { size, face, bold, italic } = item.font
      ctx.font =
        (italic ? 'italic ' : '') +
        (bold ? 'bold ' : '') +
        size +
        'px "' +
        (face || 'Times New Roman') +
        '", serif'
      ctx.textAlign = (item.align & 6) === 6 ? 'center' : item.align & 2 ? 'right' : 'left'
      ctx.textBaseline = (item.align & 24) === 24 ? 'alphabetic' : item.align & 8 ? 'bottom' : 'top'
      ctx.fillStyle = item.color
      ctx.fillText(item.text, item.x, item.y)
    } else {
      ctx.beginPath()
      ctx.moveTo(item.x, item.y)
      ctx.lineTo(item.x2, item.y2)
      ctx.lineWidth = Math.abs(drawing.height / height) * 0.75
      ctx.strokeStyle = '#000000'
      ctx.stroke()
    }
  }
  ctx.restore()
}
