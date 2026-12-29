import { countLabel, defaults } from '@open-doc-preview/core/file-limits'
import { PreviewError } from '@open-doc-preview/core/errors'
import type { Line, Run, Paragraph, Page, Box, Budget, Engine } from '@open-doc-preview/core/model'
import { metrics, fontSize } from './text-metrics.js'
import { closing, units } from './text-units.js'
import { type WorkingLine, finishLine, floatingLine } from './text-lines.js'

export interface MeasuredParagraph extends Paragraph {
  parts: [Line[], ...Line[][]]
  height?: number
}

// 正文和单元格共用断行逻辑。每个显式分页符开启一个新片段，保留空片段以表示连续分页。
export function measureParagraph(
  p: Paragraph,
  width: number,
  engine: Engine,
  budget: Budget,
  pageHeight = budget.pageHeight ?? 2048,
): MeasuredParagraph {
  if (p.docFormat && p.runs.some(r => r.break === 'page')) {
    // 分页符前后的字号各自决定行高，不能让下一页的大标题撑高上一页的末行。
    let runs: Run[] = []
    let first: Line[] | undefined
    const rest: Line[][] = []
    function part(last: boolean) {
      const markStyle = last ? p.markStyle : runs.at(-1) || p.markStyle
      const lines = runs.length
        ? measureParagraph({ ...p, runs, markStyle }, width, engine, budget, pageHeight).parts[0]
        : []
      runs = []
      if (first) {
        rest.push(lines)
      } else {
        first = lines
      }
    }
    for (const run of p.runs) {
      if (run.break === 'page') {
        part(false)
      } else {
        runs.push(run)
      }
    }
    part(true)
    return { ...p, parts: [first ?? [], ...rest] }
  }
  const { gridUnit } = p
  if (
    gridUnit &&
    p.adjustRight !== false &&
    !p.inTable &&
    !p.runs.some(r => r.image && r.width > Math.floor(width / gridUnit) * gridUnit)
  ) {
    width = Math.max(gridUnit, Math.floor((width + 1e-7) / gridUnit) * gridUnit)
  }
  const left = Math.max(0, Math.min(width - 1, p.left || 0))
  const inner = Math.max(1, width - left - Math.max(0, p.right || 0))
  const indent = Math.max(
    -left,
    Math.min(inner - 1, (p.indent || 0) + (p.docFormat ? Math.min(0, p.left || 0) : 0)),
  )
  const { height, baseline, ascent, descent } = metrics(p)
  const justify = !!p.docFormat && !p.inTable && p.align === 'both' && p.adjustRight !== false
  const em = justify ? fontSize(p.markStyle || {}) : 0
  let current: Line[] = []
  const parts: MeasuredParagraph['parts'] = [current]
  // 空段落和手动换行后的空行也占行高，单独的分页符则不额外生成空行。
  let row: WorkingLine | undefined
  let pending = true
  // 此处只用 top() 的变化识别自动换行。用足够大的高度关闭自动分页，待实际行高确定后再分页。
  engine.reset(inner, Number.MAX_SAFE_INTEGER)
  engine.paragraph(height, indent)

  function finish(wrapped: boolean) {
    if (row) {
      finishLine(row, p, inner, left, pageHeight, ascent, descent, wrapped)
    }
    if (row || pending) {
      current.push(row || { items: [], height, baseline })
    }
    row = undefined
    pending = false
  }

  for (const unit of units(p, inner - indent, inner, pageHeight, left, justify)) {
    if (unit.break) {
      if (unit.break === 'page') {
        if (row) {
          finish(false)
        }
        current = []
        parts.push(current)
        pending = false
        engine.pageBreak()
      } else {
        finish(false)
        engine.newline()
        pending = true
      }
      continue
    }
    budget.glyphs += unit.floating ? 1 : unit.items.length
    const maxCharacters = budget.maxCharacters ?? defaults.maxCharacters
    if (budget.glyphs > maxCharacters) {
      throw new PreviewError('当前版本最多支持 ' + countLabel(maxCharacters) + '个字符')
    }
    if (unit.floating) {
      if (row) {
        finish(false)
        engine.newline()
      }
      current.push(floatingLine(unit.floating, width, pageHeight, budget.paper))
      pending = false
      continue
    }
    let reserve = 0
    let shrink = 0
    if (justify) {
      for (const item of unit.items) {
        reserve += item.reserve || 0
        if (item.gap) {
          shrink += item.gap - (item.minimumGap ?? 0)
        }
      }
      // 混排密集时限制整行间距的压缩总量，避免把下一行的首字挤进本行。
      const excess = Math.max(0, (row?.shrink || 0) + shrink - em / 2)
      // 中文句末至多借用一个标点的宽度，连续两个则允许借两个。西文单词仍整词换行。
      const closingMark =
        unit.items.at(-1)?.reserve &&
        closing.test(unit.items.at(-1)?.text ?? '') &&
        !unit.items.some(i => /^[a-zA-Z]$/.test(i.text ?? ''))
      const marks = closing.test(unit.items.at(-2)?.text ?? '') ? 2 : 1
      const allowance = Math.min((row?.reserve || 0) + reserve, em * marks)
      engine.setWidth(inner - excess + (closingMark ? allowance : 0))
    }
    const x = engine.place(unit.advance)
    const position = engine.top()
    if (row && row.position !== position) {
      finish(true)
    }
    row ??= { items: [], height, baseline, end: 0, position, imageHeight: 0, hasText: false }
    if (justify) {
      row.reserve = (row.reserve || 0) + reserve
      row.shrink = (row.shrink || 0) + shrink
    }
    for (const item of unit.items) {
      if (item.image) {
        row.imageHeight = Math.max(row.imageHeight, item.height)
      } else {
        row.hasText = true
      }
      item.x += x
      row.items.push(item)
    }
    row.end = x + unit.advance
  }
  finish(false)
  return { ...p, parts, height }
}

export function addLine(page: Page, line: Line, x: number, y: number, clip?: Box) {
  if (!line.items.length) {
    return
  }
  page.rows.push({
    y,
    height: line.height,
    baseline: y + line.baseline,
    clip,
    items: line.items.map(item => ({ ...item, x: item.x + x })),
  })
}
