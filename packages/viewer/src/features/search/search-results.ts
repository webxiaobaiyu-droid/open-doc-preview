import { compactScreen } from '../../ui/mobile-tools.js'
import { byId } from '../../ui/dom.js'

interface Excerpt {
  location: string
  text: string
  start: number
  size: number
}

// 只为当前一组创建按钮和截取上下文，避免高频单字产生数万个 DOM 节点。
const batch = 30
export function createResults(excerpt: (i: number) => Excerpt, choose: (i: number) => void) {
  const toggle = byId('toggleResults')
  const panel = byId('searchResults')
  const list = byId('resultItems')
  const range = byId('resultsRange')
  const back = byId('earlierResults', 'button')
  const forward = byId('laterResults', 'button')
  let selected = 0
  let total = 0
  let start = -1
  let empty = ''

  function hide() {
    const wasOpen = !panel.hidden
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    list.replaceChildren()
    range.textContent = ''
    start = -1
    return wasOpen
  }

  function item(i: number) {
    const { location, text, start, size } = excerpt(i)
    const button = document.createElement('button')
    const label = document.createElement('small')
    const mark = document.createElement('mark')
    label.textContent = location ? i + 1 + ' · ' + location : '第 ' + (i + 1) + ' 处'
    const end = start + size
    const left = Math.max(0, start - 18)
    const right = Math.min(text.length, end + 26)
    mark.textContent = size > 44 ? text.slice(start, start + 43) + '…' : text.slice(start, end)
    button.append(
      label,
      (left ? '…' : '') + text.slice(left, start),
      mark,
      text.slice(end, right) + (right < text.length ? '…' : ''),
    )
    button.onclick = () => {
      if (compactScreen().matches) {
        hide()
        toggle.focus({ preventScroll: true })
      }
      choose(i)
    }
    return button
  }

  function render(offset: number, follow: boolean) {
    if (panel.hidden) {
      return
    }
    if (start !== offset) {
      start = offset
      const end = Math.min(start + batch, total)
      range.textContent = total ? start + 1 + ' – ' + end + ' / ' + total : empty
      back.hidden = forward.hidden = total <= batch
      back.disabled = start === 0
      forward.disabled = end >= total
      list.replaceChildren()
      for (let i = start; i < end; i++) {
        list.append(item(i))
      }
      list.scrollTop = 0
    }
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const active = list.children[selected - start]
    if (active) {
      active.setAttribute('aria-current', 'true')
      if (follow) {
        // 不用 scrollIntoView，嵌入时只移动列表自身。
        const area = list.getBoundingClientRect()
        const box = active.getBoundingClientRect()
        if (box.top < area.top || box.bottom > area.bottom) {
          list.scrollTop += box.top - area.top - (area.height - box.height) / 2
        }
      }
    }
  }
  const follow = () => render(Math.floor(selected / batch) * batch, true)
  toggle.onclick = () => {
    if (!panel.hidden) {
      hide()
    } else {
      panel.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      follow()
    }
  }
  function switchBatch(offset: number, trigger: HTMLButtonElement, other: HTMLButtonElement) {
    render(offset, false)
    if (trigger.disabled && document.activeElement === trigger) {
      other.focus({ preventScroll: true })
    }
  }
  back.onclick = () => switchBatch(start - batch, back, forward)
  forward.onclick = () => switchBatch(start + batch, forward, back)
  return {
    hide,
    update(count: number, current: number, changed: boolean, hasQuery: boolean) {
      total = count
      selected = current
      empty = hasQuery ? '无匹配内容' : '输入关键词查看结果'
      if (changed) {
        start = -1
      }
      follow()
    },
  }
}
