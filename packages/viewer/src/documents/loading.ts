import { byId } from '../ui/dom.js'
import type { Mark, Page } from '@open-doc-preview/core/model'
import { paint } from '../renderers/paint.js'

export type EarlyDraw = (canvas: HTMLCanvasElement, scale: number) => (() => void) | void
export type FirstPage = (page: Page, draw?: EarlyDraw) => void

// 配置加载失败时尚未创建打开任务，直接隐藏启动加载层并露出错误提示。
export function hideBootLoading() {
  const boot = document.getElementById('bootLoading')
  if (boot) {
    boot.hidden = true
  }
  const cancel = document.getElementById('bootCancel')
  if (cancel) {
    cancel.hidden = true
  }
}

// 包装页可能覆盖在查看器上方。查看器的加载层真正出现后发送内部消息，让包装页撤下自己的加载提示。
function announceLoading() {
  if (window.parent === window) {
    return
  }
  const target = location.origin === 'null' ? '*' : location.origin
  window.parent.postMessage({ odp: 1, type: 'loading' }, target)
}

// 临时首屏单独绘制在旧文档上方。若后续排版超限、取消或切换文件，移除覆盖层即可恢复原视图。
export function createProgress(cancel: () => void, signal: AbortSignal) {
  const status = document.getElementById('loading')!
  const progress = document.getElementById('progress')!
  const boot = document.getElementById('bootLoading')!
  const bootProgress = document.getElementById('bootProgress')!
  const bootCancel = document.getElementById('bootCancel')!
  const preview = document.getElementById('earlyPage')!
  const canvas = preview.querySelector('canvas')!
  const toolbar = document.querySelector('nav')!
  let timer: number | undefined
  const bar = byId('stageBar', 'progress')
  const label = byId('stageLabel')
  const value = byId('stageValue')
  const early = byId('earlyProgress')
  const elapsed = byId('stageTime')
  let clock: number | undefined
  let started = 0
  let failure = '无法打开文档'
  let busy = false
  let cleanup: (() => void) | undefined

  function tick() {
    const seconds = Math.floor((performance.now() - started) / 1000)
    elapsed.textContent = seconds ? seconds + ' 秒' : ''
  }

  function begin(text: string, title: string) {
    started = performance.now()
    tick()
    label.textContent = text
    failure = title
    bar.hidden = false
    bar.value = 0
    value.textContent = '0%'
  }

  function show() {
    if (!busy || !preview.hidden) {
      return
    }
    clearTimeout(timer)
    boot.hidden = bootCancel.hidden = false
    announceLoading()
  }

  function update(text: string, amount: number) {
    const percent = Math.max(bar.value, Math.floor(amount))
    if (label.textContent === text && bar.value === percent) {
      return
    }
    label.textContent = text
    bar.value = percent
    value.textContent = percent + '%'
    early.textContent = text + ' ' + percent + '%'
  }

  function stop() {
    if (busy) {
      cancel()
    }
  }

  function clearEarly() {
    const release = cleanup
    cleanup = undefined
    release?.()
  }

  document.getElementById('cancel')!.onclick = stop
  bootCancel.onclick = stop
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
    clearInterval(clock)
    failure = '无法打开文档'
    clearEarly()
    busy = toolbar.inert = false
    status.hidden = preview.hidden = true
    boot.hidden = bootCancel.hidden = true
    canvas.width = canvas.height = 0
  }

  return {
    start(name: string, remote: boolean) {
      const bootShown = !boot.hidden
      finish()
      busy = true
      progress.textContent = bootProgress.textContent = '正在打开 ' + name
      bootProgress.className = 'sr-only'
      early.textContent = ''
      begin(remote ? '下载文件' : '读取文件', remote ? '下载文件失败' : '读取文件失败')
      clock = setInterval(tick, 500)
      if (bootShown) {
        show()
      } else {
        timer = setTimeout(show, 150)
      }
    },
    show,
    visible: () => !boot.hidden,
    failureTitle: () => failure,
    bytes(loaded: number, total?: number) {
      if (total) {
        update(label.textContent, Math.min(99, (100 * loaded) / total))
      } else {
        bar.hidden = true
        const size =
          loaded < 1024
            ? loaded + ' B'
            : loaded < 1048576
              ? Math.floor(loaded / 1024) + ' KB'
              : (loaded / 1048576).toFixed(1) + ' MB'
        if (value.textContent !== size) {
          value.textContent = size
        }
      }
    },
    readDone() {
      begin('加载预览组件', '预览组件加载失败')
      bar.hidden = true
      value.textContent = ''
    },
    // 解析阶段按已完成的工作节点估算，PDF 页数和 Word 排版块提供节点内的细分进度。
    stage(stage: Parameters<Mark>[0]) {
      switch (stage) {
        case 'read':
          begin('解析文件', '文件解析失败')
          update('解析文件', 1)
          break
        case 'unzip':
          update('解析内容', 15)
          break
        case 'parse':
          update('文档排版', 65)
          break
        case 'layout':
          update('处理图片', 90)
          break
        case 'decode':
          update('绘制预览', 98)
          break
        case 'paint':
          update('预览完成', 100)
          break
      }
    },
    page(count: number, total: number) {
      update('解析页面', 1 + (89 * count) / total)
    },
    layout(fraction: number) {
      update('文档排版', 65 + 25 * fraction)
    },
    first(this: void, page: Page, draw?: EarlyDraw) {
      clearTimeout(timer)
      boot.hidden = bootCancel.hidden = true
      clearEarly()
      status.hidden = preview.hidden = false
      announceLoading()
      // 工具栏仍绑定上一份文档，临时预览期间禁止操作它。
      toolbar.inert = true
      const style = getComputedStyle(preview)
      const width =
        preview.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const scale = Math.min(1, Math.max(0.1, Math.floor((width * 100) / page.width) / 100))
      if (draw) {
        const release = draw(canvas, scale)
        if (release) {
          cleanup = release
        }
      } else {
        paint(canvas, page, scale)
      }
      preview.scrollTo(0, 0)
    },
    ready() {
      if (!busy) {
        clearTimeout(timer)
        boot.hidden = bootCancel.hidden = true
      }
    },
    finish,
  }
}
