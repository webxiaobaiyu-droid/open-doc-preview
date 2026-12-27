import type { Command, Issue, Notice, Reply } from '../sdk/protocol.js'
import type { DisplayOptions, OpenOptions, PreviewResult } from '../sdk/index.js'
import { parentOrigins } from './hosts.js'

type Execute = (command: Command) => Promise<PreviewResult | undefined>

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

export function failure(code: string, message: string, name = 'Error') {
  return { code, message, name }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isIssue(value: unknown): value is Issue {
  return (
    record(value) &&
    typeof value.code === 'string' &&
    typeof value.message === 'string' &&
    typeof value.name === 'string'
  )
}

export function check(condition: unknown): asserts condition {
  if (!condition) {
    throw failure('INVALID_ARGUMENT', '无效的预览指令或参数')
  }
}

function validZoom(value: unknown): value is number | 'fit' {
  return value === 'fit' || (typeof value === 'number' && Number.isFinite(value) && value > 0)
}

function displayOptions(value: unknown): value is DisplayOptions {
  return (
    record(value) &&
    (value.toolbar === undefined || typeof value.toolbar === 'boolean') &&
    (value.sidebar === undefined || typeof value.sidebar === 'boolean') &&
    (value.zoom === undefined || validZoom(value.zoom))
  )
}

function openOptions(value: unknown): value is OpenOptions {
  if (!record(value)) {
    return false
  }
  const { fileName, timeout, credentials, headers } = value
  return (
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
      check(displayOptions(options))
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

function transport(params: URLSearchParams): Transport | undefined {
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

// 协议事件与回执分离，避免一次打开同时触发两次 loaded。
export function connectHost(
  params: URLSearchParams,
  execute: Execute,
  signal?: AbortSignal,
): (notice: Notice) => void {
  const host = transport(params)
  if (!host) {
    return () => {}
  }
  const send = (message: Reply | Notice) => host.send({ protocol: 1, ...message })
  const active = new Set<number>()
  const disconnect = host.listen(async message => {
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
      reply.error = isIssue(error)
        ? failure(error.code, error.message, error.name)
        : failure('INVALID_ARGUMENT', '无效的预览指令或参数')
    } finally {
      active.delete(requestId)
    }
    if (type === 'open' && reply.error?.code === 'INVALID_ARGUMENT') {
      send({ type: 'error', detail: reply.error })
    }
    send(reply)
    if (type === 'destroy') {
      disconnect()
    }
  })
  signal?.addEventListener('abort', disconnect, { once: true })
  send({ type: 'ready', detail: undefined })
  return send
}
