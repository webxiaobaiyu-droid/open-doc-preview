import type { Workbook } from './model.js'
import type { GridState, CellHit } from './sheet.js'
import type { DisplayOptions } from '../sdk/index.js'
import type { Notice } from '../sdk/protocol.js'
import { createGrid } from './grid.js'
import { byId } from './dom.js'
import { check } from './bridge.js'

export function createSheetView(
  workbook: Workbook,
  initialZoom: DisplayOptions['zoom'],
  onZoom: (percent: number) => void,
  hostEvent: (event: Notice) => void,
) {
  const tabs = byId('sheetTabs')
  const grid = createGrid(byId('grid'), onZoom)
  const sheetStates: (GridState | undefined)[] = []
  let activeSheet: number | undefined
  if (typeof initialZoom === 'number') {
    sheetStates[workbook.active] = { zoom: initialZoom }
  }
  function selectSheet(index: number) {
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
    grid.show(sheet, sheetStates[index])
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
      const index =
        typeof sheet === 'number'
          ? sheet - 1
          : workbook.sheets.findIndex(item => item.name === sheet)
      check(Number.isSafeInteger(index) && index >= 0 && index < workbook.sheets.length)
      selectSheet(index)
    },
    highlight(hit: CellHit | null) {
      if (hit && hit.sheet !== activeSheet) {
        selectSheet(hit.sheet)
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
