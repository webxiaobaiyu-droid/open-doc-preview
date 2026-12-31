import { resetTextMetrics } from './text/text-metrics.js'
import { defaults, type Limits } from '@open-doc-preview/core/file-limits'
import { PreviewError } from '@open-doc-preview/core/errors'
import type {
  Page,
  Section,
  Paper,
  Block,
  WordDocument,
  Engine,
  Budget,
} from '@open-doc-preview/core/model'
import type { MeasuredParagraph } from './text/text.js'
import type { MeasuredTable } from './table/table.js'
import { addHeaders } from '../renderers/word/docx-headers.js'
import {
  createLayoutEngine,
  KEEP_LINES,
  WIDOW_CONTROL,
  KEEP_NEXT,
} from '@open-doc-preview/core/flow'
import { addLine, measureParagraph } from './text/text.js'
import { measureTable, placeTable, tableStartHeight } from './table/table.js'

type MeasuredBlock = MeasuredParagraph | MeasuredTable

type LayoutInput = (Block[] | { blocks: Block[] }) &
  Partial<Pick<WordDocument, 'sections' | 'page' | 'images' | 'warnings'>>

interface BatchOptions {
  onProgress?: ((fraction: number) => void) | undefined
  onFirst?: (page: Page) => void
  active?: () => boolean
  sliceMs?: number
  limits?: Limits
}

export { paint } from '../renderers/paint.js'

const defaultPage = { width: 794, height: 1123, left: 88, right: 88, top: 88, bottom: 88 }
const EPSILON = 1e-7

export class Flow {
  constructor(private readonly maxPages = defaults.maxPages) {}
  pages: Page[] = []
  owners: (Section | null)[] = []
  drawn = 0
  // 每节先由 section 和 next 建立纸面和首张页面，再放置正文。
  page!: Page
  owner!: Section
  paper!: Paper
  width = 0
  height = 0
  bottom = 0
  y = 0
  after = 0

  section(paper: Paper, section: Section) {
    const trailingBreak =
      this.page && !this.used && !this.page.rows.length && !this.page.cells.length
    this.owner = section
    const { type } = section
    const samePaper = this.paper?.width === paper.width && this.paper.height === paper.height
    this.paper = paper
    this.width = paper.width - paper.left - paper.right
    this.height = paper.height - paper.top - paper.bottom
    if (samePaper && type === 'continuous') {
      this.y = Math.max(this.y, paper.top)
      // 连续分节沿用本页原有的页眉页脚。取较大的下边距，避免新节正文覆盖页脚。
      this.bottom = Math.max(this.bottom, paper.bottom)
      return
    }
    // 先撤回末尾分页符留下的空页，再按物理页数补齐奇偶页，避免重复翻页。
    if (trailingBreak) {
      this.pages.pop()
    }
    if (
      (type === 'oddPage' && this.pages.length % 2) ||
      (type === 'evenPage' && this.pages.length % 2 === 0 && this.pages.length)
    ) {
      this.next(true)
    }
    this.next()
  }

  get used() {
    return this.y > this.paper.top || this.owners.at(-1) !== this.owner
  }

  get remaining() {
    return this.paper.height - this.bottom - this.y
  }

  charge(count: number) {
    // 跨页重复表头会放大绘制量，需在源文档字素上限之外单独计数。
    this.drawn += count
    if (this.drawn > 350000) {
      throw new PreviewError('重复表头超出预览容量')
    }
  }

  next(blank = false) {
    if (this.pages.length >= this.maxPages) {
      throw new PreviewError('当前版本最多支持 ' + this.maxPages + ' 页')
    }
    const { width, height, top } = this.paper
    this.page = { width, height, rows: [], cells: [] }
    this.owners[this.pages.length] = blank ? null : this.owner
    this.pages.push(this.page)
    this.bottom = this.paper.bottom
    this.y = top
    this.after = 0
  }
}

// “与下段同页”只需预留下一块开头所需的高度，段间距由调用方合并。
function firstHeight(block: MeasuredBlock | undefined, height: number) {
  if (!block || block.pageBreakBefore) {
    return 0
  }
  if (block.type === 'table') {
    return tableStartHeight(block, height)
  }
  const lines = block.parts[0]
  // 孤行控制要求两页各留至少两行，三行段落只要放得下就应整段保留。
  if (block.keepLines || (block.widowControl && lines.length === 3)) {
    const whole = lines.reduce((sum, line) => sum + line.height, 0)
    if (whole <= height + EPSILON) {
      return whole
    }
  }
  const first = lines[0]?.height || 0
  const pair = first + (lines[1]?.height || 0)
  return block.widowControl && pair <= height + EPSILON ? pair : first
}

function headingLabel(block: MeasuredParagraph) {
  // 保留列表编号，折叠制表位和手动换行。避免纯图片或空标题生成入口。
  if (!block.runs.some(run => !run.marker && run.text?.trim())) {
    return ''
  }
  let label = ''
  for (const run of block.runs) {
    label += run.break ? ' ' : (run.text ?? '')
    if (run.marker && run.marker.suffix !== 'nothing') {
      label += ' '
    }
  }
  return label.replace(/\s+/gu, ' ').trim()
}

function placeParagraph(block: MeasuredParagraph, reserved: number, flow: Flow, engine: Engine) {
  if (block.pageBreakBefore && flow.used) {
    flow.next()
  }
  let gap = Math.max(flow.after, !flow.used && block.docFormat ? 0 : block.before || 0)
  const level = block.outlineLevel ?? 9
  let label = level < 9 ? headingLabel(block) : ''
  for (const [index, lines] of block.parts.entries()) {
    if (index > 0) {
      flow.next()
      gap = 0
    }
    const next = index === block.parts.length - 1 ? reserved : 0
    const flags =
      (block.keepLines ? KEEP_LINES : 0) |
      (block.widowControl ? WIDOW_CONTROL : 0) |
      (next ? KEEP_NEXT : 0)
    // 行内图片可能只撑高一行。混排行高按实测值累计，两种路径都在手动分页符之间应用段落约束。
    const first = lines[0]
    const last = lines.at(-1)
    if (!first || !last) {
      continue
    }
    const uniform = lines.every(line => line.height === first.height)
    let contentHeight = uniform ? 0 : lines.reduce((sum, line) => sum + line.height, 0)
    let offset = 0
    while (offset < lines.length) {
      const remaining = flow.remaining - gap
      const left = lines.length - offset
      let count
      if (uniform) {
        count = engine.fitLines(remaining, flow.height, first.height, left, flags, next)
      } else {
        let used = 0
        let end = offset
        while (end < lines.length) {
          const line = lines[end]
          if (!line || used + line.height > remaining + EPSILON) {
            break
          }
          used += line.height
          end++
        }
        count = engine.fitMeasured(
          remaining,
          flow.height,
          contentHeight,
          left,
          end - offset,
          last.height,
          flags,
          next,
        )
      }
      if (!count) {
        // 页首仍放不下时先去掉段间距重试，避免不断创建空页。
        if (flow.used) {
          flow.next()
        } else if (!gap) {
          throw new PreviewError('段落超出页面可用区域')
        }
        gap = 0
        continue
      }
      flow.y += gap
      gap = 0
      const end = offset + count
      while (offset < end) {
        if (block.rule && index === 0 && offset === 0) {
          const { x, y, width, stroke } = block.rule
          flow.page.cells.push({
            x: flow.paper.left + x,
            y: flow.y + y,
            width,
            height: 0,
            borders: { top: stroke },
          })
        }
        const line = lines[offset++]
        if (!line) {
          throw new PreviewError('排版内核返回了无效的行数')
        }
        addLine(flow.page, line, flow.paper.left, flow.y)
        if (label) {
          const start = line.items.find(item => item.text?.trim())
          if (start) {
            flow.page.headings ??= []
            flow.page.headings.push({
              level,
              label,
              x: start.x + flow.paper.left,
              y: flow.y,
            })
            label = ''
          }
        }
        flow.y += line.height
        if (!uniform) {
          contentHeight -= line.height
        }
      }
      if (offset < lines.length) {
        flow.next()
      }
    }
  }
  flow.after = block.parts.at(-1)?.length ? block.after || 0 : 0
}

// 从连续标题的末端回算预留高度。只缓存当前链，每块度量一次，手动分页截断关联。
function* keepGroups(
  source: Block[],
  start: number,
  end: number,
  measure: (block: Block) => MeasuredBlock,
  height: number,
) {
  for (let i = start; i < end;) {
    const group = []
    let block: MeasuredBlock
    do {
      const sourceBlock = source[i++]
      if (!sourceBlock) {
        throw new PreviewError('文档分节范围无效')
      }
      block = measure(sourceBlock)
      group.push({ block, reserved: 0 })
    } while (i < end && block.type !== 'table' && block.keepNext)
    let required = firstHeight(block, height)
    let following = block
    for (let j = group.length - 2; j >= 0; j--) {
      const item = group[j]
      if (!item || item.block.type === 'table') {
        continue
      }
      const heading = item.block
      const next = following.pageBreakBefore
        ? 0
        : required + Math.max(heading.after || 0, following.before || 0)
      item.reserved = next
      following = heading
      required =
        heading.parts.length === 1
          ? next + heading.parts[0].reduce((sum, line) => sum + line.height, 0)
          : firstHeight(heading, height)
    }
    yield* group
  }
}

function* paginate(doc: LayoutInput, limits = defaults) {
  const engine = createLayoutEngine()
  resetTextMetrics()
  const flow = new Flow(limits.maxPages)
  const budget: Budget = { glyphs: 0, maxCharacters: limits.maxCharacters }
  const source = Array.isArray(doc) ? doc : doc.blocks
  for (const section of doc.sections ?? [{ page: doc.page }]) {
    const paper = doc.sections?.length === 1 ? doc.page : section.page
    flow.section({ ...defaultPage, ...paper }, section)
    budget.pageHeight = flow.height
    budget.paper = flow.paper
    const measure = (block: Block) =>
      block.type === 'table'
        ? measureTable(block, flow.width, engine, budget)
        : measureParagraph(block, flow.width, engine, budget)
    const start = section.start ?? 0
    const end = section.end ?? source.length
    let index = start
    for (const { block, reserved } of keepGroups(source, start, end, measure, flow.height)) {
      if (block.type === 'table') {
        // 可容纳的浮动表以当前段落为锚点，单独绘制，不消耗正文高度。
        const anchor = block.floating
        if (anchor && anchor.y + block.groups.reduce((h, g) => h + g.height, 0) <= flow.remaining) {
          const y = flow.y
          flow.y += anchor.y
          placeTable(block, flow, engine)
          flow.y = y
        } else {
          flow.y += flow.after
          flow.after = 0
          placeTable(block, flow, engine)
        }
      } else {
        placeParagraph(block, reserved, flow, engine)
      }
      if (++index < source.length) {
        yield flow.pages
      }
    }
  }
  addHeaders(flow.pages, flow.owners, engine, budget, doc.warnings ?? [])
  return flow.pages
}

export function layout(doc: LayoutInput) {
  const job = paginate(doc)
  let step = job.next()
  while (!step.done) {
    step = job.next()
  }
  return step.value
}

// 用后台任务让浏览器有机会绘制首屏。连续调度高优先级任务可能使首屏一直等到全文排完。
type Scheduler = {
  postTask: (run: () => void, options: { priority: 'background' }) => Promise<void>
}

function yieldControl(): Promise<void> {
  const { scheduler } = globalThis as typeof globalThis & { scheduler?: Scheduler }
  return (
    scheduler?.postTask?.(() => {}, { priority: 'background' }) ??
    new Promise(resolve => setTimeout(resolve, 0))
  )
}

export async function layoutBatches(
  doc: LayoutInput,
  { onFirst, onProgress, active, sliceMs = 8, limits }: BatchOptions = {},
) {
  const job = paginate(doc, limits)
  let deadline = performance.now() + sliceMs
  // 页眉页脚可能引用总页数，图片也可能尚未解码。这两类文档跳过临时首屏。
  let preview = !doc.images?.length && !doc.sections?.some(s => s.refs) && onFirst
  const total = Array.isArray(doc) ? doc.length : doc.blocks.length
  let completed = 0
  for (let step = job.next(); ; step = job.next()) {
    if (step.done) {
      return step.value
    }
    completed++
    if (performance.now() < deadline) {
      continue
    }
    onProgress?.(completed / total)
    const first = step.value[0]
    if (preview && first && step.value.length > 1) {
      preview(first)
      preview = undefined
    }
    await yieldControl()
    if (active && !active()) {
      return
    }
    deadline = performance.now() + sliceMs
  }
}
