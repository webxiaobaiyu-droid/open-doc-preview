import assert from 'node:assert/strict'
import { test } from 'node:test'
import preview, { createViewer, displayOptionKeys } from '../../dist/sdk/index.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
const origin = 'https://preview.example.test'
const result = { format: 'docx', engine: 'js', pages: 3, warnings: [] }
const position = {
  documentId: 'report-v1',
  format: 'docx',
  kind: 'pages',
  page: 2,
  x: 0,
  y: 0,
  zoom: 'fit',
}

// 最小 DOM 和消息通道仅验证 SDK 调用约定，不提供文档解析或浏览器渲染。
function host(t, options = {}) {
  const sent = []
  const listeners = new Set()
  let removed = 0
  const frame = {
    contentWindow: {
      postMessage: (message, target) => sent.push({ ...structuredClone(message), target }),
    },
    style: {},
    remove: () => {
      removed++
    },
  }
  const container = { append: child => assert.equal(child, frame) }
  const values = {
    document: {
      baseURI: 'https://host.example.test/portal/index.html',
      querySelector: selector => (selector === '#host' ? container : null),
      createElement: tag => {
        assert.equal(tag, 'iframe')
        return frame
      },
    },
    window: {
      addEventListener: (type, listener) => {
        assert.equal(type, 'message')
        listeners.add(listener)
      },
      removeEventListener: (type, listener) => {
        assert.equal(type, 'message')
        listeners.delete(listener)
      },
    },
    location: { origin: 'https://host.example.test' },
  }
  const previous = new Map(
    Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  )
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  let viewer = null
  t.after(() => {
    viewer?.destroy()
    for (const [key, descriptor] of previous) {
      if (descriptor) {
        Object.defineProperty(globalThis, key, descriptor)
      } else {
        delete globalThis[key]
      }
    }
  })
  viewer = createViewer('#host', { baseUrl: origin + '/preview/index.html', ...options })
  const emit = (data, overrides = {}) => {
    for (const receive of listeners) {
      receive({ source: frame.contentWindow, origin, data: { protocol: 1, ...data }, ...overrides })
    }
  }
  const reply = (request, value, error) =>
    emit({
      type: request.type + ':result',
      requestId: request.requestId,
      result: value,
      ...(error && { error }),
    })
  return {
    viewer,
    sent,
    frame,
    emit,
    reply,
    removed: () => removed,
    listenerCount: () => listeners.size,
  }
}

test('SDK 可无 DOM 导入，默认入口及旧显示字段保留', () => {
  assert.equal(globalThis.document, undefined)
  assert.equal(globalThis.window, undefined)
  assert.equal(preview, createViewer)
  assert.equal(Object.isFrozen(displayOptionKeys), true)
  for (const key of [
    'toolbar',
    'sidebar',
    'zoom',
    'continuous',
    'showReview',
    'timeout',
    'engineWaitMs',
  ]) {
    assert.ok(displayOptionKeys.includes(key), key)
  }
  assert.throws(() => createViewer('#host'), /浏览器/)
})

test('协议 1 就绪后发送排队请求，校验来源、窗口及回执类型', async t => {
  const { viewer, sent, frame, emit, reply } = host(t)
  const opened = viewer.open('./private/42', {
    fileName: 'a.docx',
    headers: { Authorization: 'Bearer local' },
  })
  assert.equal(viewer.element, frame)
  for (const override of [
    { origin: 'https://other.example.test' },
    { source: {} },
    { data: { type: 'ready', protocol: 2 } },
  ]) {
    emit({ type: 'ready' }, override)
  }
  await tick()
  assert.deepEqual(sent, [])
  emit({ type: 'ready' })
  await viewer.ready
  await tick()
  assert.equal(sent.length, 1)
  const request = sent[0]
  assert.equal(request.type, 'open')
  assert.equal(request.protocol, 1)
  assert.equal(Number.isSafeInteger(request.requestId) && request.requestId > 0, true)
  assert.equal(request.target, origin)
  assert.equal(request.source, 'https://host.example.test/portal/private/42')
  assert.equal(request.options.headers.Authorization, 'Bearer local')
  assert.doesNotMatch(frame.src, /private|Authorization|Bearer/)
  let settled = false
  void opened.then(() => {
    settled = true
  })
  emit({ type: 'search:result', requestId: request.requestId, result })
  reply({ ...request, requestId: request.requestId + 1 }, result)
  await tick()
  assert.equal(settled, false)
  reply(request, result)
  assert.deepEqual(await opened, result)
})

test('URL 与字节视图沿用宿主地址和选中区间，不转移宿主缓冲区', async t => {
  const { viewer, sent, emit, reply } = host(t)
  emit({ type: 'ready' })
  await viewer.ready
  const source = new Uint8Array([1, 2, 3, 4, 5])
  const opening = viewer.open(new DataView(source.buffer, 1, 3), { fileName: 'a.doc' })
  await tick()
  const bytes = sent.at(-1)
  assert.ok(bytes.source instanceof ArrayBuffer)
  assert.deepEqual([...new Uint8Array(bytes.source)], [2, 3, 4])
  source[1] = 9
  assert.deepEqual([...new Uint8Array(bytes.source)], [2, 3, 4])
  assert.equal(source.buffer.byteLength, 5)
  reply(bytes, result)
  await opening
  const url = viewer.open(new URL('https://files.example.test/a.doc'))
  await tick()
  assert.equal(sent.at(-1).source, 'https://files.example.test/a.doc')
  reply(sent.at(-1), result)
  await url
})

test('旧导航、查找、配置、续读和取消调用保留命令参数及返回值', async t => {
  const { viewer, sent, emit, reply } = host(t)
  emit({ type: 'ready' })
  await viewer.ready
  const cases = [
    ['nextPage', [], {}, undefined],
    ['prevPage', [], {}, undefined],
    ['goToPage', [2], { page: 2 }, undefined],
    ['selectSheet', ['预算'], { sheet: '预算' }, undefined],
    ['goToCell', [1, 'B4'], { sheet: 1, address: 'B4' }, undefined],
    ['zoom', ['fit'], { value: 'fit' }, undefined],
    ['search', ['年报'], { query: '年报', occurrence: 1 }, { current: 1, total: 2, page: 2 }],
    ['search', ['年报', 2], { query: '年报', occurrence: 2 }, { current: 2, total: 2, page: 3 }],
    ['getPosition', [], {}, position],
    ['restorePosition', [position], { position }, undefined],
    [
      'setOptions',
      [{ toolbar: false, sidebar: undefined }],
      { options: { toolbar: false, sidebar: undefined } },
      undefined,
    ],
    ['cancel', [], {}, undefined],
  ]
  const ids = []
  for (const [method, args, fields, value] of cases) {
    const promise = viewer[method](...args)
    await tick()
    const request = sent.at(-1)
    const type = method === 'setOptions' ? 'configure' : method
    assert.deepEqual(request, {
      protocol: 1,
      requestId: request.requestId,
      type,
      ...fields,
      target: origin,
    })
    ids.push(request.requestId)
    reply(request, value)
    assert.deepEqual(await promise, value)
  }
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(
    ids,
    [...ids].sort((a, b) => a - b),
  )
})

test('加载事件、退订及错误 code/name/message 保留', async t => {
  const { viewer, emit, reply, sent } = host(t)
  const events = []
  const off = viewer.on('loaded', value => events.push(value))
  const errors = []
  viewer.on('error', issue => errors.push(issue))
  emit({ type: 'ready' })
  await viewer.ready
  emit({ type: 'loaded', detail: result })
  off()
  off()
  emit({ type: 'loaded', detail: result })
  assert.deepEqual(events, [result])
  const issue = { name: 'PreviewError', code: 'AUTH_FAILED', message: 'local test' }
  const opening = viewer.open('/private.docx')
  await tick()
  const rejected = assert.rejects(
    opening,
    error =>
      error instanceof Error &&
      error.name === issue.name &&
      error.code === issue.code &&
      error.message === issue.message,
  )
  reply(sent.at(-1), undefined, issue)
  await rejected
  emit({ type: 'error', detail: issue })
  assert.equal(errors[0] instanceof Error, true)
  assert.equal(errors[0].code, issue.code)
  assert.equal(errors[0].message, issue.message)
})

test('销毁中止在途请求、移除监听和 iframe，重复销毁安全', async t => {
  const { viewer, emit, removed, listenerCount } = host(t)
  emit({ type: 'ready' })
  await viewer.ready
  const pending = assert.rejects(viewer.open('/a.docx'), { code: 'ABORTED' })
  await tick()
  assert.equal(viewer.destroy(), undefined)
  assert.equal(viewer.destroy(), undefined)
  await pending
  assert.equal(removed(), 1)
  assert.equal(listenerCount(), 0)
  await assert.rejects(viewer.nextPage(), { code: 'ABORTED' })
})

test('就绪前卸载会拒绝 ready 与排队调用', async t => {
  const { viewer, sent } = host(t)
  const ready = assert.rejects(viewer.ready, { code: 'ABORTED' })
  const queued = assert.rejects(viewer.nextPage(), { code: 'ABORTED' })
  viewer.destroy()
  await Promise.all([ready, queued])
  assert.deepEqual(sent, [])
})
