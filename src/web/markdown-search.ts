import type { MarkdownHost } from './extra.js'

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
    if (block !== parent) {
      text += '\n'
      block = parent
    }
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
      throw Error('Markdown 匹配范围无效')
    }
    const match = document.createRange()
    match.setStart(first.node, start - first.offset)
    match.setEnd(last.node, end - last.offset)
    return match
  }
  return { text, range }
}

export function articleSearch(article: HTMLElement) {
  let index: ReturnType<typeof indexArticle> | undefined
  let hits: number[] = []
  let size = 0
  let current = 0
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
    hits = []
    current = 0
  }

  function reveal(workspace: HTMLElement) {
    if (!selected) {
      return
    }
    const rect = selected.getBoundingClientRect()
    const area = workspace.getBoundingClientRect()
    workspace.scrollBy(0, rect.top - area.top + (rect.height - area.height) / 2)
    const overflow = selected.startContainer.parentElement?.closest('pre,.md-table')
    if (overflow && overflow.scrollWidth > overflow.clientWidth) {
      const left = overflow.getBoundingClientRect().left
      overflow.scrollBy(rect.left - left + (rect.width - overflow.clientWidth) / 2, 0)
    }
  }

  function find(query: string, step: number, host: MarkdownHost) {
    if (!step || !query) {
      reset()
      if (query) {
        index ??= indexArticle(article)
        // 使用转义后的字面量匹配，避免大小写转换改变原文偏移。
        const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const pattern = new RegExp(literal, 'giu')
        size = query.length
        for (const hit of index.text.matchAll(pattern)) {
          hits.push(hit.index)
        }
        // 高频单字仍按全部命中循环，但只绘制至多 1000 个次要高亮。
        if (hits.length && CSS.highlights) {
          const matches = new Highlight()
          for (const start of hits.slice(0, 1000)) {
            matches.add(index.range(start, start + size))
          }
          CSS.highlights.set('md-matches', matches)
        }
      }
    }
    if (hits.length && index) {
      current = (current + step + hits.length) % hits.length
      const start = hits[current]
      if (start === undefined) {
        reset()
        return { current: 0, total: 0 }
      }
      selected = index.range(start, start + size)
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
    return { current: hits.length ? current + 1 : 0, total: hits.length }
  }
  return { find, reveal, reset }
}
