import type { Mark } from '@open-doc-preview/core/model'
import type { DiagnosticEntry, DiagnosticLevel, PreviewFormat } from '@open-doc-preview/sdk'
import { beginReport, report } from './report.js'

export type { DiagnosticEntry, DiagnosticLevel }

const priority = { off: 0, error: 1, warn: 2, info: 3, debug: 4 } as const
const levels: Record<DiagnosticEntry['stage'], DiagnosticEntry['level']> = {
  start: 'debug',
  read: 'info',
  unzip: 'debug',
  parse: 'info',
  preview: 'debug',
  layout: 'debug',
  decode: 'debug',
  paint: 'info',
  warnings: 'warn',
  cancel: 'warn',
  error: 'error',
}
const errorCodes = new Set([
  'INVALID_ARGUMENT',
  'INVALID_URL',
  'UNSUPPORTED_FORMAT',
  'FILE_TOO_LARGE',
  'EMPTY_RESPONSE',
  'AUTH_FAILED',
  'HTTP_ERROR',
  'NETWORK_ERROR',
  'TIMEOUT',
  'PASSWORD_REQUIRED',
  'DOM_PARSER_REQUIRED',
])

// 每个预览页独享模块实例。清空后，旧任务即使仍在解析也不能再写回日志。
const entries: DiagnosticEntry[] = []
const limit = 200
let threshold: DiagnosticLevel = 'off'
let generation = 0
let sequence = 0

export function isDiagnosticLevel(value: unknown): value is DiagnosticLevel {
  return typeof value === 'string' && Object.hasOwn(priority, value)
}

export function setDiagnosticLevel(level: DiagnosticLevel): void {
  threshold = isDiagnosticLevel(level) ? level : 'off'
  if (threshold === 'off') {
    clearDiagnostics()
  }
}

export function getDiagnostics(): readonly DiagnosticEntry[] {
  return entries.slice()
}

export function clearDiagnostics(): void {
  generation++
  entries.length = 0
}

export function startDiagnostics(notify: (entry: DiagnosticEntry) => void) {
  const traceId = beginReport()
  if (threshold === 'off' && !traceId) {
    return
  }
  const current = generation
  const id = ++sequence
  const start = performance.now()
  let previous = 0
  let lastStage = 0
  let format: PreviewFormat | undefined
  let phase: NonNullable<DiagnosticEntry['phase']> = 'read'

  function record(stage: DiagnosticEntry['stage'], code?: string, warningCount?: number) {
    const level = levels[stage]
    const capture = current === generation && priority[level] <= priority[threshold]
    if (!capture && !traceId) {
      return
    }
    const elapsedMs = Math.round(performance.now() - start)
    const durationMs = elapsedMs - lastStage
    lastStage = elapsedMs
    if (!capture && stage !== 'error' && stage !== 'warnings') {
      return
    }
    const entry: DiagnosticEntry = Object.freeze({
      id,
      ...(traceId && { traceId }),
      level,
      stage,
      elapsedMs,
      durationMs: elapsedMs - previous,
      ...(format && { format }),
      ...(code && { phase, code }),
      ...(warningCount && { warningCount }),
    })
    // 远端计时独立于本地日志级别，始终相对上一个计时节点。
    if (traceId && (stage === 'error' || stage === 'warnings')) {
      report({ ...entry, durationMs })
    }
    if (!capture) {
      return
    }
    previous = elapsedMs
    if (entries.length === limit) {
      entries.shift()
    }
    entries.push(entry)
    try {
      notify(entry)
    } catch {
      // 原生通道不可用时，诊断发送失败不应阻断预览。
    }
  }

  record('start')
  return {
    traceId,
    setFormat(value: PreviewFormat) {
      format = value
    },
    mark(stage: Parameters<Mark>[0]) {
      record(stage)
      // 首屏可能出现在解析或排版期间，不能据此推进阶段。
      if (stage === 'read') {
        phase = 'parse'
      } else if (stage === 'parse') {
        phase = 'layout'
      } else if (stage === 'layout') {
        phase = 'decode'
      } else if (stage === 'decode') {
        phase = 'paint'
      }
    },
    warnings(count: number) {
      if (count > 0) {
        record('warnings', undefined, count)
      }
    },
    cancel() {
      record('cancel', 'ABORTED')
    },
    fail(code: string) {
      record('error', errorCodes.has(code) ? code : 'INVALID_DOCUMENT')
    },
  }
}
