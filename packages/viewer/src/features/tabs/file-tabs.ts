import { hideDiagnosticButton } from '../diagnostics/report.js'
import type { Settings } from '../../config/config.js'
import type { PreviewResult } from '@open-doc-preview/sdk'
import { byId } from '../../ui/dom.js'
import { documentIssue, PreviewError } from '@open-doc-preview/core/errors'
import { MiB } from '@open-doc-preview/core/file-limits'
import { formatOf } from '../../documents/formats.js'

const maxTabs = 8
const maxBytes = 200 * MiB

interface Tab {
  file: File
  button: HTMLButtonElement
  item: HTMLElement
}

// 仅在独立页面多选时保留 File 引用。切换仍经过同一套打开、取消和资源释放流程。
export function createFileTabs(
  settings: Settings,
  signal: AbortSignal,
  open: (file: File) => Promise<PreviewResult | { error: unknown } | undefined>,
  cancel: () => void,
  close: () => void,
) {
  const bar = byId('fileTabs')
  const tabs: Tab[] = []
  let current: Tab | undefined
  const temporaryKeys = new WeakMap<File, string>()
  let sequence = 0

  function select(file?: File) {
    current = tabs.find(tab => tab.file === file)
    for (const tab of tabs) {
      tab.button.setAttribute('aria-selected', String(tab === current))
      tab.button.tabIndex = tab === (current ?? tabs[0]) ? 0 : -1
    }
    if (current) {
      const frame = bar.getBoundingClientRect()
      const box = current.item.getBoundingClientRect()
      if (box.left < frame.left || box.right > frame.right) {
        bar.scrollLeft += box.left < frame.left ? box.left - frame.left : box.right - frame.right
      }
    }
  }

  async function remove(tab: Tab) {
    const index = tabs.indexOf(tab)
    const neighbor = tabs[index + 1] ?? tabs[index - 1]
    cancel()
    if (current === tab) {
      if (neighbor) {
        // 下一份文档打开失败或被取消，保留当前标签和正文。
        const result = await open(neighbor.file)
        if (!result || 'error' in result) {
          return
        }
      } else {
        close()
        current = undefined
      }
    }
    tabs.splice(index, 1)
    tab.item.remove()
    bar.hidden = !tabs.length
    select(current?.file)
    const focus = current?.button ?? neighbor?.button ?? byId('open')
    focus.focus({ preventScroll: true })
  }

  function append(file: File) {
    const item = document.createElement('div')
    item.setAttribute('role', 'presentation')
    const button = document.createElement('button')
    button.setAttribute('role', 'tab')
    button.setAttribute('aria-controls', 'preview')
    button.setAttribute('aria-keyshortcuts', 'Delete')
    button.title = button.textContent = file.name
    const dismiss = document.createElement('button')
    dismiss.title = '关闭 ' + file.name
    dismiss.setAttribute('aria-label', dismiss.title)
    dismiss.tabIndex = -1
    dismiss.textContent = '×'
    const tab = { file, button, item }
    tabs.push(tab)
    button.onclick = () => {
      if (tab === current) {
        cancel()
      } else {
        void open(file)
      }
    }
    dismiss.onclick = () => void remove(tab)
    button.onkeydown = event => {
      const { key } = event
      if (key === 'Delete') {
        event.preventDefault()
        void remove(tab)
        return
      }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
        return
      }
      event.preventDefault()
      const delta = key === 'ArrowLeft' ? -1 : 1
      const index = (tabs.indexOf(tab) + delta + tabs.length) % tabs.length
      const focus = key === 'Home' ? tabs[0] : key === 'End' ? tabs.at(-1) : tabs[index]
      focus?.button.focus()
    }
    item.append(button, dismiss)
    bar.append(item)
  }

  signal.addEventListener(
    'abort',
    () => {
      current = undefined
      tabs.length = 0
      bar.replaceChildren()
    },
    { once: true },
  )

  return {
    select,
    key(file: File) {
      // 没有摘要时只对同一对象续读。名称、大小和修改时间无法唯一确定内容。
      let key = temporaryKeys.get(file)
      if (!key) {
        key = 'file-' + ++sequence
        temporaryKeys.set(file, key)
      }
      return key
    },
    get size() {
      return tabs.length
    },
    add(files: FileList | readonly File[]) {
      try {
        if (files.length + tabs.length > maxTabs) {
          throw new PreviewError('最多同时打开 ' + maxTabs + ' 个文件，请先关闭部分标签或减少选择')
        }
        const limits = settings.limits()
        let bytes = tabs.reduce((sum, tab) => sum + tab.file.size, 0)
        for (const file of files) {
          formatOf(file.name, file.size, limits)
          bytes += file.size
        }
        if (bytes > maxBytes) {
          throw new PreviewError('标签中的文件合计不能超过 200 MiB，请先关闭部分标签或减少选择')
        }
      } catch (error) {
        hideDiagnosticButton()
        byId('errorTitle').textContent = '无法打开文档'
        const alert = byId('error')
        alert.textContent = documentIssue(error).message
        alert.hidden = false
        return
      }
      for (const file of files) {
        append(file)
      }
      bar.hidden = false
      select(current?.file)
      void open(files[0]!)
    },
  }
}
