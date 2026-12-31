import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { checkLargeSdk, serveLarge } from './large-sdk.mjs'
import { checkHostCache } from './host-cache.mjs'
import { chromium } from 'playwright-core'
import { createWebServer, mime } from '../helpers/server.mjs'

const sample = await readFile('dist/web/sample.docx')
let interrupted = false
let unauthorized = 0
const api = createServer(async (request, response) => {
  if (request.url.startsWith('/large/')) {
    return serveLarge(request, response)
  }
  switch (new URL(request.url, 'http://localhost').pathname) {
    case '/':
      return response
        .writeHead(200, { 'Content-Type': mime['.html'] })
        .end('<main style="display:flex;height:600px"></main>')
    case '/sdk/index.js':
      return response
        .writeHead(200, { 'Content-Type': mime['.js'] })
        .end(await readFile('dist/sdk/index.js'))
    case '/private':
      if (request.headers.authorization !== 'Bearer test') {
        return response.writeHead(401).end()
      }
      return response.end(sample)
    case '/slow.pdf':
    case '/slow.md':
    case '/slow.docx': {
      const timer = setTimeout(() => response.end(sample), 1000)
      response.on('close', () => clearTimeout(timer))
      return
    }
    case '/blocked.docx':
      unauthorized++
      return response.end(sample)
    case '/stream.csv':
      response.write('a,b')
      return response.end(',')
    case '/stream.markdown':
      response.write(Buffer.alloc(2 * 1024 * 1024, 32))
      return response.end('x')
    case '/stream.xlsx': {
      // 不发送 Content-Length，达到上限后继续保持连接，确认客户端会主动断开。
      const chunk = Buffer.alloc(1024 * 1024)
      response.on('close', () => {
        interrupted = true
      })
      for (let i = 0; i < 17; i++) {
        response.write(chunk)
      }
      return
    }
    default:
      return response.writeHead(404).end()
  }
})
const allowed = createWebServer()
const denied = createWebServer()
const servers = [api, allowed, denied]
let browser
try {
  for (const server of servers) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }
  const [host, other, blocked] = servers.map(server => 'http://127.0.0.1:' + server.address().port)
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  const page = await browser.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => requests.push(req.url()))
  await page.route(host + '/web/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (/^\/web\/(?:pdf-assets\/\w+\/)?[\w-]+(?:\.[\w-]+)+$/.test(path)) {
      await route.fulfill({ path: 'dist' + path })
    } else {
      await route.abort()
    }
  })
  await page.route(other + '/hosts.js', route =>
    route.fulfill({
      contentType: mime['.js'],
      body:
        'export const parentOrigins = [' +
        JSON.stringify(host) +
        '];export const publicFileOrigins=[location.origin]',
    }),
  )
  await page.goto(host + '/?business=42')
  await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const host = document.querySelector('main')
    window.one = createViewer(host, { toolbar: false, sidebar: false, zoom: 125 })
    window.two = createViewer(host)
    await Promise.all([window.one.ready, window.two.ready])
  })
  assert.ok(!requests.some(url => /\.(docx?|xlsx?|pptx?|pdf|md|markdown|txt|csv|png)$/.test(url)))
  const check = await page.evaluate(
    async ({ other, blocked }) => {
      const { createViewer } = await import('/sdk/index.js')
      const { one, two } = window
      const a = one.element.contentDocument
      const b = two.element.contentDocument
      const status = v => v.element.contentDocument.getElementById('zoom').textContent
      const errorCode = promise =>
        promise.then(
          () => 'resolved',
          e => e.code,
        )
      const result = {}
      const bytes = await (await fetch('/web/sample.docx')).arrayBuffer()
      const doc = new File([bytes], 'sample.docx')
      const xls = new File([await (await fetch('/web/sheet.xlsx')).blob()], 'sheet.xlsx')
      const [word, sheet] = await Promise.all([one.open(doc), two.open(xls)])
      result.engine = word.engine
      result.initial = [
        word.format,
        sheet.format,
        status(one),
        a.querySelector('aside').hidden,
        a.querySelector('main').clientHeight > 400,
      ]
      // 在第二个实例中由查找触发切表，验证宿主只收到一次切表事件且第一个实例保持原状。
      const switches = []
      const stopWatching = two.on('sheetChange', event => switches.push(event.sheet))
      b.querySelector('#find').click()
      const query = b.querySelector('#query')
      query.value = '原表序号'
      query.dispatchEvent(new Event('input'))
      await two.zoom(100)
      stopWatching()
      result.find = [
        switches,
        b.querySelector('#matchAddress').textContent,
        a.querySelector('#findbar').hidden,
      ]
      b.querySelector('#closeFind').click()
      await two.selectSheet(1)
      const changes = []
      const off = one.on('pageChange', e => changes.push(e.page))
      one.element.contentWindow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
      await one.zoom(120)
      off()
      await one.goToPage(3)
      await two.zoom(110)
      result.keys = [changes, a.querySelector('#page').value, status(one), status(two)]

      // 无工具栏的 iframe 内滚动和宿主翻页共用页码。等待滚动帧处理完再发下一条指令。
      const workspace = a.querySelector('#workspace')
      const frame = () =>
        new Promise(resolve => one.element.contentWindow.requestAnimationFrame(resolve))
      const settle = async () => {
        await frame()
        await frame()
      }
      const events = []
      const otherEvents = []
      const stopPages = one.on('pageChange', ({ page, total }) => events.push([page, total]))
      const stopOther = two.on('pageChange', e => otherEvents.push(e.page))
      workspace.scrollTop = 0
      await settle()
      workspace.scrollTop = 64
      await settle()
      workspace.scrollTop = workspace.scrollHeight
      await settle()
      await one.prevPage()
      await settle()
      // 重复定位同一页也让宿主收齐前面滚动帧发出的消息。
      await one.goToPage(2)
      stopPages()
      stopOther()
      const paper = a.querySelector('#paper').getBoundingClientRect()
      const area = workspace.getBoundingClientRect()
      result.scroll = {
        events,
        otherEvents,
        current: a.querySelector('#page').value,
        visible: paper.top < area.bottom && paper.bottom > area.top,
        contained: a.scrollingElement.scrollHeight === a.scrollingElement.clientHeight,
        sheetUnchanged: b.querySelector('[aria-selected=true]').textContent === sheet.sheets[0],
      }
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'drop.docx'))
      const dropped = new Promise(resolve => one.on('loaded', resolve))
      one.element.contentWindow.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
      await dropped
      result.drop = [
        a.querySelector('#filename').textContent,
        b.querySelector('#filename').textContent,
      ]
      const text = a.querySelector('#pageText').textContent
      const same = []
      for (const source of [
        new Blob([bytes]),
        bytes,
        new Uint8Array(bytes),
        new URL('/web/sample.docx', location.origin),
      ]) {
        const opened = await one.open(source, { fileName: 'test.docx' })
        same.push(opened.pages === word.pages && text === a.querySelector('#pageText').textContent)
      }
      result.inputs = same
      const errors = []
      one.on('error', e => errors.push(e.code))
      result.rejects = [
        await errorCode(one.open(bytes)),
        await errorCode(one.open(doc, { timeout: -1 })),
        await errorCode(one.open('/private', { fileName: 'sample.docx' })),
        await errorCode(one.open(other + '/sample.docx')),
        await errorCode(one.open('/stream.xlsx', { timeout: 5000 })),
        await errorCode(one.open('/slow.docx', { timeout: 25 })),
      ]
      result.errors = errors
      await one.open('/private', {
        fileName: 'test.docx',
        headers: { Authorization: 'Bearer test' },
      })
      await one.nextPage()
      const old = a.querySelector('#paper').toDataURL()
      const pending = errorCode(one.open('/slow.docx'))
      await one.cancel()
      result.cancel = [await pending, old === a.querySelector('#paper').toDataURL()]
      const stale = errorCode(one.open('/slow.docx'))
      await one.open(xls)
      result.stale = await stale
      const destroyed = errorCode(one.open('/slow.docx'))
      await one.zoom(130)
      one.destroy()
      one.destroy()
      await two.selectSheet(2)
      result.destroy = [
        await destroyed,
        !one.element.isConnected,
        b.querySelector('[aria-selected=true]').textContent === sheet.sheets[1],
      ]
      const early = createViewer('main')
      const opening = errorCode(early.open(doc))
      const cancelling = early.cancel()
      await cancelling
      result.early = await opening
      early.destroy()
      const late = createViewer('main')
      late.destroy()
      result.late = await errorCode(late.ready)
      // 发送者即使同源，也必须是直接父窗口。畸形请求不应启动下载。
      const command = {
        type: 'open',
        requestId: 100,
        protocol: 1,
        source: location.origin + '/blocked.docx',
      }
      const child = two.element.contentWindow
      for (const data of [
        { ...command, protocol: 0 },
        { ...command, requestId: '100' },
      ]) {
        child.postMessage(data, location.origin)
      }
      child.dispatchEvent(
        new MessageEvent('message', { data: command, origin: location.origin, source: child }),
      )
      await two.zoom(100)
      result.invalid = await Promise.all(
        [
          two.selectSheet(NaN),
          two.zoom('large'),
          two.goToPage('1'),
          two.setOptions({ toolbar: 'false' }),
          two.open('/blocked.docx', { headers: { Accept: 1 } }),
          two.open(42),
        ].map(errorCode),
      )
      two.destroy()
      const cross = createViewer('main', { baseUrl: other + '/index.html' })
      result.cross = (await cross.open(doc)).format
      cross.destroy()
      const untrusted = document.createElement('iframe')
      untrusted.src =
        blocked + '/index.html?blank=true&parentOrigin=' + encodeURIComponent(location.origin)
      const loaded = new Promise(resolve => {
        untrusted.onload = resolve
      })
      document.body.append(untrusted)
      await loaded
      untrusted.contentWindow.postMessage(command, blocked)
      const refused = createViewer('main', { baseUrl: blocked + '/index.html', readyTimeout: 200 })
      result.refused = await errorCode(refused.ready)
      untrusted.remove()
      result.clean = location.search === '?business=42' && !document.querySelector('iframe')
      return result
    },
    { other, blocked },
  )
  const rejects = [
    'UNSUPPORTED_FORMAT',
    'INVALID_ARGUMENT',
    'AUTH_FAILED',
    'NETWORK_ERROR',
    'FILE_TOO_LARGE',
    'TIMEOUT',
  ]
  assert.deepEqual(check, {
    engine: 'js',
    initial: ['docx', 'xlsx', '125%', true, true],
    find: [[2], '待核对点位!A1', true],
    keys: [[2], '3', '120%', '110%'],
    scroll: {
      events: [
        [1, 3],
        [3, 3],
        [2, 3],
      ],
      otherEvents: [],
      current: '2',
      visible: true,
      contained: true,
      sheetUnchanged: true,
    },
    drop: ['drop.docx', 'sheet.xlsx'],
    inputs: [true, true, true, true],
    rejects,
    errors: rejects,
    cancel: ['ABORTED', true],
    stale: 'ABORTED',
    destroy: ['ABORTED', true, true],
    early: 'ABORTED',
    late: 'ABORTED',
    invalid: Array(6).fill('INVALID_ARGUMENT'),
    cross: 'docx',
    refused: 'READY_TIMEOUT',
    clean: true,
  })
  assert.ok(interrupted)
  assert.ok(!requests.some(url => url.includes('Bearer')))
  await checkReading(page)
  await (await import('../browser/locations.mjs')).checkLocationSdk(page)
  await (await import('../browser/attachments.mjs')).checkAttachmentSdk(page)
  await checkLargeSdk(page)
  await checkSlowDocument(page)
  assert.ok(!requests.some(url => new URL(url).pathname.endsWith('/layout.wasm')))
  await checkPendingReads(page)
  await checkHostScroll(page)
  await page.goto(
    host + '/web/index.html?url=/web/sample.docx&toolbar=false&sidebar=false&zoom=130',
  )
  await page.waitForFunction(() => document.querySelector('#zoom').textContent === '130%')
  assert.equal(await page.isVisible('nav'), false)
  assert.equal(await page.isVisible('aside'), false)
  await page.goto(other + '/index.html?url=' + encodeURIComponent(host + '/blocked.docx'))
  await page.locator('#error').waitFor()
  assert.equal(unauthorized, 0)
  assert.deepEqual(errors, [])
  await checkHostCache(browser)
  console.log(
    '[通过] 多实例、滚动页码同步、键盘和拖放隔离、输入一致性、鉴权和跨域、超限断流、取消和销毁、iframe 授权、PDF 和 Markdown 互切',
  )
} finally {
  await browser?.close()
  for (const server of servers) {
    server.close()
    server.closeAllConnections()
  }
}

async function checkReading(page) {
  const result = await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const reader = createViewer('main')
    const loaded = []
    const errors = []
    const pages = []
    reader.on('loaded', doc => loaded.push(doc))
    reader.on('error', error => errors.push(error.code))
    reader.on('pageChange', detail => pages.push(detail.page))
    const code = promise =>
      promise.then(
        () => 'resolved',
        error => error.code,
      )
    const bytes = await (await fetch('/web/report.pdf')).arrayBuffer()
    const pdf = await reader.open(bytes, { fileName: '指南.PDF' })
    const view = reader.element.contentDocument
    await reader.goToPage(2)
    const pending = code(reader.open('/slow.md'))
    await reader.cancel()
    const cancelled = await pending
    const invalid = await code(reader.open(new Uint8Array([255]), { fileName: '乱码.md' }))
    const oldPage = view.querySelector('#page').value
    const md = await reader.open(new URL('/web/guide.md', location.href))
    const failed = await code(reader.open(new Blob(['bad']), { fileName: '错误.pdf' }))
    const oldHeading = view.querySelector('#markdown h1').textContent
    const rejected = await code(reader.goToPage(1))
    const replaced = code(reader.open('/slow.pdf'))
    const source = new TextEncoder().encode('# 速记')
    const alias = await reader.open(source, { fileName: '速记.MARKDOWN' })
    const title = view.querySelector('#markdown h1').textContent
    const limit = 100 * 1024 * 1024
    const tooLarge = [
      await code(reader.open('/stream.markdown')),
      await code(reader.open(new File([new Uint8Array(limit + 1)], '大图.pdf'))),
    ]
    const final = await reader.open('/web/report.pdf')
    const stale = await replaced
    reader.destroy()
    return {
      loaded,
      opened: [pdf, md, alias, final],
      errors,
      pages,
      cancelled,
      invalid,
      oldPage,
      failed,
      oldHeading,
      rejected,
      title,
      tooLarge,
      stale,
    }
  })
  assert.deepEqual(result.loaded, result.opened)
  assert.deepEqual(
    result.opened.map(doc => doc.format),
    ['pdf', 'md', 'md', 'pdf'],
  )
  for (const doc of result.opened) {
    assert.equal(doc.engine, 'js')
    assert.equal(doc.pages, doc.format === 'pdf' ? 3 : undefined)
    assert.equal(doc.sheets, undefined)
    assert.ok(Array.isArray(doc.warnings))
  }
  assert.deepEqual(result.tooLarge, ['FILE_TOO_LARGE', 'FILE_TOO_LARGE'])
  assert.deepEqual([result.invalid, result.failed], ['INVALID_DOCUMENT', 'INVALID_DOCUMENT'])
  assert.deepEqual(result.errors, [result.invalid, result.failed, ...result.tooLarge])
  assert.deepEqual([result.cancelled, result.stale], ['ABORTED', 'ABORTED'])
  assert.deepEqual(result.pages, [1, 2, 1])
  assert.equal(result.rejected, 'INVALID_ARGUMENT')
  assert.equal(result.oldPage, '2')
  assert.equal(result.oldHeading, '给网页加上文档预览')
  assert.equal(result.title, '速记')
}

async function checkSlowDocument(page) {
  // 真实请求至少挂起 1.8 秒，记录 open 结束时响应是否已经放行。
  let requests = 0
  let released = false
  const path = '**/web/slow.docx'
  await page.route(path, async route => {
    requests++
    await new Promise(resolve => setTimeout(resolve, 1800))
    released = true
    await route.fulfill({ path: 'dist/web/sample.docx' })
  })
  await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const viewers = [0, 1].map(() => createViewer(document.body))
    const sheet = await (await fetch('/web/sheet.xlsx')).blob()
    const doc = await (await fetch('/web/sample.docx')).blob()
    await Promise.all(viewers.map(v => v.open(sheet, { fileName: 'old.xlsx' })))
    window.slow = { viewers, doc }
  })
  assert.equal(requests, 0)
  const result = await page.evaluate(async () => {
    const { viewers } = window.slow
    const start = performance.now()
    const elapsed = () => Math.round(performance.now() - start)
    const opens = viewers.map((v, i) =>
      v.open('/web/slow.docx', { timeout: i ? 0 : 100 }).then(
        r => [r.format, elapsed()],
        e => [e.code, elapsed()],
      ),
    )
    await new Promise(resolve => setTimeout(resolve, 150))
    await viewers[1].cancel()
    const codes = await Promise.all(opens)
    const files = viewers.map(v => v.element.contentDocument.querySelector('#filename').textContent)
    return { codes, files }
  })
  console.log('慢文档响应前', !released, result)
  assert.deepEqual(
    result.codes.map(([code]) => code),
    ['TIMEOUT', 'ABORTED'],
  )
  assert.deepEqual(result.files, ['old.xlsx', 'old.xlsx'])
  assert.equal(released, false)
  assert.equal(requests, 2)
  const recovery = await page.evaluate(async () => {
    const {
      viewers: [one, two],
      doc,
    } = window.slow
    const stale = two.open(doc, { fileName: 'stale.docx' }).catch(e => e.code)
    const fresh = two.open('/web/guide.md')
    return [
      (await one.open(doc, { fileName: 'recovery.docx' })).engine,
      await stale,
      (await fresh).format,
    ]
  })
  assert.deepEqual(recovery, ['js', 'ABORTED', 'md'])
  assert.equal(released, false)
  await page.waitForTimeout(1850)
  const final = await page.evaluate(async () => {
    const {
      viewers: [one, two],
      doc,
    } = window.slow
    const status = [
      one.element.contentDocument.querySelector('#engine').textContent,
      two.element.contentDocument.querySelector('#filename').textContent,
      (await one.open(doc, { fileName: 'again.docx' })).engine,
    ]
    one.destroy()
    two.destroy()
    delete window.slow
    return status
  })
  assert.deepEqual(final, ['JavaScript', 'guide.md', 'js'])
  assert.equal(requests, 2)
  await page.unroute(path)
}

async function checkHostScroll(page) {
  const positions = await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const host = document.createElement('div')
    host.style.cssText = 'width:320px;height:480px;margin-top:2300px'
    document.body.append(host)
    window.scrollTo(0, 0)
    const viewer = createViewer(host)
    await viewer.open('/web/sheet.xlsx')
    const doc = viewer.element.contentDocument
    const tabs = doc.querySelector('#sheetTabs')
    const tools = doc.querySelector('#toolsToggle')
    tools.click()
    const position = () => {
      const tab = tabs.querySelector('[aria-selected=true]')
      const a = tabs.getBoundingClientRect()
      const b = tab.getBoundingClientRect()
      return [
        window.scrollY,
        tab.textContent,
        b.width > 0 && b.left >= a.left - 1 && b.right <= a.right + 1,
      ]
    }
    const result = [position()]
    await viewer.selectSheet(3)
    result.push(position())
    doc.querySelector('#find').click()
    const query = doc.querySelector('#query')
    query.value = '原表序号'
    query.dispatchEvent(new Event('input'))
    await viewer.zoom(110)
    tools.click()
    result.push(position())
    viewer.destroy()
    host.remove()
    return result
  })
  assert.deepEqual(positions, [
    [0, '城市漫步点位表', true],
    [0, '说明', true],
    [0, '待核对点位', true],
  ])
}

// 文件服务已收到请求，但在两次 open 都返回之前不发送正文。
async function checkPendingReads(page) {
  const gate = Promise.withResolvers()
  const pending = '**/pending-*.md'
  let received = 0
  let released = false
  await page.route(pending, async route => {
    received++
    await gate.promise
    await route.fulfill({ body: '# late' })
  })
  const timer = setTimeout(() => {
    released = true
    gate.resolve()
  }, 5000)
  try {
    await page.evaluate(async () => {
      const { createViewer } = await import('/sdk/index.js')
      window.readers = [createViewer(document.body), createViewer(document.body)]
      await Promise.all(window.readers.map(v => v.open('/web/guide.md')))
    })
    const requests = Promise.all([0, 1].map(i => page.waitForRequest('**/pending-' + i + '.md')))
    const results = page.evaluate(async () =>
      Promise.all(
        window.readers.map((v, i) =>
          v.open('/pending-' + i + '.md', { timeout: i ? 0 : 150 }).catch(e => e.code),
        ),
      ),
    )
    await requests
    await page.evaluate(() => window.readers[1].cancel())
    assert.deepEqual(await results, ['TIMEOUT', 'ABORTED'])
    assert.equal(received, 2)
    assert.equal(released, false)
    const old = await page.evaluate(() =>
      window.readers.map(v => {
        const name = v.element.contentDocument.querySelector('#filename').textContent
        v.destroy()
        return name
      }),
    )
    assert.deepEqual(old, ['guide.md', 'guide.md'])
  } finally {
    clearTimeout(timer)
    gate.resolve()
    await page.unroute(pending)
  }
}
