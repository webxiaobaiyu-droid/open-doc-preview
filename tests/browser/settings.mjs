import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fixtures } from './formats.mjs'

export async function checkSettings(page) {
  const origin = new URL(page.url()).origin
  const config = {
    demo: 'pdf',
    continuous: false,
    showOpen: false,
    showSearch: false,
    showDemos: false,
    allowDrop: false,
    sidebar: false,
    zoom: 110,
    limits: { fileLimitsMiB: { md: 3, pdf: 1 }, maxPages: 3 },
  }
  await page.route('**/config.json', route => route.fulfill({ json: config }))
  await page.goto(origin + '/?zoom=125')
  await page.locator('#paper').waitFor()
  assert.equal(await page.textContent('#zoom'), '125%')
  assert.equal(await page.textContent('#engine'), 'PDF')
  for (const selector of ['#open', '#find', '.demos', 'aside']) {
    assert.equal(await page.isVisible(selector), false)
  }
  await page.click('#next')
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.locator('.pageStack canvas').count(), 1)
  const inputs = await page.evaluate(async fixtures => {
    const { openDocument } = await import('/app.js')
    const open = (source, limits) => openDocument(source, 'text', undefined, { limits })
    const file = new File(['# MD', ' '.repeat(2 * 1024 * 1024)], 'test.md')
    const results = []
    const transfer = new DataTransfer()
    transfer.items.add(file)
    window.dispatchEvent(new DragEvent('dragover', { dataTransfer: transfer }))
    results.push(document.body.classList.contains('dragging'))
    results.push((await open(file)).format)
    results.push((await open(file, { fileLimitsMiB: { md: 2 } })).error.code)
    results.push(
      (await open(new File([new Uint8Array(1048577)], 'test.pdf'), { fileLimitsMiB: { pdf: 2 } }))
        .error.code,
    )
    const small = { fileLimitsMiB: { pdf: 0.001 } }
    const response = await open('/report.pdf', small)
    if (response.error?.code !== 'FILE_TOO_LARGE') {
      throw Error('URL 下载未使用单次上限')
    }
    results.push((await open('/guide.md', { maxMarkdownNodes: 1 })).error.message)
    results.push((await open('/guide.md', { maxMarkdownDepth: 1 })).error.message)
    for (const [ext, [name]] of Object.entries({ ...fixtures, pdf: ['report.pdf'] })) {
      const isSheet = ext === 'xls' || ext === 'xlsx'
      const count = (await open('/' + name, isSheet ? { maxSheets: 1 } : { maxPages: 1 })).error
      const text = (await open('/' + name, isSheet ? { maxCells: 1 } : { maxCharacters: 1 })).error
      if (
        !count?.message.includes(isSheet ? '1 张工作表' : '1 页') ||
        !text?.message.includes(isSheet ? '1个单元格' : '1个字符')
      ) {
        throw Error(JSON.stringify({ ext, count, text }))
      }
    }
    results.push(document.querySelector('#filename').textContent)
    return results
  }, fixtures)
  assert.deepEqual(inputs.slice(0, 4), [false, 'md', 'FILE_TOO_LARGE', 'FILE_TOO_LARGE'])
  assert.match(inputs[4], /1 个节点/)
  assert.match(inputs[5], /1 层嵌套/)
  assert.equal(inputs[6], 'test.md')
  await page.route('**/test-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  const host = await page.evaluate(async () => {
    const { createViewer } = await import('/test-sdk.js')
    const mount = document.createElement('div')
    mount.style.cssText = 'position:fixed;inset:0;z-index:99'
    document.body.append(mount)
    const viewer = createViewer(mount, {
      baseUrl: '/index.html',
      continuous: true,
      showSearch: true,
      zoom: 100,
      limits: { allowedFormats: ['pdf', 'md'], maxPages: 2 },
    })
    const error = promise =>
      promise.then(
        () => null,
        e => e.code,
      )
    const events = []
    viewer.on('pageChange', e => events.push(e.page))
    try {
      const result = []
      result.push(await error(viewer.open('/sample.docx')))
      result.push(await error(viewer.open('/report.pdf', { limits: { maxPages: 3 } })))
      await viewer.setOptions({ limits: undefined })
      result.push((await viewer.open('/report.pdf')).pages)
      const doc = viewer.element.contentDocument
      const area = doc.querySelector('#workspace')
      result.push(doc.querySelector('#find').hidden)
      area.scrollTop = area.scrollHeight
      const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      await frame()
      await viewer.setOptions({ continuous: false, showSearch: undefined, zoom: undefined })
      result.push(
        doc.querySelector('#page').value,
        doc.querySelector('#zoom').textContent,
        doc.querySelector('#find').hidden,
        doc.querySelectorAll('.pageStack canvas').length,
      )
      await viewer.prevPage()
      await viewer.setOptions({ continuous: true, preloadPx: 0, pageGap: 8 })
      result.push(doc.querySelector('#page').value, area.scrollHeight > area.clientHeight * 2)
      result.push(await error(viewer.setOptions({ preloadPx: -2 })))
      result.push(await error(viewer.open('/guide.md', { limits: { fileLimitsMiB: { md: 0 } } })))
      result.push(await error(viewer.setOptions({ parentOrigins: ['*'] })))
      result.push((await viewer.open('/guide.md')).format)
      return { result, events }
    } finally {
      viewer.destroy()
      mount.remove()
    }
  })
  assert.deepEqual(host.result, [
    'UNSUPPORTED_FORMAT',
    'INVALID_DOCUMENT',
    3,
    false,
    '3',
    '110%',
    true,
    1,
    '2',
    true,
    'INVALID_ARGUMENT',
    'INVALID_ARGUMENT',
    'INVALID_ARGUMENT',
    'md',
  ])
  assert.deepEqual(host.events, [1, 3, 2])
  config.limits.maxPages = 0
  await page.goto(origin)
  await page.locator('#error').filter({ hasText: 'config.json' }).waitFor()
  assert.equal(await page.isVisible('#paper'), false)
}
