export interface Preferences {
  refreshSeconds: number
  days: 7 | 30
  alertsEnabled: boolean
  errorThreshold: number
  warningThreshold: number
}

export const defaultPreferences: Preferences = Object.freeze({
  refreshSeconds: 15,
  days: 7,
  alertsEnabled: false,
  errorThreshold: 10,
  warningThreshold: 20,
})

export const refreshOptions: readonly number[] = [5, 10, 15, 30, 60]
const storageKey = 'odp.admin.preferences.v1'

// App 在页面外读写偏好。写入失败时仍沿用内存中的选择，并让已挂载的页面收到提示。
let storageWarning = ''
const listeners = new Set<() => void>()

export function getStorageWarning() {
  return storageWarning
}

export function subscribeStorageWarning(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function reportStorageWarning(message: string) {
  if (message !== storageWarning) {
    storageWarning = message
    listeners.forEach(listener => listener())
  }
}

export function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

// 读写都只取这些非敏感字段，避免把额外的诊断或会话信息带入本地存储。
function selectPreferences(value: unknown): Preferences | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const { refreshSeconds, days, alertsEnabled, errorThreshold, warningThreshold } =
    value as Partial<Preferences>
  if (
    typeof refreshSeconds !== 'number' ||
    !refreshOptions.includes(refreshSeconds) ||
    (days !== 7 && days !== 30) ||
    typeof alertsEnabled !== 'boolean' ||
    !validThreshold(errorThreshold) ||
    !validThreshold(warningThreshold)
  ) {
    return null
  }
  return { refreshSeconds, days, alertsEnabled, errorThreshold, warningThreshold }
}

export function loadPreferences(): Preferences {
  try {
    const raw = localStorage.getItem(storageKey)
    const saved = raw === null ? defaultPreferences : selectPreferences(JSON.parse(raw))
    reportStorageWarning(saved ? '' : '本地设置格式无效，已使用默认设置。')
    return { ...(saved ?? defaultPreferences) }
  } catch {
    reportStorageWarning('无法读取本地设置，已使用默认设置。')
    return { ...defaultPreferences }
  }
}

export function savePreferences(value: Preferences): void {
  const options = selectPreferences(value)
  if (!options) {
    reportStorageWarning('设置包含无效值，未保存到浏览器。')
    return
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(options))
    reportStorageWarning('')
  } catch {
    reportStorageWarning('无法写入浏览器存储。本次更改仅在当前页面有效，刷新后会丢失。')
  }
}
