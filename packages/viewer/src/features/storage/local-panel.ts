import type { ReadingPosition } from '@open-doc-preview/sdk'
import type { Settings } from '../../config/config.js'
import type { Opener } from '../../documents/open-document.js'
import { clearStoredNotes } from './stored-notes.js'
import { byId } from '../../ui/dom.js'
import { clearDiagnostics, getDiagnostics, isDiagnosticLevel } from '../diagnostics/diagnostics.js'
import { clearReadingHistory, publicHistory } from './reading-history.js'
import {
  cachedFile,
  fileGeneration,
  cachedFiles,
  clearCachedFiles,
  fileWarning,
  localSettings,
  localOptions,
  editable,
  cacheLimits,
  hasStorageScope,
  onLocalSettings,
  setLocalSetting,
} from './local-settings.js'

function locationLabel(position: ReadingPosition) {
  if (position.kind === 'pages') {
    return '第 ' + position.page + ' 页'
  }
  if (position.kind === 'sheets') {
    return position.sheet + ' · ' + position.address
  }
  return Math.round(position.progress * 100) + '%'
}

function sizeLabel(bytes: number) {
  if (bytes < 1024) {
    return bytes + ' B'
  }
  return bytes < 1024 * 1024
    ? (bytes / 1024).toFixed(1) + ' KiB'
    : (bytes / 1024 / 1024).toFixed(1) + ' MiB'
}

export function bindLocalPanel(
  settings: Settings,
  opener: Opener,
  signal: AbortSignal,
  standalone: boolean,
) {
  const panel = byId('localPanel', 'dialog')
  const toggle = byId('localTools')
  const records = byId('localRecords')
  const status = byId('localStatus')
  const level = byId('localLogLevel', 'select')
  const switches = {
    reading: 'localReading',
    history: 'localHistory',
    preferences: 'localPreferences',
    annotations: 'localAnnotations',
    files: 'localFiles',
  }
  const saveLogs = byId('saveLogs', 'button')
  const clearLogs = byId('clearLogs', 'button')
  let revision = 0

  function showLogs() {
    level.value = settings.display.logLevel ?? 'off'
    const count = getDiagnostics().length
    byId('logCount').textContent = count + ' 条'
    saveLogs.disabled = clearLogs.disabled = !count
  }
  function unavailable() {
    status.textContent = '无法访问本地数据，请检查浏览器存储权限或剩余空间。'
  }
  function action(label: string, name: string, execute: () => Promise<void>) {
    const button = document.createElement('button')
    button.textContent = label
    button.setAttribute('aria-label', label + ' ' + name)
    button.onclick = () => {
      const request = revision
      button.disabled = true
      void execute()
        .catch(() => {
          if (request === revision && panel.open) {
            unavailable()
          }
        })
        .finally(() => {
          button.disabled = false
        })
    }
    return button
  }
  async function refresh() {
    if (!panel.open) {
      return
    }
    const request = ++revision
    records.replaceChildren()
    byId('cacheInfo').textContent = ''
    const config = localSettings()
    for (const option of localOptions) {
      byId(switches[option], 'input').checked = config[option]
    }
    showLogs()
    const showHistory = settings.display.showHistory !== false
    const history = showHistory ? publicHistory() : []
    let files: Awaited<ReturnType<typeof cachedFiles>> = []
    if (config.files && showHistory) {
      try {
        files = await cachedFiles()
      } catch {
        if (request === revision) {
          unavailable()
        }
      }
    }
    if (request !== revision || !panel.open) {
      return
    }
    const bytes = files.reduce((sum, file) => sum + file.size, 0)
    byId('cacheInfo').textContent = config.files
      ? files.length + ' 份原件 · ' + sizeLabel(bytes)
      : ''
    if (!status.textContent && fileWarning()) {
      status.textContent = fileWarning()
    }
    const keys = new Map([...files, ...history].map(entry => [entry.key, entry]))
    for (const entry of [...keys.values()].sort((a, b) => b.updated - a.updated)) {
      const { key, name } = entry
      const file = files.find(item => item.key === key)
      const saved = history.find(item => item.key === key)
      const row = document.createElement('div')
      row.className = 'localRecord'
      const title = document.createElement('div')
      const label = document.createElement('span')
      label.textContent = label.title = name
      const detail = document.createElement('small')
      detail.textContent = [
        saved?.position && locationLabel(saved.position),
        file ? sizeLabel(file.size) : '需重新选择原件',
      ]
        .filter(Boolean)
        .join(' · ')
      title.append(label, detail)
      row.append(title)
      if (file && settings.display.showOpen !== false) {
        row.append(
          action('打开', name, async () => {
            if (!standalone) {
              const generation = fileGeneration()
              panel.close()
              try {
                await opener.openCachedFile(key)
              } catch {
                if (!panel.open && generation === fileGeneration()) {
                  byId('errorTitle').textContent = '无法打开缓存'
                  byId('error').textContent = '请重新选择文件。'
                  byId('error').hidden = false
                }
              }
              return
            }
            const generation = fileGeneration()
            const original = await cachedFile(key)
            if (
              !panel.open ||
              request !== revision ||
              generation !== fileGeneration() ||
              !localSettings().files
            ) {
              return
            }
            if (!original) {
              status.textContent = '原件已过期或已移除，请重新选择文件。'
              await refresh()
              return
            }
            panel.close()
            opener.openFiles([original])
          }),
        )
      }
      row.append(
        action('移除', name, async () => {
          if (
            file &&
            !window.confirm(
              '移除此文件的本地缓存' + (saved ? '和阅读记录' : '') + '？磁盘原件与批注不受影响。',
            )
          ) {
            return
          }
          if (request !== revision || !panel.open) {
            return
          }
          // 在第一次等待之前完成同步删除，避免后续读取另一个用户的空间。
          if (saved && !clearReadingHistory(key)) {
            unavailable()
          }
          if (file) {
            await clearCachedFiles(key)
          }
          if (request === revision) {
            await refresh()
          }
        }),
      )
      records.append(row)
    }
    if (!keys.size) {
      const empty = document.createElement('small')
      empty.textContent =
        config.history || config.files
          ? '下次打开本地文件后会显示在这里。'
          : '开启阅读记录或原件缓存后可查看。'
      records.append(empty)
    }
  }

  function configure() {
    if (!panel.open) {
      revision++
      records.replaceChildren()
      byId('cacheInfo').textContent = status.textContent = ''
      showLogs()
    }
    const visible =
      settings.display.toolbar !== false && (settings.display.showSettings ?? standalone)
    toggle.hidden = !visible
    if (!visible && panel.open) {
      panel.close()
    }
    for (const option of localOptions) {
      byId(switches[option], 'input').disabled = !editable(option)
    }
    const limits = cacheLimits()
    byId('positionHint').textContent = '下次打开时记住进度和缩放，最多 ' + limits.maxCount + ' 份'
    byId('fileHint').textContent =
      '最多 ' +
      limits.maxCount +
      ' 份，共 ' +
      limits.maxSizeMB +
      ' MiB，' +
      limits.maxAgeDays +
      ' 天后过期'
    if (!standalone) {
      byId('storageHint').textContent = hasStorageScope()
        ? '保存选项由宿主设置。操作仅影响当前用户空间。'
        : '宿主未指定用户空间，文档数据仅保留在本页。'
    }
    byId('historySection').hidden = settings.display.showHistory === false
    byId('localCleanup').hidden = !hasStorageScope()
    void refresh()
  }
  configure()
  toggle.onclick = () => {
    status.textContent = ''
    panel.showModal()
    void refresh()
  }
  panel.onclose = () => {
    if (panel.open) {
      return
    }
    revision++
    records.replaceChildren()
    byId('cacheInfo').textContent = ''
    if (byId('toolsToggle').getClientRects().length) {
      byId('toolsToggle').focus({ preventScroll: true })
    }
  }
  byId('closeLocal').onclick = () => panel.close()
  onLocalSettings(configure, signal)
  for (const option of localOptions) {
    const input = byId(switches[option], 'input')
    input.onchange = () => {
      status.textContent = ''
      if (!setLocalSetting(option, input.checked)) {
        input.checked = localSettings()[option]
        unavailable()
      } else if (input.checked && option !== 'preferences' && !crypto.subtle) {
        status.textContent = '当前环境无法核对版本，请使用 HTTPS 或本机地址。'
      }
    }
  }
  function cleanup(id: string, description: string, apply: () => void | Promise<void>) {
    const button = byId(id, 'button')
    button.onclick = async () => {
      if (!window.confirm(description)) {
        return
      }
      const request = revision
      button.disabled = true
      try {
        await apply()
        if (request === revision && panel.open) {
          status.textContent = '已清除。'
          await refresh()
        }
      } catch {
        if (request === revision && panel.open) {
          unavailable()
        }
      } finally {
        button.disabled = false
      }
    }
  }
  cleanup('clearReading', '清除本机保存的所有阅读记录？保留缓存原件和批注。', () => {
    return clearReadingHistory() ? Promise.resolve() : Promise.reject(Error('阅读记录清除失败'))
  })
  cleanup(
    'clearAnnotations',
    '清除本机保存的所有批注？此操作无法撤销，建议先导出批注。',
    clearStoredNotes,
  )
  cleanup('clearFiles', '清除本机缓存的所有文档？磁盘上的原件不受影响。', () => clearCachedFiles())
  level.onchange = () => {
    if (isDiagnosticLevel(level.value)) {
      settings.configure({ logLevel: level.value })
      showLogs()
    }
  }
  clearLogs.onclick = () => {
    clearDiagnostics()
    showLogs()
  }
  saveLogs.onclick = () => {
    const link = document.createElement('a')
    const json = JSON.stringify(getDiagnostics(), null, 2)
    link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    link.download = 'odp-diagnostics.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
}
