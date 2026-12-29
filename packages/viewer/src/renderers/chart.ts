import type { Chart } from '@open-doc-preview/core/model'
export { scale, seriesColor, readChart } from '@open-doc-preview/core/chart-data'

// 调用方负责文档缩放和窗格裁剪。小图表先按最小布局尺寸排版，再缩回目标大小。
export function paintChart(
  ctx: CanvasRenderingContext2D,
  chart: Chart,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  if (!(width > 0 && height > 0)) {
    return
  }
  const { categories, series, ticks, min, max, blanks, categoryTitle, valueTitle } = chart
  const w = Math.max(width, 300)
  const h = Math.max(height, 210)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(width / w, height / h)
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  const ink = '#34495e'
  ctx.fillStyle = ink
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.font = 'bold 14px Arial, "PingFang SC", sans-serif'
  if (chart.title) {
    ctx.fillText(chart.title, w / 2, 16, w - 20)
  }
  ctx.font = '12px Arial, "PingFang SC", sans-serif'
  const cols = Math.min(series.length, Math.max(4, Math.floor(w / 110)))
  const legends = chart.legend ? Math.ceil(series.length / cols) : 0
  const left = valueTitle ? 62 : 44
  const right = w - 26
  const top = chart.title ? 37 : 15
  const bottom = h - 28 - legends * 18 - (categoryTitle ? 18 : 0)
  const px = (i: number) =>
    left + (right - left) * (categories.length === 1 ? 0.5 : i / (categories.length - 1))
  const py = (n: number) => bottom - ((n - min) / (max - min)) * (bottom - top)
  if (categoryTitle) {
    ctx.fillText(categoryTitle, (left + right) / 2, bottom + 32, right - left)
  }
  if (valueTitle) {
    ctx.save()
    ctx.translate(12, (top + bottom) / 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(valueTitle, 0, 0, bottom - top)
    ctx.restore()
  }
  const stride = Math.max(1, Math.ceil((50 * categories.length) / (right - left)))
  for (let i = 0; i < categories.length; i += stride) {
    ctx.fillText(categories[i] ?? '', px(i), bottom + 13, 48)
  }
  ctx.textAlign = 'right'
  ctx.lineWidth = 1
  for (const tick of ticks) {
    ctx.fillText(String(tick), left - 7, py(tick), 34)
    ctx.strokeStyle = '#dce3eb'
    ctx.beginPath()
    ctx.moveTo(left, py(tick))
    ctx.lineTo(right, py(tick))
    ctx.stroke()
  }
  ctx.strokeStyle = '#8293a5'
  ctx.beginPath()
  ctx.moveTo(left, top)
  ctx.lineTo(left, bottom)
  ctx.lineTo(right, bottom)
  ctx.stroke()
  ctx.textAlign = 'left'
  for (const [index, s] of series.entries()) {
    if (legends) {
      const slot = (w - 20) / cols
      const lx = 10 + (index % cols) * slot
      const ly = h - 13 - (legends - 1 - Math.floor(index / cols)) * 18
      ctx.fillStyle = s.color
      ctx.fillRect(lx, ly - 1.5, 15, 3)
      ctx.fillStyle = ink
      ctx.fillText(s.name, lx + 20, ly, slot - 25)
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(left - 3, top - 3, right - left + 6, bottom - top + 6)
    ctx.clip()
    ctx.lineWidth = 2
    ctx.strokeStyle = ctx.fillStyle = s.color
    ctx.beginPath()
    let connected = false
    // 空白点按 dispBlanksAs 处理，zero 补零，span 跨过空位连线，默认断开。
    for (const [i, n] of s.values.entries()) {
      if (n == null && blanks !== 'zero') {
        if (blanks !== 'span') {
          connected = false
        }
        continue
      }
      if (connected) {
        ctx.lineTo(px(i), py(n ?? 0))
      } else {
        ctx.moveTo(px(i), py(n ?? 0))
      }
      connected = true
    }
    ctx.stroke()
    if (categories.length <= 100) {
      for (const [i, n] of s.values.entries()) {
        if (n == null && blanks !== 'zero') {
          continue
        }
        ctx.beginPath()
        ctx.arc(px(i), py(n ?? 0), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }
  ctx.restore()
}
