import type { Page } from '@open-doc-preview/core/model'
import { paint } from '../renderers/paint.js'

// 临时首屏单独绘制在旧文档上方。若后续排版超限、取消或切换文件，移除覆盖层即可恢复原视图。
export function createProgress(cancel: () => void, signal: AbortSignal) {
  const status = document.getElementById('loading')!
  const progress = document.getElementById('progress')!
  const preview = document.getElementById('earlyPage')!
  const canvas = preview.querySelector('canvas')!
  const toolbar = document.querySelector('nav')!
  let timer: number | undefined
  let busy = false

  function stop() {
    if (busy) {
      cancel()
    }
  }

  document.getElementById('cancel')!.onclick = stop
  window.addEventListener(
    'keydown',
    event => {
      if (busy && event.key === 'Escape' && !event.isComposing) {
        event.stopImmediatePropagation()
        stop()
      }
    },
    { capture: true, signal },
  )

  function finish() {
    clearTimeout(timer)
    busy = toolbar.inert = false
    status.hidden = preview.hidden = true
    canvas.width = canvas.height = 0
  }

  return {
    start(name: string) {
      finish()
      busy = true
      progress.textContent = '正在打开 ' + name
      // 短任务完成时会清除定时器，避免加载提示一闪而过。
      timer = setTimeout(() => {
        status.hidden = false
      }, 150)
    },
    first(this: void, page: Page) {
      status.hidden = preview.hidden = false
      // 工具栏仍绑定上一份文档，临时预览期间禁止操作它。
      toolbar.inert = true
      const style = getComputedStyle(preview)
      const width =
        preview.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const scale = Math.min(1, Math.max(0.1, Math.floor((width * 100) / page.width) / 100))
      paint(canvas, page, scale)
      preview.scrollTo(0, 0)
    },
    finish,
  }
}
