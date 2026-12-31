import type { PreviewFormat, ReadingPosition, HistoryEntry } from '@open-doc-preview/sdk'
import { formats } from '@open-doc-preview/core/file-limits'
import { validPosition } from '../../bridge/bridge.js'
import { cacheLimits, localSettings, onLocalSettings, storageKey } from './local-settings.js'

const removals = new EventTarget()
export const readingKey = (format: PreviewFormat, version: string) =>
  JSON.stringify([format, version])
export function parseKey(key: string) {
  try {
    const pair: unknown = JSON.parse(key)
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[1] !== 'string' ||
      !pair[1].trim() ||
      pair[1].length > 512
    ) {
      return
    }
    const format = formats.find(f => f === pair[0])
    if (format && readingKey(format, pair[1]) === key) {
      return { format, documentId: pair[1] }
    }
  } catch {
    // 忽略无效的持久记录。
  }
}
function parseEntries(raw: string | null): HistoryEntry[] {
  try {
    const data: unknown = JSON.parse(raw ?? '[]')
    const entries: HistoryEntry[] = []
    if (Array.isArray(data)) {
      for (const value of data as unknown[]) {
        if (!value || typeof value !== 'object') {
          continue
        }
        const { key, updated, name, position } = value as Partial<HistoryEntry>
        if (
          typeof key !== 'string' ||
          typeof name !== 'string' ||
          typeof updated !== 'number' ||
          !Number.isSafeInteger(updated)
        ) {
          continue
        }
        const version = parseKey(key)
        if (
          !version ||
          (position !== undefined &&
            (!validPosition(position) || key !== readingKey(position.format, position.documentId)))
        ) {
          continue
        }
        entries.push({ key, name, updated, format: version.format, ...(position && { position }) })
      }
    }
    return entries
  } catch {
    return []
  }
}
function storedEntries() {
  return parseEntries(localStorage.getItem(storageKey('reading-history')))
}
export function readingHistory(): HistoryEntry[] {
  try {
    return storedEntries().slice(0, cacheLimits().maxCount)
  } catch {
    return []
  }
}
export function publicHistory(): HistoryEntry[] {
  const settings = localSettings()
  if (!settings.history) {
    return []
  }
  return readingHistory()
    .filter(entry => entry.name)
    .map(({ position, ...item }) => (settings.reading && position ? { ...item, position } : item))
}
function write(entries: HistoryEntry[]) {
  try {
    const key = storageKey('reading-history')
    if (entries.length) {
      localStorage.setItem(key, JSON.stringify(entries.slice(0, cacheLimits().maxCount)))
    } else {
      localStorage.removeItem(key)
    }
    return true
  } catch {
    // 存储被禁用或空间不足时仍可在页面内续读。
    return false
  }
}

export function clearReadingHistory(key?: string) {
  let saved = false
  try {
    saved = write(key === undefined ? [] : storedEntries().filter(entry => entry.key !== key))
  } catch {
    // 删除指定记录时，读取失败不能覆盖整个目录。
  }
  removals.dispatchEvent(new CustomEvent('clear', { detail: key }))
  return saved
}

export function clearPositions() {
  const remaining = storedEntries()
    .filter(item => item.name)
    .map(({ key, name, format, updated }) => ({ key, name, format, updated }))
  const saved = write(remaining)
  removals.dispatchEvent(new CustomEvent('clear'))
  return saved
}

export function createReadingHistory(
  signal: AbortSignal,
  position: () => ReadingPosition,
  forget: (key?: string) => void,
) {
  let current: HistoryEntry | undefined
  let timer: number | undefined
  let removed: Set<string | undefined> | undefined

  function stop() {
    clearTimeout(timer)
    timer = undefined
    current = undefined
  }
  function remove(key?: string) {
    removed?.add(key)
    if (key === undefined || current?.key === key) {
      stop()
    }
    forget(key)
  }
  removals.addEventListener(
    'clear',
    event => {
      remove((event as CustomEvent<string | null>).detail ?? undefined)
    },
    { signal },
  )
  window.addEventListener(
    'storage',
    event => {
      if (event.key === null) {
        remove()
      } else if (event.key === storageKey('reading-history')) {
        const next = parseEntries(event.newValue)
        for (const { key, position } of parseEntries(event.oldValue)) {
          if (!next.some(entry => entry.key === key && (!position || entry.position))) {
            remove(key)
          }
        }
      }
    },
    { signal },
  )
  onLocalSettings(() => {
    if (!localSettings().reading) {
      stop()
    }
  }, signal)

  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!current) {
      return
    }
    const next = position()
    if (JSON.stringify(next) === JSON.stringify(current.position)) {
      return
    }
    const { key, name } = current
    const entries = readingHistory()
    // 另一标签页可能已删除这条记录。仅一次成功打开可以新增记录。
    if (!localSettings().reading || !entries.some(entry => entry.key === key)) {
      stop()
      return
    }
    current = {
      key,
      name: localSettings().history ? name : '',
      format: next.format,
      position: next,
      updated: Date.now(),
    }
    write([current, ...entries.filter(entry => entry.key !== key)])
  }
  function change() {
    if (current && timer === undefined) {
      timer = window.setTimeout(flush, 500)
    }
  }
  window.addEventListener('pagehide', flush, { signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) {
        flush()
      }
    },
    { signal },
  )

  return {
    change,
    flush,
    loading(active: boolean) {
      // 打开期间发生的删除也要生效，避免解析结束后把记录补回来。
      removed = active ? new Set() : undefined
    },
    key(format: PreviewFormat, version: string) {
      const key = readingKey(format, version)
      const config = localSettings()
      return (config.reading || config.history) && !removed?.has(undefined) && !removed?.has(key)
        ? key
        : undefined
    },
    start(key: string, name: string) {
      const config = localSettings()
      const value = position()
      const entry = {
        key,
        name: config.history ? name : '',
        format: value.format,
        ...(config.reading && { position: value }),
        updated: Date.now(),
      }
      current = config.reading ? entry : undefined
      write([entry, ...readingHistory().filter(item => item.key !== key)])
    },
    finish() {
      flush()
      stop()
    },
  }
}

export interface Preferences {
  dark?: boolean
  sidebar?: boolean
}

export function createReadingPreferences(signal: AbortSignal) {
  let key = ''
  let active = false
  let values: Preferences = {}
  function read() {
    const next = storageKey('preferences')
    const enabled = localSettings().preferences
    if (key === next && active === enabled) {
      return
    }
    key = next
    active = enabled
    values = {}
    if (enabled) {
      try {
        const stored = JSON.parse(localStorage.getItem(key) ?? '{}') as Preferences
        if (typeof stored.dark === 'boolean') {
          values.dark = stored.dark
        }
        if (typeof stored.sidebar === 'boolean') {
          values.sidebar = stored.sidebar
        }
      } catch {
        // 无效的偏好不影响页面启动。
      }
    }
  }
  function update(change: Preferences) {
    Object.assign(values, change)
    if (active) {
      try {
        localStorage.setItem(key, JSON.stringify(values))
      } catch {
        // 保留本页选择。
      }
    }
  }
  read()
  onLocalSettings(() => {
    const same = key === storageKey('preferences')
    const enable = !active && localSettings().preferences
    read()
    if (same && enable && values.dark === undefined) {
      update({ dark: document.documentElement.classList.contains('dark') })
    }
  }, signal)
  return {
    get dark() {
      return active ? values.dark : undefined
    },
    get sidebar() {
      return active ? values.sidebar : undefined
    },
    update,
    clear() {
      localStorage.removeItem(key)
      values = {}
    },
  }
}
