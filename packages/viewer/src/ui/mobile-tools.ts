import { byId } from './dom.js'

export function compactScreen() {
  return matchMedia('(max-width:780px), (pointer:coarse) and (max-height:540px)')
}

export function bindMobileTools(
  compact: MediaQueryList,
  signal: AbortSignal,
  collapse: () => void,
) {
  const toggle = byId('toolsToggle')
  const panel = byId('readerTools')
  const close = byId('closeTools')
  const legacy = byId('legacy', 'details')
  const hint = byId('readingHint')
  let timeout: number | undefined
  function hideHint() {
    clearTimeout(timeout)
    hint.hidden = true
  }
  function indicate(value: string) {
    if (compact.matches && !document.body.classList.contains('no-toolbar')) {
      clearTimeout(timeout)
      hint.textContent = value
      hint.hidden = false
      timeout = window.setTimeout(hideHint, 800)
    }
  }
  function dismiss() {
    if (toggle.getAttribute('aria-expanded') === 'true') {
      legacy.open = false
      toggle.setAttribute('aria-expanded', 'false')
    }
  }
  // 保留长按选中的原文，打开审阅时仍能读取引用。
  toggle.onmousedown = event => event.preventDefault()
  toggle.onclick = event => {
    toggle.setAttribute('aria-expanded', 'true')
    panel.scrollTop = 0
    for (const tab of panel.querySelectorAll('[aria-selected=true]')) {
      const bar = tab.closest<HTMLElement>('[role=tablist]')!
      const box = tab.getBoundingClientRect()
      bar.scrollLeft +=
        box.left - bar.getBoundingClientRect().left + (box.width - bar.clientWidth) / 2
    }
    if (!event.detail) {
      close.focus({ preventScroll: true })
    }
  }
  close.onclick = () => {
    dismiss()
    toggle.focus({ preventScroll: true })
  }
  panel.addEventListener(
    'click',
    event => {
      if (
        event.target instanceof Element &&
        event.target.closest(
          '#find,#review,#sidebar,#open,#full,#localTools,#printWord,#rotateImage,.demos button,[role=tab],#sheetTools button',
        )
      ) {
        dismiss()
      }
    },
    { signal },
  )
  document.addEventListener(
    'pointerdown',
    event => {
      if (compact.matches && event.target instanceof Element && !panel.contains(event.target)) {
        dismiss()
        if (event.target.closest('#workspace')) {
          collapse()
        }
      }
    },
    { signal },
  )
  window.addEventListener(
    'keydown',
    event => {
      if (
        event.key === 'Escape' &&
        !event.isComposing &&
        toggle.getAttribute('aria-expanded') === 'true'
      ) {
        event.preventDefault()
        event.stopImmediatePropagation()
        close.click()
      }
    },
    { signal },
  )
  compact.addEventListener('change', dismiss, { signal })
  signal.addEventListener('abort', hideHint, { once: true })
  return { dismiss, indicate, hideHint }
}
