import { hideDiagnosticButton } from '../../features/diagnostics/report.js'
import { PreviewError, documentIssue } from '@open-doc-preview/core/errors'
import { byId } from '../../ui/dom.js'
import { address, type SheetIndex } from './grid-index.js'
import type { Range } from '@open-doc-preview/core/sheet'

export function rangeAddress({ r, c, r2, c2 }: Range) {
  return address(c, r) + (r === r2 && c === c2 ? '' : ':' + address(c2, r2))
}

function field(text: string) {
  // 保留单元格内换行和制表符。粘贴到电子表格时，避免把公式形态的文本当作指令。
  if (/^\s*[=+@-]/u.test(text) && !/^[+-][\d,.]+%?$/.test(text)) {
    text = "'" + text
  }
  return /[\t\r\n"]/u.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

// 绘制索引已经排除了被合并格覆盖的底层值。隐藏行列不占剪贴板中的位置。
export function rangeText(index: SheetIndex, { r, c, r2, c2 }: Range) {
  if ((r2 - r + 1) * (c2 - c + 1) > 10000) {
    throw new PreviewError('单次最多复制 10000 个单元格，请缩小选区')
  }
  const columns = new Map<number, number>()
  const xs = index.columns.offset
  const ys = index.lines.offset
  for (let i = c; i <= c2; i++) {
    if (xs(i + 1) > xs(i)) {
      columns.set(i, columns.size)
    }
  }
  const lines = []
  let remaining = 1000000
  for (let i = r; i <= r2; i++) {
    if (ys(i + 1) === ys(i)) {
      continue
    }
    const values = Array<string>(columns.size).fill('')
    for (const { cell, c: col, merge } of index.rows.get(i) ?? []) {
      if (col > c2) {
        break
      }
      if (!cell.text || cell.bar?.hideValue || (merge && ys(i) !== ys(merge.r))) {
        continue
      }
      if (merge && xs(merge.c2 + 1) === xs(col)) {
        continue
      }
      const at = columns.get(merge ? index.columns.at(xs(col)) : col)
      if (at === undefined) {
        continue
      }
      if (cell.text.length > remaining) {
        throw new PreviewError('复制内容超过 100 万字符，请缩小选区')
      }
      values[at] = field(cell.text)
      remaining -= values[at].length
    }
    remaining -= Math.max(0, columns.size - 1) + (lines.length ? 1 : 0)
    if (remaining < 0) {
      throw new PreviewError('复制内容超过 100 万字符，请缩小选区')
    }
    lines.push(values.join('\t'))
  }
  return lines.join('\n')
}

export function bindRangeTools(grid: { extend: (enabled: boolean) => void; copy: () => string }) {
  const tools = byId('sheetTools')
  const extend = byId('extendRange')
  const copy = byId('copyCells')
  const dialog = byId('copyFallback', 'dialog')
  const output = dialog.querySelector('textarea')!
  let revision = 0
  tools.hidden = false
  extend.onclick = () => grid.extend(extend.getAttribute('aria-pressed') !== 'true')
  dialog.onclose = () => {
    output.value = ''
  }

  function write(clipboard?: DataTransfer | null) {
    let text: string
    try {
      text = grid.copy()
    } catch (error) {
      hideDiagnosticButton()
      byId('errorTitle').textContent = '复制失败'
      byId('error').textContent = documentIssue(error).message
      byId('error').hidden = false
      return
    }
    const request = ++revision
    function complete() {
      if (request === revision) {
        copy.textContent = '已复制'
      }
    }
    function manual() {
      if (request === revision) {
        output.value = text
        dialog.showModal()
        output.select()
      }
    }
    if (clipboard) {
      clipboard.setData('text/plain', text)
      complete()
    } else if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(complete, manual)
    } else {
      manual()
    }
  }
  copy.onclick = () => write()
  return {
    write,
    changed(this: void, enabled: boolean) {
      revision++
      copy.textContent = '复制'
      extend.setAttribute('aria-pressed', String(enabled))
      extend.textContent = enabled ? '选终点' : '扩选'
    },
    destroy() {
      revision++
      dialog.close()
      output.value = ''
      tools.hidden = true
      extend.onclick = copy.onclick = dialog.onclose = null
    },
  }
}
