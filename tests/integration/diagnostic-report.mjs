import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { chromium, firefox, webkit } from 'playwright-core'
import { createReceiver } from '../../scripts/diagnostic-receiver.mjs'
import { createWebServer } from '../helpers/server.mjs'

const lines = []
const receiver = createReceiver({ write: line => lines.push(JSON.parse(line)) })
const forwarded = []
receiver.prependListener('request', req => forwarded.push(req.headers))
const endpoint = '/_odp/diagnostics'
const server = createWebServer(undefined, (req, res) => {
  if (req.url === endpoint) {
    receiver.emit('request', req, res)
    return true
  }
})
async function listen(service) {
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  return 'http://127.0.0.1:' + service.address().port
}
const useProxy = process.argv.includes('--nginx')
const root = await mkdtemp(join(tmpdir(), 'odp-proxy-'))
let proxy
let browser
let nginxErrors = ''
async function stopProxy() {
  if (proxy && proxy.exitCode === null && proxy.signalCode === null) {
    const stopped = once(proxy, 'exit')
    proxy.kill('SIGTERM')
    await stopped
  }
}

async function startProxy(base, args) {
  execFileSync('nginx', [...args, '-t'])
  proxy = spawn('nginx', [...args, '-g', 'daemon off;'], { stdio: ['ignore', 'ignore', 'pipe'] })
  proxy.stderr.on('data', chunk => {
    nginxErrors += chunk
  })
  for (let i = 0; i < 40; i++) {
    if (
      await fetch(base, { headers: { Connection: 'close' } }).then(
        response => response.ok,
        () => false,
      )
    ) {
      return
    }
    await new Promise(r => setTimeout(r, 50))
  }
  assert.fail('无法启动本机 Nginx')
}

async function checkProxy(base) {
  const url = base + endpoint
  const body = JSON.stringify({
    id: 1,
    traceId: '123456789abcdef012345678',
    stage: 'error',
    level: 'error',
    phase: 'read',
    code: 'TIMEOUT',
    elapsedMs: 9,
    durationMs: 8,
  })
  const headers = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer private',
    Cookie: 'private=secret',
    Referer: base + '/private',
    'X-Forwarded-For': 'private',
    'X-Request-Id': 'private',
  }
  const post = async (patch = {}, suffix = '') =>
    (await fetch(url + suffix, { method: 'POST', body, headers, ...patch })).status
  const initial = forwarded.length
  assert.equal(await post({}, '?token=secret'), 404)
  assert.equal(await post({ headers: { 'Content-Type': 'application/json; token=secret' } }), 415)
  assert.equal(await post({ headers: { ...headers, 'Content-Encoding': 'gzip' } }), 415)
  assert.equal(await post({ body: 'x'.repeat(1025) }), 413)
  assert.equal(forwarded.length, initial)
  assert.equal(await post(), 204)
  const { connection, ...proxied } = forwarded.at(-1)
  assert.ok(!connection || connection === 'close')
  assert.deepEqual(Object.keys(proxied).sort(), ['content-length', 'content-type', 'host'])
  assert.equal(proxied['content-type'], 'application/json')
  assert.doesNotMatch(JSON.stringify(lines), /private|secret/)
  await new Promise(resolve => receiver.close(resolve))
  assert.equal(await post(), 502)
  const burst = await Promise.all(Array.from({ length: 16 }, () => post()))
  assert.ok(burst.includes(429))
  assert.equal((await fetch(base + '/config.json')).status, 200)
  await stopProxy()
  assert.doesNotMatch(nginxErrors, /private|secret|_odp\/diagnostics/)
}

// 旧任务 A 在参数错误 B 之后失败。面板与 SDK 应同时指向 A 的 404 记录。
async function checkDiagnosticIds(page, base) {
  const receive = code =>
    page.waitForResponse(
      response =>
        response.url() === base + endpoint && response.request().postDataJSON().code === code,
    )
  const invalid = receive('INVALID_ARGUMENT')
  const missing = receive('HTTP_ERROR')
  const result = await page.evaluate(async () => {
    const { createViewer } = await import('/test-sdk.js')
    const viewer = createViewer(document.body.appendChild(document.createElement('div')), {
      baseUrl: '/index.html',
      toolbar: false,
      cache: { namespace: 'synthetic', files: true },
    })
    await viewer.ready
    const frame = viewer.element.contentWindow
    const fetch = frame.fetch.bind(frame)
    let finish
    const pending = new Promise(resolve => {
      finish = resolve
    })
    frame.fetch = (url, init) => (String(url).endsWith('/pending.txt') ? pending : fetch(url, init))
    const first = viewer.open('/pending.txt').catch(e => e.code)
    const a = await viewer.getDiagnosticId()
    const invalid = await viewer.open('/other.txt', { documentId: '' }).catch(e => e.code)
    const b = await viewer.getDiagnosticId()
    finish(new frame.Response(null, { status: 404 }))
    const missing = await first
    const shown = frame.document.querySelector('#copyDiagnosticId').dataset.trace
    const message = frame.document.querySelector('#error').textContent
    const current = await viewer.getDiagnosticId()
    Object.defineProperty(frame, 'indexedDB', {
      get() {
        throw Error('disabled')
      },
    })
    const cache = await viewer.openCachedFile(JSON.stringify(['txt', 'v1'])).catch(e => e.code)
    const afterCache = await viewer.getDiagnosticId()
    return { a, b, invalid, missing, shown, message, current, cache, afterCache }
  })
  assert.equal((await invalid).status(), 204)
  assert.equal((await missing).status(), 204)
  assert.equal(result.invalid, 'INVALID_ARGUMENT')
  assert.equal(result.missing, 'HTTP_ERROR')
  assert.notEqual(result.a, result.b)
  assert.equal(lines.find(entry => entry.traceId === result.a)?.code, 'HTTP_ERROR')
  assert.equal(lines.find(entry => entry.traceId === result.b)?.code, 'INVALID_ARGUMENT')
  assert.match(result.message, /404/)
  assert.equal(result.shown, result.a)
  assert.equal(result.current, result.a)
  assert.equal(result.cache, 'STORAGE_ERROR')
  assert.equal(result.afterCache, null)
}

async function checkRedirectAndFallback(page, requests) {
  const initial = requests.length
  // 用单独的同源回环服务真实返回 307。WebKit 不支持测试工具直接拦截并构造重定向。
  const visits = []
  const redirect = createWebServer(undefined, (request, response) => {
    if (request.url === endpoint || request.url === '/unexpected') {
      visits.push(request.url)
      if (request.url === endpoint) {
        response.writeHead(307, { Location: '/unexpected' }).end()
      } else {
        response.writeHead(204).end()
      }
      return true
    }
  })
  try {
    const base = await listen(redirect)
    await page.goto(base + '/?blank=true')
    const response = await page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      // 等候实际 fetch 完成。上报在后台执行，打开失败本身不会等待接收端。
      const original = window.fetch
      let delivery
      window.fetch = (...args) => {
        const pending = original(...args)
        delivery = pending.then(
          r => r.status,
          () => 'blocked',
        )
        return pending
      }
      await openDocument(new File(['x'], 'wrong.extension'))
      window.fetch = original
      return delivery
    })
    assert.equal(response, 'blocked')
    assert.deepEqual(visits, [endpoint])
    assert.ok(await page.isVisible('#copyDiagnosticId'))
    await page.click('#dismiss')
    await page.setInputFiles(
      '#file',
      Array.from({ length: 9 }, (_, i) => ({
        name: i + '.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('x'),
      })),
    )
    assert.match(await page.textContent('#error'), /8 个文件/)
    assert.equal(await page.getAttribute('#copyDiagnosticId', 'data-trace'), null)
    const result = await page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      const { getDiagnosticId } = await import('/report.js')
      Object.defineProperty(crypto, 'getRandomValues', {
        value() {
          throw Error('unavailable')
        },
      })
      const failed = await openDocument(new File(['x'], 'wrong.extension'))
      const opened = await openDocument(new File(['readable'], 'valid.txt'))
      return [failed.error.code, opened.format, getDiagnosticId()]
    })
    assert.deepEqual(result, ['UNSUPPORTED_FORMAT', 'txt', null])
    assert.equal(await page.textContent('#plainText'), 'readable')
    assert.equal(requests.length, initial + 1)
    assert.equal(requests.at(-1).url(), base + endpoint)
  } finally {
    redirect.close()
    redirect.closeAllConnections()
  }
}

async function checkClientLimits(page) {
  // 用独立的页面和可控的时钟验收并发和一分钟窗口，不向真实接收端发送突发流量。
  await page.reload()
  const result = await page.evaluate(async () => {
    await import('/app.js')
    const { startDiagnostics } = await import('/diagnostics.js')
    let now = 0
    Object.defineProperty(performance, 'now', { value: () => now })
    const entries = []
    const pending = []
    window.fetch = (_, options) => {
      entries.push(JSON.parse(options.body))
      return new Promise(resolve =>
        pending.push(() => resolve(new Response(null, { status: 204 }))),
      )
    }
    const settle = async () => {
      pending.splice(0).forEach(release => release())
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    const start = () => startDiagnostics(() => {})
    const fail = () => start().fail('TIMEOUT')
    start().cancel()
    const cancelled = entries.length
    const first = start()
    now = 15
    first.mark('read')
    now = 20
    first.fail('INVALID_DOCUMENT')
    fail()
    fail()
    const concurrent = entries.length
    await settle()
    for (let i = 0; i < 11; i++) {
      fail()
      await settle()
    }
    const minute = entries.length
    now += 60000
    fail()
    await settle()
    const resumed = entries.length
    const timeout = window.setTimeout
    let expire
    let timeoutMs
    let aborted = false
    let attempts = 0
    window.setTimeout = (callback, delay) => {
      expire = callback
      timeoutMs = delay
    }
    window.fetch = (_, { signal }) =>
      new Promise((_, reject) => {
        attempts++
        signal.addEventListener('abort', () => {
          aborted = true
          reject(signal.reason)
        })
      })
    fail()
    window.setTimeout = timeout
    expire()
    await settle()
    return {
      cancelled,
      concurrent,
      minute,
      resumed,
      first: entries[0],
      timeoutMs,
      aborted,
      attempts,
    }
  })
  assert.equal(result.cancelled, 0)
  assert.equal(result.concurrent, 2)
  assert.equal(result.minute, 12)
  assert.equal(result.resumed, 13)
  assert.equal(result.first.elapsedMs, 20)
  assert.equal(result.first.durationMs, 5)
  assert.equal(result.timeoutMs, 3000)
  assert.equal(result.aborted, true)
  assert.equal(result.attempts, 1)
}

try {
  const target = await listen(receiver)
  const base = await listen(server)
  if (useProxy) {
    await new Promise(resolve => server.close(resolve))
    const snippet = (await readFile('docker/odp-diagnostics.inc', 'utf8')).replace(
      'http://diagnostics:8090',
      target,
    )
    const source = (await readFile('docker/nginx.conf', 'utf8'))
      .replace('worker_processes auto', 'worker_processes 1')
      .replace(
        'include mime.types;',
        'types { text/javascript js; text/html html; application/json json; text/css css; }',
      )
      .replace('listen 8080;', 'listen ' + new URL(base).host + ';')
      .replace('root .;', 'root "' + resolve('dist/web') + '";')
      .replaceAll('/tmp/odp-', root + '/odp-')
      .replace('/etc/nginx/odp-*.inc', root + '/odp-*.inc')
    const conf = join(root, 'test.conf')
    await writeFile(conf, source)
    const args = ['-p', root, '-c', conf, '-e', 'stderr']
    await startProxy(base, args)
    assert.equal(
      (await fetch(base + endpoint, { method: 'POST', headers: { Connection: 'close' } })).status,
      403,
    )
    await stopProxy()
    nginxErrors = ''
    await writeFile(join(root, 'odp-diagnostics.inc'), snippet)
    await startProxy(base, args)
    assert.equal((await fetch(base + '/config.json', { method: 'POST' })).status, 403)
    assert.equal((await fetch(base + endpoint)).status, 403)
  }
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
  browser = await engine.launch(engine === chromium ? { channel } : {})
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const requests = []
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', request => {
    if (request.method() === 'POST') {
      requests.push(request)
    }
  })
  let config = {}
  await page.route('**/config.json', route => route.fulfill({ json: { blank: true, ...config } }))
  await page.route('**/test-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  await page.goto(base + '/?diagnosticReport=true&endpoint=/other&logLevel=debug')
  const openBad = () =>
    page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      const { getDiagnosticId } = await import('/report.js')
      const issue = await openDocument(new File(['private-content'], 'private-name.pdf'))
      return [issue.error.code, getDiagnosticId()]
    })
  assert.deepEqual(await openBad(), ['INVALID_DOCUMENT', null])
  assert.equal(requests.length, 0)
  config = { diagnosticReport: { enabled: true } }
  await page.context().addCookies([{ name: 'private', value: 'secret', url: base }])
  await page.goto(base + '/?url=private-bad.pdf&blank=true&endpoint=/other')
  const receive = () => page.waitForResponse(response => response.url() === base + endpoint)
  const pending = receive()
  const [code, id] = await openBad()
  assert.equal((await pending).status(), 204)
  assert.equal(code, 'INVALID_DOCUMENT')
  assert.match(id, /^[a-f0-9]{24}$/)
  assert.equal(await page.getAttribute('#copyDiagnosticId', 'data-trace'), id)
  assert.equal(await page.isVisible('#copyDiagnosticId'), true)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].traceId, id)
  assert.equal(lines[0].phase, 'parse')
  assert.deepEqual(
    await page.evaluate(async () => (await import('/diagnostics.js')).getDiagnostics()),
    [],
  )
  const warning = () =>
    page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      return (await openDocument(new File([new Uint8Array([0xd6, 0xd0])], 'private-name.txt')))
        .warnings.length
    })
  assert.equal(await warning(), 1)
  assert.equal(await page.isVisible('#copyDiagnosticId'), false)
  config = { diagnosticReport: { enabled: true, level: 'warn' } }
  await page.reload()
  const warned = receive()
  await warning()
  assert.equal((await warned).status(), 204)
  assert.equal(lines[1].warningCount, 1)
  const sdkResponse = receive()
  const sdk = await page.evaluate(async () => {
    const { createViewer } = await import('/test-sdk.js')
    const host = document.body.appendChild(document.createElement('div'))
    const v = createViewer(host, { baseUrl: '/index.html', toolbar: false, logLevel: 'debug' })
    const disallowed = await v
      .setOptions({ diagnosticReport: { enabled: true, url: '/other' } })
      .catch(e => e.code)
    const code = await v
      .open('/private-missing.txt?token=secret', {
        documentId: 'private-version',
        headers: { Authorization: 'Bearer private-token' },
      })
      .catch(e => e.code)
    const id = await v.getDiagnosticId()
    const entries = await v.getDiagnostics()
    return { disallowed, code, id, entries }
  })
  assert.equal((await sdkResponse).status(), 204)
  assert.equal(sdk.disallowed, 'INVALID_ARGUMENT')
  assert.equal(sdk.code, 'HTTP_ERROR')
  assert.equal(lines[2].traceId, sdk.id)
  assert.ok(sdk.entries.every(e => e.traceId === sdk.id))
  assert.equal(new Set(lines.map(e => e.traceId)).size, 3)
  assert.equal(requests.length, 3)
  for (const [i, request] of requests.entries()) {
    assert.equal(request.url(), base + endpoint)
    assert.doesNotMatch(
      request.postData(),
      /private|secret|Bearer|documentId|url|name|message|stack/i,
    )
    for (const header of ['cookie', 'authorization', 'referer']) {
      assert.equal(forwarded[i][header], undefined)
      assert.equal(await request.headerValue(header), null)
    }
  }
  await checkDiagnosticIds(page, base)
  assert.equal(requests.length, 5)
  await page.route('**/_odp/diagnostics', route => route.fulfill({ status: 503 }), { times: 1 })
  const unavailable = receive()
  await openBad()
  assert.equal((await unavailable).status(), 503)
  await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    await openDocument(new File(['ok'], 'after.txt'))
  })
  assert.equal(await page.textContent('#plainText'), 'ok')
  assert.equal(requests.length, 6)
  await checkClientLimits(page)
  assert.deepEqual(errors, [])
  await checkRedirectAndFallback(page, requests)
  // WebKit 也把浏览器主动阻止的 307 报为 pageerror。只容许本次回环地址的这一条提示。
  const blocked = '/' + new URL(page.url()).host + endpoint + ' due to access control checks.'
  assert.deepEqual(errors, channel === 'webkit' && errors.length ? [blocked] : [])
  if (useProxy) {
    await checkProxy(base)
  }
  console.log(
    '[通过]',
    channel,
    useProxy ? 'Nginx 反代' : '本机同源接收器',
    '默认静默、部署开关、并发编号、脱敏、警告、SDK、限流、重定向和故障降级',
  )
} finally {
  await browser?.close()
  await stopProxy()
  for (const service of [server, receiver]) {
    service.close()
    service.closeAllConnections()
  }
  await rm(root, { recursive: true, force: true })
}
