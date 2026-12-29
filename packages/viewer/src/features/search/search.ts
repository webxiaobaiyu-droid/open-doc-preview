import { createResults } from './search-results.js'
import { check } from '../../bridge/bridge.js'
import { failure } from '@open-doc-preview/core/errors'
import type { SearchResult } from '@open-doc-preview/sdk'
import type { Page, Row, Highlights, Box } from '@open-doc-preview/core/model'
import type { ArticleDocument } from '../../renderers/text/extra.js'
import { byId } from '../../ui/dom.js'
import type { CellHit, Sheet } from '@open-doc-preview/core/sheet'
import { literalSearch } from './search-term.js'
import { findCells } from '../../renderers/excel/grid.js'

export interface Quote {
  offset: number
  text: string
}

// 文字层只挂载可见页。先找到所在页，再从该页开头计算偏移，避免将重复句定位到第一处。
function wordOffset(node: Node, offset: number, starts: number[]) {
  const page = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(
    '.wordText',
  )
  if (!page) {
    return
  }
  const start = starts[Number(page.dataset.index)]
  if (start === undefined) {
    return
  }
  const prefix = document.createRange()
  prefix.selectNodeContents(page)
  prefix.setEnd(node, offset)
  return start + prefix.toString().length
}

type Go = (index: number) => void

type HighlightCell = (hit: CellHit | null) => void

// 首次查找时才拼接正文。跳过页眉页脚，不插入换行符或分页符，让一次匹配可以跨行、跨页。
// 页首和命中位置都记录为原文的 UTF-16 偏移，避免大小写转换影响选区。
function indexPages(pages: Page[]) {
  const starts = []
  let text = ''
  for (const { rows } of pages) {
    starts.push(text.length)
    for (const row of rows) {
      if (row.region) {
        continue
      }
      for (const item of row.items) {
        if (item.text) {
          text += item.text
        }
      }
    }
  }
  return { starts, text }
}

function matchBoxes(rows: Row[], start: number, hits: number[], length: number, selected: number) {
  // 上一页开始的匹配也可能覆盖本页。按结束位置筛选，再以完整字素为单位绘制高亮。
  let pos = start
  let hit = hits.findIndex(offset => offset + length > start)
  if (hit < 0) {
    return
  }
  const boxes: Highlights = new Map()
  for (const row of rows) {
    if (row.region) {
      continue
    }
    const ranges: (Box & { active: boolean })[] = []
    for (const item of row.items) {
      if (!item.text) {
        continue
      }
      const end = pos + item.text.length
      let start = hits[hit]
      while (start !== undefined && start + length <= pos) {
        start = hits[++hit]
      }
      if (start !== undefined && start < end) {
        const active = hit === selected
        const last = ranges.at(-1)
        if (last?.active === active && Math.abs(last.x + last.width - item.x) < 0.1) {
          last.width += item.width
        } else {
          ranges.push({ x: item.x, y: row.y, width: item.width, height: row.height, active })
        }
      }
      pos = end
    }
    if (ranges.length) {
      boxes.set(row, ranges)
    }
    if (hit === hits.length) {
      break
    }
  }
  return boxes
}

// 根据画布实际显示尺寸把页面坐标换成滚动距离，避免把设备像素比再次计入缩放。
export function revealMatch(
  boxes: Highlights | undefined,
  workspace: HTMLElement,
  paper: HTMLCanvasElement,
  page: Page,
) {
  if (!boxes) {
    return
  }
  for (const [row, ranges] of boxes) {
    const first = ranges.find(box => box.active)
    if (!first) {
      continue
    }
    const rect = paper.getBoundingClientRect()
    const area = workspace.getBoundingClientRect()
    let anchor = new DOMPoint(first.x + first.width / 2, first.y + first.height / 2)
    if (row.transform) {
      anchor = anchor.matrixTransform(new DOMMatrix(row.transform))
    }
    const x = rect.left - area.left + (anchor.x * rect.width) / page.width
    const y = rect.top - area.top + (anchor.y * rect.height) / page.height
    workspace.scrollBy(x - workspace.clientWidth / 2, y - workspace.clientHeight / 2)
    break
  }
}

export function createSearch(go: Go, redraw: () => void, highlightCell: HighlightCell) {
  const find = byId('find')
  const bar = byId('findbar')
  const query = byId('query', 'input')
  const next = byId('nextMatch', 'button')
  const previous = byId('prevMatch', 'button')
  let pages: Page[] = []
  let sheets: Sheet[] | undefined
  let articleView: ArticleDocument | undefined
  let index: ReturnType<typeof indexPages> | undefined
  let hits: number[] = []
  let cells: ReturnType<typeof findCells> = []
  let selected = 0
  let length = 0

  const count = () => (sheets ? cells.length : hits.length)
  // 空白页可能与下一页共享起点，定位到该偏移对应的最后一页。
  function pageAt(i: number) {
    const offset = hits[i] ?? 0
    return index?.starts.findLastIndex(pos => pos <= offset) ?? 0
  }
  const results = createResults(
    i => {
      const cell = cells[i]
      if (cell && sheets) {
        const text = sheets[cell.sheet]?.cells.get(cell.r + ',' + cell.c)?.text ?? ''
        return {
          location: cell.name + '!' + cell.address,
          text,
          start: cell.start,
          size: length,
        }
      }
      return {
        location: articleView ? '' : '第 ' + (pageAt(i) + 1) + ' 页',
        text: index?.text ?? '',
        start: hits[i] ?? 0,
        size: length,
      }
    },
    i => select(i),
  )

  function select(i: number, changed = false): SearchResult {
    const total = count()
    selected = total ? (i + total) % total : 0
    const current = total ? selected + 1 : 0
    const result: SearchResult = { current, total }
    const cell = cells[selected]
    const address = byId('matchAddress')
    address.title = address.textContent = cell ? cell.name + '!' + cell.address : ''
    next.disabled = previous.disabled = !total
    byId('matchCount').textContent = length ? current + ' / ' + total : ''
    let prefix = ''
    if (cell) {
      result.sheet = cell.name
      result.address = cell.address
      prefix = address.textContent + '，'
    } else if (pages.length && total) {
      result.page = pageAt(selected) + 1
      prefix = '第 ' + result.page + ' 页，'
    }
    byId('searchNotice').textContent = total
      ? prefix + '第 ' + current + ' 处，共 ' + total + ' 处'
      : length
        ? '无匹配内容'
        : ''
    results.update(total, selected, changed, !!length)
    if (articleView) {
      articleView.highlight(hits, length, selected)
    } else if (sheets) {
      highlightCell(cell ?? null)
    } else if (result.page) {
      go(result.page - 1)
    } else {
      redraw()
    }
    return result
  }

  function textIndex() {
    return (index ??= articleView
      ? { text: articleView.searchText(), starts: [] }
      : indexPages(pages))
  }

  function captureQuote(): Quote | undefined {
    const selection = window.getSelection()
    if (sheets || !selection?.rangeCount || selection.isCollapsed) {
      return
    }
    const range = selection.getRangeAt(0)
    if (!byId('workspace').contains(range.commonAncestorContainer)) {
      return
    }
    const { text, starts } = textIndex()
    const span = articleView
      ? articleView.selection(range)
      : {
          start: wordOffset(range.startContainer, range.startOffset, starts),
          end: wordOffset(range.endContainer, range.endOffset, starts),
        }
    if (span?.start === undefined || span.end === undefined) {
      return
    }
    const raw = text.slice(span.start, Math.min(span.end, span.start + 512))
    const trimmed = raw.trimEnd()
    const last = trimmed.charCodeAt(trimmed.length - 1)
    const excerpt = last >= 0xd800 && last <= 0xdbff ? trimmed.slice(0, -1) : trimmed
    if (excerpt) {
      return { offset: span.start, text: excerpt }
    }
  }

  function update(value: string, occurrence = 1, fromHost = false) {
    let found: number[] = []
    let matches: ReturnType<typeof findCells> = []
    if (value && sheets) {
      matches = findCells(sheets, value)
    } else if (value) {
      const index = textIndex()
      // 分页与连续长文 共用高亮坐标，保持跨样式匹配。
      found = Array.from(index.text.matchAll(literalSearch(value, true)), match => match.index)
    }
    const total = sheets ? matches.length : found.length
    if (occurrence > Math.max(1, total)) {
      throw failure('MATCH_OUT_OF_RANGE', '指定的匹配序号超出范围')
    }
    if (fromHost) {
      query.value = value
      if (!document.body.classList.contains('no-toolbar')) {
        open(false)
      }
    }
    length = value.length
    hits = found
    cells = matches
    return select(occurrence - 1, true)
  }

  function open(focus = true) {
    if (focus && bar.hidden && length) {
      clear()
    }
    bar.hidden = false
    find.setAttribute('aria-expanded', 'true')
    if (focus) {
      query.focus({ preventScroll: true })
      query.select()
    }
  }

  function close(reset = false) {
    bar.hidden = true
    results.hide()
    find.setAttribute('aria-expanded', 'false')
    index = undefined
    query.value = ''
    if (reset) {
      hits = []
      cells = []
      selected = length = 0
      byId('matchCount').textContent =
        byId('matchAddress').textContent =
        byId('searchNotice').textContent =
          ''
      byId('matchAddress').title = ''
      next.disabled = previous.disabled = true
      results.update(0, 0, true, false)
    } else {
      update('')
    }
  }
  function clear() {
    if (!bar.hidden || length) {
      close()
    }
  }
  function dismiss() {
    close()
    find.focus({ preventScroll: true })
  }
  find.onclick = () => (bar.hidden ? open() : dismiss())
  byId('closeFind').onclick = dismiss
  // 等输入法确认候选词后再查找，避免输入拼音时反复跳页。
  query.oninput = event => {
    if (!(event instanceof InputEvent) || !event.isComposing) {
      update(query.value)
    }
  }
  query.addEventListener('compositionend', () => update(query.value))
  previous.onclick = () => select(selected - 1)
  next.onclick = () => select(selected + 1)
  return {
    clear,
    hideResults: results.hide,
    captureQuote,
    matchesQuote({ offset, text }: Quote) {
      return !sheets && textIndex().text.startsWith(text, offset)
    },
    revealQuote({ offset, text }: Quote) {
      textIndex()
      hits = [offset]
      length = text.length
      select(0, true)
    },
    run(this: void, value: string, occurrence: number): SearchResult {
      check(!find.hidden)
      if (!value) {
        clear()
        return { current: 0, total: 0 }
      }
      return update(value, occurrence, true)
    },
    enable(enabled: boolean) {
      if (!enabled) {
        clear()
      }
      find.hidden = !enabled || (!pages.length && !sheets && !articleView)
    },
    reset(rendered: Page[], workbookSheets?: Sheet[], article?: ArticleDocument) {
      pages = rendered
      sheets = workbookSheets
      articleView = article
      const label = sheets ? '查找工作簿' : '查找正文'
      query.placeholder = label
      bar.setAttribute('aria-label', label)
      find.setAttribute('aria-label', label)
      find.title = label + '（Ctrl / ⌘ + F）'
      find.hidden = !pages.length && !sheets && !articleView
      close(true)
    },
    highlights(this: void, page: number) {
      const current = pages[page]
      const start = index?.starts[page]
      if (!sheets && current && start !== undefined && hits.length) {
        return matchBoxes(current.rows, start, hits, length, selected)
      }
    },
    keydown(this: void, event: KeyboardEvent) {
      if (bar.hidden && length && event.key === 'Escape' && !event.isComposing) {
        clear()
        event.preventDefault()
        return true
      }
      if (find.hidden || event.isComposing || event.altKey) {
        return false
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        open()
      } else if (!bar.hidden && event.key === 'Escape') {
        dismiss()
      } else if (
        !bar.hidden &&
        (event.key === 'F3' || (event.target === query && event.key === 'Enter'))
      ) {
        select(selected + (event.shiftKey ? -1 : 1))
      } else {
        return false
      }
      event.preventDefault()
      return true
    },
  }
}
