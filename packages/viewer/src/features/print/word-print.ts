import { hideDiagnosticButton } from '../diagnostics/report.js'
import type { DisplayOptions } from '@open-doc-preview/sdk'
import { watermarkTile } from '../watermark/watermark.js'
import type { Page } from '@open-doc-preview/core/model'
import type { Pictures } from '../../documents/prepare.js'
import { byId } from '../../ui/dom.js'
import { paint } from '../../renderers/paint.js'

// 打印使用独立画布，不移动阅读区、不复制当前高亮。所有打印页共用约 3200 万像素。
export function createWordPrint(pages: Page[], options: DisplayOptions, pictures?: Pictures) {
  const control = byId('printWord', 'button')
  const lifetime = new AbortController()
  const { signal } = lifetime
  const output = document.createElement('div')
  output.id = 'wordPrint'
  const area = pages.reduce((sum, page) => sum + page.width * page.height, 0)
  const scale = Math.min(1.5, Math.sqrt(32_000_000 / area)) / Math.min(2, devicePixelRatio)
  let tile: HTMLCanvasElement | undefined
  let pending: (() => void) | undefined
  control.hidden = false

  function clear() {
    pending?.()
    pending = undefined
    for (const canvas of output.querySelectorAll('canvas')) {
      pictures?.hide(canvas)
      canvas.width = canvas.height = 0
    }
    tile = undefined
    output.remove()
    output.replaceChildren()
    control.disabled = false
  }
  function createPages() {
    tile = options.watermark ? watermarkTile(options.watermark) : undefined
    const style = document.createElement('style')
    // CSS 命名页逐页指定尺寸，允许同一文档横竖混排。
    style.textContent = pages
      .map(
        ({ width, height }, i) =>
          '@page word' + i + ' { size:' + width + 'px ' + height + 'px; margin:0 }',
      )
      .join('\n')
    output.append(style)
    document.body.append(output)
  }
  function addPage(index: number) {
    const canvas = document.createElement('canvas')
    canvas.style.page = 'word' + index
    output.append(canvas)
    return canvas
  }
  function draw(canvas: HTMLCanvasElement, page: Page) {
    paint(canvas, page, scale)
    if (tile) {
      const ctx = canvas.getContext('2d')!
      ctx.save()
      ctx.setTransform(canvas.width / page.width / 2, 0, 0, canvas.height / page.height / 2, 0, 0)
      ctx.fillStyle = ctx.createPattern(tile, 'repeat')!
      ctx.fillRect(0, 0, page.width * 2, page.height * 2)
      ctx.restore()
    }
    canvas.style.width = page.width + 'px'
    canvas.style.height = page.height + 'px'
  }
  async function print() {
    if (control.disabled) {
      return
    }
    control.disabled = true
    try {
      createPages()
      for (const [index, page] of pages.entries()) {
        const canvas = addPage(index)
        if (pictures?.lazy) {
          // 与正文共用串行解码队列，每次只额外保留一页的原图。
          await new Promise<void>(resolve => {
            pending = resolve
            if (!pictures.watch(canvas, page, resolve, 'page')) {
              resolve()
            }
          })
          pending = undefined
          if (signal.aborted || !canvas.isConnected) {
            return
          }
        }
        draw(canvas, page)
        pictures?.hide(canvas)
      }
      window.print()
    } catch {
      clear()
      if (!signal.aborted) {
        hideDiagnosticButton()
        byId('errorTitle').textContent = '打印失败'
        byId('error').textContent = '无法准备打印，请检查浏览器打印设置或文档大小'
        byId('error').hidden = false
      }
    }
  }
  control.addEventListener('click', () => void print(), { signal })
  window.addEventListener(
    'keydown',
    event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p' && !event.altKey) {
        event.preventDefault()
        void print()
      }
    },
    { signal },
  )
  // 浏览器菜单直接发出的 beforeprint 为同步事件，只能读取已经解码的图像。
  window.addEventListener(
    'beforeprint',
    () => {
      if (output.isConnected) {
        return
      }
      createPages()
      pages.forEach((page, index) => draw(addPage(index), page))
    },
    { signal },
  )
  window.addEventListener('afterprint', clear, { signal })
  return {
    destroy() {
      lifetime.abort()
      clear()
      control.hidden = true
    },
  }
}
