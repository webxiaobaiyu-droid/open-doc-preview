import type { Page } from '@open-doc-preview/core/model'

export interface WordLocation {
  index: number
  x: number
  y: number
}

// 多个标题都靠近页尾时可能共享一个滚动位置，返回时还要恢复上次的目标。
type SavedLocation = WordLocation & { target?: WordLocation | undefined }

// 定位和返回都保存未缩放的页内坐标。书签名不拼接 URL，也不写入 DOM 选择器。
export function wordNavigation(
  pages: Page[],
  workspace: HTMLElement,
  position: () => SavedLocation,
  move: (point: SavedLocation, returning: boolean) => void,
) {
  const targets = new Map<string, WordLocation>()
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
  const history: SavedLocation[] = []
  const back = document.createElement('button')
  back.id = 'wordBack'
  back.hidden = true
  back.textContent = '← 返回原位置'
  workspace.after(back)
  function jump(target: SavedLocation, returning = false) {
    workspace.focus({ preventScroll: true })
    move(target, returning)
  }
  back.onclick = () => {
    const previous = history.pop()
    back.hidden = !history.length
    if (previous) {
      jump(previous, true)
    }
  }
  function follow(target: WordLocation) {
    history.push(position())
    if (history.length > 100) {
      history.shift()
    }
    back.hidden = false
    jump(target)
  }
  return {
    follow,
    link(this: void, element: HTMLElement, name: string, label: string) {
      const target = targets.get(name)
      if (!target) {
        return
      }
      element.setAttribute('role', 'link')
      element.setAttribute('aria-label', label || '跳转到书签 ' + name)
      element.title = '跳转到书签 ' + name
      element.tabIndex = 0
      element.onclick = () => {
        if (window.getSelection()?.isCollapsed) {
          follow(target)
        }
      }
      element.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          follow(target)
        }
      }
    },
    destroy() {
      back.remove()
    },
  }
}
