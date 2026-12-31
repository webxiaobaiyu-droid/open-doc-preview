import { byId } from '../../ui/dom.js'
import type { Page } from '@open-doc-preview/core/model'
import type { PdfBookmark } from '@open-doc-preview/core/pdf-engine'
import type { WordLocation } from './word-navigation.js'
import { revealInSidebar } from '../../ui/thumbnails.js'

// 只创建当前组的按钮。页码和页内位置取自最终排版，重名标题各自保留。
const batch = 60

export function createWordOutline(
  pages: Page[],
  revealThumbnail: () => void,
  follow: (target: WordLocation) => void,
  bookmarks?: PdfBookmark[],
) {
  const headings = bookmarks
    ? bookmarks.map(entry => ({ ...entry, x: 0, y: 0 }))
    : pages.flatMap(({ headings }, index) =>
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
  // PDF 书签可乱序或落在同一页，不参与下方按页面和坐标查找 Word 标题的二分。
  const firstOnPage = new Map<number, number>()
  bookmarks?.forEach(({ index }, position) => {
    if (!firstOnPage.has(index)) {
      firstOnPage.set(index, position)
    }
  })
  function labelNavigation(pdf: boolean) {
    const name = pdf ? '书签' : '标题'
    outlineButton.textContent = pdf ? '书签' : '大纲'
    list.setAttribute('aria-label', pdf ? 'PDF 书签' : '标题大纲')
    prev.title = '上一组' + name
    next.title = '下一组' + name
    prev.setAttribute('aria-label', prev.title)
    next.setAttribute('aria-label', next.title)
  }
  if (bookmarks) {
    labelNavigation(true)
  }
  nav.hidden = false

  function render(offset: number) {
    if (start !== offset) {
      start = offset
      const end = Math.min(start + batch, headings.length)
      byId('headingCount').textContent = start + 1 + ' – ' + end + ' / ' + headings.length
      prev.disabled = start === 0
      next.disabled = end === headings.length
      list.replaceChildren()
      for (let position = start; position < end; position++) {
        const heading = headings[position]!
        const { level, label, index } = heading
        const button = document.createElement('button')
        button.title = label
        button.dataset.level = String(level + 1)
        const kind = bookmarks ? '书签' : '标题'
        button.setAttribute('aria-label', `${level + 1} 级${kind}，${label}，第 ${index + 1} 页`)
        button.style.paddingInlineStart = 9 + Math.min(level, 8) * 9 + 'px'
        const title = document.createElement('span')
        title.textContent = label
        const page = document.createElement('small')
        page.textContent = String(index + 1)
        button.append(title, page)
        button.onclick = () => {
          if (bookmarks) {
            current = position
            reveal()
          }
          follow(heading)
        }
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
      if (bookmarks) {
        // 没有书签的页面沿用前一节，点击同一页的其他书签时优先保留用户选择。
        let section = index
        while (section > 0 && !firstOnPage.has(section)) {
          section--
        }
        const selected = firstOnPage.get(section) ?? -1
        if (current !== selected && headings[current]?.index !== section) {
          current = selected
          reveal()
        }
        return
      }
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
      if (bookmarks) {
        labelNavigation(false)
      }
      show(false)
      outlineButton.onclick = thumbButton.onclick = prev.onclick = next.onclick = null
      list.onkeydown = null
      list.replaceChildren()
    },
  }
}
