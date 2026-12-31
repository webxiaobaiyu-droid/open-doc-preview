import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import metadata from '../../package.json' with { type: 'json' }
import { createAdminService, readOptions } from '../../services/admin/server.mjs'

const password = randomUUID()
const entry = {
  id: 1,
  traceId: 'abc123456789abc123456789',
  stage: 'error',
  level: 'error',
  phase: 'parse',
  format: 'docx',
  code: 'INVALID_DOCUMENT',
  elapsedMs: 30,
  durationMs: 20,
}
const post = (value, headers = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(value),
})

test('管理服务可在仅含生产镜像文件的目录启动，无需工作区包或 node_modules', async t => {
  const root = await mkdtemp(join(tmpdir(), 'odp-admin-runtime-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const file of [
    'services/admin',
    'scripts/diagnostic-receiver.mjs',
    'apps/admin/dist',
    'package.json',
  ]) {
    await cp(new URL('../../' + file, import.meta.url), join(root, file), { recursive: true })
  }
  const { createAdminService: createIsolated } = await import(
    pathToFileURL(join(root, 'services/admin/server.mjs')).href
  )
  const service = createIsolated({ password, database: ':memory:' })
  await service.close()
})
async function start(t, options) {
  const service = createAdminService({ password, database: ':memory:', ...options })
  t.after(() => service.close())
  async function listen(server) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port
  }
  const admin = await listen(service.admin)
  const receiver = await listen(service.receiver)
  const login = (value = password, headers) =>
    fetch(admin + '/api/login', post({ password: value }, headers))
  return { admin, receiver, login }
}

async function authorize(login) {
  const response = await login()
  assert.equal(response.status, 204)
  const cookie = response.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Strict/)
  assert.match(cookie, /Path=\/api\//)
  assert.match(cookie, /Max-Age=28800/)
  assert.ok(!cookie.includes(password))
  return { Cookie: cookie.split(';')[0] }
}

test('管理服务默认回环监听，口令必填，可在启动时从文件读取', async t => {
  const options = readOptions({})
  assert.equal(options.adminHost, '127.0.0.1')
  assert.equal(options.receiverHost, '127.0.0.1')
  assert.equal(options.adminPort, 8091)
  assert.equal(options.receiverPort, 8090)
  assert.equal(options.retentionDays, 30)
  assert.equal(options.viewerPassword, undefined)
  assert.equal(readOptions({ ODP_VIEWER_PASSWORD: '' }).viewerPassword, undefined)
  const viewerPassword = randomUUID()
  assert.equal(readOptions({ ODP_VIEWER_PASSWORD: viewerPassword }).viewerPassword, viewerPassword)
  for (const invalid of [password, 'too-short']) {
    assert.throws(
      () => createAdminService({ ...options, password, viewerPassword: invalid }),
      /口令/,
    )
  }
  for (const password of [undefined, '', 'short', ' '.repeat(12), 'x'.repeat(257)]) {
    assert.throws(() => createAdminService({ ...options, password }), /口令/)
  }
  for (const env of [
    { ODP_ADMIN_PORT: 'NaN' },
    { ODP_LOG_PORT: '65536' },
    { ODP_ADMIN_RETENTION_DAYS: '0' },
    { ODP_ADMIN_RETENTION_DAYS: '366' },
    { ODP_ADMIN_SECURE_COOKIE: 'typo' },
    { ODP_ADMIN_PASSWORD: password, ODP_ADMIN_PASSWORD_FILE: 'other' },
  ]) {
    assert.throws(() => readOptions(env), /ODP_/)
  }
  const dir = await mkdtemp(join(tmpdir(), 'odp-admin-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'password')
  await writeFile(path, password + '\r\n', { mode: 0o600 })
  assert.equal(readOptions({ ODP_ADMIN_PASSWORD_FILE: path }).password, password)
})

test('管理页面与仅写接收端分离，查询、汇总和会话仅在登录后可用', async t => {
  const { admin, receiver, login } = await start(t)
  const page = await fetch(admin)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(await page.text(), /管理控制台/)
  for (const path of ['/index.html', '/style.css', '/main.js', '/mark.svg']) {
    assert.equal((await fetch(admin + path, { method: 'HEAD' })).status, 200)
  }
  assert.equal((await fetch(admin + '/views.js')).status, 404)
  for (const route of [
    '/api/session',
    '/api/logs',
    '/api/summary',
    '/api/users',
    '/api/audit',
    '/api/version',
    '/api/alerts',
    '/api/config',
    '/api/config?version=1',
  ]) {
    assert.equal((await fetch(admin + route)).status, 401)
    assert.equal((await fetch(receiver + route)).status, 404)
  }
  for (const route of [
    '/api/revoke',
    '/api/export',
    '/api/alerts',
    '/api/config',
    '/api/config/rollback',
  ]) {
    assert.equal((await fetch(admin + route, post({}))).status, 401)
    assert.equal((await fetch(receiver + route, post({}))).status, 404)
  }
  const path = '/_odp/diagnostics'
  assert.equal((await fetch(admin + path, post(entry))).status, 404)
  assert.equal((await fetch(receiver + path, post({ ...entry, url: 'private' }))).status, 400)
  assert.equal((await fetch(receiver + path, post(entry))).status, 204)
  const headers = await authorize(login)
  const get = path => fetch(admin + '/api/' + path, { headers })
  assert.deepEqual(await (await get('session')).json(), { authenticated: true, role: 'admin' })
  const logs = await get('logs?traceId=' + entry.traceId)
  assert.equal(logs.headers.get('cache-control'), 'no-store')
  const { total, items } = await logs.json()
  assert.equal(total, 1)
  const { receivedAt, ...actual } = items[0]
  assert.equal(new Date(receivedAt).toISOString(), receivedAt)
  assert.deepEqual(actual, entry)
  const summary = await (await get('summary?days=7')).json()
  assert.equal(summary.errors, 1)
  assert.equal(summary.service.listening, true)
  assert.equal(summary.service.retentionDays, 30)
  assert.ok(Date.parse(summary.service.startedAt))
  assert.deepEqual(await (await get('version')).json(), {
    version: metadata.version,
    node: process.versions.node,
    sqlite: process.versions.sqlite,
    startedAt: summary.service.startedAt,
    temporary: true,
  })
  assert.deepEqual(summary.recent, items)
  for (const route of [
    'logs?traceId=invalid',
    'logs?pageSize=101',
    'summary?days=0',
    'logs?level=error&level=warn',
  ]) {
    assert.equal((await get(route)).status, 400)
  }
  const logout = await fetch(admin + '/api/logout', post({}, headers))
  assert.equal(logout.status, 204)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await get('logs')).status, 401)
})

test('管理端使用同源 JSON，限制请求大小、格式和登录失败频率', async t => {
  let time = Date.now()
  const { admin, login } = await start(t, { now: () => time })
  assert.equal((await login(password, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await login(password, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await login('x'.repeat(5000))).status, 413)
  assert.equal((await fetch(admin + '/api/login', post({ password: 3 }))).status, 400)
  assert.equal((await fetch(admin + '/api/login', { ...post({}), body: '{' })).status, 400)
  for (let i = 0; i < 8; i++) {
    assert.equal((await login('invalid')).status, 401)
  }
  const limited = await login()
  assert.equal(limited.status, 429)
  assert.ok(limited.headers.has('retry-after'))
  time += 60000
  const headers = await authorize(login)
  const session = () => fetch(admin + '/api/session', { headers })
  const failures = await fetch(admin + '/api/audit?action=login_failed', { headers })
  assert.equal((await failures.json()).total, 8)
  time += 8 * 3600000 - 1
  assert.equal((await session()).status, 200)
  time++
  assert.equal((await session()).status, 401)
})

test('启用 HTTPS 反代选项后要求 HTTPS 来源并使用 Secure Cookie', async t => {
  const { admin, login } = await start(t, { secureCookie: true })
  assert.equal((await login(password, { Origin: admin })).status, 403)
  const response = await login(password, { Origin: admin.replace('http:', 'https:') })
  assert.equal(response.status, 204)
  assert.match(response.headers.get('set-cookie'), /; Secure/)
})

test('只读用户可看统计和日志，管理员按角色吊销会话，审计只写入操作枚举', async t => {
  const viewerPassword = randomUUID()
  const time = Date.parse('2026-01-01T08:00:00.000Z')
  const { admin, login } = await start(t, { viewerPassword, now: () => time })
  const get = (path, headers) => fetch(admin + '/api/' + path, { headers })
  const send = (path, body, headers) => fetch(admin + '/api/' + path, post(body, headers))
  assert.equal((await login('wrong-password')).status, 401)
  const current = await authorize(login)
  const other = await authorize(login)
  const viewer = await authorize(() => login(viewerPassword))
  assert.deepEqual(await (await get('session', viewer)).json(), {
    authenticated: true,
    role: 'viewer',
  })
  for (const path of ['summary?days=7', 'logs']) {
    assert.equal((await get(path, viewer)).status, 200)
  }
  for (const path of ['users', 'audit', 'version', 'alerts', 'config', 'config?version=1']) {
    assert.equal((await get(path, viewer)).status, 403)
  }
  for (const path of ['alerts', 'config', 'config/rollback']) {
    assert.equal((await send(path, {}, viewer)).status, 403)
  }
  assert.equal((await send('export', {}, viewer)).status, 403)
  assert.equal((await send('revoke', { role: 'admin' }, viewer)).status, 403)
  assert.equal((await send('export', { traceId: entry.traceId }, current)).status, 400)
  assert.equal((await send('export', {}, current)).status, 204)
  for (const body of [{}, { role: 'unknown' }, { role: 'admin', extra: true }]) {
    assert.equal((await send('revoke', body, current)).status, 400)
  }
  assert.deepEqual(await (await get('users', current)).json(), {
    expiresAt: new Date(time + 8 * 3600000).toISOString(),
    roles: [
      { role: 'admin', enabled: true, sessions: 2 },
      { role: 'viewer', enabled: true, sessions: 1 },
    ],
  })
  assert.equal((await send('revoke', { role: 'admin' }, current)).status, 204)
  assert.equal((await get('session', other)).status, 401)
  assert.equal((await get('session', viewer)).status, 200)
  assert.equal((await send('revoke', { role: 'viewer' }, current)).status, 204)
  assert.equal((await get('session', viewer)).status, 401)
  assert.equal((await get('session', current)).status, 200)
  const secondViewer = await authorize(() => login(viewerPassword))
  assert.equal((await send('logout', {}, secondViewer)).status, 204)
  assert.equal((await get('session', secondViewer)).status, 401)
  assert.equal((await get('audit?role=unknown', current)).status, 400)
  const audit = await (await get('audit', current)).json()
  assert.deepEqual(
    audit.items,
    [
      ['viewer', 'logout'],
      ['viewer', 'login'],
      ['admin', 'revoke_viewer'],
      ['admin', 'revoke_admin'],
      ['admin', 'export'],
      ['viewer', 'login'],
      ['admin', 'login'],
      ['admin', 'login'],
      ['anonymous', 'login_failed'],
    ].map(([role, action]) => ({ occurredAt: new Date(time).toISOString(), role, action })),
  )
  const query = await get('audit?role=viewer&action=login&page=2&pageSize=1', current)
  assert.deepEqual(await query.json(), { total: 2, page: 2, pageSize: 1, items: [audit.items[5]] })
})

test('管理员共享服务端规则和配置，拒绝无效输入与冲突，操作审计不写配置或编号', async t => {
  const { admin, receiver, login } = await start(t)
  const headers = await authorize(login)
  const other = await authorize(login)
  const get = path => fetch(admin + '/api/' + path, { headers: other })
  const send = (path, body, extra) =>
    fetch(admin + '/api/' + path, post(body, { ...headers, ...extra }))
  const rules = { enabled: true, revision: 0, errorThreshold: 1, warningThreshold: 2 }
  assert.equal((await (await get('alerts')).json()).rules.enabled, false)
  for (const patch of [
    { revision: -1 },
    { errorThreshold: 1.1 },
    { warningThreshold: 0 },
    { enabled: 1 },
    { email: 'private' },
    { revision: undefined },
  ]) {
    assert.equal((await send('alerts', { ...rules, ...patch })).status, 400)
  }
  assert.equal((await send('alerts', rules, { Origin: 'https://example.test' })).status, 403)
  assert.equal((await send('alerts', rules)).status, 200)
  assert.equal((await send('alerts', rules)).status, 409)
  assert.equal((await fetch(receiver + '/_odp/diagnostics', post(entry))).status, 204)
  const current = await (await get('alerts')).json()
  assert.equal(current.error.status, 'triggered')
  assert.equal(current.recent[0].count, 1)
  assert.equal(current.warn.status, 'pending')
  const config = { toolbar: true, watermark: { text: 'test' }, limits: { maxPages: 51 } }
  assert.equal((await get('config?version=1')).status, 404)
  for (const path of [
    'config?version=0',
    'config?version=1&version=2',
    'config?x=y',
    'alerts?date=2022',
  ]) {
    assert.equal((await get(path)).status, 400)
  }
  for (const body of [
    { baseVersion: 0, config: { url: 'private' } },
    { config },
    { baseVersion: '0', config },
    { baseVersion: 0, config, name: 'private' },
  ]) {
    assert.equal((await send('config', body)).status, 400)
  }
  assert.equal((await send('config', { baseVersion: 0, config: 'x'.repeat(65536) })).status, 413)
  const first = await send('config', { baseVersion: 0, config })
  assert.equal(first.status, 200)
  assert.equal((await first.json()).temporary, true)
  assert.equal((await send('config', { baseVersion: 0, config })).status, 409)
  assert.equal((await send('config', { baseVersion: 1, config: {} })).status, 200)
  const rollback = body => send('config/rollback', body)
  assert.equal((await rollback({ baseVersion: 2, version: 2 })).status, 400)
  assert.equal((await rollback({ baseVersion: 2, version: 1, config })).status, 400)
  assert.equal((await rollback({ baseVersion: 2, version: 1 })).status, 200)
  assert.equal((await rollback({ baseVersion: 2, version: 1 })).status, 409)
  const state = await (await get('config')).json()
  assert.equal(state.version, 3)
  assert.deepEqual(state.config, config)
  assert.deepEqual((await (await get('config?version=2')).json()).config, {})
  const audit = await (await get('audit')).json()
  assert.deepEqual(
    audit.items.map(row => row.action),
    ['config_rollback', 'config_save', 'config_save', 'alerts_save', 'login', 'login'],
  )
  assert.doesNotMatch(JSON.stringify(audit), /toolbar|traceId|watermark|Threshold/)
  assert.equal((await (await get('audit?action=config_save')).json()).total, 2)
})
