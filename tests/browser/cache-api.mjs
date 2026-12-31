import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export async function checkCacheApi(page) {
  const origin = new URL(page.url()).origin
  await page.route('**/cache-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  let config = {
    blank: true,
    cache: {
      readingPosition: true,
      files: true,
      preferences: true,
      annotations: true,
      maxCount: 2,
      maxAgeDays: 3,
      maxSizeMB: 4,
    },
  }
  await page.route('**/config.json', route => route.fulfill({ json: config }))
  await page.goto(origin + '/?blank=true')
  await page.setInputFiles('#file', 'dist/web/sample.docx')
  await page.waitForSelector('#paper')
  await page.click('#next')
  await page.click('#localTools')
  await page.waitForSelector('.localRecord')
  assert.equal(await page.isChecked('#localReading'), true)
  assert.equal(await page.isChecked('#localHistory'), true)
  await page.uncheck('#localHistory')
  await page.uncheck('#localFiles')
  await page.reload()
  await page.click('#localTools')
  assert.equal(await page.isChecked('#localFiles'), false)
  assert.equal(await page.isChecked('#localHistory'), false)
  assert.equal(await page.isChecked('#localReading'), true)
  assert.equal(await page.locator('.localRecord').count(), 0)
  await page.click('#closeLocal')
  const results = await page.evaluate(async () => {
    const { createViewer } = await import('/cache-sdk.js')
    const mount = document.body.appendChild(document.createElement('div'))
    const create = cache => createViewer(mount, { baseUrl: '/index.html', toolbar: false, cache })
    const code = promise =>
      promise.then(
        () => null,
        e => e.code,
      )
    const unscoped = create({ enabled: true, files: true })
    const before = await unscoped.getCacheInfo()
    const denied = await code(unscoped.clearCache())
    unscoped.destroy()
    const prefs = {
      namespace: 'member-a',
      readingPosition: true,
      files: true,
      enabled: true,
      maxCount: 10,
      maxAgeDays: 10,
      maxSizeMB: 8,
    }
    const viewer = create(prefs)
    const isolation = await viewer.getHistory()
    const bad = await code(viewer.setOptions({ cache: { maxCount: -1 } }))
    const header = viewer.element.src
    const doc = await (await fetch('/sample.docx')).blob()
    const file = new File([doc], 'first.docx')
    await viewer.open(file, { documentId: 'doc-v1' })
    await viewer.goToPage(2)
    const [item] = await viewer.getHistory()
    const stored = await viewer.getCacheInfo()
    await viewer.search('空结果回归词')
    const docView = viewer.element.contentDocument
    docView.querySelector('#toggleResults').click()
    const previousRange = docView.querySelector('#resultsRange').textContent
    await viewer.setOptions({ cache: { namespace: 'member-b' } })
    const other = await viewer.getCacheInfo()
    const emptyRange = docView.querySelector('#resultsRange').textContent
    const closed = await code(viewer.getPosition())
    const miss = await code(viewer.openCachedFile(item.key))
    await viewer.open(file, { documentId: 'doc-v1' })
    const firstPage = (await viewer.getPosition()).page
    await viewer.clearCache()
    await viewer.setOptions({ cache: { namespace: 'member-a' } })
    await viewer.openCachedFile(item.key)
    const restored = await viewer.getPosition()
    await viewer.setOptions({ limits: { maxPages: 1 } })
    const restricted = await code(viewer.openCachedFile(item.key))
    await viewer.setOptions({ limits: undefined })
    await viewer.clearCache('readingPosition')
    const positions = await viewer.getHistory()
    await viewer.openCachedFile(item.key)
    const reset = (await viewer.getPosition()).page
    await viewer.clearHistory(item.key)
    const retained = await viewer.getCacheInfo()
    await viewer.clearCache('files')
    await viewer.open('/report.pdf?token=private', {
      documentId: 'remote-v1',
      headers: { Authorization: 'Bearer private' },
    })
    const remote = await viewer.getCacheInfo()
    const remoteList = await viewer.getHistory()
    await viewer.open('/report.pdf')
    await viewer.goToPage(2)
    await viewer.open('/report.pdf')
    const noVersion = (await viewer.getPosition()).page
    await viewer.setOptions({ cache: { history: false } })
    await viewer.open(file, { documentId: 'hidden' })
    const hidden = await viewer.getHistory()
    await viewer.setOptions({ cache: { history: true, readingPosition: false } })
    await viewer.open(new Blob(['hello']), { fileName: 'second.txt', documentId: 'second' })
    const historyOnly = (await viewer.getHistory())[0]
    await viewer.setOptions({ cache: { enabled: false } })
    const disabled = await viewer.getCacheInfo()
    await viewer.setOptions({ cache: { enabled: true } })
    await viewer.clearCache()
    const empty = await viewer.getCacheInfo()
    viewer.destroy()
    return {
      before,
      denied,
      isolation,
      bad,
      header,
      stored,
      item,
      other,
      previousRange,
      emptyRange,
      closed,
      miss,
      firstPage,
      restored,
      restricted,
      positions,
      reset,
      retained,
      remote,
      remoteList,
      noVersion,
      hidden,
      historyOnly,
      disabled,
      empty,
    }
  })
  assert.equal(results.before.options.enabled, false)
  assert.equal(results.denied, 'INVALID_ARGUMENT')
  assert.deepEqual(results.isolation, [])
  assert.equal(results.bad, 'INVALID_ARGUMENT')
  assert.doesNotMatch(results.header, /member-a|cache=/)
  assert.equal(results.item.position.page, 2)
  assert.deepEqual(results.stored.options, {
    enabled: true,
    history: true,
    readingPosition: true,
    preferences: true,
    files: true,
    annotations: true,
    maxAgeDays: 3,
    maxCount: 2,
    maxSizeMB: 4,
  })
  assert.ok(results.stored.fileBytes > 0)
  assert.equal(results.stored.fileCount, 1)
  assert.equal(results.stored.historyCount, 1)
  assert.equal(results.other.historyCount + results.other.fileCount, 0)
  assert.ok(results.previousRange)
  assert.equal(results.emptyRange, '')
  assert.equal(results.closed, 'INVALID_ARGUMENT')
  assert.equal(results.miss, 'CACHE_MISS')
  assert.equal(results.firstPage, 1)
  assert.equal(results.restored.page, 2)
  assert.ok(results.restricted)
  assert.equal(results.positions.length, 1)
  assert.equal(results.positions[0].position, undefined)
  assert.equal(results.reset, 1)
  assert.equal(results.retained.historyCount, 0)
  assert.equal(results.retained.fileCount, 1)
  assert.equal(results.remote.fileCount, 0)
  assert.doesNotMatch(JSON.stringify(results.remoteList), /private|report.pdf|token/)
  assert.equal(results.noVersion, 1)
  assert.deepEqual(results.hidden, [])
  assert.equal(results.historyOnly.name, 'second.txt')
  assert.equal(results.historyOnly.position, undefined)
  assert.equal(results.disabled.options.enabled, false)
  assert.equal(results.empty.fileCount + results.empty.historyCount, 0)
  assert.equal(
    await page.evaluate(async () => (await import('/reading-history.js')).readingHistory().length),
    1,
  )

  config = { blank: true, cache: { files: false }, showHistory: false }
  await page.evaluate(async () => {
    const { createViewer } = await import('/cache-sdk.js')
    const mount = document.body.appendChild(document.createElement('div'))
    mount.style.cssText = 'position:fixed;inset:0;z-index:100'
    const v = (window.cacheViewer = createViewer(mount, {
      baseUrl: '/index.html',
      showSettings: true,
      showHistory: true,
      showReview: true,
      cache: {
        namespace: 'notes-1',
        files: true,
        annotations: true,
        preferences: true,
        readingPosition: true,
      },
    }))
    await v.open(new File(['first'], 'notes.txt'), { documentId: 'notes-v1' })
  })
  const frame = page.frameLocator('iframe')
  await frame.locator('#localTools').click()
  assert.equal(await frame.locator('#historySection').isHidden(), true)
  assert.equal(await frame.locator('#localFiles').isChecked(), false)
  await frame.locator('#closeLocal').click()
  await frame.locator('#theme').click()
  await frame.locator('#review').click()
  await frame.locator('#noteText').fill('用户一')
  await frame.locator('#addNote').click()
  assert.match(await frame.locator('#noteStorage').textContent(), /已保存/)
  for (const [namespace, count, dark] of [
    ['notes-2', '0', 'false'],
    ['notes-1', '1', 'true'],
  ]) {
    await page.evaluate(async namespace => {
      await window.cacheViewer.setOptions({ cache: { namespace } })
      await window.cacheViewer.open(new File(['first'], 'notes.txt'), { documentId: 'notes-v1' })
    }, namespace)
    await frame.locator('#review').click()
    await frame.locator('#addNote:enabled').waitFor()
    assert.equal(await frame.locator('#noteCount').textContent(), count)
    assert.equal(await frame.locator('#theme').getAttribute('aria-pressed'), dark)
  }
  await page.evaluate(async () => {
    await window.cacheViewer.clearCache('annotations')
    await window.cacheViewer.setOptions({ showSettings: false })
  })
  assert.equal(await frame.locator('#noteCount').textContent(), '0')
  assert.ok(await frame.locator('#localTools').isHidden())
  await page.evaluate(() => window.cacheViewer.destroy())
}
