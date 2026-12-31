import type { Row } from '@open-doc-preview/core/model'
import type { PagePosition } from '../../layout/page-geometry.js'
import type { wordNavigation } from './word-navigation.js'

// 透明文本与画布共用排版坐标。连续同字体片段合并，避免为每个字素创建 DOM。
function textRow(
  row: Row,
  link: ReturnType<typeof wordNavigation>['link'] | undefined,
  measure: CanvasRenderingContext2D,
) {
  const line = document.createElement('div')
  line.className = 'wordRow'
  if (row.transform) {
    // PDF 字形在行内坐标系下以基线为原点。先放到行顶，再投影到页面上。
    line.style.top = '0'
    line.style.left = '0'
    line.style.transformOrigin = '0 0'
    line.style.transform = 'matrix(' + row.transform.join(',') + ') translateY(' + row.y + 'px)'
  } else {
    line.style.top = row.y + 'px'
  }
  const { items } = row
  for (let i = 0; i < items.length;) {
    const first = items[i++]
    if (!first || (first.image && !first.link)) {
      continue
    }
    const run = document.createElement('span')
    let text = first.text ?? ''
    let end = first.x + first.width
    run.style.left = first.x + 'px'
    if (first.image) {
      run.style.width = first.width + 'px'
      run.style.height = first.height + 'px'
      run.style.top = row.baseline - row.y - first.height + 'px'
    } else {
      while (i < items.length) {
        const next = items[i]
        if (
          !next ||
          next.image ||
          next.font !== first.font ||
          next.link !== first.link ||
          next.dy !== first.dy ||
          Math.abs(next.x - end) > 1
        ) {
          break
        }
        end = next.x + next.width
        text += next.text
        i++
      }
      run.textContent = text
      run.style.font = first.font
      if (row.transform) {
        // PDF 模型中字体用于测宽，实际显示高度来自文字矩阵。
        run.style.fontSize = row.height + 'px'
      }
      measure.font = run.style.font || first.font
      run.style.lineHeight = row.height + 'px'
      run.style.top = (first.dy || 0) + 'px'
      const width = measure.measureText(text).width
      if (width > 0) {
        run.style.transform = 'scaleX(' + Math.max(0, end - first.x) / width + ')'
      }
    }
    if (first.link) {
      link?.(run, first.link, text.trim())
    }
    line.append(run)
  }
  return line
}

// 绝对定位的片段在浏览器默认剪贴板中可能逐个换行，按正文行、页序输出所选范围。
function copySelection(stack: HTMLElement, event: ClipboardEvent) {
  const selection = window.getSelection()
  if (
    !event.clipboardData ||
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !stack.contains(selection.anchorNode) ||
    !stack.contains(selection.focusNode)
  ) {
    return
  }
  const range = selection.getRangeAt(0)
  const lines = []
  for (const line of stack.querySelectorAll('.wordRow')) {
    if (!range.intersectsNode(line)) {
      continue
    }
    const part = document.createRange()
    part.selectNodeContents(line)
    if (line.contains(range.startContainer)) {
      part.setStart(range.startContainer, range.startOffset)
    }
    if (line.contains(range.endContainer)) {
      part.setEnd(range.endContainer, range.endOffset)
    }
    lines.push(part.toString())
  }
  if (lines.length) {
    event.preventDefault()
    event.clipboardData.setData('text/plain', lines.join('\n'))
  }
}

export function createPageText(
  stack: HTMLElement,
  position: (index: number) => PagePosition,
  link: ReturnType<typeof wordNavigation>['link'] | undefined,
) {
  const layers = new Map<number, HTMLElement>()
  const measure = document.createElement('canvas').getContext('2d')!
  const copy = (event: ClipboardEvent) => copySelection(stack, event)
  document.addEventListener('copy', copy)
  function mount(index: number) {
    const { page } = position(index)
    const layer = document.createElement('div')
    layer.className = link ? 'wordText' : 'pdfText'
    layer.dataset.index = String(index)
    const text = document.createElement('div')
    for (const row of page.rows) {
      if (!row.region && row.items.length) {
        text.append(textRow(row, link, measure))
      }
    }
    layer.append(text)
    const next = [...layers.keys()].filter(i => i > index).sort((a, b) => a - b)[0]
    stack.insertBefore(layer, next === undefined ? null : (layers.get(next) ?? null))
    layers.set(index, layer)
    return layer
  }
  return {
    update(canvases: Map<number, HTMLCanvasElement>) {
      // 跨页拖选时仅保留选区覆盖的文字，离屏画布照常回收。
      const selection = window.getSelection()
      for (const [i, el] of layers) {
        if (!canvases.has(i) && (selection?.isCollapsed || !selection?.containsNode(el, true))) {
          el.remove()
          layers.delete(i)
        }
      }
      for (const i of canvases.keys()) {
        if (!layers.has(i)) {
          mount(i)
        }
      }
      for (const [i, layer] of layers) {
        const { top, percent, height, page } = position(i)
        layer.style.top = top + 'px'
        layer.style.height = height + 'px'
        layer.style.width = (page.width * percent) / 100 + 'px'
        const content = layer.firstElementChild
        if (content instanceof HTMLElement) {
          content.style.transform = 'scale(' + percent / 100 + ')'
        }
      }
    },
    destroy() {
      document.removeEventListener('copy', copy)
      layers.clear()
    },
  }
}
