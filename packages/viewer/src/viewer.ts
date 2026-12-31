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
import { showSource, demos, demoAllowed } from './ui/demos.js'
import {
  transientId,
  rememberLocalFile,
  configureStorage,
  localSettings,
} from './features/storage/local-settings.js'
import {
  createReadingHistory,
  createReadingPreferences,
  readingHistory,
} from './features/storage/reading-history.js'

type Search = ReturnType<(typeof import('./features/search/search.js'))['createSearch']>
type Review = ReturnType<(typeof import('./features/review/review.js'))['createReview']>
type CreatePagination = (typeof import('./layout/pagination.js'))['createPagination']
type CreateSheetView = (typeof import('./renderers/excel/sheet-view.js'))['createSheetView']

type Mounted =
  | ReturnType<CreatePagination>
  | ReturnType<CreateSheetView>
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
  const preferences = createReadingPreferences(signal)
  const history = createReadingHistory(signal, getPosition, key => {
    if (key === undefined || key === localKey) {
      localKey = undefined
    }
    if (key !== undefined) {
      recent.delete(key)
    } else {
      recent.clear()
    }
  })
  workspace.addEventListener('scroll', history.change, { signal })
  // 打开面板时先更新进度，避免刚翻页就查看记录时显示旧页码。
  byId('localTools').addEventListener('click', history.flush, { signal, capture: true })
  // 表格通过画布处理滚轮、触摸平移和选格，不会产生工作区滚动事件。
  for (const event of ['wheel', 'pointerup', 'keydown']) {
    byId('grid').addEventListener(event, history.change, { signal, capture: true, passive: true })
  }
  // 方向键会在画布内停止冒泡。按住时节流，松开时立即保存最后选中的单元格。
  byId('grid').addEventListener('keyup', history.flush, { signal })
  const pages = () => (mounted?.kind === 'pages' ? mounted : undefined)
  const sheets = () => (mounted?.kind === 'sheets' ? mounted : undefined)
  let search: Search | undefined
  let review: Review | undefined
  let createPagination: CreatePagination | undefined
  let createSheetView: CreateSheetView | undefined
  let coreReady: Promise<void> | undefined

  // 搜索、审阅和各格式渲染器不在首屏加载：打开文档时按格式并发拉取，与文件下载/解析重叠。
  function ensureCore() {
    if (!coreReady) {
      coreReady = (async () => {
        const [searchModule, reviewModule] = await Promise.all([
          import('./features/search/search.js'),
          import('./features/review/review.js'),
        ])
        const activeSearch =
          search ??
          (search = searchModule.createSearch(
            index => {
              collapse()
              pages()?.go(index, true)
            },
            () => pages()?.redraw(),
            (hit, citations) => {
              sheets()?.highlight(hit, citations)
              history.change()
            },
            getPosition,
            sheets,
            () => pages()?.count ?? 0,
          ))
        if (!review) {
          review = reviewModule.createReview(
            settings,
            standalone,
            signal,
            getPosition,
            restorePosition,
            activeSearch,
          )
          review.configure()
          review.watermark()
        }
      })().catch(error => {
        coreReady = undefined
        throw error
      })
    }
    return coreReady
  }

  async function preload(extension: string) {
    const jobs: Promise<unknown>[] = [ensureCore()]
    if (extension === 'xls' || extension === 'xlsx' || extension === 'csv') {
      jobs.push(
        Promise.all([
          import('./renderers/excel/sheet-view.js'),
          import('./renderers/excel/grid-index.js'),
        ]).then(async ([viewModule, gridModule]) => {
          createSheetView = viewModule.createSheetView
          await ensureCore()
          search?.setCellFinder(gridModule.findCells)
        }),
      )
    } else if (extension !== 'md' && extension !== 'txt' && extension !== 'json') {
      jobs.push(
        import('./layout/pagination.js').then(module => {
          createPagination = module.createPagination
        }),
      )
    }
    await Promise.all(jobs)
  }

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
  function setSidebar(visible = sidebar ?? (!compact.matches && (preferences.sidebar ?? true))) {
    side.hidden =
      !active ||
      active.content.kind === 'sheets' ||
      active.result.format === 'txt' ||
      active.result.format === 'json' ||
      !visible
    toggle.setAttribute('aria-expanded', String(!side.hidden))
    pages()?.reveal()
  }
  function collapse() {
    if (compact.matches && !side.hidden) {
      setSidebar(false)
    }
  }
  // 空白启动时尚未打开文档，不能默认露出空的缩略图侧栏。
  setSidebar(false)
  compact.addEventListener('change', () => setSidebar(), { signal })
  toggle.onclick = () => {
    const showingResults = search?.hideResults()
    setSidebar(showingResults || side.hidden)
    if (!compact.matches && !showingResults) {
      preferences.update({ sidebar: !side.hidden })
    }
  }

  function notifyPosition(event: Notice) {
    history.change()
    notify(event)
  }
  function setScale(percent: number) {
    const sheet = active?.content.kind === 'sheets'
    byId('zoom').textContent = percent + '%'
    byId('fit').setAttribute('aria-pressed', String(!sheet && mode === 'fit'))
    byId('zoomIn', 'button').disabled = percent >= (sheet ? 300 : 200)
    byId('zoomOut', 'button').disabled = percent <= 10
    if (scale !== percent) {
      scale = percent
      notifyPosition({ type: 'zoomChange', detail: { zoom: scale } })
    }
  }
  function zoom(value: number | 'fit', nextMode: ZoomMode = zoomMode(value), anchor?: PageAnchor) {
    cancelPinch()
    if (mode !== nextMode) {
      history.change()
    }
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
    review?.reset()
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
    if (mounted.article.json) {
      return { ...common, kind: 'json', progress, zoom, formatted: mounted.article.json.formatted }
    }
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
      mounted.restore(position, () => search?.clear(), endCell)
      history.change()
      return
    }
    if (position.kind === 'pages') {
      check(mounted.kind === 'pages' && position.page <= mounted.count)
    }
    search?.clear()
    if (position.kind === 'json' && mounted.kind === 'article') {
      mounted.article.json?.show(position.formatted ?? true)
    }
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
    history.finish()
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
      localKey = undefined
    }
  }

  function close() {
    remember()
    release()
    search?.reset([])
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
    localVersion?: string,
    historyName = name,
  ) {
    const activeSearch = search
    const activeReview = review
    check(activeSearch && activeReview)
    const pagination = createPagination
    const sheetView = createSheetView
    remember()
    const { content, result, pictures } = next
    const local = reviewFile instanceof File ? reviewFile : undefined
    const version = id ?? localVersion
    const historyKey = version ? history.key(result.format, version) : undefined
    const resume = historyKey && localSettings().reading
    // 开启记录且有摘要时，内存和持久记录使用同一版本键，避免混用同名同大小的文件。
    const memoryKey = resume ? historyKey : key
    const previous = memoryKey ? recent.get(memoryKey) : undefined
    const position =
      previous?.position ??
      (resume ? readingHistory().find(item => item.key === historyKey)?.position : undefined)
    documentId =
      id ??
      (historyKey ? version : undefined) ??
      previous?.position.documentId ??
      transientId('open-')
    release()
    active = next
    document.body.classList.remove('empty')
    byId('emptyMessage').hidden = true
    const sheet = content.kind === 'sheets'
    const article = content.kind === 'article' ? content.article : undefined
    if (content.kind !== 'pages') {
      paper.hidden = true
      paper.width = paper.height = 0
      byId('pageText').textContent = ''
    }
    activeSearch.reset(
      content.kind === 'pages' && !content.image ? content.pages : [],
      sheet ? content.book.sheets : undefined,
      article,
    )
    activeSearch.enable(display.showSearch !== false)
    byId('sheetTabs').hidden = byId('grid').hidden = !sheet
    workspace.hidden = sheet
    workspace.classList.toggle('image', content.kind === 'pages' && !!content.image)
    byId('pagination').hidden = sheet || result.format === 'txt' || result.format === 'json'
    document.body.classList.toggle('spreadsheet', sheet)
    document.body.classList.toggle('markdown', result.format === 'md')
    const hasHeadings = content.kind === 'pages' && content.pages.some(p => p.headings?.length)
    const hasBookmarks = content.kind === 'pages' && content.pdf?.bookmarks.length
    const label = article
      ? '目录'
      : hasBookmarks
        ? '缩略图和书签'
        : hasHeadings
          ? '缩略图和大纲'
          : '缩略图'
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
        content.article.mount({
          workspace,
          thumbs: byId('thumbs'),
          setScale,
          compact: collapse,
          textChanged() {
            activeSearch.refreshArticle()
            history.change()
          },
        })
        content.article.zoom(percent, mode)
        break
      case 'sheets':
        check(sheetView)
        mounted = sheetView(content.book, initialZoom, setScale, notifyPosition)
        break
      case 'pages':
        check(pagination)
        mounted = pagination(
          content,
          pictures,
          {
            paper,
            workspace,
            setScale,
            highlights: activeSearch.highlights,
            pageMark: activeSearch.pageMark,
            showWarnings,
            notify: notifyPosition,
            indicate: mobile.indicate,
            collapse,
          },
          display,
        )
        mounted.start(percent, mode)
    }
    activeReview.show(next, name, reviewFile, id)
    showSource(name, demo, publicOnly)
    showWarnings(result.warnings, sheet)
    if (memoryKey && position) {
      try {
        restorePosition(position, previous?.endCell)
        if (previous?.outline) {
          pages()?.outline?.show()
        }
      } catch {
        // 同名文件可能已被替换。旧位置失效不能使新文档打开失败。
        recent.delete(memoryKey)
      }
    }
    localKey = memoryKey
    if (historyKey) {
      history.start(historyKey, historyName)
    }
    if (local && version) {
      rememberLocalFile(local, version, result.format)
    }
  }
  function configure(options: DisplayOptions) {
    const previousNamespace = display.cache?.namespace
    const wasReading = localSettings().reading
    settings.configure(options)
    if (previousNamespace !== display.cache?.namespace) {
      if (active) {
        close()
      }
      // 原生选择器可在账号切换后才返回。替换控件，迟到的 change 只能落在已解绑的旧节点。
      for (const id of ['file', 'noteFile', 'revisionFile']) {
        const old = byId(id, 'input')
        const next = old.cloneNode(false) as HTMLInputElement
        next.onchange = old.onchange
        old.onchange = null
        old.replaceWith(next)
      }
      review?.clearSession()
      recent.clear()
      localKey = undefined
      documentId = ''
      mode = zoomMode(display.zoom)
      scale = typeof display.zoom === 'number' ? display.zoom : 100
      setScale(scale)
      byId('page', 'input').value = byId('total').textContent = '1'
      byId('progress').textContent = byId('bootProgress').textContent = ''
      byId('error').textContent = ''
      byId('error').hidden = true
      byId('localPanel', 'dialog').close()
    }
    if (
      'cache' in options ||
      'showSettings' in options ||
      'showHistory' in options ||
      'toolbar' in options ||
      'showOpen' in options
    ) {
      configureStorage(display.cache)
      if (wasReading && !localSettings().reading) {
        recent.clear()
        localKey = undefined
      }
      if ('cache' in options) {
        setSidebar()
      }
    }
    if (display.toolbar === false) {
      mobile.dismiss()
      mobile.hideHint()
    }
    if ('watermark' in options) {
      review?.watermark()
    }
    if (
      'showReview' in options ||
      'showOpen' in options ||
      'toolbar' in options ||
      'limits' in options
    ) {
      review?.configure()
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
    search?.enable(display.showSearch !== false)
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
    preferences,
    flushHistory: history.flush,
    scopeChanges: (options: DisplayOptions) =>
      'cache' in options &&
      (options.cache === undefined || options.cache.namespace !== undefined) &&
      display.cache?.namespace !== options.cache?.namespace,
    pages,
    sheets,
    show,
    close,
    configure,
    getPosition,
    restorePosition,
    citations() {
      check(search && mounted)
      return search
    },
    search(value: string, occurrence: number) {
      check(search)
      return search.run(value, occurrence)
    },
    goToCell(sheet: number | string, address: string) {
      const book = sheets()
      check(book)
      const hit = book.locate(sheet, address)
      search?.clear()
      book.highlight(hit)
    },
    zoom,
    keydown(event: KeyboardEvent) {
      return search?.keydown(event) ?? false
    },
    preload,
    get scale() {
      return scale
    },
    pause(value: boolean) {
      history.loading(value)
      active?.pictures?.pause(value)
    },
    destroy() {
      history.finish()
      resize.disconnect()
      recent.clear()
      release()
      search?.reset([])
      paper.width = paper.height = 0
    },
  }
}
export type View = ReturnType<typeof createView>
