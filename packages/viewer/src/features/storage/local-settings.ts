import type { CacheInfo, CacheOptions, PreviewFormat } from '@open-doc-preview/sdk'
import type { createFileCache } from './file-cache.js'
import { MiB } from '@open-doc-preview/core/file-limits'

export const localOptions = ['reading', 'history', 'preferences', 'annotations', 'files'] as const
type Option = (typeof localOptions)[number]
type LocalSettings = Record<Option, boolean>
const changes = new EventTarget()
// 模块实例只属于一个预览页。没有宿主握手和显式空间时，不读写嵌入页数据。
let standalone = false
let origin: string | undefined
let deployment: CacheOptions = {}
let options: CacheOptions = {}
let generation = 0
let warning = ''

export function initStorage(
  independent: boolean,
  host: string | undefined,
  defaults: CacheOptions = {},
) {
  standalone = independent
  origin = host
  deployment = defaults
  options = defaults
}
export function configureStorage(next: CacheOptions = {}) {
  if (
    options.namespace !== next.namespace ||
    options.files !== next.files ||
    options.enabled !== next.enabled ||
    options.maxCount !== next.maxCount ||
    options.maxAgeDays !== next.maxAgeDays ||
    options.maxSizeMB !== next.maxSizeMB
  ) {
    invalidateFiles()
    warning = ''
  }
  options = next
  changes.dispatchEvent(new Event('change'))
}
export function hasStorageScope() {
  return standalone || !!(origin && options.namespace)
}
export function onFileInvalidated(clear: () => void, signal: AbortSignal) {
  changes.addEventListener('invalidate', clear, { signal })
}
function invalidateFiles() {
  generation++
  changes.dispatchEvent(new Event('invalidate'))
  return generation
}
export function fileGeneration() {
  return generation
}
export function storageKey(suffix: string) {
  const directory = new URL('.', location.href).pathname
  if (standalone) {
    return 'odp:v1:' + directory + ':' + suffix
  }
  return 'odp:embedded:v1:' + JSON.stringify([directory, origin, options.namespace]) + ':' + suffix
}
export function cacheLimits() {
  return {
    maxSizeMB: Math.min(deployment.maxSizeMB ?? 200, options.maxSizeMB ?? 200),
    maxAgeDays: Math.min(deployment.maxAgeDays ?? 7, options.maxAgeDays ?? 7),
    maxCount: Math.min(deployment.maxCount ?? 20, options.maxCount ?? 20),
  }
}
function enabled() {
  return hasStorageScope() && deployment.enabled !== false && options.enabled !== false
}
export function editable(key: Option) {
  return (
    standalone && enabled() && deployment[key === 'reading' ? 'readingPosition' : key] !== false
  )
}
function choices() {
  const result: Partial<Record<Option, boolean>> = {}
  if (standalone && enabled()) {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(storageKey('settings')) ?? 'null')
      if (data && typeof data === 'object') {
        for (const option of localOptions) {
          const value = (data as Record<string, unknown>)[option]
          if (typeof value === 'boolean') {
            result[option] = value
          }
        }
      }
    } catch {
      // 禁用存储不影响阅读。
    }
  }
  return result
}
export function localSettings(): LocalSettings {
  const user = choices()
  const active = enabled()
  const reading =
    active &&
    deployment.readingPosition !== false &&
    (user.reading ?? options.readingPosition ?? false)
  return {
    reading,
    history: active && deployment.history !== false && (user.history ?? options.history ?? reading),
    files: active && deployment.files !== false && (user.files ?? options.files ?? false),
    preferences:
      active &&
      deployment.preferences !== false &&
      (user.preferences ?? options.preferences ?? false),
    annotations:
      active &&
      deployment.annotations !== false &&
      (user.annotations ?? options.annotations ?? false),
  }
}
export function effectiveCache(): CacheInfo['options'] {
  const { reading, ...rest } = localSettings()
  return { ...rest, readingPosition: reading, enabled: enabled(), ...cacheLimits() }
}
export function setLocalSetting(key: Option, value: boolean) {
  if (!editable(key)) {
    return false
  }
  try {
    localStorage.setItem(storageKey('settings'), JSON.stringify({ ...choices(), [key]: value }))
  } catch {
    return false
  }
  if (key === 'files') {
    invalidateFiles()
  }
  changes.dispatchEvent(new Event('change'))
  return true
}

export function onLocalSettings(change: () => void, signal: AbortSignal) {
  changes.addEventListener('change', change, { signal })
  window.addEventListener(
    'storage',
    event => {
      if (event.key === null || event.key === storageKey('settings')) {
        change()
      }
    },
    { signal },
  )
}

let transientSequence = 0
// 仅作当前打开的临时位置或批注标识，永不作为持久键或排障编号。
export function transientId(prefix: string) {
  try {
    return prefix + crypto.getRandomValues(new Uint32Array(4)).join('-')
  } catch {
    return prefix + performance.timeOrigin + '-' + ++transientSequence
  }
}

const versions = new WeakMap<Blob, string>()
export async function fileVersion(file: Blob, bytes?: Uint8Array) {
  // 打开时以本次读取的字节为准，只有后续批注等无字节请求才直接复用摘要。
  const cached = !bytes && versions.get(file)
  if (cached) {
    return cached
  }
  const buffer =
    bytes && bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : await file.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const version =
    'sha256-' + [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('')
  versions.set(file, version)
  return version
}

const eligible = new WeakMap<File, number>()

export function fileWarning() {
  return warning
}

export function beginLocalFile(file: File) {
  if (localSettings().files) {
    eligible.set(file, generation)
  } else {
    eligible.delete(file)
  }
}

export function canCacheFile(file: File) {
  return eligible.get(file) === generation && localSettings().files
}

export async function prepareLocalFile(file: File, bytes?: Uint8Array) {
  const settings = localSettings()
  if (!standalone && !settings.reading && !settings.files && !settings.history) {
    return
  }
  const request = generation
  try {
    const version = await fileVersion(file, bytes)
    if (request === generation) {
      warning = ''
    }
    return version
  } catch {
    if (request === generation && (settings.reading || settings.files || settings.history)) {
      warning = '无法核对文件版本，本次仅在页面内阅读。请使用 HTTPS 或本机地址。'
    }
  }
}

// 按需加载。文件缓存按库排队，操作使用当次请求的容量限制。
type FileCache = ReturnType<typeof createFileCache>
// 所有调用共用同一个加载承诺，确保首次加载时，保存也先于紧随其后的查询入队。
let modulePromise: Promise<typeof import('./file-cache.js')> | undefined
function run<T>(operation: (cache: FileCache) => Promise<T>) {
  // 在首次 await 前固定空间和限制，防止切换用户后误写。
  const name = storageKey('files')
  const { maxSizeMB, maxCount, maxAgeDays } = cacheLimits()
  modulePromise ??= import('./file-cache.js')
  return modulePromise.then(module =>
    operation(
      module.createFileCache(name, {
        maxBytes: maxSizeMB * MiB,
        maxCount,
        maxAgeMs: maxAgeDays * 86400000,
      }),
    ),
  )
}

export function rememberLocalFile(file: File, version: string, format: PreviewFormat) {
  if (!canCacheFile(file)) {
    return
  }
  eligible.delete(file)
  const key = JSON.stringify([format, version])
  const request = generation
  void run(store =>
    request === generation && localSettings().files ? store.put(key, file) : Promise.resolve(false),
  ).then(
    saved => {
      if (request === generation) {
        warning = saved ? '' : '原件超出缓存限制，未保存。'
      }
    },
    () => {
      if (request === generation) {
        warning = '原件保存失败，请检查浏览器存储权限和剩余空间。'
      }
    },
  )
}

export function cachedFiles() {
  return run(store => store.list())
}
export function cachedFile(key: string) {
  return run(store => store.get(key))
}
export function clearCachedFiles(key?: string) {
  const request = invalidateFiles()
  return run(store => store.clear(key)).then(() => {
    if (request === generation) {
      warning = ''
    }
  })
}
