import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import defaults from '../../apps/preview/config.json' with { type: 'json' }
import { createStore } from '../../services/admin/store.mjs'
import { validConfig } from '../../services/admin/config-schema.mjs'

const initial = Date.parse('2026-03-31T23:59:59.000Z')
const rules = { enabled: true, revision: 0, errorThreshold: 1, warningThreshold: 2 }
const config = {
  toolbar: false,
  limits: { maxPages: 3 },
  parentOrigins: ['self', 'https://example.test'],
}

function setup(t) {
  const path = mkdtempSync(join(tmpdir(), 'odp-settings-'))
  let time = initial
  const open = () =>
    createStore({ database: join(path, 'test.sqlite'), now: () => time, retentionDays: 1 })
  let store = open()
  t.after(() => {
    store.close()
    rmSync(path, { recursive: true, force: true })
  })
  return {
    store,
    database: join(path, 'test.sqlite'),
    advance(ms) {
      time += ms
    },
    restart() {
      store.close()
      store = open()
      return store
    },
    receive(level) {
      const line = {
        receivedAt: new Date(time).toISOString(),
        id: 1,
        traceId: 'a'.repeat(24),
        format: 'pdf',
        level,
        elapsedMs: 1,
        durationMs: 0,
        ...(level === 'warn'
          ? { stage: 'warnings', warningCount: 200 }
          : { stage: 'error', phase: 'read', code: 'TIMEOUT' }),
      }
      assert.ok(store.write(JSON.stringify(line)))
    },
  }
}

test('默认关闭，服务端在接收时计数，每日每版每级别只触发一次，重启后计数和历史仍可用', t => {
  const { store, receive, advance, restart } = setup(t)
  assert.equal(store.alerts.read().rules.enabled, false)
  receive('error')
  assert.deepEqual(store.alerts.read().recent, [])
  const enabled = store.alerts.save(rules)
  assert.deepEqual(enabled.error, { count: 1, threshold: 1, status: 'triggered' })
  assert.deepEqual(enabled.warn, { count: null, threshold: 2, status: 'pending' })
  assert.equal(enabled.recent.length, 1)
  receive('warn')
  assert.equal(store.alerts.read().warn.status, 'below')
  const { alerts, audit } = restart()
  receive('warn')
  receive('warn')
  receive('error')
  const data = alerts.read()
  assert.deepEqual(data.rules, { ...rules, revision: 1 })
  assert.deepEqual(data.warn, { count: 3, threshold: 2, status: 'triggered' })
  assert.deepEqual(
    data.recent.map(e => [e.level, e.threshold, e.count, e.revision]),
    [
      ['warn', 2, 2, 1],
      ['error', 1, 1, 1],
    ],
  )
  assert.doesNotMatch(JSON.stringify(data), /traceId|TIMEOUT|pdf/)
  assert.equal(alerts.save(rules), null)
  assert.equal(audit.list().total, 1)
  advance(1000)
  assert.equal(alerts.read().error.status, 'pending')
  receive('error')
  assert.equal(alerts.read().recent[0].date, '2026-04-01')
  const off = alerts.save({ ...rules, revision: 1, enabled: false })
  assert.equal(off.error.status, 'disabled')
  receive('warn')
  receive('warn')
  assert.equal(alerts.read().recent.length, 3)
  advance(86400000)
  assert.equal(alerts.read().recent.length, 1)
  advance(1)
  assert.deepEqual(alerts.read().recent, [])
  assert.equal(restart().alerts.read().rules.revision, 2)
})

test('配置不展开默认值，回滚追加快照，拒绝过期基准，按版本数单独保留', t => {
  const { store, restart, advance } = setup(t)
  assert.equal(store.configs.read().config, null)
  const first = store.configs.save({ baseVersion: 0, config })
  configSnapshot(first, 1, config)
  assert.equal(store.configs.save({ baseVersion: 0, config: {} }), null)
  const second = store.configs.save({ baseVersion: 1, config: defaults })
  configSnapshot(second, 2, defaults)
  const third = store.configs.save({ baseVersion: 2, version: 1 }, true)
  configSnapshot(third, 3, config)
  assert.equal(third.history[0].restoredFrom, 1)
  assert.equal(store.audit.list().total, 3)
  advance(2 * 86400000)
  const { configs, audit } = restart()
  assert.deepEqual(configs.read(), third)
  assert.equal(audit.list().total, 0)
  const detail = version => configs.read(new URLSearchParams({ version }))
  assert.deepEqual(detail(2).config, defaults)
  for (let baseVersion = 3; baseVersion <= third.capacity; baseVersion++) {
    configs.save({ baseVersion, config: {} })
  }
  const last = configs.read()
  assert.equal(last.history.length, third.capacity)
  assert.equal(detail(1), undefined)
  assert.equal(configs.save({ baseVersion: last.version, version: 1 }, true), undefined)
  assert.deepEqual(configs.read(), last)
  function configSnapshot(data, version, expected) {
    assert.deepEqual(data.config, expected)
    assert.equal(data.version, version)
    assert.deepEqual(Object.keys(data.history[0]), ['version', 'createdAt', 'restoredFrom'])
  }
})

test('审计失败时规则、触发历史、配置与回滚一起撤销', t => {
  const {
    store: { configs, alerts, audit },
    receive,
  } = setup(t)
  configs.save({ baseVersion: 0, config })
  const before = configs.save({ baseVersion: 1, config: {} })
  receive('error')
  const original = alerts.read()
  audit.record = () => {
    throw Error('审计写入失败')
  }
  assert.throws(() => alerts.save(rules), /审计/)
  assert.throws(() => configs.save({ baseVersion: 2, config }), /审计/)
  assert.throws(() => configs.save({ baseVersion: 2, version: 1 }, true), /审计/)
  assert.deepEqual(alerts.read(), original)
  assert.deepEqual(configs.read(), before)
})

test('同一数据库的两个连接交替接收时仍以完整记录数触发，配置基准跨连接有效', t => {
  const { database, store, receive } = setup(t)
  const other = createStore({ database, now: () => initial })
  t.after(() => other.close())
  store.alerts.save({ ...rules, warningThreshold: 4 })
  const warning = JSON.stringify({
    receivedAt: new Date(initial).toISOString(),
    id: 1,
    traceId: 'b'.repeat(24),
    format: 'pdf',
    level: 'warn',
    stage: 'warnings',
    warningCount: 100,
    elapsedMs: 10,
    durationMs: 2,
  })
  receive('warn')
  other.write(warning)
  receive('warn')
  assert.deepEqual(store.alerts.read().recent, [])
  other.write(warning)
  assert.equal(store.alerts.read().recent[0].count, 4)
  assert.equal(other.alerts.read().warn.count, 4)
  other.configs.save({ baseVersion: 0, config: {} })
  assert.equal(store.configs.save({ baseVersion: 0, config }), null)
})

test('触发记录写入失败会一并撤销诊断写入，恢复后按提交成功的记录重新计数', t => {
  const { database, store, receive } = setup(t)
  store.alerts.save(rules)
  const db = new DatabaseSync(database)
  t.after(() => db.close())
  db.exec(
    "CREATE TRIGGER fail_alert BEFORE INSERT ON alert_events BEGIN SELECT RAISE(ABORT, 'test failure'); END;",
  )
  assert.throws(() => receive('error'), /test failure/)
  assert.equal(store.logs().total, 0)
  assert.equal(store.alerts.read().error.count, null)
  db.exec('DROP TRIGGER fail_alert')
  receive('error')
  assert.equal(store.logs().total, 1)
  assert.equal(store.alerts.read().recent[0].count, 1)
})

test('管理服务只接受可共享的公开配置字段，限制嵌套选项、来源和容量', () => {
  for (const value of [
    defaults,
    {},
    config,
    {
      cache: { enabled: true, history: false, maxAgeDays: 90 },
      zoom: 'fit',
      watermark: { text: '公开', angle: -35, opacity: 0.2 },
      publicFileOrigins: ['http://localhost:1234'],
      limits: { allowedFormats: ['json'], fileLimitsMiB: { doc: 0.5 } },
    },
  ]) {
    assert.ok(validConfig(value))
  }
  for (const value of [
    null,
    [],
    true,
    { name: 'unknown' },
    { demo: 'constructor' },
    { toolbar: 1 },
    { cache: { namespace: 'private' } },
    { cache: { maxSizeMB: 2049 } },
    { cache: { files: 0 } },
    { watermark: { text: 'public', user: 'private' } },
    { watermark: { text: ' ' } },
    { watermark: { text: 'x', opacity: 0 } },
    { parentOrigins: ['https://user:password@example.test'] },
    { parentOrigins: ['*'] },
    { publicFileOrigins: ['https://example.test/file'] },
    { publicFileOrigins: ['https://'] },
    { diagnosticReport: { enabled: true, url: 'private' } },
    { diagnosticReport: { level: 'warn' } },
    { limits: { fileLimitsMiB: { pdf: 2048 } } },
    { limits: { maxPages: 1.5 } },
    { limits: { allowedFormats: ['jpeg'] } },
    { limits: { fileLimitsMiB: { png: 0 } } },
    { limits: { constructor: true } },
    JSON.parse('{"__proto__":{}}'),
  ]) {
    assert.equal(validConfig(value), false, JSON.stringify(value))
  }
})
