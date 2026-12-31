import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const run = promisify(execFile)
const project = 'odp-admin-check-' + randomUUID()
const password = randomBytes(24).toString('hex')
const configPath = './examples/diagnostics.config.json'
const config = JSON.parse(await readFile(configPath, 'utf8'))
const env = {
  ...process.env,
  ODP_BIND: '127.0.0.1',
  ODP_PORT: '0',
  ODP_CONFIG: configPath,
  ODP_ADMIN_PORT: '0',
  ODP_ADMIN_PASSWORD: password,
  ODP_ADMIN_SECURE_COOKIE: 'false',
  ODP_ADMIN_RETENTION_DAYS: '',
}
const files = ['compose', '-p', project, '-f', 'compose.yaml', '-f', 'compose.admin.yaml']
const docker = async (...args) =>
  (await run('docker', args, { env, maxBuffer: 8 * 1024 * 1024 })).stdout.trim()
const compose = (...args) => docker(...files, ...args)

async function endpoint(service, port) {
  const address = await compose('port', service, port)
  assert.match(address, /^127\.0\.0\.1:[1-9]\d*$/)
  return 'http://' + address
}

async function inspect(id, field) {
  return JSON.parse(await docker('inspect', '--format', '{{json .' + field + '}}', id))
}

async function request(base, path, { cookie, body, status = 200 } = {}) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(cookie && { Cookie: cookie }),
      ...(body && { 'Content-Type': 'application/json', Origin: base }),
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  const text = await response.text()
  const allowed = Array.isArray(status) ? status : [status]
  assert.ok(
    allowed.includes(response.status),
    path + ' 返回 ' + response.status + '，预期 ' + allowed.join(' 或 '),
  )
  assert.ok(!text.includes(password), path)
  return { headers: response.headers, text }
}

const failure = {
  id: 1,
  traceId: randomBytes(12).toString('hex'),
  stage: 'error',
  level: 'error',
  format: 'pdf',
  phase: 'parse',
  code: 'INVALID_DOCUMENT',
  elapsedMs: 9,
  durationMs: 8,
}
const warning = {
  id: 2,
  traceId: randomBytes(12).toString('hex'),
  stage: 'warnings',
  level: 'warn',
  format: 'docx',
  warningCount: 3,
  elapsedMs: 7,
  durationMs: 5,
}
const logs = '/api/logs?traceId=' + failure.traceId
const summary = '/api/summary?days=7'
const receiver = '/_odp/diagnostics'

async function checkPreview(preview) {
  for (const path of ['/', '/app.js', '/sample.docx']) {
    assert.ok((await request(preview, path)).text.length, path)
  }
  assert.deepEqual(JSON.parse((await request(preview, '/config.json')).text), config)
}

async function checkIsolation(preview, admin) {
  const page = await request(admin, '/')
  assert.match(page.headers.get('content-type'), /^text\/html/)
  assert.ok(page.text.length)
  for (const path of ['/api/session', logs, summary]) {
    await request(admin, path, { status: 401 })
    await request(preview, path, { status: 404 })
  }
  for (const path of ['/api/login', '/api/logout']) {
    await request(preview, path, { body: {}, status: 403 })
  }
}

async function checkReports(admin) {
  const login = await request(admin, '/api/login', { body: { password }, status: 204 })
  const setCookie = login.headers.get('set-cookie')
  assert.ok(/;\s*HttpOnly(?:;|$)/i.test(setCookie), '登录须设置 HttpOnly Cookie')
  const cookie = setCookie.split(';')[0]
  await request(admin, '/api/session', { cookie })
  const result = JSON.parse((await request(admin, logs, { cookie })).text)
  assert.equal(result.total, 1)
  assert.equal(result.page, 1)
  assert.ok(result.pageSize > 0)
  assert.equal(result.items.length, 1)
  const { receivedAt, ...record } = result.items[0]
  assert.equal(new Date(receivedAt).toISOString(), receivedAt)
  assert.deepEqual(record, failure)

  const stats = JSON.parse((await request(admin, summary, { cookie })).text)
  assert.equal(stats.errors, 1)
  assert.equal(stats.warnings, 1)
  assert.equal(stats.service.listening, true)
  assert.equal(stats.service.retentionDays, 30)
  assert.equal(stats.trend.length, 7)
  assert.deepEqual(stats.recent, result.items)
  assert.deepEqual(stats.formats, [{ name: failure.format, count: 1 }])
  assert.deepEqual(stats.codes, [{ name: failure.code, count: 1 }])
  assert.deepEqual(stats.phases, [{ name: failure.phase, count: 1 }])
  await request(admin, '/api/logout', { cookie, body: {}, status: 204 })
  await request(admin, '/api/session', { cookie, status: 401 })
  return receivedAt
}

assert.equal(config.diagnosticReport.enabled, true)
await compose('config', '--quiet')
await assert.rejects(
  run('docker', [...files, 'config', '--quiet'], { env: { ...env, ODP_ADMIN_PASSWORD: '' } }),
  error => error.stderr.includes('ODP_ADMIN_PASSWORD'),
)
console.log('临时 Compose 项目', project)
try {
  await compose('up', '--build', '--wait', '--wait-timeout', '90')
  const preview = await endpoint('preview', '8080')
  const admin = await endpoint('diagnostics', '8091')
  const previewId = await compose('ps', '-q', 'preview')
  const started = await inspect(previewId, 'State.StartedAt')
  const adminId = await compose('ps', '-q', 'diagnostics')
  assert.equal(await inspect(adminId, 'Config.User'), 'node')
  assert.equal(await inspect(adminId, 'HostConfig.ReadonlyRootfs'), true)
  assert.deepEqual(Object.keys(await inspect(adminId, 'HostConfig.PortBindings')), ['8091/tcp'])
  const mounts = await inspect(adminId, 'Mounts')
  // 部分 Docker 版本也会在 Mounts 中列出 SQLite 临时排序所用的 /tmp。
  const writable = mounts.filter(
    mount => mount.RW && !(mount.Type === 'tmpfs' && mount.Destination === '/tmp'),
  )
  assert.equal(writable.length, 1)
  assert.equal(writable[0].Type, 'volume')
  assert.ok(writable[0].Name.startsWith(project + '_'))
  await checkIsolation(preview, admin)
  for (const body of [failure, warning]) {
    await request(preview, receiver, { body, status: 204 })
  }
  const receivedAt = await checkReports(admin)
  console.log('[通过] 管理端隔离、登录、诊断接收、按编号查询、统计和退出')

  await compose('stop', '--timeout', '2', 'diagnostics')
  await request(preview, receiver, { body: failure, status: [502, 504] })
  await checkPreview(preview)
  // 重建后 Docker 可能重新分配宿主端口。重新登录并查询原记录，期间不再上报。
  await compose(
    'up',
    '--no-deps',
    '--force-recreate',
    '--wait',
    '--wait-timeout',
    '90',
    'diagnostics',
  )
  assert.notEqual(await compose('ps', '-q', 'diagnostics'), adminId)
  assert.equal(await checkReports(await endpoint('diagnostics', '8091')), receivedAt)
  assert.equal(await inspect(previewId, 'State.StartedAt'), started)
  console.log('[通过] 诊断中断时静态预览正常，重建管理端后日志仍可查询')
} finally {
  await compose('down', '--timeout', '2', '--volumes', '--rmi', 'local')
}
