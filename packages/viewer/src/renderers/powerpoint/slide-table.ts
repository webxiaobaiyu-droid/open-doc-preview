import { PreviewError } from '@open-doc-preview/core/errors'
import type { Box, PaintedCell } from '@open-doc-preview/core/model'
import type { SlideContext } from './pptx.js'
import { attr, child, clamp, flag, list, number } from '@open-doc-preview/core/xlsx-xml'
import { slideText } from './slide-text.js'

// 行列的 EMU 宽高之和可能与 graphicFrame 的尺寸有小量偏差，组合缩放也反映在外框中。
function axis(nodes: Element[], key: string, origin: number, size: number) {
  const values = nodes.map(node => number(node, key))
  const total = values.reduce((a, b) => a + b, 0)
  if (!values.length || values.some(n => n <= 0) || !Number.isFinite(total)) {
    return
  }
  const edges = [origin]
  for (const value of values) {
    edges.push(edges.at(-1)! + size * (value / total))
  }
  return edges
}

function border(ctx: SlideContext, node: Element | undefined, fallback = true) {
  if ((!fallback && !node) || child(node, 'noFill')) {
    return undefined
  }
  const color = ctx.color(child(node, 'solidFill')) || '#8092A8'
  return { width: clamp(number(node, 'w', 9525) / 9525, 0, 100), color }
}

function span(node: Element, key: string, remaining: number) {
  const n = number(node, key, 1)
  return Number.isInteger(n) && n > 0 && n <= remaining ? n : 1
}

export function slideTable(ctx: SlideContext, table: Element, box: Box) {
  const rows = list(table, 'tr')
  const columns = list(child(table, 'tblGrid'), 'gridCol')
  const width = columns.length
  ctx.budget.cells += width * rows.length
  if (ctx.budget.cells > 20000) {
    throw new PreviewError('演示文稿表格超过 2 万格')
  }
  const x = axis(columns, 'w', box.x, box.width)
  const y = axis(rows, 'h', box.y, box.height)
  if (!x || !y) {
    ctx.warnings.add('部分表格缺少有效行列尺寸，未显示')
    return
  }
  if (child(child(table, 'tblPr'), 'tableStyleId') || child(child(table, 'tblPr'), 'tableStyle')) {
    ctx.warnings.add('表格主题样式已简化，保留单元格直接设置的格式')
  }
  const cells: PaintedCell[] = []
  // 表格在形状树中的原位置铺底，文字紧随其后，确保后续图形能覆盖整个表格。
  ctx.page.rows.push({ y: box.y, height: box.height, baseline: box.y, cells, items: [] })
  const owners = Array<{ right: number; bottom: number; cell: PaintedCell }>(rows.length * width)
  for (const [r, row] of rows.entries()) {
    let c = 0
    for (const node of list(row, 'tc')) {
      const props = child(node, 'tcPr')
      const index = r * width + c
      if (flag(attr(node, 'hMerge')) || flag(attr(node, 'vMerge'))) {
        // 合并续格通常仍带有右、下外边框，但不应再次排版文字或绘制内部线条。
        const owner = c < width && owners[index]
        if (owner) {
          if (owner.right === c + 1 && child(props, 'lnR')) {
            owner.cell.borders.right = border(ctx, child(props, 'lnR'))
          }
          if (owner.bottom === r + 1 && child(props, 'lnB')) {
            owner.cell.borders.bottom = border(ctx, child(props, 'lnB'))
          }
        } else {
          ctx.warnings.add('部分表格合并关系不完整')
        }
        c++
        continue
      }
      while (c < width && owners[r * width + c]) {
        c++
      }
      if (c >= width) {
        ctx.warnings.add('部分表格列数与网格不一致')
        break
      }
      const right = c + span(node, 'gridSpan', width - c)
      const bottom = r + span(node, 'rowSpan', rows.length - r)
      // 只遍历尚未占用的范围，防止损坏的跨度互相覆盖或反复展开同一区域。
      const left = x[c]
      const top = y[r]
      const endX = x[right]
      const endY = y[bottom]
      if (left === undefined || top === undefined || endX === undefined || endY === undefined) {
        ctx.warnings.add('部分表格列数与网格不一致')
        break
      }
      const cell = {
        x: left,
        y: top,
        width: endX - left,
        height: endY - top,
        fill: ctx.fill(props),
        borders: {
          // 内侧默认线只从上方或左方绘制，以免分段的细线盖住相邻合并格的粗线。
          left: border(ctx, child(props, 'lnL'), c === 0),
          right: border(ctx, child(props, 'lnR')),
          top: border(ctx, child(props, 'lnT'), r === 0),
          bottom: border(ctx, child(props, 'lnB')),
        },
      }
      const owner = { cell, right, bottom }
      for (let i = r; i < bottom; i++) {
        for (let j = c; j < right; j++) {
          if (owners[i * width + j]) {
            ctx.warnings.add('部分表格合并范围重叠，已简化')
            return
          }
          owners[i * width + j] = owner
        }
      }
      cells.push(cell)
      slideText(ctx, node, cell, 'cell')
      c++
    }
  }
}
