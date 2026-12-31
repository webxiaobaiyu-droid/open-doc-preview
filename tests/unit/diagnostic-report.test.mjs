import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { realpathSync } from 'node:fs'
import { request } from 'node:http'
import { test } from 'node:test'
import { createReceiver, validReport } from '../../scripts/diagnostic-receiver.mjs'
import { createSettings, deployment, urlOptions, validDisplay } from '../../dist/web/config.js'

const entry = {
  id: 3,
  traceId: '01abcdef23456789abcdef12',
  stage: 'error',
  level: 'error',
  phase: 'parse',
  code: 'INVALID_DOCUMENT',
  format: 'pdf',
  elapsedMs: 26,
  durationMs: 19,
}
const warning = {
  id: 2,
  traceId: entry.traceId,
  level: 'warn',
  stage: 'warnings',
  format: 'txt',
  elapsedMs: 8,
  durationMs: 1,
  warningCount: 2,
}

test('仅部署配置可启用同源上报，拒绝未知项、非法限额和部署用户空间', () => {
  assert.equal(deployment({}).diagnosticReport, 'off')
  assert.equal(deployment({ diagnosticReport: { enabled: true } }).diagnosticReport, 'error')
  assert.equal(
    deployment({ diagnosticReport: { enabled: true, level: 'warn' } }).diagnosticReport,
    'warn',
  )
  for (const diagnosticReport of [
    null,
    [],
    {},
    { enabled: 1 },
    { enabled: true, level: 'info' },
    { enabled: true, url: '/other' },
  ]) {
    assert.throws(() => deployment({ diagnosticReport }))
    assert.equal(validDisplay({ diagnosticReport }), false)
  }
  assert.deepEqual(
    urlOptions(new URLSearchParams('cache=on&namespace=private&diagnosticReport=true&endpoint=x')),
    {},
  )
  assert.throws(() => deployment({ cache: { namespace: 'user' } }))
  for (const cache of [
    { enabled: 1 },
    { files: 'yes' },
    { maxSizeMB: 0 },
    { maxCount: 501 },
    { maxAgeDays: Infinity },
    { namespace: 'one/two' },
    { namespace: '' },
    { endpoint: 'https://invalid.test' },
  ]) {
    assert.equal(validDisplay({ cache }), false)
  }
  const settings = createSettings(
    deployment({ cache: { maxCount: 8 }, showSettings: false, showHistory: false }),
    { showSettings: true },
  )
  settings.configure({
    cache: { enabled: true, namespace: 'member-A', readingPosition: true },
    showHistory: true,
  })
  settings.configure({ cache: { maxAgeDays: 2 } })
  assert.equal(settings.display.showHistory, false)
  assert.equal(settings.display.showSettings, false)
  assert.deepEqual(settings.display.cache, {
    maxCount: 8,
    enabled: true,
    namespace: 'member-A',
    readingPosition: true,
    maxAgeDays: 2,
  })
  settings.configure({ cache: undefined })
  assert.deepEqual(settings.display.cache, { maxCount: 8 })
})

test('接收器仅允许固定字段、有限数值、枚举值和有效排障编号', () => {
  assert.ok(validReport(entry))
  assert.ok(validReport(warning))
  for (const patch of [
    { code: 'arbitrary' },
    { id: -1 },
    { traceId: 'x' },
    { durationMs: 100 },
    { elapsedMs: NaN },
    { format: 'other' },
    { phase: 'body' },
    { level: 'warn' },
    { stage: 'cancel' },
    { stack: 'private' },
    { url: 'private' },
    { documentId: 'secret' },
    { warningCount: 0 },
  ]) {
    assert.equal(validReport({ ...entry, ...patch }), false)
  }
  assert.equal(validReport({ ...warning, warningCount: 0 }), false)
  assert.equal(validReport({ ...warning, code: 'AUTH_FAILED' }), false)
})

async function start(t, options) {
  const server = createReceiver(options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port + '/_odp/diagnostics'
}

test('接收服务限制方法、请求长度、格式和频率，仅输出获准字段和服务端时间', async t => {
  const lines = []
  const url = await start(t, { write: line => lines.push(line), maxPerMinute: 7 })
  const post = async (body, type = 'application/json') =>
    (
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': type, Authorization: 'secret' },
        body,
      })
    ).status
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await fetch(url + '?other')).status, 404)
  assert.equal(await post('x', 'text/plain'), 415)
  assert.equal(await post('x'.repeat(1025)), 413)
  assert.equal(await post('{'), 400)
  assert.equal(await post(JSON.stringify({ ...entry, text: 'secret' })), 400)
  assert.equal(await post(JSON.stringify(entry)), 204)
  assert.equal(await post(JSON.stringify(warning)), 204)
  assert.equal(await post(JSON.stringify({ ...entry, traceId: null })), 400)
  assert.equal(await post(JSON.stringify(entry)), 429)
  assert.equal(lines.length, 2)
  for (const [index, line] of lines.entries()) {
    const { receivedAt, ...data } = JSON.parse(line)
    assert.ok(Number.isFinite(Date.parse(receivedAt)))
    assert.deepEqual(data, index ? warning : entry)
  }
})

test('分块请求同样限制为 1 KiB，拒绝重复字段、冲突字段和非法编码', async t => {
  const lines = []
  const url = await start(t, { write: line => lines.push(line) })
  const body = JSON.stringify(entry)
  const send = (chunks, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
        },
        res => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      for (const chunk of chunks) {
        req.write(chunk)
      }
      req.end()
    })
  assert.equal(await send([body.padEnd(1024)]), 204)
  assert.equal(await send([body.padEnd(1024), ' ']), 413)
  assert.equal(await send([body, '界'.repeat(400)]), 413)
  assert.equal(await send([body], { 'Content-Encoding': 'gzip' }), 415)
  assert.equal(await send([body], { 'Content-Type': ['application/json', 'text/plain'] }), 415)
  assert.equal(await send([body], { 'Content-Type': 'application/json; secret=private' }), 415)
  assert.equal(await send([body, Buffer.from([255])]), 400)
  for (const extra of [
    '"code" : "secret"',
    '"c\\u006fde":"secret"',
    '"__proto__":{}',
    '"receivedAt":1',
    '"position":2',
    '"warningCount":3',
    '"traceId":"secret"',
  ]) {
    assert.equal(await send(['{', extra, ',', body.slice(1)]), 400)
  }
  assert.equal(lines.length, 1)
})

test('输出阻塞或抛错时接收器丢弃请求，恢复后仍可接收且不补发', async t => {
  let count = 0
  const url = await start(t, {
    write: () => {
      count++
      if (count === 1) {
        return false
      }
      if (count === 2) {
        throw new Error('synthetic')
      }
      return true
    },
  })
  for (const expected of [503, 503, 204]) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
    assert.equal(response.status, expected)
    assert.equal(await response.text(), '')
  }
  assert.equal(count, 3)
})

test('命令行仅输出编号匹配且符合接收器白名单的本地 JSON 行', () => {
  const receivedAt = '2026-01-01T00:00:01.000Z'
  const accepted = [
    { receivedAt, ...entry },
    { receivedAt, ...warning },
  ]
  const input = [
    'synthetic startup message',
    JSON.stringify(accepted[0]),
    JSON.stringify({ ...entry, receivedAt, traceId: '0'.repeat(24) }),
    JSON.stringify({ ...entry, receivedAt, token: 'private' }),
    JSON.stringify({ ...entry, receivedAt: 'secret' }),
    JSON.stringify(entry),
    JSON.stringify(accepted[1]),
  ].join('\r\n')
  const run = id =>
    spawnSync(process.execPath, ['scripts/diagnostic-find.mjs', id], { input, encoding: 'utf8' })
  const match = run(entry.traceId)
  assert.equal(match.status, 0, match.stderr)
  assert.deepEqual(
    match.stdout
      .trimEnd()
      .split('\n')
      .map(line => JSON.parse(line)),
    accepted,
  )
  const invalid = run('private')
  assert.equal(invalid.status, 2)
  assert.equal(invalid.stdout, '')
  assert.doesNotMatch(invalid.stderr, /private/)
  const missing = run('f'.repeat(24))
  assert.equal(missing.status, 0)
  assert.equal(missing.stdout, '')
})

test('单独启动接收服务后，标准输出仅含可按编号检索的 JSON 行', { timeout: 5000 }, async t => {
  const receiver = spawn(process.execPath, [realpathSync('scripts/diagnostic-receiver.mjs')], {
    env: { ...process.env, ODP_LOG_BIND: '127.0.0.1', ODP_LOG_PORT: '0' },
  })
  t.after(() => receiver.kill())
  let output = ''
  receiver.stdout.on('data', chunk => {
    output += chunk
  })
  const [startup] = await once(receiver.stderr, 'data')
  const [, port] = assertAddress(startup.toString())
  const post = async patch =>
    await fetch('http://127.0.0.1:' + port + '/_odp/diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer private' },
      body: JSON.stringify({ ...entry, ...patch }),
    })
  assert.equal((await post({ name: 'private' })).status, 400)
  assert.equal((await post({})).status, 204)
  const stopped = once(receiver, 'close')
  receiver.kill()
  await stopped
  const match = spawnSync(process.execPath, ['scripts/diagnostic-find.mjs', entry.traceId], {
    input: output,
    encoding: 'utf8',
  })
  assert.equal(match.status, 0, match.stderr)
  assert.equal(match.stdout, output)
  const { receivedAt, ...actual } = JSON.parse(output)
  assert.ok(Number.isFinite(Date.parse(receivedAt)))
  assert.deepEqual(actual, entry)
})

function assertAddress(line) {
  const address = line.match(/127\.0\.0\.1 (\d+)\s*$/)
  assert.ok(address)
  return address
}
