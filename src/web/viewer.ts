import type { Settings } from './config.js'
import type { DisplayOptions } from '../sdk/index.js'
import type { Notice } from '../sdk/protocol.js'
import type { Prepared } from './prepare.js'
import type { ZoomMode } from './page-view.js'
import type { MarkdownDocument } from './extra.js'
import { byId } from './dom.js'
import { createSearch } from './search.js'
import { createPagination } from './pagination.js'
import { createSheetView } from './sheet-view.js'
import { showSource, demos, demoAllowed } from './demos.js'

type Mounted =
  | ReturnType<typeof createPagination>
  | ReturnType<typeof createSheetView>
  | { kind: 'md'; article: MarkdownDocument }

function zoomMode(value: DisplayOptions['zoom']): ZoomMode {
  return value === 'fit' ? 'fit' : value ? 'manual' : 'auto'
}

export function createView(
  notify: (event: Notice) => void,
  signal: AbortSignal,
  settings: Settings,
) {
  const { display } = settings
  function showWarnings(warnings: string[], sheet = false) {
    const hint = sheet
      ? '拖动查看工作表，双指缩放'
      : display.allowDrop === false
        ? ''
        : '拖入文档即可预览'
    byId('help').classList.toggle('warning', warnings.length > 0)
    byId('help').textContent = warnings.join(' · ') || hint
  }
  const paper = byId('paper', 'canvas')
  const workspace = byId('workspace')
  const compact = matchMedia('(max-width:780px)')
  const side = document.querySelector('aside')!
  const toggle = byId('sidebar')
  let sidebar: boolean | undefined
  let initialZoom: DisplayOptions['zoom']
  let mode: ZoomMode = 'auto'
  let scale = 100
  let mounted: Mounted | undefined
  let active: Prepared | undefined
  const pages = () => (mounted?.kind === 'pages' ? mounted : undefined)
  const sheets = () => (mounted?.kind === 'sheets' ? mounted : undefined)
  const search = createSearch(
    index => {
      collapse()
      pages()?.go(index, true)
    },
    () => pages()?.redraw(),
    hit => sheets()?.highlight(hit),
  )

  function setSidebar(visible = sidebar ?? !compact.matches) {
    side.hidden = !!sheets() || !visible
    toggle.setAttribute('aria-expanded', String(!side.hidden))
    pages()?.reveal()
  }
  function collapse() {
    if (compact.matches) {
      setSidebar(false)
    }
  }
  compact.addEventListener('change', () => setSidebar(), { signal })
  toggle.onclick = () => setSidebar(side.hidden)

  function setScale(percent: number) {
    const sheet = active?.content.kind === 'sheets'
    byId('zoom').textContent = percent + '%'
    byId('fit').setAttribute('aria-pressed', String(!sheet && mode === 'fit'))
    byId('zoomIn', 'button').disabled = percent >= (sheet ? 300 : 200)
    byId('zoomOut', 'button').disabled = percent <= 10
    if (scale !== percent) {
      scale = percent
      notify({ type: 'zoomChange', detail: { zoom: scale } })
    }
  }
  function zoom(value: number | 'fit', nextMode: ZoomMode = zoomMode(value)) {
    mode = nextMode
    const percent = typeof value === 'number' ? value : scale
    if (mounted?.kind === 'md') {
      mounted.article.zoom(percent, mode)
    } else if (mounted?.kind === 'sheets') {
      mounted.zoom(percent, mode === 'fit')
    } else {
      mounted?.zoom(percent, mode)
    }
  }
  const resize = new ResizeObserver(() => {
    if (mounted?.kind === 'md' && mode !== 'manual') {
      mounted.article.zoom(scale, mode)
    }
    pages()?.resize()
  })
  resize.observe(workspace)

  function release() {
    if (mounted?.kind !== 'md') {
      mounted?.destroy()
    }
    mounted = undefined
    active?.destroy()
    active = undefined
  }
  function show(next: Prepared, name: string, demo: string | undefined, publicOnly: boolean) {
    release()
    active = next
    const { content, result, pictures } = next
    const sheet = content.kind === 'sheets'
    const article = content.kind === 'md' ? content.article : undefined
    if (content.kind !== 'pages') {
      paper.hidden = true
      paper.width = paper.height = 0
      byId('pageText').textContent = ''
    }
    search.reset(
      content.kind === 'pages' ? content.pages : [],
      sheet ? content.book.sheets : undefined,
      article,
    )
    search.enable(display.showSearch !== false)
    byId('sheetTabs').hidden = byId('grid').hidden = !sheet
    workspace.hidden = byId('pagination').hidden = sheet
    document.body.classList.toggle('spreadsheet', sheet)
    document.body.classList.toggle('markdown', !!article)
    side.setAttribute('aria-label', article ? '文档目录' : '页面缩略图')
    toggle.setAttribute('aria-label', article ? '切换目录' : '切换缩略图')
    toggle.title = article ? '显示或隐藏目录' : '显示或隐藏缩略图'
    side.scrollTop = 0
    setSidebar(sheet ? false : undefined)
    mode = zoomMode(initialZoom)
    const percent = typeof initialZoom === 'number' ? initialZoom : scale
    byId('engine').textContent = article
      ? 'Markdown'
      : content.kind === 'pages' && content.word
        ? result.engine === 'wasm'
          ? 'Rust / WebAssembly'
          : 'JavaScript'
        : result.format.toUpperCase()
    switch (content.kind) {
      case 'md':
        mounted = content
        content.article.mount({ workspace, thumbs: byId('thumbs'), setScale, compact: collapse })
        content.article.zoom(percent, mode)
        break
      case 'sheets':
        mounted = createSheetView(content.book, initialZoom, setScale, notify)
        break
      case 'pages':
        mounted = createPagination(
          content,
          pictures,
          {
            paper,
            workspace,
            setScale,
            highlights: search.highlights,
            showWarnings,
            notify,
            collapse,
          },
          display,
        )
        mounted.start(percent, mode)
    }
    showSource(name, demo, publicOnly)
    showWarnings(result.warnings, sheet)
  }
  function configure(options: DisplayOptions) {
    settings.configure(options)
    document.body.classList.toggle('no-toolbar', display.toolbar === false)
    const accepted = settings.limits().allowedFormats
    for (const id of Object.keys(demos)) {
      byId(id + 'Demo').hidden = !demoAllowed(id, accepted)
    }
    byId('legacy').hidden = !document.querySelector('#legacy button:not([hidden])')
    document.querySelector<HTMLElement>('.demos')!.hidden =
      display.showDemos === false || !accepted.length
    byId('open').hidden = display.showOpen === false
    byId('full').hidden = display.showFullscreen === false || !document.fullscreenEnabled
    if ('allowDrop' in options) {
      showWarnings(active?.result.warnings ?? [], !!sheets())
    }
    byId('file', 'input').accept = accepted
      .map(name => (name === 'md' ? '.md,.markdown' : '.' + name))
      .join(',')
    search.enable(display.showSearch !== false)
    if ('sidebar' in options) {
      sidebar = display.sidebar
      setSidebar()
    }
    if ('zoom' in options) {
      initialZoom = display.zoom
      zoom(initialZoom ?? 100, zoomMode(initialZoom))
    } else if (
      'continuous' in options ||
      'preloadPx' in options ||
      'pageGap' in options ||
      'showPrint' in options
    ) {
      pages()?.resize()
    }
  }
  return {
    notify,
    pages,
    sheets,
    show,
    configure,
    zoom,
    keydown: search.keydown,
    get scale() {
      return scale
    },
    pause(value: boolean) {
      active?.pictures?.pause(value)
    },
    destroy() {
      resize.disconnect()
      release()
      search.reset([])
      paper.width = paper.height = 0
    },
  }
}
export type View = ReturnType<typeof createView>
