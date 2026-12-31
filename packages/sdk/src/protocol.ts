import type {
  Citation,
  CitationTarget,
  CacheTarget,
  CacheInfo,
  HistoryEntry,
  DiagnosticEntry,
  DisplayOptions,
  OpenOptions,
  PreviewResult,
  PreviewSource,
  ReadingPosition,
  SearchResult,
  ViewerEvents,
} from './index.js'

// URL 实例在 SDK 内先转成绝对地址，不能直接通过结构化克隆传递。
export type WireSource = Exclude<PreviewSource, URL>

export type Command =
  | { type: 'open'; source: WireSource; options?: OpenOptions }
  | { type: 'goToPage'; page: number }
  | { type: 'selectSheet'; sheet: number | string }
  | { type: 'goToCell'; sheet: number | string; address: string }
  | { type: 'search'; query: string; occurrence?: number }
  | { type: 'locate'; target: CitationTarget }
  | { type: 'captureCitation' }
  | { type: 'restoreCitation'; citation: Citation }
  | {
      type: 'highlightCitations'
      citations: readonly (CitationTarget | Citation)[]
      active?: number
    }
  | { type: 'clearCitations' }
  | { type: 'getPosition' }
  | { type: 'getDiagnostics' }
  | { type: 'getDiagnosticId' }
  | { type: 'getCacheInfo' }
  | { type: 'getHistory' }
  | { type: 'openCachedFile'; key: string }
  | { type: 'clearHistory'; key?: string | undefined }
  | { type: 'clearCache'; target: CacheTarget }
  | { type: 'clearDiagnostics' }
  | { type: 'restorePosition'; position: ReadingPosition }
  | { type: 'zoom'; value: number | 'fit' }
  | { type: 'configure'; options: DisplayOptions }
  | { type: 'prevPage' | 'nextPage' | 'cancel' | 'destroy' | 'pickFile' }

export type Issue = { name: string; code: string; message: string }

export type WireEvents = Omit<ViewerEvents, 'error'> & { error: Issue }

export type Notice = {
  [K in keyof WireEvents]: { type: K; detail: WireEvents[K] }
}[keyof WireEvents]

export type CommandResult =
  | Citation
  | readonly Citation[]
  | string
  | null
  | CacheInfo
  | readonly HistoryEntry[]
  | PreviewResult
  | SearchResult
  | ReadingPosition
  | readonly DiagnosticEntry[]
  | void

export type Reply = {
  requestId: number
  type: `${string}:result`
  result?: CommandResult
  error?: Issue
}
