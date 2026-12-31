import type { Settings } from '../../config/config.js'
import type { ReadingPosition } from '@open-doc-preview/sdk'
import type { Prepared } from '../../documents/prepare.js'
import type { createSearch } from '../search/search.js'
import { byId } from '../../ui/dom.js'
import { createNotes } from './review-notes.js'
import { createWatermark } from '../watermark/watermark.js'
import { createComparison } from '../comparison/comparison.js'

export function createReview(
  settings: Settings,
  standalone: boolean,
  signal: AbortSignal,
  position: () => ReadingPosition,
  restore: (position: ReadingPosition) => void,
  search: ReturnType<typeof createSearch>,
) {
  const panel = byId('reviewPanel')
  const toggle = byId('review')
  const { display } = settings
  const watermark = createWatermark(display, signal, standalone && !display.watermark)
  const comparison = createComparison(settings)
  const notes = createNotes(
    signal,
    standalone,
    position,
    search.captureQuote,
    (location, quote) => {
      if (
        quote &&
        !search.matchesQuote(quote, location.kind === 'json' ? location.formatted : undefined)
      ) {
        throw Error('引用的原文已变化')
      }
      panel.hidden = true
      try {
        restore(location)
        if (quote) {
          search.revealQuote(quote)
        }
        hide(true)
      } catch (error) {
        panel.hidden = false
        throw error
      }
    },
  )
  let current:
    { doc: Prepared; name: string; file?: Blob | undefined; id?: string | undefined } | undefined
  function hide(focus = false) {
    comparison.reset()
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    if (focus) {
      toggle.focus({ preventScroll: true })
    }
  }
  function configure() {
    toggle.hidden = !current || !(display.showReview ?? standalone) || display.toolbar === false
    if (toggle.hidden) {
      hide()
    } else if (current && !panel.hidden) {
      comparison.reset()
      comparison.bind(current.doc, current.name)
    }
  }
  toggle.onmousedown = event => event.preventDefault()
  toggle.onclick = () => {
    if (!current || !panel.hidden) {
      hide(true)
      return
    }
    search.hideResults()
    panel.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    void notes.open(current.file, current.id)
    comparison.bind(current.doc, current.name)
    byId('closeReview').focus({ preventScroll: true })
  }
  byId('closeReview').onclick = () => hide(true)
  panel.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault()
      hide(true)
    }
  }
  return {
    show(doc: Prepared, name: string, file?: Blob, id?: string) {
      current = { doc, name, file, id }
      configure()
    },
    clearSession: () => notes.clearSession(),
    reset() {
      current = undefined
      notes.reset()
      configure()
    },
    configure,
    watermark,
  }
}
