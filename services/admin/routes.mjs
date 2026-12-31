import metadata from '../../package.json' with { type: 'json' }

export function finish(response, status, value) {
  if (value !== undefined) {
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
  }
  response.writeHead(status)
  response.end(value === undefined ? undefined : JSON.stringify(value))
}

const posts = new Set([
  '/api/login',
  '/api/logout',
  '/api/revoke',
  '/api/export',
  '/api/config',
  '/api/config/rollback',
  '/api/alerts',
])

function settingsResult(response, value, temporary) {
  if (value === null) {
    return finish(response, 409)
  }
  if (value === undefined) {
    return finish(response, 404)
  }
  return finish(response, 200, { ...value, temporary })
}

async function handlePost(request, response, { auth, store, status }) {
  if (!posts.has(request.url)) {
    return finish(response, 404)
  }
  if (
    request.headersDistinct['content-type']?.length !== 1 ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers['content-type']) ||
    request.headers['content-encoding'] !== undefined
  ) {
    return finish(response, 415)
  }
  const chunks = []
  const limit = request.url === '/api/config' ? 65536 : 4096
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) {
      response.setHeader('Connection', 'close')
      return finish(response, 413)
    }
    chunks.push(chunk)
  }
  let payload
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    return finish(response, 400)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return finish(response, 400)
  }
  const fields = Object.keys(payload).length
  if (request.url === '/api/login') {
    if (fields !== 1 || typeof payload.password !== 'string' || payload.password.length > 256) {
      return finish(response, 400)
    }
    return finish(response, auth.login(request, response, payload.password))
  }
  if (request.url === '/api/logout') {
    if (fields) {
      return finish(response, 400)
    }
    auth.logout(request, response)
    return finish(response, 204)
  }

  // 读取请求体期间会话可能被其他管理员吊销，在执行操作前检查角色。
  const role = auth.role(request)
  if (role !== 'admin') {
    return finish(response, role ? 403 : 401)
  }
  if (request.url === '/api/alerts') {
    return settingsResult(response, store.alerts.save(payload), status().temporary)
  }
  if (request.url === '/api/config' || request.url === '/api/config/rollback') {
    return settingsResult(
      response,
      store.configs.save(payload, request.url === '/api/config/rollback'),
      status().temporary,
    )
  }
  if (request.url === '/api/revoke' && fields === 1) {
    auth.revoke(request, payload.role)
    return finish(response, 204)
  }
  if (request.url === '/api/export' && fields === 0) {
    // 只审计导出操作。日志取自浏览器已打开的页，不回传日志或筛选内容。
    store.audit.record(role, 'export')
    return finish(response, 204)
  }
  return finish(response, 400)
}

function handleGet(request, response, { auth, store, status }) {
  const role = auth.role(request)
  if (!role) {
    return finish(response, 401)
  }
  const { pathname: path, searchParams: params } = new URL(request.url, 'http://localhost')
  if (path === '/api/logs') {
    return finish(response, 200, store.logs(params))
  }
  if (path === '/api/summary') {
    return finish(response, 200, { ...store.summary(params), service: status() })
  }
  if (path === '/api/session' && !params.size) {
    return finish(response, 200, { authenticated: true, role })
  }
  if (role !== 'admin') {
    return finish(response, 403)
  }
  if (path === '/api/config') {
    return settingsResult(response, store.configs.read(params), status().temporary)
  }
  if (path === '/api/alerts') {
    if (params.size) {
      return finish(response, 400)
    }
    return settingsResult(response, store.alerts.read(), status().temporary)
  }
  if (path === '/api/audit') {
    return finish(response, 200, store.audit.list(params))
  }
  if (path === '/api/users' && !params.size) {
    return finish(response, 200, auth.users(request))
  }
  if (path === '/api/version' && !params.size) {
    const { startedAt, temporary } = status()
    return finish(response, 200, {
      version: metadata.version,
      node: process.versions.node,
      sqlite: process.versions.sqlite,
      startedAt,
      temporary,
    })
  }
  return finish(response, 404)
}

export function handleApi(request, response, context) {
  if (request.method === 'POST') {
    return handlePost(request, response, context)
  }
  if (request.method === 'GET') {
    return handleGet(request, response, context)
  }
  return finish(response, 405)
}
