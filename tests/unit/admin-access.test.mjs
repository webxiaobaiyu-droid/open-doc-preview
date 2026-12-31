import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createAudit } from '../../services/admin/audit.mjs'
import { createAuth } from '../../services/admin/auth.mjs'

const password = randomUUID()
const viewerPassword = randomUUID()
const start = Date.parse('2024-02-29T12:00:00.000Z')
const hour = 3600000

function request(cookie) {
  return { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } }
}

function login(auth, candidate, previous) {
  const incoming = request(previous?.headers.cookie)
  const headers = new Headers()
  const status = auth.login(
    incoming,
    { setHeader: (key, value) => headers.set(key, value) },
    candidate,
  )
  assert.equal(status, 204)
  const next = request(headers.get('set-cookie').split(';')[0])
  assert.equal(auth.role(incoming), auth.role(next))
  return next
}

test('只读口令可选，启用时长度要求与管理口令相同，且必须相互独立', () => {
  for (const invalid of [null, 42, '', 'short', ' '.repeat(12), 'x'.repeat(257), password]) {
    assert.throws(() => createAuth({ password, viewerPassword: invalid }), /口令/)
  }
  const auth = createAuth({ password })
  assert.equal(auth.role(request()), null)
  assert.equal(auth.login(request(), {}, viewerPassword), 401)
  const current = login(auth, password)
  assert.deepEqual(auth.users(current).roles, [
    { role: 'admin', enabled: true, sessions: 1 },
    { role: 'viewer', enabled: false, sessions: 0 },
  ])
})

test('只统计有效会话，按角色吊销时保留当前管理员，拒绝无权操作和非法角色', () => {
  let time = start
  const auth = createAuth({ password, viewerPassword, now: () => time })
  const expired = login(auth, viewerPassword)
  time += hour
  const current = login(auth, password)
  const other = login(auth, password)
  const viewer = login(auth, viewerPassword)
  const secondViewer = login(auth, viewerPassword)
  time += 7 * hour
  assert.equal(auth.role(expired), null)
  assert.equal(auth.role(current), 'admin')
  assert.equal(auth.role(viewer), 'viewer')
  assert.equal(auth.authenticated(viewer), true)
  for (const invalid of [null, {}, request(), request([]), expired, viewer]) {
    assert.throws(() => auth.users(invalid), RangeError)
    assert.throws(() => auth.revoke(invalid, 'admin'), RangeError)
  }
  for (const target of [undefined, 'anonymous', 'constructor', ['viewer']]) {
    assert.throws(() => auth.revoke(current, target), RangeError)
  }
  assert.deepEqual(auth.users(current), {
    expiresAt: new Date(start + 9 * hour).toISOString(),
    roles: [
      { role: 'admin', enabled: true, sessions: 2 },
      { role: 'viewer', enabled: true, sessions: 2 },
    ],
  })
  auth.revoke(current, 'admin')
  assert.equal(auth.role(other), null)
  assert.equal(auth.role(current), 'admin')
  assert.equal(auth.role(viewer), 'viewer')
  auth.revoke(current, 'viewer')
  assert.equal(auth.role(viewer), null)
  assert.equal(auth.role(secondViewer), null)
  assert.equal(auth.role(current), 'admin')
  time += hour
  assert.equal(auth.authenticated(current), false)
})

test('两种登录共用一分钟失败限流，切换角色使原会话失效，注销清除只读会话', () => {
  let time = start
  const auth = createAuth({ password, viewerPassword, now: () => time, secureCookie: true })
  const headers = new Headers()
  const response = { setHeader: (key, value) => headers.set(key, value) }
  for (let i = 0; i < 8; i++) {
    assert.equal(auth.login(request(), response, 'invalid'), 401)
  }
  assert.equal(auth.login(request(), response, viewerPassword), 429)
  assert.equal(auth.login(request(), response, password), 429)
  assert.equal(headers.get('retry-after'), '60')
  assert.equal(headers.has('set-cookie'), false)
  time += 60000
  const admin = login(auth, password)
  const viewer = login(auth, viewerPassword, admin)
  assert.equal(auth.role(admin), null)
  assert.equal(auth.role(viewer), 'viewer')
  auth.logout(viewer, response)
  assert.match(headers.get('set-cookie'), /Max-Age=0.*HttpOnly.*SameSite=Strict.*Secure/)
  assert.equal(auth.role(viewer), null)
})

function memory(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return db
}

test('审计同步写入已有连接，仅存 UTC 时间、角色和白名单操作', t => {
  const db = memory(t)
  const audit = createAudit({ db, now: () => start })
  for (const [role, action] of [
    [null, 'login_failed'],
    ['other', 'login'],
    ['admin', 'query'],
    ['viewer', { action: 'logout' }],
    ['anonymous', 'login_failed?password=hidden'],
  ]) {
    assert.throws(() => audit.record(role, action), RangeError)
  }
  assert.deepEqual(audit.list(), { total: 0, page: 1, pageSize: 20, items: [] })
  audit.record('anonymous', 'login_failed')
  const row = {
    occurredAt: new Date(start).toISOString(),
    role: 'anonymous',
    action: 'login_failed',
  }
  assert.deepEqual({ ...db.prepare('SELECT * FROM audit').get() }, row)
  assert.deepEqual(audit.list(new URLSearchParams('action=login_failed')).items, [row])
})

test('审计按 UTC 日期、角色和操作组合筛选，同一毫秒的记录按写入逆序稳定分页', t => {
  let time = Date.parse('2024-02-29T00:00:00.000Z')
  const audit = createAudit({ db: memory(t), now: () => time })
  const list = params => audit.list(new URLSearchParams(params))
  audit.record('viewer', 'login')
  time += 24 * hour - 1
  audit.record('admin', 'login')
  audit.record('admin', 'export')
  audit.record('admin', 'revoke_admin')
  audit.record('admin', 'revoke_viewer')
  time++
  audit.record('viewer', 'logout')
  assert.equal(list('from=2024-02-29&to=2024-02-29').total, 5)
  assert.equal(list('from=2024-03-01').total, 1)
  assert.equal(list('to=2024-02-28').total, 0)
  assert.equal(list('role=viewer&action=login&from=2024-02-29&to=2024-02-29').total, 1)
  assert.equal(list('role=viewer&action=export').total, 0)
  const occurredAt = '2024-02-29T23:59:59.999Z'
  assert.deepEqual(list('role=admin&page=2&pageSize=2'), {
    total: 4,
    page: 2,
    pageSize: 2,
    items: [
      { occurredAt, role: 'admin', action: 'export' },
      { occurredAt, role: 'admin', action: 'login' },
    ],
  })
  assert.deepEqual(list('page=2&pageSize=100').items, [])
})

test('审计拒绝重复、未知或越界参数，以及无效日期和保留期', t => {
  const db = memory(t)
  for (const retentionDays of [0, -1, 0.5, Infinity]) {
    assert.throws(() => createAudit({ db, retentionDays }), RangeError)
  }
  const audit = createAudit({ db })
  assert.throws(() => audit.list({}), RangeError)
  for (const query of [
    'role=',
    'role=other',
    'role=viewer&role=admin',
    'action=other',
    'action=login&action=login',
    'from=2023-02-29',
    'to=2024-2-01',
    'from=2024-03-01&to=2024-02-29',
    'page=1&page=2',
    'page=0',
    'page=01',
    'page=2147483648',
    'page=1.1',
    'pageSize=0',
    'pageSize=101',
    'constructor=1',
    '__proto__=1',
    'traceId=abcdef',
  ]) {
    assert.throws(() => audit.list(new URLSearchParams(query)), RangeError, query)
  }
})

test('滚动保留期精确到毫秒，查询即时隐藏过期行，定时调用与启动时可清理', t => {
  const db = memory(t)
  let time = start
  const options = { db, now: () => time, retentionDays: 1 }
  const audit = createAudit(options)
  const count = () => db.prepare('SELECT count(*) AS total FROM audit').get().total
  audit.record('admin', 'login')
  time += 24 * hour
  audit.record('viewer', 'login')
  audit.purge()
  assert.equal(audit.list().total, 2)
  time++
  assert.equal(audit.list(new URLSearchParams('from=2024-02-29')).total, 1)
  assert.equal(count(), 2)
  audit.purge()
  assert.equal(count(), 1)
  time += 24 * hour
  createAudit(options)
  assert.equal(count(), 0)
})

test('审计不可用时中止登录和吊销，但允许原有会话立即失效', () => {
  let offline = false
  const auth = createAuth({
    password,
    viewerPassword,
    record() {
      if (offline) {
        throw new Error('写入失败')
      }
    },
  })
  const current = login(auth, password)
  const viewer = login(auth, viewerPassword)
  offline = true
  assert.throws(() => login(auth, viewerPassword, current), /写入失败/)
  assert.equal(auth.role(current), 'admin')
  assert.throws(() => auth.revoke(current, 'viewer'), /写入失败/)
  assert.equal(auth.role(viewer), 'viewer')
  const headers = new Headers()
  assert.throws(
    () => auth.logout(viewer, { setHeader: (key, value) => headers.set(key, value) }),
    /写入失败/,
  )
  assert.equal(auth.role(viewer), null)
  assert.match(headers.get('set-cookie'), /Max-Age=0/)
})
