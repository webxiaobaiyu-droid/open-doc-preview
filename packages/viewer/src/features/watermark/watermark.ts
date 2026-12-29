import type { DisplayOptions, WatermarkOptions } from '@open-doc-preview/sdk'
import { byId } from '../../ui/dom.js'

// 两倍像素的小图平铺，不随文档页数增加画布内存。文字永远按字面绘制。
export function watermarkTile(options: WatermarkOptions) {
  const canvas = document.createElement('canvas')
  canvas.width = 560
  canvas.height = 400
  const ctx = canvas.getContext('2d')!
  const date = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp =
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') +
    ' ' +
    pad(date.getHours()) +
    ':' +
    pad(date.getMinutes())
  const lines = [options.text, options.user, options.time && stamp].filter(Boolean)
  ctx.translate(280, 200)
  ctx.rotate(((options.angle ?? -25) * Math.PI) / 180)
  ctx.fillStyle = '#607695'
  ctx.globalAlpha = options.opacity ?? 0.22
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((line, i) => {
    ctx.font = i ? '26px system-ui' : '600 32px system-ui'
    ctx.fillText(String(line), 0, (i - (lines.length - 1) / 2) * 41, 360)
  })
  return canvas
}

export function createWatermark(display: DisplayOptions, signal: AbortSignal, editable: boolean) {
  const form = byId('watermarkForm', 'form')
  byId('watermarkTools').hidden = !editable
  const field = (name: string) => byId('wm' + name, 'input')
  let timer: number | undefined
  const root = document.documentElement.style
  function update() {
    clearTimeout(timer)
    root.removeProperty('--watermark')
    const { watermark } = display
    if (watermark && !signal.aborted) {
      const tile = watermarkTile(watermark)
      root.setProperty('--watermark', 'url(' + tile.toDataURL() + ')')
      if (watermark.time) {
        timer = window.setTimeout(update, 60000 - (Date.now() % 60000))
      }
    }
  }
  signal.addEventListener('abort', update, { once: true })
  form.onsubmit = event => {
    event.preventDefault()
    const text = field('Text').value.trim()
    if (!text) {
      field('Text').focus()
      return
    }
    display.watermark = {
      text,
      user: field('User').value.trim(),
      time: field('Time').checked,
      angle: field('Angle').valueAsNumber,
      opacity: field('Opacity').valueAsNumber / 100,
    }
    update()
  }
  byId('wmClear').onclick = () => {
    display.watermark = false
    update()
  }
  return update
}
