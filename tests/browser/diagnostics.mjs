import assert from 'node:assert/strict'
import { resolve } from 'node:path'

function checkEntries(entries) {
  const fields = [
    'id',
    'level',
    'stage',
    'elapsedMs',
    'durationMs',
    'format',
    'phase',
    'code',
    'warningCount',
  ]
  const times = new Map()
  for (const entry of entries) {
    assert.ok(Object.keys(entry).every(key => fields.includes(key)))
    assert.ok(Number.isSafeInteger(entry.id) && entry.id > 0)
    assert.ok(Number.isFinite(entry.elapsedMs) && entry.elapsedMs >= 0)
    assert.ok(entry.durationMs >= 0)
    assert.equal(entry.durationMs, entry.elapsedMs - (times.get(entry.id) ?? 0))
    times.set(entry.id, entry.elapsedMs)
  }
  assert.doesNotMatch(JSON.stringify(entries), /private-|sha256-|GB18030|https?:|Bearer/)
}

export async function checkDiagnostics(page) {
  const local = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const { setDiagnosticLevel, getDiagnostics, clearDiagnostics } = await import('/diagnostics.js')
    const { PreviewError } = await import('/errors.js')
    const file = new File(['private-text'], 'private-name.txt')
    const invalid = new File(['private-text'], 'private-name.private')
    await openDocument(file)
    await openDocument(invalid)
    const silent = getDiagnostics()

    setDiagnosticLevel('debug')
    const marks = []
    await openDocument(file, 'text', stage => marks.push(stage))
    const copy = getDiagnostics()
    copy.pop()
    const debug = getDiagnostics()
    // 只清空当前列表会让同一打开任务后续的节点重新出现。
    await openDocument(file, 'text', stage => {
      if (stage === 'read') {
        clearDiagnostics()
      }
    })
    const cleared = getDiagnostics()

    setDiagnosticLevel('error')
    await openDocument(file, 'text', () => {
      throw new PreviewError('private-message', { code: 'private-code' })
    })
    const failures = getDiagnostics()
    for (let i = 0; i < 200; i++) {
      await openDocument(invalid)
    }
    const bounded = getDiagnostics()
    setDiagnosticLevel('off')
    await openDocument(file)
    const disabled = getDiagnostics()
    setDiagnosticLevel('info')
    await openDocument(file)
    return {
      silent,
      marks,
      debug,
      cleared,
      failures,
      bounded,
      disabled,
      beforeSdk: getDiagnostics(),
    }
  })
  assert.deepEqual(local.silent, [])
  assert.deepEqual(local.marks, ['read', 'parse', 'layout', 'decode', 'paint'])
  assert.deepEqual(
    local.debug.map(entry => entry.stage),
    ['start', ...local.marks],
  )
  assert.ok(local.debug.slice(1).every(entry => entry.format === 'txt'))
  assert.deepEqual(local.cleared, [])
  assert.equal(local.failures.length, 1)
  assert.equal(local.failures[0].code, 'INVALID_DOCUMENT')
  assert.equal(local.failures[0].phase, 'parse')
  assert.equal(local.bounded.length, 200)
  assert.ok(
    local.bounded.every(
      (entry, i) =>
        entry.id === local.failures[0].id + i + 1 && entry.code === 'UNSUPPORTED_FORMAT',
    ),
  )
  assert.deepEqual(local.disabled, [])
  assert.deepEqual(
    local.beforeSdk.map(entry => entry.stage),
    ['read', 'parse', 'paint'],
  )
  checkEntries([...local.debug, ...local.failures, ...local.bounded, ...local.beforeSdk])

  await page.route('**/diagnostics-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  const sdk = await page.evaluate(async () => {
    const { createViewer } = await import('/diagnostics-sdk.js')
    const { getDiagnostics } = await import('/diagnostics.js')
    const mount = document.createElement('div')
    document.body.append(mount)
    const viewer = createViewer(mount, { baseUrl: '/index.html' })
    const other = createViewer(mount, { baseUrl: '/index.html', logLevel: 'debug' })
    const events = []
    const stop = viewer.on('log', entry => events.push(entry))
    const code = promise =>
      promise.then(
        () => null,
        error => error.code,
      )
    const file = new File(['private-text'], 'private-name.txt')
    const broken = new File(['private-text'], 'private-name.docx')
    try {
      await viewer.open(file)
      await code(viewer.open(broken))
      await other.open(file)
      const silent = await viewer.getDiagnostics()
      const invalid = await code(viewer.setOptions({ logLevel: 'trace' }))
      await viewer.setOptions({ logLevel: 'info' })
      await viewer.open('/walk.txt?token=private-url', {
        fileName: 'private-name.txt',
        documentId: 'private-id',
        headers: { Authorization: 'Bearer private-token' },
      })
      await viewer.search('private-query')
      const info = await viewer.getDiagnostics()
      await viewer.clearDiagnostics()
      const cleared = await viewer.getDiagnostics()
      await viewer.setOptions({ logLevel: 'warn' })
      // GB18030 触发编码警告，只应上报数量。
      await viewer.open(new Uint8Array([0xd6, 0xd0]), { fileName: 'private-name.txt' })
      const frame = viewer.element.contentWindow
      const original = frame.fetch
      const slow = '/private-slow.txt'
      frame.fetch = (_, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      const cancel = code(viewer.open(slow))
      await viewer.cancel()
      const replace = code(viewer.open(slow))
      await viewer.open(file)
      const timeout = await code(viewer.open(slow, { timeout: 25 }))
      frame.fetch = original
      await viewer.setOptions({ logLevel: 'error' })
      await code(viewer.open(broken))
      await code(viewer.open(file, { documentId: '' }))
      const failures = await viewer.getDiagnostics()
      stop()
      await code(viewer.open(broken))
      const afterStop = await viewer.getDiagnostics()
      await viewer.setOptions({ logLevel: undefined })
      await code(viewer.open(broken))
      return {
        silent,
        invalid,
        info,
        cleared,
        failures,
        events,
        afterStop,
        codes: [await cancel, await replace, timeout],
        disabled: await viewer.getDiagnostics(),
        other: await other.getDiagnostics(),
        standalone: getDiagnostics(),
      }
    } finally {
      viewer.destroy()
      other.destroy()
      mount.remove()
    }
  })
  assert.deepEqual(sdk.silent, [])
  assert.equal(sdk.invalid, 'INVALID_ARGUMENT')
  assert.deepEqual(
    sdk.info.map(entry => entry.stage),
    ['read', 'parse', 'paint'],
  )
  assert.deepEqual(sdk.cleared, [])
  assert.deepEqual(sdk.codes, ['ABORTED', 'ABORTED', 'TIMEOUT'])
  assert.deepEqual(
    sdk.failures.map(entry => [entry.level, entry.stage, entry.code ?? entry.warningCount]),
    [
      ['warn', 'warnings', 1],
      ['warn', 'cancel', 'ABORTED'],
      ['warn', 'cancel', 'ABORTED'],
      ['error', 'error', 'TIMEOUT'],
      ['error', 'error', 'INVALID_DOCUMENT'],
      ['error', 'error', 'INVALID_ARGUMENT'],
    ],
  )
  assert.deepEqual(sdk.events, [...sdk.info, ...sdk.failures])
  assert.equal(sdk.afterStop.length, sdk.failures.length + 1)
  assert.deepEqual(sdk.disabled, [])
  assert.deepEqual(
    sdk.other.map(entry => entry.stage),
    local.debug.map(entry => entry.stage),
  )
  assert.deepEqual(sdk.standalone, local.beforeSdk)
  checkEntries(sdk.events)
  checkEntries(sdk.other)
}
