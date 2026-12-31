import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createStore } from '../../services/admin/store.mjs'

const time = Date.parse('2024-03-02T12:00:00.000Z')
const failure = {
  receivedAt: '2024-02-29T00:00:00.000Z',
  traceId: '0123456789abcdef01234567',
  id: 1,
  stage: 'error',
  level: 'error',
  phase: 'parse',
  format: 'pdf',
  code: 'INVALID_DOCUMENT',
  elapsedMs: 30,
  durationMs: 0,
}
const warning = {
  receivedAt: '2024-03-02T00:00:00.000Z',
  traceId: 'f'.repeat(24),
  id: 1,
  stage: 'warnings',
  level: 'warn',
  format: 'txt',
  warningCount: 23,
  elapsedMs: 17,
  durationMs: 13,
}
const unknown = {
  ...failure,
  receivedAt: '2024-02-29T23:59:59.999Z',
  traceId: 'a'.repeat(24),
  phase: 'read',
  code: 'TIMEOUT',
}
delete unknown.format

function memory(t, ...entries) {
  const store = createStore({ database: ':memory:', now: () => time })
  t.after(() => store.close())
  for (const entry of entries) {
    assert.equal(store.write(JSON.stringify(entry) + '\n'), true)
  }
  return store
}

test('管理端只保留接收器允许的带时间记录，拒绝隐私字段、重复字段和损坏的行', t => {
  const store = memory(t)
  for (const line of [
    null,
    'invalid',
    JSON.stringify({ ...failure, url: 'private' }),
    JSON.stringify({ ...failure, receivedAt: undefined }),
    JSON.stringify({ ...failure, receivedAt: '2024-02-30T12:00:00.000Z' }),
    JSON.stringify({ ...warning, warningCount: 0 }),
    JSON.stringify(unknown).padEnd(1025),
    '{"code":"private",' + JSON.stringify(failure).slice(1),
  ]) {
    assert.equal(store.write(line), false)
  }
  assert.deepEqual(store.logs(), { total: 0, page: 1, pageSize: 20, items: [] })
  assert.equal(store.summary().trend.length, 7)
})

test('按 UTC 闰日、未识别格式、排障编号及组合条件检索，原样返回失败或警告', t => {
  const store = memory(t, warning, failure, unknown)
  const items = query => store.logs(new URLSearchParams(query)).items
  assert.deepEqual(items('from=2024-02-29&to=2024-02-29'), [unknown, failure])
  assert.deepEqual(items('from=2024-03-01'), [warning])
  assert.deepEqual(items('to=2024-02-28'), [])
  assert.deepEqual(items('format=unknown'), [unknown])
  assert.deepEqual(items('level=warn'), [warning])
  assert.deepEqual(items({ traceId: failure.traceId }), [failure])
  assert.deepEqual(items('level=error&phase=parse&format=pdf&code=INVALID_DOCUMENT'), [failure])
  assert.deepEqual(items('level=error&phase=parse&format=pdf&code=TIMEOUT'), [])
})

test('时间相同的记录按写入逆序稳定翻页，概览仅展示最近六条错误', t => {
  const errors = Array.from({ length: 10 }, (_, index) => ({ ...failure, id: index + 1 }))
  const store = memory(t, ...errors, warning)
  assert.deepEqual(store.logs(new URLSearchParams('page=2&pageSize=4&level=error')), {
    total: 10,
    page: 2,
    pageSize: 4,
    items: errors.slice(2, 6).reverse(),
  })
  assert.deepEqual(store.logs(new URLSearchParams('page=3&pageSize=100')).items, [])
  assert.deepEqual(store.summary().recent, errors.slice(-6).reverse())
})

test('按日补零并排除范围外记录，统计警告事件次数，格式、阶段和错误码仅汇总失败', t => {
  const other = { ...failure, receivedAt: '2024-02-28T23:59:59.999Z' }
  const latest = { ...failure, receivedAt: '2024-03-02T11:00:00.000Z' }
  const store = memory(t, failure, warning, other, latest, unknown)
  assert.deepEqual(store.summary(new URLSearchParams('days=3')), {
    from: '2024-02-29',
    to: '2024-03-02',
    rangeStart: '2024-02-29T00:00:00.000Z',
    rangeEnd: '2024-03-02T12:00:00.000Z',
    errors: 3,
    warnings: 1,
    warningItems: 23,
    timings: {
      error: { samples: 3, averageElapsedMs: 30, averageDurationMs: 0 },
      warn: { samples: 1, averageElapsedMs: 17, averageDurationMs: 13 },
    },
    trend: [
      { date: '2024-02-29', errors: 2, warnings: 0 },
      { date: '2024-03-01', errors: 0, warnings: 0 },
      { date: '2024-03-02', errors: 1, warnings: 1 },
    ],
    formats: [
      { name: 'pdf', count: 2 },
      { name: 'unknown', count: 1 },
    ],
    codes: [
      { name: 'INVALID_DOCUMENT', count: 2 },
      { name: 'TIMEOUT', count: 1 },
    ],
    phases: [
      { name: 'parse', count: 2 },
      { name: 'read', count: 1 },
    ],
    recent: [latest, unknown, failure],
  })
  assert.equal(store.summary(new URLSearchParams('days=1')).errors, 1)
  assert.equal(store.summary(new URLSearchParams('days=90')).trend.length, 31)
})

test('缩短保留期会裁剪趋势，按实际样本加权，缺少样本时均值和警告项数不可用', t => {
  const store = createStore({ database: ':memory:', now: () => time, retentionDays: 1 })
  t.after(() => store.close())
  const start = time - 86400000
  for (const [when, elapsedMs] of [
    [start - 1, 99],
    [start, 0],
    [start, 3],
    [time, 12],
    [time + 1, 99],
  ]) {
    store.write(JSON.stringify({ ...failure, receivedAt: new Date(when).toISOString(), elapsedMs }))
  }
  const result = store.summary()
  assert.equal(result.from, '2024-03-01')
  assert.equal(result.rangeStart, '2024-03-01T12:00:00.000Z')
  assert.equal(result.trend.length, 2)
  assert.deepEqual(result.timings.error, { samples: 3, averageElapsedMs: 5, averageDurationMs: 0 })
  assert.deepEqual(result.timings.warn, {
    samples: 0,
    averageElapsedMs: null,
    averageDurationMs: null,
  })
  assert.equal(result.warningItems, null)
  for (const warningCount of [3, 4]) {
    store.write(JSON.stringify({ ...warning, warningCount }))
  }
  assert.equal(store.summary().warnings, 2)
  assert.equal(store.summary().warningItems, 7)
})

test('无效日期、未知或重复参数、越界分页及不在白名单的字段值均以 RangeError 拒绝', t => {
  const store = memory(t)
  for (const query of [
    'from=2024-02-30',
    'to=2023-02-29',
    'from=2024-3-2',
    'from=2024-03-02&to=2024-03-01',
    'page=1&page=2',
    'page=0',
    'pageSize=101',
    'page=1.1',
    'pageSize=0',
    'page=99999999999999999',
    'level=info',
    'format=xml',
    'traceId=abcdef',
    'phase=load',
    'code=ABORTED',
    'level=',
    'constructor=1',
    '__proto__=1',
    'days=3',
  ]) {
    assert.throws(() => store.logs(new URLSearchParams(query)), RangeError, query)
  }
  for (const query of ['days=0', 'days=91', 'days=1&days=1', 'days=1e1', 'from=2024-01-01']) {
    assert.throws(() => store.summary(new URLSearchParams(query)), RangeError, query)
  }
  for (const retentionDays of [0, 1.5, Infinity]) {
    assert.throws(() => createStore({ database: ':memory:', retentionDays }), RangeError)
  }
})

test('重启后记录仍可检索，按滚动保留期隐藏过期行，定时和启动清理均会删除旧记录', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const root = mkdtempSync(join(tmpdir(), 'odp-admin-store-'))
  let clock = time
  const open = retentionDays =>
    createStore({
      database: join(root, 'reports.sqlite'),
      retentionDays,
      now: () => clock,
    })
  let store = open(30)
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  for (const row of [failure, warning]) {
    store.write(JSON.stringify(row))
  }
  store.audit.record('admin', 'login')
  store.close()
  store = open(1)
  assert.deepEqual(store.logs().items, [warning])
  assert.deepEqual(store.audit.list().items, [
    { occurredAt: new Date(time).toISOString(), role: 'admin', action: 'login' },
  ])
  clock = Date.parse('2024-03-03T00:00:00.000Z')
  assert.equal(store.logs().total, 1)
  clock++
  assert.equal(store.logs().total, 0)
  assert.equal(store.summary().warnings, 0)
  clock = time + 86400001
  assert.equal(store.audit.list().total, 0)
  t.mock.timers.tick(3600000)
  store.audit.record('viewer', 'login')
  store.close()
  store = open(30)
  assert.equal(store.logs().total, 0)
  assert.deepEqual(
    store.audit.list().items.map(item => item.role),
    ['viewer'],
  )
  store.close()
  clock += 86400001
  store = open(1)
  store.close()
  store = open(30)
  assert.equal(store.audit.list().total, 0)
})
