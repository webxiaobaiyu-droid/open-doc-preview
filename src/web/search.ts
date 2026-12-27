import type { Page, Row, Highlights, Box } from './model.js'
import type { MarkdownDocument } from './extra.js'
import { byId } from './dom.js'
import type { CellHit, Sheet } from './sheet.js'
import { findCells } from './grid.js'

type Go = (index: number) => void

type HighlightCell = (hit: CellHit | null) => void

// 首次查找时才拼接正文。跳过页眉页脚，不插入换行符或分页符，让一次匹配可以跨行、跨页。
// 页首和命中位置都记录为小写文本的 UTF-16 偏移，与 indexOf 的结果保持一致。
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
          text += item.text.toLowerCase()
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
      const end = pos + item.text.toLowerCase().length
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
  let markdown: MarkdownDocument | undefined
  let index: ReturnType<typeof indexPages> | undefined
  let hits: number[] = []
  let cells: CellHit[] = []
  let selected = 0
  let length = 0

  function select(step: number) {
    if (markdown) {
      const { current, total } = markdown.find(query.value, step)
      next.disabled = previous.disabled = !total
      byId('matchAddress').textContent = ''
      byId('matchCount').textContent = length ? current + ' / ' + total : ''
      byId('searchNotice').textContent = total
        ? '第 ' + current + ' 处，共 ' + total + ' 处'
        : length
          ? '无匹配内容'
          : ''
      return
    }
    const count = sheets ? cells.length : hits.length
    selected = count ? (selected + step + count) % count : 0
    next.disabled = previous.disabled = !count
    byId('matchCount').textContent = length ? (count ? selected + 1 : 0) + ' / ' + count : ''
    // 空白页可能与下一页共享起点，定位到该偏移对应的最后一页。
    const hit = hits[selected]
    const page =
      !sheets && index && hit !== undefined ? index.starts.findLastIndex(pos => pos <= hit) : 0
    const cell = sheets && cells[selected]
    const address = byId('matchAddress')
    address.title = address.textContent = cell ? cell.name + '!' + cell.address : ''
    const location = cell ? address.textContent : '第 ' + (page + 1) + ' 页'
    byId('searchNotice').textContent = count
      ? location + '，第 ' + (selected + 1) + ' 处，共 ' + count + ' 处'
      : length
        ? '无匹配内容'
        : ''
    if (sheets && !bar.hidden) {
      highlightCell(cell || null)
    } else if (count) {
      go(page)
    } else if (!bar.hidden) {
      redraw()
    }
  }

  function update() {
    const term = query.value.toLowerCase()
    length = term.length
    selected = 0
    hits = []
    cells = []
    if (length && sheets) {
      cells = findCells(sheets, term)
    } else if (length && !markdown) {
      index ??= indexPages(pages)
      for (let i = index.text.indexOf(term); i >= 0; i = index.text.indexOf(term, i + length)) {
        hits.push(i)
      }
    }
    select(0)
  }

  function open() {
    bar.hidden = false
    find.setAttribute('aria-expanded', 'true')
    query.focus({ preventScroll: true })
    query.select()
  }

  function close(reset = false) {
    bar.hidden = true
    find.setAttribute('aria-expanded', 'false')
    index = undefined
    query.value = ''
    update()
    if (!reset) {
      if (sheets) {
        highlightCell(null)
      } else {
        redraw()
      }
      find.focus({ preventScroll: true })
    }
  }

  find.onclick = () => (bar.hidden ? open() : close())
  byId('closeFind').onclick = () => close()
  // 等输入法确认候选词后再查找，避免输入拼音时反复跳页。
  query.oninput = event => {
    if (!(event instanceof InputEvent) || !event.isComposing) {
      update()
    }
  }
  query.addEventListener('compositionend', update)
  previous.onclick = () => select(-1)
  next.onclick = () => select(1)
  return {
    enable(enabled: boolean) {
      if (!enabled && !bar.hidden) {
        close()
      }
      find.hidden = !enabled || (!pages.length && !sheets && !markdown)
    },
    reset(rendered: Page[], workbookSheets?: Sheet[], article?: MarkdownDocument) {
      pages = rendered
      sheets = workbookSheets
      markdown = article
      const label = sheets ? '查找工作簿' : '查找正文'
      query.placeholder = label
      bar.setAttribute('aria-label', label)
      find.setAttribute('aria-label', label)
      find.title = label + '（Ctrl / ⌘ + F）'
      find.hidden = !pages.length && !sheets && !markdown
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
      if (find.hidden || event.isComposing || event.altKey) {
        return false
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        open()
      } else if (!bar.hidden && event.key === 'Escape') {
        close()
      } else if (
        !bar.hidden &&
        (event.key === 'F3' || (event.target === query && event.key === 'Enter'))
      ) {
        select(event.shiftKey ? -1 : 1)
      } else {
        return false
      }
      event.preventDefault()
      return true
    },
  }
}
