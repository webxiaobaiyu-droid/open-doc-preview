import type { DiagnosticEntry } from '@open-doc-preview/sdk'
import type { Deployment } from '../../config/config.js'
import { byId } from '../../ui/dom.js'

let mode: Deployment['diagnosticReport'] = 'off'
let current: string | null = null
let inflight = 0
const recent: number[] = []

export function initReporting(level: Deployment['diagnosticReport']) {
  mode = level
  if (mode === 'off') {
    return
  }
  const hint = byId('reportHint')
  hint.hidden = false
  hint.textContent =
    '本站向自托管服务发送脱敏的' + (mode === 'warn' ? '错误和警告' : '错误') + '诊断。'
  const button = byId('copyDiagnosticId')
  button.onclick = async () => {
    const id = button.dataset.trace
    if (!id) {
      return
    }
    try {
      await navigator.clipboard.writeText(id)
      if (button.dataset.trace === id) {
        button.textContent = '已复制 · ' + id
      }
    } catch {
      if (button.dataset.trace !== id) {
        return
      }
      const range = document.createRange()
      const text = button.firstChild
      if (!text) {
        return
      }
      const offset = button.textContent.indexOf(id)
      range.setStart(text, offset)
      range.setEnd(text, offset + id.length)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }
}
export function getDiagnosticId() {
  return current
}
export function resetDiagnosticId() {
  current = null
  hideDiagnosticButton()
}
export function hideDiagnosticButton() {
  const button = byId('copyDiagnosticId')
  button.hidden = true
  delete button.dataset.trace
  button.textContent = ''
}
export function beginReport() {
  if (mode === 'off') {
    return
  }
  resetDiagnosticId()
  const bytes = new Uint8Array(12)
  try {
    crypto.getRandomValues(bytes)
  } catch {
    // 诊断无法生成可靠的编号时放弃本次上报，不影响打开文档。
    return
  }
  current = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
  return current
}

// 只有打开任务实际显示错误时才展示对应编号。协议参数错误没有页面提示。
export function showDiagnosticButton(id?: string) {
  if (!id) {
    return
  }
  current = id
  const button = byId('copyDiagnosticId')
  button.textContent = '复制排障编号 · ' + id
  button.dataset.trace = id
  button.hidden = false
}

// 仅绑定部署目录下的同源路由，不读取文档请求参数。失败或限流直接丢弃。
export function report(entry: DiagnosticEntry) {
  if (
    !entry.traceId ||
    mode === 'off' ||
    (entry.stage !== 'error' && !(mode === 'warn' && entry.stage === 'warnings'))
  ) {
    return
  }
  const now = performance.now()
  while (recent.length && recent[0]! <= now - 60000) {
    recent.shift()
  }
  if (recent.length >= 12 || inflight >= 2) {
    return
  }
  recent.push(now)
  inflight++
  void send(entry)
    .catch(() => {})
    .finally(() => {
      inflight--
    })
}
async function send(entry: DiagnosticEntry) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    const response = await fetch(new URL('./_odp/diagnostics', import.meta.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
      credentials: 'omit',
      mode: 'same-origin',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    await response.body?.cancel()
  } finally {
    clearTimeout(timer)
  }
}
