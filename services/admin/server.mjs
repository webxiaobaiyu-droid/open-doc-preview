import { once } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createReceiver } from '../../scripts/diagnostic-receiver.mjs'
import { createAuth } from './auth.mjs'
import { finish, handleApi } from './routes.mjs'
import { createStore } from './store.mjs'

const assets = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'text/css; charset=utf-8'],
  ['/main.js', 'text/javascript; charset=utf-8'],
  ['/mark.svg', 'image/svg+xml'],
])

function loadAssets() {
  const files = new Map()
  try {
    for (const [path, type] of assets) {
      const data = readFileSync(new URL('../../apps/admin/dist' + path, import.meta.url))
      files.set(path, { type, data })
    }
  } catch (cause) {
    if (cause.code === 'ENOENT') {
      throw new Error('缺少管理端静态文件，请先运行 pnpm run build:admin', { cause })
    }
    throw cause
  }
  files.set('/', files.get('/index.html'))
  return files
}

function createConsole({ files, secureCookie, ...context }) {
  const server = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 5000,
      requestTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'no-store')
      response.setHeader('Referrer-Policy', 'same-origin')
      response.setHeader('X-Content-Type-Options', 'nosniff')
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      try {
        const file = files.get(request.url)
        if (file && (request.method === 'GET' || request.method === 'HEAD')) {
          response.writeHead(200, { 'Content-Type': file.type })
          return response.end(file.data)
        }
        if (!request.url.startsWith('/api/')) {
          return finish(response, 404)
        }
        const origin = request.headers.origin
        const site = request.headers['sec-fetch-site']
        if (
          (origin !== undefined &&
            origin !== (secureCookie ? 'https://' : 'http://') + request.headers.host) ||
          (site !== undefined && site !== 'same-origin' && site !== 'none')
        ) {
          return finish(response, 403)
        }
        await handleApi(request, response, context)
      } catch (error) {
        if (!response.destroyed && !response.headersSent) {
          finish(response, error instanceof RangeError ? 400 : 503)
        }
      }
    },
  )
  server.maxConnections = 64
  return server
}

// 两个监听器独立路由。预览站点的反代只能访问仅接收上报的监听器。
export function createAdminService({
  password,
  viewerPassword,
  database,
  retentionDays = 30,
  secureCookie = false,
  now = Date.now,
}) {
  // 先校验启动选项，再打开数据库。只有开始处理请求后才会写审计。
  const auth = createAuth({
    password,
    viewerPassword,
    secureCookie,
    now,
    record: (role, action) => store.audit.record(role, action),
  })
  const files = loadAssets()
  mkdirSync(dirname(database), { recursive: true, mode: 0o700 })
  const store = createStore({ database, retentionDays, now })
  const receiver = createReceiver({ write: line => store.write(line) })
  const startedAt = new Date(now()).toISOString()
  const admin = createConsole({
    files,
    auth,
    store,
    secureCookie,
    status: () => ({
      listening: receiver.listening,
      retentionDays,
      startedAt,
      temporary: database === ':memory:',
    }),
  })
  async function close() {
    await Promise.all(
      [admin, receiver].map(
        server =>
          new Promise(resolve => {
            server.close(() => resolve())
            server.closeAllConnections()
          }),
      ),
    )
    store.close()
  }
  return { admin, receiver, close }
}

function integer(value, key, min, max) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(key + ' 必须是 ' + min + ' 至 ' + max + ' 的整数')
  }
  return Number(value)
}

export function readOptions(env) {
  const { ODP_ADMIN_PASSWORD: password, ODP_ADMIN_PASSWORD_FILE: file } = env
  if (password !== undefined && file !== undefined) {
    throw new Error('ODP_ADMIN_PASSWORD 与 ODP_ADMIN_PASSWORD_FILE 只能设置一个')
  }
  const secure = env.ODP_ADMIN_SECURE_COOKIE ?? 'false'
  if (!['true', 'false'].includes(secure)) {
    throw new Error('ODP_ADMIN_SECURE_COOKIE 必须是 true 或 false')
  }
  return {
    password: file ? readFileSync(file, 'utf8').replace(/\r?\n$/, '') : password,
    viewerPassword: env.ODP_VIEWER_PASSWORD || undefined,
    secureCookie: secure === 'true',
    database: env.ODP_ADMIN_DB ?? 'target/admin/diagnostics.sqlite',
    retentionDays: integer(
      env.ODP_ADMIN_RETENTION_DAYS ?? '30',
      'ODP_ADMIN_RETENTION_DAYS',
      1,
      365,
    ),
    adminHost: env.ODP_ADMIN_BIND ?? '127.0.0.1',
    adminPort: integer(env.ODP_ADMIN_PORT ?? '8091', 'ODP_ADMIN_PORT', 0, 65535),
    receiverHost: env.ODP_LOG_BIND ?? '127.0.0.1',
    receiverPort: integer(env.ODP_LOG_PORT ?? '8090', 'ODP_LOG_PORT', 0, 65535),
  }
}

async function main() {
  process.umask(0o077)
  const options = readOptions(process.env)
  const service = createAdminService(options)
  async function listen(server, port, host) {
    server.listen(port, host)
    await once(server, 'listening')
  }
  try {
    await listen(service.receiver, options.receiverPort, options.receiverHost)
    await listen(service.admin, options.adminPort, options.adminHost)
  } catch (error) {
    await service.close()
    throw error
  }
  console.log('诊断接收端已启动', options.receiverHost, service.receiver.address().port)
  console.log('管理控制台已启动', options.adminHost, service.admin.address().port)
  const stop = () => {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    void service.close()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('管理服务启动失败，' + error.message)
    process.exitCode = 1
  })
}
