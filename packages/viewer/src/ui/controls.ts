import type { Settings } from '../config/config.js'
import type { View } from '../viewer.js'
import type { Opener } from '../documents/open-document.js'
import { onLocalSettings, storageKey } from '../features/storage/local-settings.js'
import { byId } from './dom.js'
import { demos } from './demos.js'

export function bindControls(
  view: View,
  { openDocument, openFiles }: Opener,
  signal: AbortSignal,
  settings: Settings,
) {
  const listen = <K extends keyof WindowEventMap>(
    type: K,
    handler: (event: WindowEventMap[K]) => void,
  ) => window.addEventListener(type, handler, { signal })
  byId('dismiss').onclick = () => {
    byId('error').hidden = true
  }
  const theme = byId('theme')
  function setTheme(dark: boolean) {
    document.documentElement.classList.toggle('dark', dark)
    theme.setAttribute('aria-pressed', String(dark))
    theme.title = dark ? '切换浅色阅读' : '切换暗色阅读'
  }
  if (view.preferences.dark) {
    setTheme(true)
  }
  let scope = storageKey('preferences')
  onLocalSettings(() => {
    const next = storageKey('preferences')
    if (scope !== next || view.preferences.dark !== undefined) {
      setTheme(!!view.preferences.dark)
    }
    scope = next
  }, signal)
  theme.onclick = () => {
    const dark = !document.documentElement.classList.contains('dark')
    setTheme(dark)
    view.preferences.update({ dark })
  }
  byId('prev').onclick = () => view.pages()?.step(-1)
  byId('next').onclick = () => view.pages()?.step(1)
  byId('zoomIn').onclick = () => view.zoom(view.scale + 10)
  byId('zoomOut').onclick = () => view.zoom(view.scale - 10)
  byId('zoom').onclick = () => view.zoom(100)
  byId('fit').onclick = () => view.zoom('fit')
  byId('rotateImage').onclick = () => view.pages()?.rotateImage()
  byId('full').hidden = !document.fullscreenEnabled
  byId('full').onclick = () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen()
  const pageInput = byId('page', 'input')
  pageInput.onchange = () => {
    const pages = view.pages()
    if (pages) {
      pages.go((parseInt(pageInput.value, 10) || pages.current + 1) - 1)
    }
  }
  byId('page').onkeydown = event => {
    if (event.key === 'Enter') {
      pageInput.blur()
    }
  }

  listen('keydown', event => {
    if (
      event.target instanceof Element &&
      event.target.closest('#localPanel, #reviewPanel, #comparison, textarea')
    ) {
      return
    }
    if (!byId('earlyPage').hidden || view.keydown(event)) {
      return
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    ) {
      return
    }
    const pages = view.pages()
    if (
      pages &&
      !event.defaultPrevented &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    ) {
      // 接管方向键时同时禁止浏览器横向滚动。越界时不重新定位到当前页页首。
      event.preventDefault()
      pages.step(event.key === 'ArrowLeft' ? -1 : 1)
    }
    if (event.key === 'Escape') {
      byId('error').hidden = true
    }
  })

  const legacy = byId('legacy', 'details')
  document.addEventListener(
    'click',
    event => {
      if (!(event.target instanceof Node) || !legacy.contains(event.target)) {
        legacy.open = false
      }
    },
    { signal },
  )
  legacy.onkeydown = event => {
    if (event.key === 'Escape' && legacy.open) {
      event.stopPropagation()
      legacy.open = false
      legacy.querySelector<HTMLElement>('summary')?.focus()
    }
  }
  byId('open').onclick = () => byId('file').click()
  for (const id of Object.keys(demos)) {
    byId(id + 'Demo').onclick = () => {
      legacy.open = false
      void openDocument(null, id)
    }
  }
  byId('file', 'input').onchange = () => {
    const fileInput = byId('file', 'input')
    if (fileInput.files) {
      openFiles(fileInput.files)
    }
    fileInput.value = ''
  }

  listen('dragover', event => {
    event.preventDefault()
    if (settings.display.allowDrop !== false && event.dataTransfer?.types.includes('Files')) {
      document.body.classList.add('dragging')
    }
  })
  listen('dragleave', event => {
    if (!event.relatedTarget) {
      document.body.classList.remove('dragging')
    }
  })
  listen('drop', event => {
    event.preventDefault()
    document.body.classList.remove('dragging')
    if (settings.display.allowDrop !== false && event.dataTransfer) {
      openFiles(event.dataTransfer.files)
    }
  })
}
