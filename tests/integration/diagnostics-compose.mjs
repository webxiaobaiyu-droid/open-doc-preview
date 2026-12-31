import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createReceiver, parseReport } from '../../scripts/diagnostic-receiver.mjs'

const run = promisify(execFile)
const address = '127.0.0.1'
const configPath = './examples/diagnostics.config.json'
const config = JSON.parse(await readFile(configPath, 'utf8'))
assert.equal(config.diagnosticReport.enabled, true)

function sample(id) {
  return {
    id,
    traceId: id.toString(16).padStart(24, '0'),
    stage: 'error',
    level: 'error',
    format: 'pdf',
    phase: 'parse',
    code: 'INVALID_DOCUMENT',
    elapsedMs: 9,
    durationMs: 8,
  }
}

async function post(base, id) {
  const response = await fetch(base + '/_odp/diagnostics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sample(id)),
    signal: AbortSignal.timeout(6000),
  })
  await response.arrayBuffer()
  return response.status
}

async function checkStatic(base) {
  for (const path of ['/', '/app.js', '/sample.docx', '/config.json']) {
    const response = await fetch(base + path, { signal: AbortSignal.timeout(4000) })
    assert.equal(response.status, 200, path)
    const content = await response.arrayBuffer()
    assert.ok(content.byteLength, path)
    if (path === '/config.json') {
      assert.deepEqual(JSON.parse(new TextDecoder().decode(content)), config)
    }
  }
}

// 仅由测试发出新探针，浏览器不会重传中断时丢失的记录。允许 Docker DNS 缓存过期。
async function waitForReceiver(base, id) {
  const deadline = Date.now() + 25000
  do {
    const status = await post(base, id)
    if (status === 204) {
      return
    }
    assert.ok([502, 504].includes(status), '诊断接收状态 ' + status)
    await delay(1050)
  } while (Date.now() < deadline)
  assert.fail('接收器未在预览代理后恢复')
}

async function readLogs(logs, lastId) {
  // Docker 非阻塞日志可能短暂落后于 HTTP 回执。
  for (let attempt = 0; attempt < 20; attempt++) {
    const entries = (await logs())
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => {
        const record = parseReport(line, true)
        assert.ok(record, '接收器应输出带 UTC 时间的诊断 JSON 行')
        const { receivedAt, ...entry } = record
        assert.ok(receivedAt)
        assert.deepEqual(entry, sample(entry.id))
        return entry.id
      })
    if (entries.at(-1) === lastId) {
      return entries
    }
    await delay(150)
  }
  assert.fail('日志中未找到排障编号 ' + sample(lastId).traceId)
}

async function exercise(base, { stop, recover, logs }) {
  await waitForReceiver(base, 1)
  assert.deepEqual(await readLogs(logs, 1), [1])
  await stop()
  const failure = await post(base, 2)
  assert.ok([502, 504].includes(failure), '中断时的代理状态 ' + failure)
  await checkStatic(base)
  await recover()
  await waitForReceiver(base, 3)
  const recovered = await readLogs(logs, 3)
  assert.ok(!recovered.includes(2), '断连期间的记录不应重放')
  await checkStatic(base)
  console.log('[通过] 诊断接收、断连、静态预览与恢复')
}

async function checkRotation(base, logs) {
  // 每条记录都大于测试阈值，单个文件只能保留一条。发 4 条即可覆盖 3 份文件。
  for (const id of [4, 5, 6, 7]) {
    assert.equal(await post(base, id), 204, '轮转样本 ' + id)
  }
  assert.deepEqual(await readLogs(logs, 7), [5, 6, 7])
  console.log('[通过] 日志轮转后按顺序保留最近 3 条记录')
}

async function composeTest(root) {
  const project = 'odp-check-' + randomUUID()
  const env = { ...process.env, ODP_BIND: address, ODP_PORT: '0', ODP_CONFIG: configPath }
  const files = ['-f', 'compose.yaml', '-f', 'compose.diagnostics.yaml']
  const docker = async (...args) =>
    (await run('docker', args, { env, maxBuffer: 8 * 1024 * 1024 })).stdout.trim()
  const compose = (...args) => docker('compose', '-p', project, ...files, ...args)
  const inspect = async (service, field) => {
    const id = await compose('ps', '-q', service)
    assert.match(id, /^[a-f0-9]+$/)
    return JSON.parse(await docker('inspect', '--format', '{{json .' + field + '}}', id))
  }
  async function checkLogging(size) {
    const { Type, Config } = await inspect('diagnostics', 'HostConfig.LogConfig')
    assert.equal(Type, 'json-file')
    assert.equal(Config.mode, 'non-blocking')
    assert.equal(Config['max-buffer-size'], '1m')
    assert.equal(Config['max-size'], size)
    assert.equal(Config['max-file'], '3')
  }
  const rotation = join(root, 'rotation.json')
  await writeFile(
    rotation,
    JSON.stringify({
      services: { diagnostics: { logging: { options: { 'max-size': '128' } } } },
    }),
  )
  await compose('config', '--quiet')
  console.log('临时 Compose 项目', project)
  try {
    await compose('up', '--build', '--wait', '--wait-timeout', '90')
    const published = await compose('port', 'preview', '8080')
    assert.match(published, /^127\.0\.0\.1:[1-9]\d*$/)
    const base = 'http://' + published
    const started = await inspect('preview', 'State.StartedAt')
    const logs = async () => docker('logs', await compose('ps', '-q', 'diagnostics'))
    await checkLogging('10m')
    assert.deepEqual(
      Object.keys((await inspect('diagnostics', 'HostConfig.PortBindings')) ?? {}),
      [],
    )
    await exercise(base, {
      logs,
      stop: () => compose('stop', '--timeout', '2', 'diagnostics'),
      async recover() {
        // 仅替换本次测试的接收器，把轮转阈值缩小，保留原来的文件数、限流和日志驱动。
        files.push('-f', rotation)
        await compose('up', '-d', '--no-deps', '--force-recreate', 'diagnostics')
        await checkLogging('128')
      },
    })
    assert.equal(await inspect('preview', 'State.StartedAt'), started)
    await checkRotation(base, logs)
  } finally {
    await compose('down', '--timeout', '2', '--rmi', 'local')
  }
}

// 仅用于未装 Docker 的开发机，沿用实际 Nginx 配置和接收器。读已有 dist，不重建。
async function localTest(root) {
  const lines = []
  const receiver = createReceiver({ write: line => lines.push(line) })
  async function listen(server, port = 0) {
    server.listen(port, address)
    await once(server, 'listening')
    return server.address().port
  }
  const close = server => new Promise(resolve => server.close(resolve))
  const reserved = createServer()
  const port = await listen(reserved)
  const base = 'http://' + address + ':' + port
  let proxy
  try {
    const target = await listen(receiver)
    for (const file of ['index.html', 'app.js', 'sample.docx']) {
      await copyFile('dist/web/' + file, join(root, file))
    }
    await copyFile(configPath, join(root, 'config.json'))
    const source = (await readFile('docker/nginx.conf', 'utf8'))
      .replace('worker_processes auto', 'worker_processes 1')
      .replace(
        'include mime.types;',
        'types { text/html html; text/javascript js; application/json json; }',
      )
      .replace('listen 8080;', 'listen ' + address + ':' + port + ';')
      .replaceAll('/tmp/odp-', root + '/odp-')
      .replace('/etc/nginx/odp-*.inc', root + '/odp-*.inc')
    const snippet = (await readFile('docker/odp-diagnostics.inc', 'utf8')).replace(
      'http://diagnostics:8090',
      'http://' + address + ':' + target,
    )
    const conf = join(root, 'nginx.conf')
    await writeFile(conf, source)
    await writeFile(join(root, 'odp-diagnostics.inc'), snippet)
    const args = ['-p', root, '-c', conf, '-e', 'stderr']
    await run('nginx', [...args, '-t'])
    await close(reserved)
    proxy = spawn('nginx', [...args, '-g', 'daemon off;'], { stdio: 'inherit' })
    await once(proxy, 'spawn')
    for (let i = 0; i < 40; i++) {
      if (
        await fetch(base).then(
          response => response.ok,
          () => false,
        )
      ) {
        break
      }
      await delay(50)
    }
    await exercise(base, {
      logs: () => lines.join(''),
      stop: () => close(receiver),
      recover: () => listen(receiver, target),
    })
    console.log('本机 Nginx 模式未检查 Docker 的 DNS、网络和日志轮转')
  } finally {
    if (proxy?.kill()) {
      await once(proxy, 'exit')
    }
    await close(reserved)
    await close(receiver)
  }
}

const root = await mkdtemp(join(tmpdir(), 'odp-compose-'))
try {
  if (process.argv.includes('--nginx')) {
    await localTest(root)
  } else {
    await composeTest(root)
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
