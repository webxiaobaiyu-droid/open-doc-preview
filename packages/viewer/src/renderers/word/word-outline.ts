import { byId } from '../../ui/dom.js'
import type { Page } from '@open-doc-preview/core/model'
import type { WordLocation } from './word-navigation.js'
import { revealInSidebar } from '../../ui/thumbnails.js'

// 只创建当前组的按钮。页码和页内位置取自最终排版，重名标题各自保留。
const batch = 60

export function createWordOutline(
  pages: Page[],
  revealThumbnail: () => void,
  follow: (target: WordLocation) => void,
) {
  const headings = pages.flatMap(({ headings }, index) =>
    (headings ?? []).map(heading => ({ ...heading, index })),
  )
  if (!headings.length) {
    return
  }
  const side = document.querySelector('aside')!
  const nav = byId('wordNav')
  const list = byId('wordOutline')
  const thumbs = byId('thumbs')
  const outlineButton = byId('showOutline')
  const thumbButton = byId('showThumbs')
  const range = byId('outlineRange')
  const prev = byId('prevHeadings', 'button')
  const next = byId('nextHeadings', 'button')
  let start = -1
  let current = -1
  nav.hidden = false

  function render(offset: number) {
    if (start !== offset) {
      start = offset
      const end = Math.min(start + batch, headings.length)
      byId('headingCount').textContent = start + 1 + ' – ' + end + ' / ' + headings.length
      prev.disabled = start === 0
      next.disabled = end === headings.length
      list.replaceChildren()
      for (const heading of headings.slice(start, end)) {
        const { level, label, index } = heading
        const button = document.createElement('button')
        button.title = label
        button.dataset.level = String(level + 1)
        button.setAttribute(
          'aria-label',
          level + 1 + ' 级标题，' + label + '，第 ' + (index + 1) + ' 页',
        )
        button.style.paddingInlineStart = 9 + level * 9 + 'px'
        const title = document.createElement('span')
        title.textContent = label
        const page = document.createElement('small')
        page.textContent = String(index + 1)
        button.append(title, page)
        button.onclick = () => follow(heading)
        list.append(button)
      }
      side.scrollTop = 0
    }
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const selected = list.children[current - start]
    selected?.setAttribute('aria-current', 'location')
    revealInSidebar(side, selected)
  }

  function reveal() {
    if (!list.hidden) {
      render(Math.floor(Math.max(0, current) / batch) * batch)
    }
  }
  function show(outline: boolean) {
    thumbs.hidden = outline
    list.hidden = !outline
    range.hidden = !outline || headings.length <= batch
    outlineButton.setAttribute('aria-pressed', String(outline))
    thumbButton.setAttribute('aria-pressed', String(!outline))
    side.scrollTop = 0
    if (outline) {
      reveal()
    } else {
      revealThumbnail()
    }
  }
  outlineButton.onclick = () => show(true)
  thumbButton.onclick = () => show(false)
  prev.onclick = () => {
    render(start - batch)
    if (prev.disabled) {
      next.focus({ preventScroll: true })
    }
  }
  next.onclick = () => {
    render(start + batch)
    if (next.disabled) {
      prev.focus({ preventScroll: true })
    }
  }
  list.onkeydown = event => {
    const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!delta || !(event.target instanceof HTMLButtonElement)) {
      return
    }
    event.preventDefault()
    const index = start + Array.from(list.children).indexOf(event.target) + delta
    if (index >= 0 && index < headings.length) {
      const offset = Math.floor(index / batch) * batch
      if (start !== offset) {
        render(offset)
      }
      const button = list.children[index - start] as HTMLButtonElement
      button.focus({ preventScroll: true })
      revealInSidebar(side, button)
    }
  }

  return {
    reveal,
    get visible() {
      return !list.hidden
    },
    show() {
      show(true)
    },
    update(this: void, index: number, y: number) {
      let low = 0
      let high = headings.length
      while (low < high) {
        const mid = (low + high) >> 1
        const heading = headings[mid]!
        if (heading.index < index || (heading.index === index && heading.y <= y)) {
          low = mid + 1
        } else {
          high = mid
        }
      }
      // 翻到页首时，首个标题通常还在上边距下方。无标题页沿用上一节。
      const first = headings[low - 1]?.index !== index && headings[low]?.index === index
      const selected = first ? low : low - 1
      if (selected !== current) {
        current = selected
        reveal()
      }
    },
    destroy() {
      nav.hidden = true
      show(false)
      outlineButton.onclick = thumbButton.onclick = prev.onclick = next.onclick = null
      list.onkeydown = null
      list.replaceChildren()
    },
  }
}
