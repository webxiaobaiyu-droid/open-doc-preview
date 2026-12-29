import { resetTextMetrics } from '../../layout/text/text-metrics.js'
import { PreviewError } from '@open-doc-preview/core/errors'
import type { Page, Presentation, Box, Line, Run, Engine } from '@open-doc-preview/core/model'
import {
  readPptRecords,
  readBoxes,
  type TextBox,
  type PptBudget,
} from '@open-doc-preview/core/ppt-records'
import { defaults } from '@open-doc-preview/core/file-limits'
import { createLayoutEngine } from '@open-doc-preview/core/flow'
import { pictureLibrary, slideDrawing } from './ppt-drawing.js'
import { addLine, measureParagraph } from '../../layout/text/text.js'

export type { Stream, PptRecord, PptBudget } from '@open-doc-preview/core/ppt-records'

interface TextBlock {
  runs: Run[]
  size: number
}

// 旧版文件缺少可直接复用的字号时，按文本框的实测行高缩小文字。
// 每次试排从同一字素计数开始，只有最终一轮扣减文档预算。
function fitText(
  page: Page,
  boxes: TextBlock[],
  area: Box,
  engine: Engine,
  budget: PptBudget,
  warnings: Set<string>,
) {
  const initial = budget.glyphs
  let factor = 1
  let lines: { line: Line; y: number }[] = []
  for (let attempt = 0; attempt < 3; attempt++) {
    budget.glyphs = initial
    lines = []
    let y = 0
    for (const { runs, size } of boxes) {
      for (const run of runs) {
        run.size = size * factor
      }
      const { parts } = measureParagraph({ type: 'paragraph', runs }, area.width, engine, budget)
      if (lines.length) {
        y += size * factor * 0.7
      }
      for (const line of parts[0]) {
        lines.push({ line, y })
        y += line.height
      }
    }
    if (y <= area.height) {
      break
    }
    factor *= (0.94 * area.height) / y
  }
  for (const { line, y } of lines) {
    if (y + line.height > area.height) {
      warnings.add('部分文字超出文本框，已省略')
      break
    }
    addLine(page, line, area.x, area.y + y, area)
  }
}

function positionText(
  page: Page,
  boxes: TextBox[],
  area: Box | undefined,
  engine: Engine,
  budget: PptBudget,
  warnings: Set<string>,
  first: boolean,
) {
  const { width, height } = page
  const dimension = Math.min(width, height)
  const margin = dimension * 0.08
  const blocks = boxes.map((box, index) => {
    const title = box.title || (first && !index && !boxes.some(b => b.title))
    const size = Math.min(dimension * (title ? 0.067 : 0.043), 64)
    const runs: Run[] = []
    for (const text of box.text.replace(/\r\n?/g, '\n').split(/[\n\v]/)) {
      if (++budget.lines > 30000) {
        throw new PreviewError('PPT 段落过多')
      }
      if (runs.length) {
        runs.push({ break: 'line' })
      }
      runs.push({ text, bold: title, font: 'Arial', color: title ? '#123c5b' : '#263349' })
    }
    return { runs, size }
  })
  const fallback = { x: margin, y: margin, width: width - 2 * margin, height: height - 2 * margin }
  fitText(page, blocks, area || fallback, engine, budget, warnings)
}

export function parsePpt(bytes: Uint8Array, limits = defaults): Presentation {
  const engine = createLayoutEngine()
  resetTextMetrics()
  const { stream, size, pages: slides, drawing, pictures, budget } = readPptRecords(bytes, limits)
  const warnings = new Set(['PPT 按简化版式显示，复杂样式、母版和动画未还原'])
  const library = pictureLibrary(stream, drawing, pictures, warnings)
  const pages = slides.map(({ slide, outline }) => {
    const page: Page = { ...size, cells: [], rows: [] }
    const referenced = new Set<number>()
    const unplaced: TextBox[] = []
    let first = true
    const before = budget.objects
    slideDrawing(stream, slide, page, library, budget, warnings, (items, box) => {
      const boxes: TextBox[] = readBoxes(stream, items, outline, referenced, budget)
      if (!boxes.length) {
        return
      }
      if (box?.width && box.height) {
        positionText(page, boxes, box, engine, budget, warnings, first)
        first = false
      } else {
        unplaced.push(...boxes)
      }
    })
    // 没有绘图对象的旧文件可只保存大纲；有图形时忽略孤立大纲，保留纯图片页。
    if (before === budget.objects) {
      unplaced.push(...outline.filter(box => box.text.trim()))
    }
    if (unplaced.length) {
      positionText(page, unplaced, undefined, engine, budget, warnings, first)
    }
    if (!page.rows.length) {
      warnings.add('部分幻灯片没有可预览的对象')
    }
    return page
  })
  return { pages, images: library.images, warnings: [...warnings] }
}
