import { validFormat } from '../../scripts/diagnostic-receiver.mjs'

// 管理服务镜像只有 Node 和接收器。保留部署文件本身，不展开预览器的默认值。
const record = value =>
  !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
const bool = value => typeof value === 'boolean'
const maxInt = 0x7fffffff
const integer = (min, max) => value => Number.isSafeInteger(value) && value >= min && value <= max
const oneOf =
  (...choices) =>
  value =>
    choices.includes(value)
const shape = fields => value =>
  record(value) &&
  Object.entries(value).every(([key, item]) => Object.hasOwn(fields, key) && fields[key](item))
const switches = (...fields) => Object.fromEntries(fields.map(key => [key, bool]))
const limit = integer(1, maxInt)
const limits = shape({
  allowedFormats: list => Array.isArray(list) && list.every(validFormat),
  fileLimitsMiB: sizes =>
    record(sizes) &&
    Object.entries(sizes).every(
      ([format, size]) =>
        validFormat(format) &&
        typeof size === 'number' &&
        size * 1048576 >= 1 &&
        size * 1048576 <= maxInt,
    ),
  maxPages: limit,
  maxCharacters: limit,
  maxSheets: limit,
  maxCells: limit,
  maxImagePixels: limit,
  docxMediaMiB: limit,
  pptxMediaMiB: limit,
  maxMarkdownNodes: limit,
  maxMarkdownDepth: limit,
  markdownTimeoutMs: limit,
})
const cache = shape({
  ...switches('enabled', 'files', 'readingPosition', 'history', 'preferences', 'annotations'),
  maxSizeMB: integer(1, 2048),
  maxAgeDays: integer(1, 365),
  maxCount: integer(1, 500),
})
const diagnostic = shape({ enabled: bool, level: oneOf('error', 'warn') })
// 含用户标识的水印仍可在浏览器离线编辑和导出，不接受进入共享历史。
const watermark = shape({
  text: text => typeof text === 'string' && text.trim().length > 0 && text.length <= 80,
  time: bool,
  angle: value => typeof value === 'number' && value >= -90 && value <= 90,
  opacity: value => typeof value === 'number' && value > 0 && value <= 1,
})
function origins(values) {
  return (
    Array.isArray(values) &&
    values.every(value => {
      if (value === 'self') {
        return true
      }
      try {
        return (
          typeof value === 'string' && /^https?:\/\//.test(value) && new URL(value).origin === value
        )
      } catch {
        return false
      }
    })
  )
}

export const validConfig = shape({
  ...switches(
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
    'blank',
  ),
  zoom: value => value === 'fit' || (Number.isFinite(value) && value > 0),
  pageGap: integer(0, 512),
  preloadPx: integer(0, 2048),
  timeout: integer(0, maxInt),
  engineWaitMs: integer(0, 15000),
  layoutSliceMs: integer(1, 1000),
  logLevel: oneOf('off', 'error', 'warn', 'info', 'debug'),
  demo: oneOf(
    'txt',
    'json',
    'csv',
    'image',
    'pdf',
    'md',
    'doc',
    'xls',
    'objects',
    'curve',
    'pptx',
    'ppt',
    'sheet',
    'text',
    'illustrated',
    'table',
  ),
  diagnosticReport: value => diagnostic(value) && Object.hasOwn(value, 'enabled'),
  watermark: value => value === false || (watermark(value) && Object.hasOwn(value, 'text')),
  parentOrigins: origins,
  publicFileOrigins: origins,
  cache,
  limits,
})
