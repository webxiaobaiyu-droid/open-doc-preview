// 只由 tsc --noEmit 检查，覆盖解析到绘制之间的类型约束。
import type { Command, Notice, Issue } from '@open-doc-preview/sdk/protocol'
import type { Block, Run, Page, ParsedDocument, Engine } from '@open-doc-preview/core/model'
import { parseDocx } from '@open-doc-preview/core/docx'
import { parsePptx } from '../../packages/viewer/src/renderers/powerpoint/pptx.js'
import { parseXlsx } from '@open-doc-preview/core/xlsx'
import { layout, layoutBatches, paint } from '../../packages/viewer/src/layout/layout.js'
import { findCells } from '../../packages/viewer/src/renderers/excel/grid.js'
import { checkFileSize, type Format, type LimitOptions } from '@open-doc-preview/core/file-limits'
import { openDocument } from '../../packages/viewer/src/app.js'
import type { PreviewResult, PreviewFormat, PreviewLimits } from '@open-doc-preview/sdk'
import type { Citation, CitationTarget, Viewer } from '@open-doc-preview/sdk'
import type {
  Citation as ReactCitation,
  CitationTarget as ReactCitationTarget,
} from '@open-doc-preview/react'
import type {
  Citation as VueCitation,
  CitationTarget as VueCitationTarget,
} from '@open-doc-preview/vue'
import type { PreviewError } from '@open-doc-preview/core/errors'

declare const bytes: Uint8Array
declare const canvas: HTMLCanvasElement
declare const engine: Engine
declare const model: ParsedDocument
declare function send(command: Command): void
declare function notify(event: Notice): void
declare function append(run: Run): void

send({ type: 'open', source: bytes, options: { fileName: 'a.docx' } })
notify({ type: 'pageChange', detail: { page: 1, total: 2 } })
// @ts-expect-error 页码和表名不可互换
send({ type: 'goToPage', page: 'Sheet1' })
// @ts-expect-error URL 在 SDK 内先序列化为字符串
send({ type: 'open', source: new URL('https://example.org/a.docx') })
// @ts-expect-error sheetChange 必须包含工作表名
notify({ type: 'sheetChange', detail: { sheet: 1 } })
checkFileSize('pdf', 1)
checkFileSize('md', 1)
checkFileSize('json', 1)
checkFileSize('jpg', 1)
// @ts-expect-error .jpeg 使用规范格式键 jpg
checkFileSize('jpeg', 1)
notify({ type: 'loaded', detail: { format: 'txt', engine: 'js', warnings: [] } })
notify({ type: 'loaded', detail: { format: 'json', engine: 'js', warnings: [] } })
// @ts-expect-error JSON 是连续正文，没有固定页数
notify({ type: 'loaded', detail: { format: 'json', engine: 'js', warnings: [], pages: 1 } })
notify({ type: 'loaded', detail: { format: 'csv', engine: 'js', warnings: [], sheets: ['CSV'] } })
notify({ type: 'loaded', detail: { format: 'png', engine: 'js', warnings: [], pages: 1 } })
// @ts-expect-error CSV 不分页
notify({ type: 'loaded', detail: { format: 'csv', engine: 'js', warnings: [], pages: 1 } })
// @ts-expect-error 图片只显示一页
notify({ type: 'loaded', detail: { format: 'webp', engine: 'js', warnings: [], pages: 2 } })
// @ts-expect-error 文件上限只接受已有格式
checkFileSize('rtf', 1)

append({ text: '示例', bookmarks: ['目标'] })
append({ image: { bytes }, width: 100, height: 30 })
// @ts-expect-error 图片尺寸不能省略
append({ image: { bytes } })
// @ts-expect-error 分页符必须单独作为一个片段
append({ text: '正文', break: 'page' })

const word = parseDocx(bytes)
const slides = parsePptx(bytes)
const workbook = parseXlsx(bytes)
const pages: Page[] = layout(word)
const firstSlide = slides.pages[0]
if (firstSlide) {
  paint(canvas, firstSlide, 1)
}
// @ts-expect-error 任意页码可能越界，使用前必须先检查该页存在
paint(canvas, slides.pages[999], 1)
void layoutBatches(word, { onFirst: page => paint(canvas, page, 1) })
findCells(workbook.sheets, '标题').map(hit => hit.address.toLowerCase())
word.blocks.forEach((block: Block) => {
  if (block.type === 'paragraph') {
    block.runs.map(run => run.text)
    // @ts-expect-error 只有表格包含 rows
    void block.rows
  } else {
    block.rows.map(row => row.cells)
  }
})
// @ts-expect-error 工作簿不进入 Word 排版
layout(workbook)
// @ts-expect-error 解析出的幻灯片不能传给工作表查找
findCells(slides.pages, '标题')
// @ts-expect-error 文档在判断格式前不能访问页数组
void model.pages
if (pages[0]) {
  // @ts-expect-error 图形绘制需要实际画布
  paint(document.body, pages[0], 1)
}
// @ts-expect-error 混排行高需要八个参数，不能误用等高行签名
engine.fitMeasured(10, 100, 10, 1, 0, 0)

// 入口继续支持五个位置参数，包含基准程序使用的阶段计时和公开 URL 限制。
const opened: Promise<PreviewResult | { error: Issue } | undefined> = openDocument(
  bytes,
  'text',
  stage => stage.toUpperCase(),
  { fileName: '测试.docx', timeout: 100 },
  false,
)
void opened
void openDocument(null, 'md')
// @ts-expect-error 超时时间必须是毫秒数
void openDocument(bytes, 'text', undefined, { timeout: '100' })

// 独立的核心类型与对外协议必须双向兼容。新增格式或限制时两个入口都要更新。
type Same<A, B> = [A, B, keyof A, keyof B] extends [B, A, keyof B, keyof A] ? true : false
const contracts: [
  Same<Format, PreviewFormat>,
  Same<LimitOptions, PreviewLimits>,
  Same<ReturnType<PreviewError['toIssue']>, Issue>,
] = [true, true, true]
void contracts

declare const viewer: Viewer
declare const citation: Citation
const citationTarget: CitationTarget = {
  kind: 'text',
  query: '原文',
  occurrence: 2,
  page: 1,
  prefix: '核对',
  suffix: '。',
  documentId: 'v1',
}
const locatedCitation: Promise<Citation> = viewer.locate(citationTarget)
const capturedCitation: Promise<Citation | null> = viewer.captureCitation()
const restoredCitation: Promise<Citation> = viewer.restoreCitation(citation)
const highlightedCitations: Promise<readonly Citation[]> = viewer.highlightCitations(
  [
    citation,
    citationTarget,
    { kind: 'page', page: 1 },
    { kind: 'cell', sheet: '客流', address: 'B4' },
  ] as const,
  2,
)
const clearedCitations: Promise<void> = viewer.clearCitations()
void [locatedCitation, capturedCitation, restoredCitation, highlightedCitations, clearedCitations]
send({ type: 'locate', target: citationTarget })
send({ type: 'captureCitation' })
send({ type: 'restoreCitation', citation })
send({ type: 'highlightCitations', citations: [citationTarget, citation], active: 2 })
send({ type: 'clearCitations' })
// @ts-expect-error 目标必须包含 kind
void viewer.locate({ query: '原文' })
// @ts-expect-error 文本目标不能用单元格地址代替查询
void viewer.locate({ kind: 'text', address: 'B4' })
// @ts-expect-error 目标不是已保存的引用
void viewer.restoreCitation(citationTarget)
const unknownCitation: Citation = {
  // @ts-expect-error 保存后的引用结构版本固定为 1
  version: 2,
  documentId: 'v1',
  format: 'pdf',
  kind: 'page',
  page: 1,
}
void unknownCitation
if (citation.kind === 'text') {
  citation.quote.toUpperCase()
  citation.offset.toFixed()
  // @ts-expect-error 文字引用没有单元格地址
  void citation.address
} else if (citation.kind === 'cell') {
  citation.address.toUpperCase()
  citation.truncated.valueOf()
}
const componentCitationTypes: [
  Same<Citation, ReactCitation>,
  Same<Citation, VueCitation>,
  Same<CitationTarget, ReactCitationTarget>,
  Same<CitationTarget, VueCitationTarget>,
] = [true, true, true, true]
void componentCitationTypes
