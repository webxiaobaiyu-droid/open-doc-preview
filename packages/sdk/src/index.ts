import type { Command, CommandResult, Issue, Notice, Reply } from './protocol.js'

/** 可打开的文件、字节或 HTTP(S) 地址。字节视图只发送选中的区间。 */
export type PreviewSource = File | Blob | ArrayBuffer | ArrayBufferView | string | URL

type PageFormat = 'doc' | 'docx' | 'ppt' | 'pptx'

type SheetFormat = 'xls' | 'xlsx' | 'csv'

type ImageFormat = 'png' | 'jpg' | 'gif' | 'webp' | 'bmp'

/** 按 format 区分分页文档、工作簿与连续阅读。warnings 列出简化或省略的内容。 */
export type PreviewResult = { warnings: string[] } & (
  | { format: 'md'; engine: 'js'; pages?: never; sheets?: never }
  | { format: 'txt'; engine: 'js'; pages?: never; sheets?: never }
  | { format: 'json'; engine: 'js'; pages?: never; sheets?: never }
  | { [F in ImageFormat]: { format: F; engine: 'js'; pages: 1; sheets?: never } }[ImageFormat]
  | { format: 'pdf'; engine: 'js'; pages: number; sheets?: never }
  | {
      [F in PageFormat]: { format: F; engine: 'js'; pages: number; sheets?: never }
    }[PageFormat]
  | {
      [F in SheetFormat]: { format: F; engine: 'js'; sheets: string[]; pages?: never }
    }[SheetFormat]
)

export type PreviewFormat = PreviewResult['format']

export type DiagnosticLevel = 'off' | 'error' | 'warn' | 'info' | 'debug'

/** 单次打开的计时节点。只含预定义字段，不包含文件名、文档标识或异常原文。 */
export interface DiagnosticEntry {
  /** 只在当前预览页内区分打开任务。 */
  readonly id: number
  /** 仅部署方启用服务端诊断时提供，单次打开随机生成。 */
  readonly traceId?: string
  readonly level: Exclude<DiagnosticLevel, 'off'>
  readonly stage:
    | 'start'
    | 'read'
    | 'unzip'
    | 'parse'
    | 'preview'
    | 'layout'
    | 'decode'
    | 'paint'
    | 'warnings'
    | 'cancel'
    | 'error'
  /** 自打开开始、距上一计时节点的毫秒数。 */
  readonly elapsedMs: number
  readonly durationMs: number
  readonly format?: PreviewFormat
  /** 失败或取消时正在执行的阶段。 */
  readonly phase?: 'read' | 'parse' | 'layout' | 'decode' | 'paint'
  readonly code?: string
  readonly warningCount?: number
}

/** 序号从 1 开始，无匹配时 current 和 total 均为 0。 */
export interface SearchResult {
  current: number
  total: number
  page?: number
  sheet?: string
  address?: string
}

/** 知识库给出的定位条件。可指定预期版本，防止异步返回的结论落在另一份文档。 */
export type CitationTarget = { documentId?: string } & (
  | {
      kind: 'text'
      query: string
      /** 在页码、紧邻上下文筛选后的命中中从 1 开始计数。省略时要求唯一。 */
      occurrence?: number
      page?: number
      prefix?: string
      suffix?: string
    }
  | { kind: 'cell'; sheet: number | string; address: string }
  | { kind: 'page'; page: number }
)

/** 可 JSON 序列化的原文引用。包含原文片段，交由宿主按文档权限保管。 */
export type Citation = { version: 1; documentId: string; format: PreviewFormat } & (
  | {
      kind: 'text'
      quote: string
      /** 正文索引中的 UTF-16 偏移，跨行和跨页连续计数。 */
      offset: number
      prefix: string
      suffix: string
      page?: number
      endPage?: number
      formatted?: boolean
    }
  | { kind: 'cell'; sheet: string; address: string; quote: string; truncated: boolean }
  | { kind: 'page'; page: number }
)

/** 可序列化的阅读位置。保留完整对象供 restorePosition 使用。 */
export type ReadingPosition = { documentId: string; format: PreviewFormat } & (
  | { kind: 'pages'; page: number; x: number; y: number; zoom: number | 'fit' | 'auto' }
  | { kind: 'sheets'; sheet: string; address: string; x: number; y: number; zoom: number }
  | { kind: 'txt'; progress: number; zoom: number | 'fit' | 'auto' }
  | { kind: 'json'; progress: number; zoom: number | 'fit' | 'auto'; formatted?: boolean }
  | { kind: 'md'; progress: number; zoom: number | 'fit' | 'auto' }
)

/** 实例与单次打开都可以进一步收紧部署上限。文件大小以 MiB 为单位。 */
export interface PreviewLimits {
  allowedFormats?: readonly PreviewFormat[]
  fileLimitsMiB?: Partial<Record<PreviewFormat, number>>
  maxPages?: number
  maxCharacters?: number
  maxSheets?: number
  maxCells?: number
  /** Office 图片累计解码像素，PDF 或独立图片的单图像素。 */
  maxImagePixels?: number
  docxMediaMiB?: number
  pptxMediaMiB?: number
  maxMarkdownNodes?: number
  maxMarkdownDepth?: number
  markdownTimeoutMs?: number
}

export interface WatermarkOptions {
  text: string
  user?: string
  time?: boolean
  opacity?: number
  angle?: number
}

export interface CacheOptions {
  /** 嵌入时需提供不含敏感信息的用户空间标识，不传入 URL。变更时关闭当前文档。 */
  namespace?: string
  enabled?: boolean
  files?: boolean
  readingPosition?: boolean
  history?: boolean
  preferences?: boolean
  annotations?: boolean
  maxSizeMB?: number
  maxAgeDays?: number
  maxCount?: number
}

export type CacheTarget =
  'all' | 'files' | 'history' | 'readingPosition' | 'preferences' | 'annotations'
export interface HistoryEntry {
  key: string
  name: string
  format: PreviewFormat
  updated: number
  position?: ReadingPosition
}
export interface CacheInfo {
  options: Required<Omit<CacheOptions, 'namespace'>>
  historyCount: number
  fileCount: number
  fileBytes: number
  files: readonly { key: string; name: string; size: number; updated: number }[]
}

export interface DisplayOptions {
  /** setOptions 按字段合并，传入 cache: undefined 恢复部署默认值。 */
  cache?: CacheOptions | undefined
  showSettings?: boolean | undefined
  showHistory?: boolean | undefined
  /** 默认 off。开启后仅在当前预览页内存中保留最近 200 条诊断，关闭时清空。 */
  logLevel?: DiagnosticLevel | undefined
  /** 屏幕及 Word 打印水印。仅通过消息传递，不写入预览地址。 */
  watermark?: WatermarkOptions | false | undefined
  /** 显示审阅面板入口。默认仅在独立页显示。 */
  showReview?: boolean | undefined
  /** Word、PDF、PPT 和 PPTX 默认连续滚动。false 使用单页翻页。 */
  continuous?: boolean | undefined
  /** 页间距和视口外预绘制距离，以 CSS 像素为单位。 */
  pageGap?: number | undefined
  preloadPx?: number | undefined
  showDemos?: boolean | undefined
  showOpen?: boolean | undefined
  allowDrop?: boolean | undefined
  showSearch?: boolean | undefined
  showPrint?: boolean | undefined
  showFullscreen?: boolean | undefined
  /** 以下选项在下次打开时生效。timeout 为读取超时，0 表示不限时。 */
  timeout?: number | undefined
  /** @deprecated 仅为兼容旧配置保留。当前预览器直接使用内置排版。 */
  engineWaitMs?: number | undefined
  layoutSliceMs?: number | undefined
  limits?: PreviewLimits | undefined
  /** 显示内置工具栏。调用 setOptions 时传 undefined 可恢复默认。 */
  toolbar?: boolean | undefined
  /** 显示缩略图或 Markdown 目录。省略时根据视口宽度决定，工作簿、TXT 和 JSON 无侧栏。 */
  sidebar?: boolean | undefined
  /** 百分比，例如 125 表示 125%。fit 表示适宽。 */
  zoom?: number | 'fit' | undefined
}

// 仅白名单内的非敏感显示和加载参数进入预览页 URL。
export const displayOptionKeys = Object.freeze([
  'logLevel',
  'showSettings',
  'showHistory',
  'toolbar',
  'sidebar',
  'zoom',
  'continuous',
  'pageGap',
  'preloadPx',
  'showDemos',
  'showOpen',
  'allowDrop',
  'showSearch',
  'showPrint',
  'showFullscreen',
  'showReview',
  'timeout',
  'engineWaitMs',
  'layoutSliceMs',
] as const)

export interface ViewerOptions extends DisplayOptions {
  /** 部署后的预览页地址，例如 /preview/index.html。 */
  baseUrl?: string | undefined
  title?: string
  /** 等待 iframe 就绪的毫秒数，默认 15000。 */
  readyTimeout?: number
}

export interface OpenOptions {
  /** 跨次打开恢复位置时传入相同的文档版本标识。请勿放入令牌或私有地址。 */
  documentId?: string
  /** 只影响本次打开。 */
  limits?: PreviewLimits
  /** 包括扩展名。无名 Blob、字节和无扩展名的下载地址需指定。 */
  fileName?: string | undefined
  /** 由预览页请求远程文档时发送的字符串请求头。 */
  headers?: Record<string, string>
  /** 远程请求的凭据策略，默认 omit。 */
  credentials?: RequestCredentials
  /** 读取超时毫秒数。省略时沿用实例设置，0 表示取消超时。 */
  timeout?: number
}

export interface PreviewError extends Error {
  code: string
}

export interface ViewerEvents {
  ready: void
  loaded: PreviewResult
  log: DiagnosticEntry
  error: PreviewError
  pageChange: { page: number; total: number }
  sheetChange: { sheet: number; name: string }
  zoomChange: { zoom: number }
}

export interface Viewer {
  readonly element: HTMLIFrameElement
  /** 可接收命令时完成。其他方法会自动等待就绪。 */
  readonly ready: Promise<void>
  /** 订阅实例事件，返回取消订阅函数。 */
  on<T extends keyof ViewerEvents>(type: T, listener: (detail: ViewerEvents[T]) => void): () => void
  /** 替换未完成的打开任务。读取失败或取消时保留上一次成功的预览。 */
  open(source: PreviewSource, options?: OpenOptions): Promise<PreviewResult>
  nextPage(): Promise<void>
  prevPage(): Promise<void>
  /** 跳到从 1 开始的页码。 */
  goToPage(page: number): Promise<void>
  /** 传入从 1 开始的可见表序号或完整表名。 */
  selectSheet(sheet: number | string): Promise<void>
  /** 在可见工作表中定位 A1 地址，合并格选中整个区域。 */
  goToCell(sheet: number | string, address: string): Promise<void>
  /** 查找并高亮第 occurrence 处，默认第一处。空字符串清除查找。 */
  search(query: string, occurrence?: number): Promise<SearchResult>
  /** 核对并高亮目标，返回可保存的原文引用。 */
  locate(target: CitationTarget): Promise<Citation>
  /** 引用正文选区、当前命中、选中单元格或当前页，不移动视图。 */
  captureCitation(): Promise<Citation | null>
  /** 校验版本、位置和原文后重新高亮。 */
  restoreCitation(citation: Citation): Promise<Citation>
  /** 一次替换全部引用，active 从 1 开始，默认第一处。任一项无效时保留原视图。 */
  highlightCitations(
    citations: readonly (CitationTarget | Citation)[],
    active?: number,
  ): Promise<readonly Citation[]>
  clearCitations(): Promise<void>
  getPosition(): Promise<ReadingPosition>
  restorePosition(position: ReadingPosition): Promise<void>
  /** 按记录顺序返回当前实例的诊断快照。 */
  getDiagnostics(): Promise<readonly DiagnosticEntry[]>
  clearDiagnostics(): Promise<void>
  /** 最近一次打开的排障编号，部署未启用时为 null。 */
  getDiagnosticId(): Promise<string | null>
  /** 当前空间的有效配置和原件元数据，不返回原件内容。 */
  getCacheInfo(): Promise<CacheInfo>
  /** 默认清除当前空间的全部缓存，保留已经打开的文档。 */
  clearCache(target?: CacheTarget): Promise<void>
  getHistory(): Promise<readonly HistoryEntry[]>
  /** 删除指定或全部历史和进度，保留缓存原件。 */
  clearHistory(key?: string): Promise<void>
  /** 用 getCacheInfo().files 中的 key 重开原件，仍受当前文档限制。 */
  openCachedFile(key: string): Promise<PreviewResult>
  /** 按百分比缩放，或传入 fit 适应可用宽度。 */
  zoom(value: number | 'fit'): Promise<void>
  setOptions(options: DisplayOptions): Promise<void>
  cancel(): Promise<void>
  /** 移除 iframe 并中止所有未完成的请求。可重复调用。 */
  destroy(): void
}

type Listener<K extends keyof ViewerEvents> = (value: ViewerEvents[K]) => void

type Listeners = { [K in keyof ViewerEvents]: Set<Listener<K>> }

type Pending = {
  type: Command['type']
  resolve: (value: CommandResult) => void
  reject: (error: PreviewError) => void
}

const protocol = 1

// 调用方可能在 ready 之前复用配置对象。发往 iframe 的用户空间必须固定在调用时。
function snapshotOptions(options: DisplayOptions): DisplayOptions {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return options
  }
  const snapshot = { ...options }
  if (snapshot.cache && typeof snapshot.cache === 'object' && !Array.isArray(snapshot.cache)) {
    snapshot.cache = { ...snapshot.cache }
  }
  return snapshot
}

function asError({
  name = 'Error',
  code,
  message,
}: Omit<Issue, 'name'> & { name?: string }): PreviewError {
  return Object.assign(new Error(message), { name, code })
}

/** 每个实例拥有独立的文档、通信队列和资源生命周期。模块导入时不访问 DOM。 */
export function createViewer(target: string | HTMLElement, options: ViewerOptions = {}): Viewer {
  if (typeof document === 'undefined') {
    throw Error('createViewer 只能在浏览器中调用')
  }
  const container = typeof target === 'string' ? document.querySelector(target) : target
  if (!container) {
    throw Error('找不到预览容器')
  }
  const base = options.baseUrl
    ? new URL(options.baseUrl, document.baseURI)
    : new URL('../web/index.html', import.meta.url)
  if (!['http:', 'https:'].includes(base.protocol)) {
    throw Error('请指定以 HTTP 或 HTTPS 部署的预览页')
  }
  base.searchParams.set('blank', 'true')
  base.searchParams.set('parentOrigin', location.origin)
  for (const key of displayOptionKeys) {
    if (options[key] !== undefined) {
      base.searchParams.set(key, String(options[key]))
    }
  }
  if (options.limits !== undefined) {
    base.searchParams.set('limits', JSON.stringify(options.limits))
  }
  const frame = document.createElement('iframe')
  const initial = snapshotOptions({
    ...(options.watermark !== undefined && { watermark: options.watermark }),
    ...(options.cache !== undefined && { cache: options.cache }),
  })
  frame.title = options.title || '文档预览'
  frame.className = 'odp-frame'
  frame.allowFullscreen = true
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0'
  frame.src = base.href

  let sequence = 0
  let destroyed = false
  let initialized = false
  const pending = new Map<number, Pending>()
  const listeners: Listeners = {
    ready: new Set(),
    loaded: new Set(),
    log: new Set(),
    error: new Set(),
    pageChange: new Set(),
    sheetChange: new Set(),
    zoomChange: new Set(),
  }
  let resolveReady!: () => void
  let rejectReady!: (error: PreviewError) => void
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  // 仅订阅事件的宿主也能安全地在 ready 之前卸载组件。
  ready.catch(() => {})
  const timer = setTimeout(() => {
    const error = asError({
      name: 'TimeoutError',
      code: 'READY_TIMEOUT',
      message: '预览器初始化超时',
    })
    rejectReady(error)
    try {
      emit('error', error)
    } finally {
      destroy()
    }
  }, options.readyTimeout ?? 15000)

  function emit<K extends keyof ViewerEvents>(type: K, detail: ViewerEvents[K]) {
    for (const listener of listeners[type]) {
      listener(detail)
    }
  }

  function receive(event: MessageEvent<{ protocol: 1 } & (Notice | Reply)>) {
    if (destroyed || event.source !== frame.contentWindow || event.origin !== base.origin) {
      return
    }
    const message = event.data
    if (message?.protocol !== protocol || typeof message.type !== 'string') {
      return
    }
    const { type } = message
    if (type === 'ready' && !initialized) {
      initialized = true
      const complete = () => {
        if (!destroyed) {
          clearTimeout(timer)
          resolveReady()
          emit('ready', undefined)
        }
      }
      // 等缓存空间和水印均被预览页确认后才放行排队的打开请求。
      if (initial.watermark === undefined && initial.cache === undefined) {
        complete()
      } else {
        send({ type: 'configure', options: initial }).then(complete, (error: PreviewError) => {
          if (!destroyed) {
            rejectReady(error)
            try {
              emit('error', error)
            } finally {
              destroy()
            }
          }
        })
      }
    } else if (type === 'error') {
      emit(type, asError(message.detail))
    } else if ('requestId' in message) {
      const { requestId } = message
      const request = pending.get(requestId)
      if (request && type === request.type + ':result') {
        pending.delete(requestId)
        if (message.error) {
          request.reject(asError(message.error))
        } else {
          request.resolve(message.result)
        }
      }
    } else if (type !== 'ready' && Object.hasOwn(listeners, type)) {
      emit(message.type, message.detail)
    }
  }

  const aborted = () => asError({ name: 'AbortError', code: 'ABORTED', message: '预览器已销毁' })
  function command(payload: Extract<Command, { type: 'open' }>): Promise<PreviewResult>
  function command(payload: Extract<Command, { type: 'openCachedFile' }>): Promise<PreviewResult>
  function command(
    payload: Extract<Command, { type: 'getHistory' }>,
  ): Promise<readonly HistoryEntry[]>
  function command(payload: Extract<Command, { type: 'getCacheInfo' }>): Promise<CacheInfo>
  function command(payload: Extract<Command, { type: 'getDiagnosticId' }>): Promise<string | null>
  function command(payload: Extract<Command, { type: 'search' }>): Promise<SearchResult>
  function command(
    payload: Extract<Command, { type: 'locate' | 'restoreCitation' }>,
  ): Promise<Citation>
  function command(payload: Extract<Command, { type: 'captureCitation' }>): Promise<Citation | null>
  function command(
    payload: Extract<Command, { type: 'highlightCitations' }>,
  ): Promise<readonly Citation[]>
  function command(payload: Extract<Command, { type: 'getPosition' }>): Promise<ReadingPosition>
  function command(
    payload: Extract<Command, { type: 'getDiagnostics' }>,
  ): Promise<readonly DiagnosticEntry[]>
  function command(
    payload: Exclude<
      Command,
      {
        type:
          | 'open'
          | 'search'
          | 'locate'
          | 'captureCitation'
          | 'restoreCitation'
          | 'highlightCitations'
          | 'getPosition'
          | 'getDiagnostics'
          | 'openCachedFile'
          | 'getHistory'
          | 'getCacheInfo'
          | 'getDiagnosticId'
      }
    >,
  ): Promise<void>
  async function command(payload: Command): Promise<CommandResult> {
    // 打开和取消共用就绪屏障，保证同一轮调用按顺序发送。
    await ready
    return send(payload)
  }
  async function send(payload: Command): Promise<CommandResult> {
    const { type } = payload
    const child = frame.contentWindow
    if (destroyed || !child) {
      throw aborted()
    }
    const requestId = ++sequence
    return new Promise((resolve, reject) => {
      try {
        child.postMessage({ protocol, requestId, ...payload }, base.origin)
      } catch {
        const error = asError({ code: 'INVALID_ARGUMENT', message: '参数无法传递到预览页' })
        reject(error)
        if (type === 'open') {
          emit('error', error)
        }
        return
      }
      pending.set(requestId, { type, resolve, reject })
    })
  }

  function destroy() {
    if (destroyed) {
      return
    }
    destroyed = true
    clearTimeout(timer)
    rejectReady(aborted())
    window.removeEventListener('message', receive)
    for (const request of pending.values()) {
      request.reject(aborted())
    }
    pending.clear()
    for (const group of Object.values(listeners)) {
      group.clear()
    }
    // 移除 iframe 同步卸载子文档，子页在 pagehide 中释放画布和位图。
    frame.remove()
  }
  window.addEventListener('message', receive)
  container.append(frame)
  return {
    element: frame,
    ready,
    on(type, listener) {
      const group = listeners[type]
      group.add(listener)
      return () => group.delete(listener)
    },
    async open(source, options = {}) {
      if (source instanceof URL) {
        source = source.href
      } else if (typeof source === 'string' && source.trim()) {
        try {
          source = new URL(source, document.baseURI).href
        } catch {
          // 保留非法地址，由预览页统一回传 INVALID_URL。
        }
      }
      // 避免把切片以外的字节传给跨源预览页，也不转移调用方缓冲区的所有权。
      if (ArrayBuffer.isView(source)) {
        source = new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice().buffer
      }
      return command({ type: 'open', source, options })
    },
    nextPage: () => command({ type: 'nextPage' }),
    prevPage: () => command({ type: 'prevPage' }),
    goToPage: page => command({ type: 'goToPage', page }),
    selectSheet: sheet => command({ type: 'selectSheet', sheet }),
    goToCell: (sheet, address) => command({ type: 'goToCell', sheet, address }),
    search: (query, occurrence = 1) => command({ type: 'search', query, occurrence }),
    locate: target => command({ type: 'locate', target: { ...target } }),
    captureCitation: () => command({ type: 'captureCitation' }),
    restoreCitation: citation => command({ type: 'restoreCitation', citation: { ...citation } }),
    highlightCitations: (citations, active = 1) =>
      command({
        type: 'highlightCitations',
        // 复制扁平字段，兼容 Vue 响应式数组，并固定等待 ready 期间的目标。
        citations: Array.isArray(citations)
          ? citations.map((item: CitationTarget | Citation) => ({ ...item }))
          : citations,
        active,
      }),
    clearCitations: () => command({ type: 'clearCitations' }),
    getPosition: () => command({ type: 'getPosition' }),
    restorePosition: position => command({ type: 'restorePosition', position }),
    getDiagnostics: () => command({ type: 'getDiagnostics' }),
    clearDiagnostics: () => command({ type: 'clearDiagnostics' }),
    getDiagnosticId: () => command({ type: 'getDiagnosticId' }),
    getCacheInfo: () => command({ type: 'getCacheInfo' }),
    clearCache: (target = 'all') => command({ type: 'clearCache', target }),
    getHistory: () => command({ type: 'getHistory' }),
    clearHistory: key => command({ type: 'clearHistory', key }),
    openCachedFile: key => command({ type: 'openCachedFile', key }),
    zoom: value => command({ type: 'zoom', value }),
    setOptions: options => command({ type: 'configure', options: snapshotOptions(options) }),
    cancel: () => command({ type: 'cancel' }),
    destroy,
  }
}

export default createViewer
