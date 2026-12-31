import type { Workbook } from '@open-doc-preview/core/model'
import {
  cellAddress,
  type GridState,
  type CellHit,
  type Range,
  type Position,
} from '@open-doc-preview/core/sheet'
import { address, indexSheet, matchingCells } from './grid-index.js'
import type { CitationTarget, DisplayOptions, ReadingPosition } from '@open-doc-preview/sdk'
import type { Notice } from '@open-doc-preview/sdk/protocol'
import { createGrid } from './grid.js'
import { byId } from '../../ui/dom.js'
import { check } from '../../bridge/bridge.js'

export function createSheetView(
  workbook: Workbook,
  initialZoom: DisplayOptions['zoom'],
  onZoom: (percent: number) => void,
  hostEvent: (event: Notice) => void,
) {
  const tabs = byId('sheetTabs')
  const grid = createGrid(byId('grid'), onZoom, true)
  const sheetStates: (GridState | undefined)[] = []
  const marks = new Map<number, (Range & { active: boolean })[]>()
  let activeSheet: number | undefined
  if (typeof initialZoom === 'number') {
    sheetStates[workbook.active] = { zoom: initialZoom }
  }
  function sheetIndex(sheet: number | string) {
    const index =
      typeof sheet === 'number' ? sheet - 1 : workbook.sheets.findIndex(item => item.name === sheet)
    check(Number.isSafeInteger(index) && index >= 0 && index < workbook.sheets.length)
    return index
  }
  function selectSheet(index: number, state?: GridState) {
    const tab = tabs.children[index]
    const sheet = workbook.sheets[index]
    check(tab && sheet)
    // 所有工作表共享一个网格，离开时按工作表保存缩放和滚动位置。
    if (activeSheet !== undefined) {
      sheetStates[activeSheet] = grid.getState()
    }
    const changed = activeSheet !== index
    activeSheet = index
    for (const button of tabs.children) {
      button.setAttribute('aria-selected', String(button === tab))
      if (!(button instanceof HTMLElement)) {
        continue
      }
      button.tabIndex = button === tab ? 0 : -1
    }
    // 只滚动工作表标签，避免切表时连同宿主页面一起滚动。
    const viewport = tabs.getBoundingClientRect()
    const selected = tab.getBoundingClientRect()
    if (selected.left < viewport.left) {
      tabs.scrollLeft += selected.left - viewport.left
    } else if (selected.right > viewport.right) {
      tabs.scrollLeft += selected.right - viewport.right
    }
    grid.show(sheet, state ?? sheetStates[index])
    grid.mark(marks.get(index) ?? [])
    if (changed) {
      hostEvent({
        type: 'sheetChange',
        detail: { sheet: index + 1, name: sheet.name },
      })
    }
  }

  workbook.sheets.forEach((sheet, index) => {
    const tab = document.createElement('button')
    tab.textContent = sheet.name
    tab.setAttribute('role', 'tab')
    tab.onclick = () => selectSheet(index)
    tab.onkeydown = event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        return
      }
      event.preventDefault()
      const n = workbook.sheets.length
      const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + n) % n
      selectSheet(next)
      tabs.querySelectorAll('button')[next]?.focus({ preventScroll: true })
    }
    tabs.append(tab)
  })
  selectSheet(workbook.active)
  if (initialZoom === 'fit') {
    grid.fit()
  }
  return {
    kind: 'sheets' as const,
    select(sheet: number | string) {
      selectSheet(sheetIndex(sheet))
    },
    matchingCells({ query, prefix, suffix }: Extract<CitationTarget, { kind: 'text' }>) {
      return matchingCells(workbook.sheets, query, prefix, suffix)
    },
    cellText({ sheet, r, c }: CellHit) {
      const cell = workbook.sheets[sheet]!.cells.get(r + ',' + c)
      return cell?.bar?.hideValue ? '' : (cell?.text ?? '')
    },
    // 先检查完整目标，失败时不切表，也不清掉之前的高亮。
    locate(sheet: number | string, ref: string): CellHit {
      const index = sheetIndex(sheet)
      const model = workbook.sheets[index]!
      const cell = cellAddress(ref)
      check(cell && cell.r < model.rows && cell.c < model.cols)
      const merge = model.merges.find(
        m => m.r <= cell.r && m.r2 >= cell.r && m.c <= cell.c && m.c2 >= cell.c,
      )
      const { r, c } = merge ?? cell
      const { columns, lines } = indexSheet(model)
      check(
        columns.offset((merge?.c2 ?? c) + 1) > columns.offset(c) &&
          lines.offset((merge?.r2 ?? r) + 1) > lines.offset(r),
      )
      return { sheet: index, name: model.name, address: address(c, r), r, c }
    },
    position() {
      const state = grid.getState()
      check(state && activeSheet !== undefined)
      const { r, c } = state.activeCell
      return {
        sheet: workbook.sheets[activeSheet]!.name,
        address: address(c, r),
        x: state.x,
        y: state.y,
        zoom: state.zoom,
      }
    },
    get endCell() {
      return grid.getState()?.endCell
    },
    restore(
      position: Extract<ReadingPosition, { kind: 'sheets' }>,
      clear: () => void,
      endCell?: Position,
    ) {
      const { sheet, x, y, zoom } = position
      const index = sheetIndex(sheet)
      const { columns, lines } = indexSheet(workbook.sheets[index]!)
      const activeCell = cellAddress(position.address)
      // 网格末尾允许用户选中补出的空白格，恢复时保留这个选区。
      check(activeCell && activeCell.r < lines.end && activeCell.c < columns.end)
      clear()
      selectSheet(index, { x, y, zoom, activeCell, endCell })
    },
    highlight(hit: CellHit | null, citations: CellHit[] = []) {
      const changed = marks.size > 0 || citations.length > 0
      marks.clear()
      for (const { sheet, r, c } of citations) {
        const ranges = marks.get(sheet) ?? []
        if (!ranges.some(range => range.r === r && range.c === c)) {
          const merge = workbook.sheets[sheet]!.merges.find(m => m.r === r && m.c === c)
          ranges.push({
            r,
            c,
            r2: merge?.r2 ?? r,
            c2: merge?.c2 ?? c,
            active: hit?.sheet === sheet && hit.r === r && hit.c === c,
          })
          marks.set(sheet, ranges)
        }
      }
      if (hit && hit.sheet !== activeSheet) {
        selectSheet(hit.sheet)
      } else if (changed && activeSheet !== undefined) {
        grid.mark(marks.get(activeSheet) ?? [])
      }
      grid.highlight(hit)
    },
    zoom(percent: number, fit: boolean) {
      if (fit) {
        grid.fit()
      } else {
        grid.zoom(percent)
      }
    },
    destroy() {
      grid.destroy()
      tabs.replaceChildren()
    },
  }
}
