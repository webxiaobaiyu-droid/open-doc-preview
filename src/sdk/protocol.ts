import type {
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
  | { type: 'getPosition' }
  | { type: 'restorePosition'; position: ReadingPosition }
  | { type: 'zoom'; value: number | 'fit' }
  | { type: 'configure'; options: DisplayOptions }
  | { type: 'prevPage' | 'nextPage' | 'cancel' | 'destroy' | 'pickFile' }

export type Issue = { name: string; code: string; message: string }

export type WireEvents = Omit<ViewerEvents, 'error'> & { error: Issue }

export type Notice = {
  [K in keyof WireEvents]: { type: K; detail: WireEvents[K] }
}[keyof WireEvents]

export type CommandResult = PreviewResult | SearchResult | ReadingPosition | void

export type Reply = {
  requestId: number
  type: `${string}:result`
  result?: CommandResult
  error?: Issue
}
