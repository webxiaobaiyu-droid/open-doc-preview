import { PreviewError, failure } from '@open-doc-preview/core/errors'
import type { Command, CommandResult, Notice, Reply } from '@open-doc-preview/sdk/protocol'
import type { OpenOptions, ReadingPosition } from '@open-doc-preview/sdk'
import { formats } from '@open-doc-preview/core/file-limits'
import { validDisplay, validLimits } from '../config/config.js'

type Execute = (command: Command) => Promise<CommandResult>

type Dispatch = (message: unknown) => void

interface Transport {
  send: (value: { protocol: 1 } & (Notice | Reply)) => void
  listen: (dispatch: Dispatch) => () => void
}

interface NativeChannel {
  postMessage: (message: string) => void
}

declare global {
  interface Window {
    OdpHost?: NativeChannel
    webkit?: { messageHandlers?: { OdpHost?: NativeChannel } }
    odpDispatch?: Dispatch
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function check(condition: unknown): asserts condition {
  if (!condition) {
    throw failure('INVALID_ARGUMENT', '无效的预览指令或参数')
  }
}

function validZoom(value: unknown): value is number | 'fit' {
  return value === 'fit' || (typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 512
}

export function validPosition(value: unknown): value is ReadingPosition {
  if (!record(value) || !validId(value.documentId) || !formats.some(f => f === value.format)) {
    return false
  }
  const { kind, zoom, page, progress, x, y, sheet, address } = value
  if (
    zoom !== 'auto' &&
    zoom !== 'fit' &&
    !(typeof zoom === 'number' && zoom >= 10 && zoom <= (kind === 'sheets' ? 300 : 200))
  ) {
    return false
  }
  if (kind === 'md' || kind === 'txt') {
    return typeof progress === 'number' && progress >= 0 && progress <= 1
  }
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    x < 0 ||
    typeof y !== 'number' ||
    !Number.isFinite(y)
  ) {
    return false
  }
  if (kind === 'sheets') {
    return (
      typeof zoom === 'number' && y >= 0 && typeof sheet === 'string' && typeof address === 'string'
    )
  }
  return kind === 'pages' && typeof page === 'number' && Number.isSafeInteger(page) && page > 0
}

function openOptions(value: unknown): value is OpenOptions {
  if (!record(value)) {
    return false
  }
  const { fileName, timeout, credentials, headers } = value
  return (
    (value.documentId === undefined || validId(value.documentId)) &&
    (value.limits === undefined || validLimits(value.limits)) &&
    (fileName === undefined || typeof fileName === 'string') &&
    (timeout === undefined ||
      (typeof timeout === 'number' &&
        Number.isFinite(timeout) &&
        timeout >= 0 &&
        timeout <= 2147483647)) &&
    (credentials === undefined ||
      credentials === 'include' ||
      credentials === 'same-origin' ||
      credentials === 'omit') &&
    (headers === undefined ||
      (record(headers) &&
        Object.getPrototypeOf(headers) === Object.prototype &&
        Object.values(headers).every(v => typeof v === 'string')))
  )
}

// 来自 iframe 和原生宿主的参数都从 unknown 开始校验。页数和工作表范围由当前文档判断。
function parseCommand(message: Record<string, unknown>): Command {
  const { type, source, options = {}, page, sheet, value } = message
  switch (type) {
    case 'open':
      check(
        typeof source === 'string' ||
          source instanceof Blob ||
          source instanceof ArrayBuffer ||
          ArrayBuffer.isView(source),
      )
      check(openOptions(options))
      return { type, source, options }
    case 'configure':
      check(validDisplay(options))
      return { type, options }
    case 'zoom':
      check(validZoom(value))
      return { type, value }
    case 'goToPage':
      check(typeof page === 'number')
      return { type, page }
    case 'selectSheet':
      check(typeof sheet === 'number' || typeof sheet === 'string')
      return { type, sheet }
    case 'goToCell':
      check(
        (typeof sheet === 'number' || typeof sheet === 'string') &&
          typeof message.address === 'string',
      )
      return { type, sheet, address: message.address }
    case 'search': {
      const { query, occurrence = 1 } = message
      check(typeof query === 'string' && query.length <= 4096 && !/[\r\n]/.test(query))
      check(typeof occurrence === 'number' && Number.isSafeInteger(occurrence) && occurrence > 0)
      return { type, query, occurrence }
    }
    case 'restorePosition':
      check(validPosition(message.position))
      return { type, position: message.position }
    case 'getPosition':
    case 'prevPage':
    case 'nextPage':
    case 'cancel':
    case 'destroy':
    case 'pickFile':
      return { type }
    default:
      throw failure('INVALID_ARGUMENT', '无效的预览指令或参数')
  }
}

function transport(params: URLSearchParams, parentOrigins: string[]): Transport | undefined {
  if (window.parent !== window) {
    // 参数仅用于选择应答目标。授权始终来自部署方配置，并在每次接收时核对发送窗口。
    const target =
      params.get('parentOrigin') ||
      (document.referrer ? new URL(document.referrer).origin : location.origin)
    if (target === 'null' || !parentOrigins.includes(target)) {
      return
    }
    return {
      send: value => window.parent.postMessage(value, target),
      listen(dispatch) {
        const receive = (event: MessageEvent<unknown>) => {
          if (event.source === window.parent && event.origin === target) {
            dispatch(event.data)
          }
        }
        window.addEventListener('message', receive)
        return () => window.removeEventListener('message', receive)
      },
    }
  }

  if (params.get('native') === 'true') {
    const channel = window.OdpHost ?? window.webkit?.messageHandlers?.OdpHost
    if (typeof channel?.postMessage === 'function') {
      return {
        send: value => channel.postMessage(JSON.stringify(value)),
        listen(dispatch) {
          window.odpDispatch = dispatch
          return () => {
            delete window.odpDispatch
          }
        },
      }
    }
  }
}

// 先创建发送端交给视图。指令分派器和打开任务都就绪后才开始监听并发送 ready。
export function createHost(params: URLSearchParams, parentOrigins: string[]) {
  const host = transport(params, parentOrigins)
  const notify = (message: Notice | Reply) => host?.send({ protocol: 1, ...message })

  function connect(execute: Execute, signal: AbortSignal) {
    if (!host || signal.aborted) {
      return
    }
    const active = new Set<number>()
    const disconnect = host.listen(message => void handle(message))
    signal.addEventListener('abort', disconnect, { once: true })
    notify({ type: 'ready', detail: undefined })

    async function handle(message: unknown) {
      if (!record(message) || message.protocol !== 1 || typeof message.type !== 'string') {
        return
      }
      const { type, requestId } = message
      if (
        typeof requestId !== 'number' ||
        !Number.isSafeInteger(requestId) ||
        requestId <= 0 ||
        active.has(requestId)
      ) {
        return
      }
      const reply: Reply = { type: `${type}:result`, requestId }
      active.add(requestId)
      try {
        reply.result = await execute(parseCommand(message))
      } catch (error) {
        reply.error =
          error instanceof PreviewError
            ? error.toIssue()
            : failure('INVALID_ARGUMENT', '无效的预览指令或参数').toIssue()
      } finally {
        active.delete(requestId)
      }
      if (type === 'open' && reply.error?.code === 'INVALID_ARGUMENT') {
        notify({ type: 'error', detail: reply.error })
      }
      notify(reply)
      if (type === 'destroy') {
        disconnect()
      }
    }
  }
  return { notify, connect, standalone: !host && window.parent === window }
}
