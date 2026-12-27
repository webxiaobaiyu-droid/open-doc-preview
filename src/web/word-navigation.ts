import type { Page } from './model.js'

export interface PagePosition {
  top: number
  height: number
  percent: number
}

interface Location {
  index: number
  x: number
  y: number
}

// 定位和返回都保存未缩放的页内坐标。书签名不拼接 URL，也不写入 DOM 选择器。
export function wordNavigation(
  pages: Page[],
  workspace: HTMLElement,
  positions: () => PagePosition[],
  current: () => number,
  render: (index: number) => void,
) {
  const targets = new Map<string, Location>()
  pages.forEach((page, index) => {
    for (const row of page.rows) {
      if (row.region) {
        continue
      }
      for (const item of row.items) {
        for (const name of item.bookmarks ?? []) {
          if (!targets.has(name)) {
            targets.set(name, { index, x: item.x, y: row.y })
          }
        }
      }
    }
  })
  const history: Location[] = []
  const back = document.createElement('button')
  back.id = 'wordBack'
  back.hidden = true
  back.textContent = '← 返回原位置'
  workspace.after(back)
  function jump({ index, x, y }: Location, returning = false) {
    const { top, percent } = positions()[index]
    const scale = percent / 100
    const inset = returning ? 0 : 24
    workspace.focus({ preventScroll: true })
    workspace.scrollTo(Math.max(0, x * scale - inset), top + y * scale - inset)
    render(index)
  }
  back.onclick = () => {
    const previous = history.pop()
    back.hidden = !history.length
    if (previous) {
      jump(previous, true)
    }
  }
  function follow(name: string) {
    const target = targets.get(name)
    if (!target) {
      return
    }
    const index = current()
    const { top, percent } = positions()[index]
    history.push({
      index,
      x: (workspace.scrollLeft * 100) / percent,
      y: ((workspace.scrollTop - top) * 100) / percent,
    })
    if (history.length > 100) {
      history.shift()
    }
    back.hidden = false
    jump(target)
  }
  return {
    link(element: HTMLElement, name: string, label: string) {
      if (!targets.has(name)) {
        return
      }
      element.setAttribute('role', 'link')
      element.setAttribute('aria-label', label || '跳转到书签 ' + name)
      element.title = '跳转到书签 ' + name
      element.tabIndex = 0
      element.onclick = () => {
        if (window.getSelection()?.isCollapsed) {
          follow(name)
        }
      }
      element.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          follow(name)
        }
      }
    },
    destroy() {
      back.remove()
    },
  }
}
