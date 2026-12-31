import type { CacheOptions, DisplayOptions, PreviewLimits } from '@open-doc-preview/sdk'
import {
  defaults,
  numericLimits,
  fileLimitsMiB,
  MiB,
  restrictLimits,
  type Limits,
} from '@open-doc-preview/core/file-limits'
import { parentOrigins, publicFileOrigins } from './hosts.js'
import { demos } from '../ui/demos.js'
import { isDiagnosticLevel, setDiagnosticLevel } from '../features/diagnostics/diagnostics.js'
import { failure } from '@open-doc-preview/core/errors'

const switches = [
  'toolbar',
  'sidebar',
  'continuous',
  'showDemos',
  'showOpen',
  'allowDrop',
  'showSearch',
  'showPrint',
  'showFullscreen',
  'showReview',
  'showSettings',
  'showHistory',
] as const
const ranges = {
  pageGap: [0, 512],
  preloadPx: [0, 2048],
  timeout: [0, 2147483647],
  engineWaitMs: [0, 15000], // 允许旧版部署配置，排版时忽略。
  layoutSliceMs: [1, 1000],
} as const
const numeric = Object.keys(ranges) as (keyof typeof ranges)[]

function record(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

export function validLimits(value: unknown): value is PreviewLimits {
  if (!record(value)) {
    return false
  }
  return Object.entries(value).every(([key, entry]) => {
    if (key === 'allowedFormats') {
      return (
        Array.isArray(entry) &&
        entry.every(
          (name: unknown) => typeof name === 'string' && Object.hasOwn(fileLimitsMiB, name),
        )
      )
    }
    if (key === 'fileLimitsMiB') {
      return (
        record(entry) &&
        Object.entries(entry).every(
          ([name, size]) =>
            Object.hasOwn(fileLimitsMiB, name) &&
            typeof size === 'number' &&
            size * MiB >= 1 &&
            size * MiB <= 0x7fffffff,
        )
      )
    }
    return (
      numericLimits.some(name => name === key) &&
      typeof entry === 'number' &&
      Number.isSafeInteger(entry) &&
      entry > 0 &&
      entry <= 2147483647
    )
  })
}

function validCache(value: unknown): value is CacheOptions {
  if (!record(value)) {
    return false
  }
  return Object.entries(value).every(([name, field]) => {
    switch (name) {
      case 'enabled':
      case 'files':
      case 'readingPosition':
      case 'history':
      case 'preferences':
      case 'annotations':
        return typeof field === 'boolean'
      case 'namespace':
        return typeof field === 'string' && /^[a-zA-Z0-9._-]{1,128}$/.test(field)
      case 'maxSizeMB':
      case 'maxAgeDays':
      case 'maxCount':
        return (
          typeof field === 'number' &&
          Number.isSafeInteger(field) &&
          field > 0 &&
          field <= { maxSizeMB: 2048, maxAgeDays: 365, maxCount: 500 }[name]
        )
      default:
        return false
    }
  })
}

export function validDisplay(value: unknown): value is DisplayOptions {
  if (!record(value)) {
    return false
  }
  return Object.keys(value).every(key => {
    const v = value[key]
    if (switches.some(k => k === key)) {
      return v === undefined || typeof v === 'boolean'
    }
    if (key === 'cache') {
      return v === undefined || validCache(v)
    }
    if (key === 'logLevel') {
      return v === undefined || isDiagnosticLevel(v)
    }
    if (key === 'watermark') {
      return (
        v === undefined ||
        v === false ||
        (record(v) &&
          Object.keys(v).every(k => ['text', 'user', 'time', 'angle', 'opacity'].includes(k)) &&
          typeof v.text === 'string' &&
          v.text.trim().length > 0 &&
          v.text.length <= 80 &&
          (v.user === undefined || (typeof v.user === 'string' && v.user.length <= 40)) &&
          (v.time === undefined || typeof v.time === 'boolean') &&
          (v.angle === undefined ||
            (typeof v.angle === 'number' && v.angle >= -90 && v.angle <= 90)) &&
          (v.opacity === undefined ||
            (typeof v.opacity === 'number' && v.opacity > 0 && v.opacity <= 1)))
      )
    }
    if (key === 'limits') {
      return v === undefined || validLimits(v)
    }
    if (key === 'zoom') {
      return (
        v === undefined || v === 'fit' || (typeof v === 'number' && Number.isFinite(v) && v > 0)
      )
    }
    const name = numeric.find(k => k === key)
    if (!name) {
      return false
    }
    const [min, max] = ranges[name]
    return v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max)
  })
}

function origins(list: unknown, fallback: string[]) {
  if (list === undefined) {
    return fallback
  }
  if (!Array.isArray(list)) {
    throw Error()
  }
  return list.map((origin: unknown) => {
    if (origin === 'self') {
      return globalThis.location?.origin ?? 'self'
    }
    if (
      typeof origin !== 'string' ||
      !/^https?:\/\//.test(origin) ||
      new URL(origin).origin !== origin
    ) {
      throw Error()
    }
    return origin
  })
}

export interface Deployment {
  display: DisplayOptions
  limits: Limits
  diagnosticReport: 'off' | 'error' | 'warn'
  parents: string[]
  files: string[]
  blank: boolean
  demo: string
}

export function deployment(data: unknown): Deployment {
  if (!record(data)) {
    throw Error()
  }
  const {
    parentOrigins: parents,
    publicFileOrigins: files,
    blank = false,
    demo = 'text',
    diagnosticReport,
    ...options
  } = data
  if (
    !validDisplay(options) ||
    (diagnosticReport !== undefined &&
      (!record(diagnosticReport) ||
        !Object.keys(diagnosticReport).every(k => k === 'enabled' || k === 'level') ||
        typeof diagnosticReport.enabled !== 'boolean' ||
        (diagnosticReport.level !== undefined &&
          diagnosticReport.level !== 'error' &&
          diagnosticReport.level !== 'warn'))) ||
    typeof blank !== 'boolean' ||
    typeof demo !== 'string' ||
    !Object.hasOwn(demos, demo)
  ) {
    throw Error()
  }
  const { limits, ...display }: DisplayOptions = options
  if (display.cache?.namespace !== undefined) {
    throw Error()
  }
  return {
    display,
    diagnosticReport: diagnosticReport?.enabled
      ? diagnosticReport.level === 'warn'
        ? 'warn'
        : 'error'
      : 'off',
    blank,
    demo,
    parents: origins(parents, parentOrigins),
    files: origins(files, publicFileOrigins),
    limits: {
      ...defaults,
      ...limits,
      fileLimitsMiB: { ...fileLimitsMiB, ...limits?.fileLimitsMiB },
    },
  }
}

// 随静态预览页部署，读取失败时不使用更宽松的配置继续打开文件。
export async function loadDeployment() {
  const response = await fetch(new URL('./config.json', import.meta.url), { cache: 'no-store' })
  if (!response.ok) {
    throw Error()
  }
  return deployment(await response.json())
}

export function urlOptions(params: URLSearchParams) {
  const options: Record<string, unknown> = {}
  for (const key of switches) {
    const value = params.get(key)
    if (value !== null) {
      options[key] = value === 'true' ? true : value === 'false' ? false : value
    }
  }
  for (const key of [...numeric, 'zoom']) {
    const value = params.get(key)
    if (value !== null) {
      options[key] = key === 'zoom' && value === 'fit' ? value : value.trim() ? Number(value) : NaN
    }
  }
  const logLevel = params.get('logLevel')
  if (logLevel !== null) {
    options.logLevel = logLevel
  }
  const limits = params.get('limits')
  if (limits !== null) {
    options.limits = JSON.parse(limits) as unknown
  }
  if (!validDisplay(options)) {
    throw Error()
  }
  return options
}

export function createSettings(base: Deployment, initial: DisplayOptions) {
  const display: DisplayOptions = { ...base.display, ...initial }
  function restrictPanel() {
    if (base.display.showSettings === false) {
      display.showSettings = false
    }
    if (base.display.showHistory === false) {
      display.showHistory = false
    }
  }
  restrictPanel()
  setDiagnosticLevel(display.logLevel ?? 'off')
  return {
    display,
    configure(patch: DisplayOptions) {
      for (const key of Object.keys(patch) as (keyof DisplayOptions)[]) {
        const value =
          key === 'cache' && patch.cache !== undefined
            ? { ...display.cache, ...patch.cache }
            : (patch[key] ?? base.display[key])
        if (value === undefined) {
          delete display[key]
        } else {
          Object.assign(display, { [key]: value })
        }
      }
      restrictPanel()
      if (Object.hasOwn(patch, 'logLevel')) {
        setDiagnosticLevel(display.logLevel ?? 'off')
      }
    },
    limits(requested?: PreviewLimits) {
      if (requested !== undefined && !validLimits(requested)) {
        throw failure('INVALID_ARGUMENT', '无效的文档限制')
      }
      return restrictLimits(restrictLimits(base.limits, display.limits), requested)
    },
    files: base.files,
  }
}
export type Settings = ReturnType<typeof createSettings>
