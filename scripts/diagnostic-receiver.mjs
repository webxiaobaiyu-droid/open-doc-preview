import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const maxBytes = 1024
const formats = new Set([
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'pdf',
  'csv',
  'txt',
  'json',
  'md',
  'png',
  'jpg',
  'gif',
  'webp',
  'bmp',
])
const phases = new Set(['read', 'parse', 'layout', 'decode', 'paint'])
const codes = new Set([
  'INVALID_DOCUMENT',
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
const common = ['id', 'traceId', 'stage', 'level', 'format', 'elapsedMs', 'durationMs']
const errorFields = new Set([...common, 'phase', 'code'])
const warningFields = new Set([...common, 'warningCount'])
const integer = (value, lower, upper) =>
  Number.isSafeInteger(value) && value >= lower && value <= upper
export const validTraceId = value => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value)
export const validFormat = value => formats.has(value)
export const validPhase = value => phases.has(value)
export const validCode = value => codes.has(value)

// 只接受文档打开错误和汇总警告。失败日志中也不回显请求正文或 HTTP 元数据。
export function validReport(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return false
  }
  const { id, traceId, stage, level, format, elapsedMs, durationMs } = entry
  if (
    !integer(id, 1, 2147483647) ||
    !validTraceId(traceId) ||
    (format !== undefined && !validFormat(format)) ||
    !integer(elapsedMs, 0, 86400000) ||
    !integer(durationMs, 0, elapsedMs)
  ) {
    return false
  }
  if (level === 'error' && stage === 'error') {
    return (
      Object.keys(entry).every(k => errorFields.has(k)) &&
      validPhase(entry.phase) &&
      validCode(entry.code)
    )
  }
  return (
    level === 'warn' &&
    stage === 'warnings' &&
    Object.keys(entry).every(k => warningFields.has(k)) &&
    validFormat(format) &&
    integer(entry.warningCount, 1, 1000000)
  )
}

// 白名单只允许扁平对象，字段值里也不会出现引号。额外的键说明存在重复字段，
// 不能让 JSON.parse 的后值覆盖前值，也不能把任意文本混入输出。
export function parseReport(text, stored = false) {
  if (Buffer.byteLength(text) > maxBytes) {
    return
  }
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== text.match(/"\s*:/g)?.length
  ) {
    return
  }
  if (!stored) {
    return validReport(value) ? value : undefined
  }
  const { receivedAt, ...entry } = value
  if (
    typeof receivedAt === 'string' &&
    Number.isFinite(Date.parse(receivedAt)) &&
    new Date(receivedAt).toISOString() === receivedAt &&
    validReport(entry)
  ) {
    return value
  }
}

function writeStdout(line) {
  if (!process.stdout.writable || process.stdout.writableNeedDrain) {
    return false
  }
  // write 返回 false 时本条已经被缓冲。恢复可写前直接丢弃后续请求。
  process.stdout.write(line)
  return true
}

// 每进程总量上限。反代另按客户端地址限流，接收器不需要保存 IP。
export function createReceiver({ write = writeStdout, maxPerMinute = 600 } = {}) {
  let tokens = maxPerMinute
  let previous = performance.now()
  const server = createServer(
    {
      maxHeaderSize: 8192,
      requestTimeout: 5000,
      headersTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    (req, res) => {
      function finish(status) {
        res.writeHead(status, {
          'Cache-Control': 'no-store',
          ...(status >= 400 && { Connection: 'close' }),
        })
        res.end()
      }
      if (req.url !== '/_odp/diagnostics') {
        return finish(404)
      }
      if (req.method !== 'POST') {
        return finish(405)
      }
      const now = performance.now()
      tokens = Math.min(maxPerMinute, tokens + ((now - previous) * maxPerMinute) / 60000)
      previous = now
      if (tokens < 1) {
        return finish(429)
      }
      tokens--
      if (
        req.headersDistinct['content-type']?.length !== 1 ||
        !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']) ||
        req.headers['content-encoding'] !== undefined
      ) {
        return finish(415)
      }
      if (Number(req.headers['content-length']) > maxBytes) {
        return finish(413)
      }
      let size = 0
      const chunks = []
      req.on('error', () => res.destroy())
      req.on('data', chunk => {
        size += chunk.length
        if (size > maxBytes) {
          if (!res.writableEnded) {
            finish(413)
          }
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (res.writableEnded) {
          return
        }
        let value
        try {
          value = parseReport(
            new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
          )
        } catch {
          return finish(400)
        }
        if (!value) {
          return finish(400)
        }
        try {
          const accepted = write(
            JSON.stringify({ receivedAt: new Date().toISOString(), ...value }) + '\n',
          )
          finish(accepted === false ? 503 : 204)
        } catch {
          finish(503)
        }
      })
    },
  )
  server.maxConnections = 64
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.ODP_LOG_PORT ?? 8090)
  const host = process.env.ODP_LOG_BIND ?? '127.0.0.1'
  // 管道关闭后 writable 为 false，后续请求返回 503，避免未监听的 EPIPE 终止本进程。
  process.stdout.on('error', () => {})
  const receiver = createReceiver()
  receiver.listen(port, host, () =>
    console.error('ODP 诊断接收服务已启动', host, receiver.address().port),
  )
}
