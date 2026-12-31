import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const lifetime = 8 * 60 * 60 * 1000
const digest = value => createHash('sha256').update(value, 'utf8').digest()
const validPassword = value =>
  typeof value === 'string' && value.trim().length >= 12 && value.length <= 256
const cookieName = 'odp_admin_session'

// 口令只在启动时读取。不落库，重启后所有会话失效。
export function createAuth({
  password,
  viewerPassword,
  secureCookie = false,
  now = Date.now,
  record,
}) {
  if (!validPassword(password)) {
    throw new Error(
      '请用 ODP_ADMIN_PASSWORD 或 ODP_ADMIN_PASSWORD_FILE 设置 12 至 256 个字符的管理口令',
    )
  }
  if (viewerPassword !== undefined && !validPassword(viewerPassword)) {
    throw new Error('只读口令必须为 12 至 256 个字符')
  }
  const expected = digest(password)
  const viewer = viewerPassword === undefined ? null : digest(viewerPassword)
  if (viewer && timingSafeEqual(expected, viewer)) {
    throw new Error('管理口令与只读口令不能相同')
  }
  const sessions = new Map()
  // 登录请求尚未带上新 Cookie，后续检查也应当看到新会话。
  const issued = new WeakMap()
  const failures = new Map()
  const attributes = '; Path=/api/; HttpOnly; SameSite=Strict' + (secureCookie ? '; Secure' : '')

  function sessionId(request) {
    const fresh = issued.get(request)
    if (fresh) {
      return fresh
    }
    const cookies = request?.headers?.cookie
    if (typeof cookies !== 'string') {
      return undefined
    }
    const prefix = cookieName + '='
    return cookies
      .split(';')
      .map(cookie => cookie.trim())
      .find(cookie => cookie.startsWith(prefix))
      ?.slice(prefix.length)
  }

  function purgeExpired(time) {
    for (const [key, session] of sessions) {
      if (session.expires <= time) {
        sessions.delete(key)
      }
    }
  }

  function login(request, response, candidate) {
    const time = now()
    const address = request.socket.remoteAddress
    // 只信任实际对端。限制一分钟内的失败次数，并为多来源请求设置总量上限。
    let total = 0
    for (const [key, failure] of failures) {
      if (failure.expires <= time) {
        failures.delete(key)
      } else {
        total += failure.count
      }
    }
    const attempts = failures.get(address) ?? { count: 0, expires: time + 60000 }
    if (attempts.count >= 8 || total >= 60) {
      response.setHeader('Retry-After', '60')
      return 429
    }
    // 每次都比较全部已配置的口令，两个角色共用失败计数。
    const input = digest(candidate)
    const isAdmin = timingSafeEqual(expected, input)
    const isViewer = viewer && timingSafeEqual(viewer, input)
    if (!isAdmin && !isViewer) {
      attempts.count++
      failures.set(address, attempts)
      // 仅记录实际校验失败，已限流的请求不再向 SQLite 追加记录。
      record?.('anonymous', 'login_failed')
      return 401
    }
    const loginRole = isAdmin ? 'admin' : 'viewer'
    const token = randomBytes(32).toString('base64url')
    // 审计写入失败时不发放新会话，也不影响已有会话。
    record?.(loginRole, 'login')
    failures.delete(address)
    sessions.delete(sessionId(request))
    purgeExpired(time)
    if (sessions.size >= 64) {
      sessions.delete(sessions.keys().next().value)
    }
    sessions.set(token, { role: loginRole, expires: time + lifetime })
    issued.set(request, token)
    response.setHeader(
      'Set-Cookie',
      cookieName + '=' + token + '; Max-Age=' + lifetime / 1000 + attributes,
    )
    return 204
  }

  function role(request) {
    const session = sessions.get(sessionId(request))
    return session && session.expires > now() ? session.role : null
  }

  function authenticated(request) {
    return role(request) !== null
  }

  function currentAdmin(request) {
    purgeExpired(now())
    const current = sessions.get(sessionId(request))
    if (current?.role !== 'admin') {
      throw new RangeError('需要有效的管理员会话')
    }
    return current
  }

  function users(request) {
    const current = currentAdmin(request)
    const counts = { admin: 0, viewer: 0 }
    for (const session of sessions.values()) {
      counts[session.role]++
    }
    return {
      expiresAt: new Date(current.expires).toISOString(),
      roles: [
        { role: 'admin', enabled: true, sessions: counts.admin },
        { role: 'viewer', enabled: viewer !== null, sessions: counts.viewer },
      ],
    }
  }

  function revoke(request, target) {
    if (target !== 'admin' && target !== 'viewer') {
      throw new RangeError('无效的角色')
    }
    const current = currentAdmin(request)
    record?.('admin', 'revoke_' + target)
    for (const [key, session] of sessions) {
      if (session.role === target && session !== current) {
        sessions.delete(key)
      }
    }
  }

  function logout(request, response) {
    const previous = role(request)
    // 即使数据库不可写，退出仍须立即使 Cookie 和内存会话失效。
    sessions.delete(sessionId(request))
    response.setHeader('Set-Cookie', cookieName + '=; Max-Age=0' + attributes)
    if (previous) {
      record?.(previous, 'logout')
    }
  }

  return { login, authenticated, logout, role, users, revoke }
}
