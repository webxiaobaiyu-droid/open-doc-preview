// 只由 tsc --noEmit 检查，覆盖解析到绘制之间的类型约束。
import type { Command, Notice, Issue } from '../../src/sdk/protocol.js'
import type { Block, Run, Page, ParsedDocument, Engine } from '../../src/web/model.js'
import { parseDocx } from '../../src/web/docx.js'
import { parsePptx } from '../../src/web/pptx.js'
import { parseXlsx } from '../../src/web/xlsx.js'
import { layout, layoutBatches, paint, fallback } from '../../src/web/layout.js'
import { findCells } from '../../src/web/grid.js'
import { checkFileSize } from '../../src/web/file-limits.js'
import { openDocument } from '../../src/web/app.js'
import { createEngineLoader } from '../../src/web/engine.js'
import type { PreviewResult } from '../../src/sdk/index.js'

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
checkFileSize('jpg', 1)
// @ts-expect-error .jpeg 使用规范格式键 jpg
checkFileSize('jpeg', 1)
notify({ type: 'loaded', detail: { format: 'txt', engine: 'js', warnings: [] } })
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
const slides = parsePptx(bytes, engine)
const workbook = parseXlsx(bytes)
const pages: Page[] = layout(word, fallback())
const firstSlide = slides.pages[0]
if (firstSlide) {
  paint(canvas, firstSlide, 1)
}
// @ts-expect-error 任意页码可能越界，使用前必须先检查该页存在
paint(canvas, slides.pages[999], 1)
void layoutBatches(word, engine, { onFirst: page => paint(canvas, page, 1) })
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
layout(workbook, engine)
// @ts-expect-error 解析出的幻灯片不能传给工作表查找
findCells(slides.pages, '标题')
// @ts-expect-error 文档在判断格式前不能访问页数组
void model.pages
if (pages[0]) {
  // @ts-expect-error 图形绘制需要实际画布
  paint(document.body, pages[0], 1)
}
// @ts-expect-error 混排行高需要八个参数，不能误用等高行签名
engine.fit_measured(10, 100, 10, 1, 0, 0)

// 入口继续支持五个位置参数，包含基准程序使用的阶段计时和公开 URL 限制。
const opened: Promise<PreviewResult | { error: Issue } | undefined> = openDocument(
  bytes,
  'text',
  (_stage, memory) => memory?.toFixed(),
  { fileName: '测试.docx', timeout: 100 },
  false,
)
void opened
void openDocument(null, 'md')
// @ts-expect-error 超时时间必须是毫秒数
void openDocument(bytes, 'text', undefined, { timeout: '100' })
const signal = new AbortController().signal
const selected = createEngineLoader(signal)('docx', signal)
void Promise.resolve(selected).then(engine => engine.memory?.buffer.byteLength)
