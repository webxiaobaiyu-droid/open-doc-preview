import { PreviewError } from './errors.js'

export type Format = keyof typeof fileLimitsMiB

export const MiB = 1024 * 1024

export const fileLimitsMiB = {
  doc: 50,
  docx: 50,
  xls: 16,
  xlsx: 16,
  ppt: 100,
  pptx: 100,
  pdf: 100,
  md: 2,
  txt: 2,
  json: 2,
  csv: 16,
  png: 16,
  jpg: 16,
  gif: 16,
  webp: 16,
  bmp: 16,
} as const

// 别名只用于文件名和选择器。限制、回执和阅读位置均使用同一套规范格式名。
export const aliases = new Map<string, Format>([
  ['markdown', 'md'],
  ['jpeg', 'jpg'],
])
export function acceptFormats(allowed: readonly Format[]) {
  const suffixes: string[] = []
  for (const format of allowed) {
    suffixes.push('.' + format)
    for (const [alias, target] of aliases) {
      if (format === target) {
        suffixes.push('.' + alias)
      }
    }
  }
  return suffixes.join(',')
}

export const formats = Object.keys(fileLimitsMiB) as Format[]
const numericDefaults = {
  maxPages: 300,
  maxCharacters: 150000,
  maxSheets: 50,
  maxCells: 150000,
  maxImagePixels: 32000000,
  docxMediaMiB: 50,
  pptxMediaMiB: 100,
  maxMarkdownNodes: 50000,
  maxMarkdownDepth: 64,
  markdownTimeoutMs: 15000,
}

export type Limits = typeof numericDefaults & {
  allowedFormats: readonly Format[]
  fileLimitsMiB: Record<Format, number>
}
export type LimitOptions = Partial<Omit<Limits, 'fileLimitsMiB'>> & {
  fileLimitsMiB?: Partial<Record<Format, number>>
}

export const defaults: Limits = { fileLimitsMiB, allowedFormats: formats, ...numericDefaults }
export const numericLimits = Object.keys(numericDefaults) as (keyof typeof numericDefaults)[]

export function countLabel(value: number) {
  return value % 10000 === 0 ? value / 10000 + ' 万' : String(value)
}

// 配置文件决定部署上限。URL、宿主及单次打开只能在此范围内收紧。
export function restrictLimits(base: Limits, requested?: LimitOptions): Limits {
  if (!requested) {
    return base
  }
  const limits = { ...base, fileLimitsMiB: { ...base.fileLimitsMiB } }
  for (const format of formats) {
    limits.fileLimitsMiB[format] = Math.min(
      base.fileLimitsMiB[format],
      requested.fileLimitsMiB?.[format] ?? Infinity,
    )
  }
  for (const key of numericLimits) {
    limits[key] = Math.min(base[key], requested[key] ?? Infinity)
  }
  if (requested.allowedFormats) {
    const allowed = new Set(requested.allowedFormats)
    limits.allowedFormats = base.allowedFormats.filter(format => allowed.has(format))
  }
  return limits
}

// 入口在读取 File 前检查，解析器也检查传入的字节，避免两条路径的上限不一致。
export function checkFileSize(extension: Format, size: number, limits: Limits = defaults) {
  if (!limits.allowedFormats.includes(extension)) {
    throw new PreviewError('当前配置未启用 ' + extension.toUpperCase() + ' 格式', {
      code: 'UNSUPPORTED_FORMAT',
    })
  }
  const limit = limits.fileLimitsMiB[extension]
  if (size > limit * MiB) {
    throw new PreviewError(extension.toUpperCase() + ' 文件最大支持 ' + limit + ' MB', {
      code: 'FILE_TOO_LARGE',
    })
  }
}
