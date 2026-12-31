// Node 和浏览器共用的字节解析入口。需 DOMParser 的 DOCX、XLSX 通过单独子路径使用。
export { parseDoc } from './formats/doc/doc.js'
export { parseXls } from './formats/xls/xls.js'
export { parseCsv } from './formats/csv/csv.js'
export { parseMarkdownTokens } from './formats/markdown/markdown-parser.js'
export { parseText } from './formats/text/text-encoding.js'
export { parseJson } from './formats/json/json.js'
export { inspectImage, type ImageFormat } from './formats/image/image-info.js'
export { readPptRecords } from './formats/ppt/ppt-records.js'
export { readParts as readDocxParts } from './formats/docx/docx-parts.js'
export { openCfb } from './shared/cfb.js'
export { PreviewError } from './shared/errors.js'
export {
  defaults,
  restrictLimits,
  type Limits,
  type LimitOptions,
  type Format,
} from './shared/file-limits.js'
export type { WordDocument, Workbook, Block, Run } from './model/model.js'
export type { Sheet } from './model/sheet.js'
