import type { Settings } from './config/config.js'
import type { DisplayOptions, ReadingPosition } from '@open-doc-preview/sdk'
import { check } from './bridge/bridge.js'
import { acceptFormats } from '@open-doc-preview/core/file-limits'
import { failure } from '@open-doc-preview/core/errors'
import type { Notice } from '@open-doc-preview/sdk/protocol'
import type { Prepared } from './documents/prepare.js'
import { bindMobileTools, compactScreen } from './ui/mobile-tools.js'
import { bindPinch, articleAnchor } from './ui/pinch.js'
import type { PageAnchor, ZoomMode } from './layout/page-view.js'
import type { ArticleDocument } from './renderers/text/extra.js'
import type { Position } from '@open-doc-preview/core/sheet'
import { byId } from './ui/dom.js'
import { createReview } from './features/review/review.js'
import { createSearch } from './features/search/search.js'
import { createPagination } from './layout/pagination.js'
import { createSheetView } from './renderers/excel/sheet-view.js'
import { showSource, demos, demoAllowed } from './ui/demos.js'

type Mounted =
  | ReturnType<typeof createPagination>
  | ReturnType<typeof createSheetView>
  | { kind: 'article'; article: ArticleDocument }

function zoomMode(value: DisplayOptions['zoom']): ZoomMode {
  return value === 'fit' ? 'fit' : value ? 'manual' : 'auto'
}

export function createView(
  notify: (event: Notice) => void,
  signal: AbortSignal,
  settings: Settings,
  standalone: boolean,
) {
  const { display } = settings
  function showWarnings(warnings: string[], sheet = false) {
    const hint = sheet
      ? '拖动查看工作表，双指缩放。选中起点后点「扩选」或按住 Shift 选终点'
      : display.allowDrop === false
        ? ''
        : '拖入文档即可预览'
    byId('help').classList.toggle('warning', warnings.length > 0)
    byId('help').textContent = warnings.join(' · ') || hint
  }
  const paper = byId('paper', 'canvas')
  const workspace = byId('workspace')
  const compact = compactScreen()
  const side = document.querySelector('aside')!
  const toggle = byId('sidebar')
  let sidebar: boolean | undefined
  let initialZoom: DisplayOptions['zoom']
  let mode: ZoomMode = 'auto'
  let scale = 100
  let mounted: Mounted | undefined
  let active: Prepared | undefined
  let documentId = ''
  let localKey: string | undefined
  const recent = new Map<
    string,
    { position: ReadingPosition; outline: boolean; endCell: Position | undefined }
  >()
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

  const mobile = bindMobileTools(compact, signal, collapse)
  const cancelPinch = bindPinch(
    workspace,
    compact,
    signal,
    (x, y) => {
      if (mounted?.kind === 'pages') {
        const { surface, scale, anchor, automatic } = mounted.pinchAt(x, y)
        return {
          surface,
          scale,
          minimum: Math.min(automatic, scale),
          apply(percent, clientX, clientY) {
            zoom(percent, percent === automatic ? 'auto' : 'manual', {
              ...anchor,
              clientX,
              clientY,
            })
          },
        }
      }
      if (mounted?.kind === 'article') {
        const surface = workspace.querySelector('article')!
        const restore = articleAnchor(surface, workspace, x, y)
        return {
          surface,
          scale,
          minimum: Math.min(75, scale),
          apply(percent, _clientX, clientY) {
            zoom(percent)
            restore(clientY)
          },
        }
      }
    },
    mobile.indicate,
  )
  const review = createReview(settings, standalone, signal, getPosition, restorePosition, search)

  function setSidebar(visible = sidebar ?? !compact.matches) {
    side.hidden =
      !active || active.content.kind === 'sheets' || active.result.format === 'txt' || !visible
    toggle.setAttribute('aria-expanded', String(!side.hidden))
    pages()?.reveal()
  }
  function collapse() {
    if (compact.matches && !side.hidden) {
      setSidebar(false)
    }
  }
  compact.addEventListener('change', () => setSidebar(), { signal })
  toggle.onclick = () => {
    const showingResults = search.hideResults()
    setSidebar(showingResults || side.hidden)
  }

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
  function zoom(value: number | 'fit', nextMode: ZoomMode = zoomMode(value), anchor?: PageAnchor) {
    cancelPinch()
    mode = nextMode
    const percent = typeof value === 'number' ? value : scale
    if (mounted?.kind === 'article') {
      mounted.article.zoom(percent, mode)
    } else if (mounted?.kind === 'sheets') {
      mounted.zoom(percent, mode === 'fit')
    } else {
      mounted?.zoom(percent, mode, !anchor, anchor)
    }
  }
  const resize = new ResizeObserver(() => {
    if (mounted?.kind === 'article' && mode !== 'manual') {
      mounted.article.zoom(scale, mode)
    }
    pages()?.resize()
  })
  resize.observe(workspace)

  function release() {
    cancelPinch()
    mobile.hideHint()
    review.reset()
    if (mounted?.kind !== 'article') {
      mounted?.destroy()
    }
    mounted = undefined
    active?.destroy()
    active = undefined
  }
  function getPosition(): ReadingPosition {
    check(active && mounted)
    const common = { documentId, format: active.result.format }
    const zoom = mode === 'manual' ? scale : mode
    if (mounted.kind === 'pages') {
      return { ...common, kind: 'pages', ...mounted.position(), zoom }
    }
    if (mounted.kind === 'sheets') {
      return { ...common, kind: 'sheets', ...mounted.position() }
    }
    const extent = workspace.scrollHeight - workspace.clientHeight
    const progress = extent > 0 ? Math.max(0, Math.min(1, workspace.scrollTop / extent)) : 0
    return { ...common, kind: mounted.article.format, progress, zoom }
  }

  function restorePosition(position: ReadingPosition, endCell?: Position) {
    check(active && mounted)
    if (
      position.documentId !== documentId ||
      position.format !== active.result.format ||
      position.kind !== (mounted.kind === 'article' ? mounted.article.format : mounted.kind)
    ) {
      throw failure('POSITION_MISMATCH', '阅读位置不属于当前文档版本')
    }
    if (position.kind === 'sheets') {
      check(mounted.kind === 'sheets')
      mounted.restore(position, search.clear, endCell)
      return
    }
    if (position.kind === 'pages') {
      check(mounted.kind === 'pages' && position.page <= mounted.count)
    }
    search.clear()
    if (position.zoom === 'auto') {
      zoom(100, 'auto')
    } else {
      zoom(position.zoom)
    }
    if (position.kind === 'pages') {
      pages()?.restore(position.page - 1, position.x, position.y)
    } else {
      workspace.scrollTo(0, position.progress * (workspace.scrollHeight - workspace.clientHeight))
    }
  }

  function remember() {
    if (localKey && mounted) {
      recent.delete(localKey)
      recent.set(localKey, {
        position: getPosition(),
        outline: !!pages()?.outline?.visible,
        endCell: sheets()?.endCell,
      })
      if (recent.size > 20) {
        recent.delete(recent.keys().next().value!)
      }
    }
  }

  function close() {
    remember()
    localKey = undefined
    release()
    search.reset([])
    document.body.classList.remove('spreadsheet', 'markdown')
    workspace.classList.remove('image')
    document.body.classList.add('empty')
    byId('sheetTabs').hidden = byId('grid').hidden = byId('pagination').hidden = true
    workspace.hidden = false
    byId('engine').textContent = byId('pageText').textContent = ''
    byId('error').hidden = true
    byId('emptyMessage').hidden = false
    setSidebar(false)
    showSource('', undefined, false)
    showWarnings([])
  }

  function show(
    next: Prepared,
    name: string,
    demo: string | undefined,
    publicOnly: boolean,
    id?: string,
    key?: string,
    reviewFile?: Blob,
  ) {
    remember()
    const previous = key ? recent.get(key) : undefined
    documentId =
      id ??
      previous?.position.documentId ??
      'open-' + crypto.getRandomValues(new Uint32Array(4)).join('-')
    localKey = key
    release()
    active = next
    document.body.classList.remove('empty')
    byId('emptyMessage').hidden = true
    const { content, result, pictures } = next
    const sheet = content.kind === 'sheets'
    const article = content.kind === 'article' ? content.article : undefined
    if (content.kind !== 'pages') {
      paper.hidden = true
      paper.width = paper.height = 0
      byId('pageText').textContent = ''
    }
    search.reset(
      content.kind === 'pages' && !content.image ? content.pages : [],
      sheet ? content.book.sheets : undefined,
      article,
    )
    search.enable(display.showSearch !== false)
    byId('sheetTabs').hidden = byId('grid').hidden = !sheet
    workspace.hidden = sheet
    workspace.classList.toggle('image', content.kind === 'pages' && !!content.image)
    byId('pagination').hidden = sheet || result.format === 'txt'
    document.body.classList.toggle('spreadsheet', sheet)
    document.body.classList.toggle('markdown', result.format === 'md')
    const hasHeadings = content.kind === 'pages' && content.pages.some(p => p.headings?.length)
    const label = article ? '目录' : hasHeadings ? '缩略图和大纲' : '缩略图'
    side.setAttribute('aria-label', article ? '文档目录' : '页面' + label)
    toggle.setAttribute('aria-label', '切换' + label)
    toggle.title = '显示或隐藏' + label
    side.scrollTop = 0
    setSidebar(sheet ? false : undefined)
    mode = zoomMode(initialZoom)
    const percent = typeof initialZoom === 'number' ? initialZoom : scale
    byId('engine').textContent =
      result.format === 'md'
        ? 'Markdown'
        : content.kind === 'pages' && content.word
          ? 'JavaScript'
          : result.format.toUpperCase()
    switch (content.kind) {
      case 'article':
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
            indicate: mobile.indicate,
            collapse,
          },
          display,
        )
        mounted.start(percent, mode)
    }
    review.show(next, name, reviewFile, id)
    showSource(name, demo, publicOnly)
    showWarnings(result.warnings, sheet)
    if (key && previous) {
      try {
        restorePosition(previous.position, previous.endCell)
        if (previous.outline) {
          pages()?.outline?.show()
        }
      } catch {
        // 同名文件可能已被替换。旧位置失效不能使新文档打开失败。
        recent.delete(key)
      }
    }
  }
  function configure(options: DisplayOptions) {
    settings.configure(options)
    if (display.toolbar === false) {
      mobile.dismiss()
      mobile.hideHint()
    }
    if ('watermark' in options) {
      review.watermark()
    }
    if (
      'showReview' in options ||
      'showOpen' in options ||
      'toolbar' in options ||
      'limits' in options
    ) {
      review.configure()
    }
    document.body.classList.toggle('no-toolbar', display.toolbar === false)
    const accepted = settings.limits().allowedFormats
    for (const id of Object.keys(demos)) {
      byId(id + 'Demo').hidden = !demoAllowed(id, accepted)
    }
    byId('legacy').hidden = !document.querySelector('#legacy button:not([hidden])')
    document.querySelector<HTMLElement>('.demos')!.hidden =
      display.showDemos === false || !Object.keys(demos).some(id => demoAllowed(id, accepted))
    byId('open').hidden = display.showOpen === false
    byId('full').hidden = display.showFullscreen === false || !document.fullscreenEnabled
    if ('allowDrop' in options) {
      showWarnings(active?.result.warnings ?? [], !!sheets())
    }
    byId('file', 'input').accept = acceptFormats(accepted)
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
    close,
    configure,
    getPosition,
    restorePosition,
    search: search.run,
    goToCell(sheet: number | string, address: string) {
      const book = sheets()
      check(book)
      const hit = book.locate(sheet, address)
      search.clear()
      book.highlight(hit)
    },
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
      recent.clear()
      release()
      search.reset([])
      paper.width = paper.height = 0
    },
  }
}
export type View = ReturnType<typeof createView>
