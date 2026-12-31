import type { ArticleHost } from '../text/extra.js'

// 按相同的 UTF-16 偏移记录跨样式短语。分段或单元格之间用换行分隔。
function indexArticle(article: HTMLElement) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  let text = ''
  let block: Element | null | undefined
  const runs: { offset: number; node: Text }[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.length) {
      continue
    }
    const parent = node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,div')
    if (block !== parent && runs.length) {
      text += '\n'
    }
    block = parent
    runs.push({ offset: text.length, node })
    text += node.data
  }

  function locate(position: number) {
    let low = 0
    let high = runs.length
    while (low + 1 < high) {
      const mid = (low + high) >> 1
      const run = runs[mid]
      if (run && run.offset <= position) {
        low = mid
      } else {
        high = mid
      }
    }
    return runs[low]
  }
  function range(start: number, end: number) {
    const first = locate(start)
    const last = locate(end - 1)
    if (!first || !last) {
      throw Error('正文匹配范围无效')
    }
    const match = document.createRange()
    match.setStart(first.node, start - first.offset)
    match.setEnd(last.node, Math.min(last.node.length, end - last.offset))
    return match
  }
  function selection(range: Range) {
    if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) {
      return
    }
    let start: number | undefined
    let end: number | undefined
    // selectNodeContents 和双击段落可把端点放在元素上，按实际覆盖的文字映射。
    for (const { node, offset } of runs) {
      if (!range.intersectsNode(node)) {
        continue
      }
      const a = range.startContainer === node ? range.startOffset : 0
      const b = range.endContainer === node ? range.endOffset : node.length
      if (b > a) {
        start ??= offset + a
        end = offset + b
      }
    }
    if (start !== undefined && end !== undefined) {
      return { start, end }
    }
  }
  return { text, range, selection }
}

export function articleSearch(article: HTMLElement, toolbar?: HTMLElement) {
  let index: ReturnType<typeof indexArticle> | undefined
  let matches: number[] | undefined
  let selected: Range | undefined

  function reset() {
    if (selected) {
      CSS.highlights?.delete('md-selected')
      CSS.highlights?.delete('md-matches')
      const selection = window.getSelection()
      if (selection?.rangeCount && selection.getRangeAt(0) === selected) {
        selection.removeAllRanges()
      }
      selected = undefined
    }
    matches = undefined
  }

  function reveal(workspace: HTMLElement) {
    if (!selected) {
      return
    }
    const rect = selected.getBoundingClientRect()
    const area = workspace.getBoundingClientRect()
    // JSON 的视图切换栏会吸附在工作区内边距下方，只在剩余可见区域内居中。
    const top =
      toolbar?.offsetHeight && getComputedStyle(toolbar).position === 'sticky'
        ? Math.max(area.top, toolbar.getBoundingClientRect().bottom)
        : area.top
    workspace.scrollBy(0, (rect.top + rect.bottom - top - area.bottom) / 2)
    const overflow = selected.startContainer.parentElement?.closest('pre,.md-table')
    if (overflow && overflow.scrollWidth > overflow.clientWidth) {
      const left = overflow.getBoundingClientRect().left
      overflow.scrollBy(rect.left - left + (rect.width - overflow.clientWidth) / 2, 0)
    }
  }

  function text() {
    index ??= indexArticle(article)
    return index.text
  }

  function highlight(hits: number[], size: number | number[], current: number, host: ArticleHost) {
    const end = (start: number, i: number) => start + (typeof size === 'number' ? size : size[i]!)
    if (matches !== hits) {
      reset()
      matches = hits
      // 高频单字仍按全部命中循环，但只绘制至多 1000 个次要高亮。
      if (index && hits.length && CSS.highlights) {
        const ranges = new Highlight()
        for (const [i, start] of hits.slice(0, 1000).entries()) {
          ranges.add(index.range(start, end(start, i)))
        }
        CSS.highlights.set('md-matches', ranges)
      }
    }
    const start = hits[current]
    if (start === undefined || !index) {
      return
    }
    selected = index.range(start, end(start, current))
    if (CSS.highlights) {
      CSS.highlights.set('md-selected', new Highlight(selected))
    } else {
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(selected)
    }
    host.compact()
    reveal(host.workspace)
  }
  return {
    text,
    invalidate() {
      reset()
      index = undefined
    },
    highlight,
    reveal,
    reset,
    selection(this: void, range: Range) {
      index ??= indexArticle(article)
      return index.selection(range)
    },
  }
}
