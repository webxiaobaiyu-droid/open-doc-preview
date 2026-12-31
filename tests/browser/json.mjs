import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export async function checkJson(page) {
  await page.goto(new URL('?demo=json', page.url()).href)
  const body = page.locator('#jsonText')
  const pretty = page.getByRole('button', { name: '格式化', exact: true })
  const raw = page.getByRole('button', { name: '原文', exact: true })
  await body.waitFor()
  assert.match(await body.textContent(), /轮渡站/)
  assert.equal(await page.textContent('#engine'), 'JSON')
  assert.ok((await page.isHidden('aside')) && (await page.isHidden('#pagination')))
  assert.equal(await pretty.getAttribute('aria-pressed'), 'true')
  const contents =
    '{"记录":900719925474099312345,"记录":-0.2500E+500,"内容":"<b>步道</b>","标记":"\\u0061"}\r\n'
  const file = { name: '记录.JSON', mimeType: 'application/json', buffer: Buffer.from(contents) }
  await page.setInputFiles('#file', file)
  await body.filter({ hasText: '900719925474099312345' }).waitFor()
  assert.equal(await body.locator('b').count(), 0)
  const formatted = await body.textContent()
  assert.match(formatted, /\n {2}"记录": -0.2500E\+500/)
  await page.click('#find')
  await page.fill('#query', '格式化')
  assert.equal(await page.textContent('#matchCount'), '0 / 0')
  await page.fill('#query', '记录')
  await page.press('#query', 'Enter')
  assert.equal(await page.textContent('#matchCount'), '2 / 2')
  await raw.click()
  assert.equal(await body.textContent(), contents)
  assert.equal(await page.textContent('#matchCount'), '2 / 2')
  await page.fill('#query', '"记录":-0')
  assert.equal(await page.textContent('#matchCount'), '1 / 1')
  await pretty.click()
  assert.equal(await page.textContent('#matchCount'), '0 / 0')
  assert.equal(await body.textContent(), formatted)
  await page.click('#closeFind')
  await raw.click()
  await body.evaluate(el => {
    const range = new Range()
    const node = el.firstChild
    const start = node.textContent.lastIndexOf('记录')
    range.setStart(node, start)
    range.setEnd(node, start + 2)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
  assert.equal(await page.textContent('#noteQuote'), '记录')
  await page.fill('#noteText', '核对第二条')
  await page.click('#addNote')
  await page.click('#closeReview')
  await pretty.click()
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
  await page.click('#noteList button:first-child')
  assert.equal(await raw.getAttribute('aria-pressed'), 'true')
  assert.ok(await page.isHidden('#reviewPanel'))
  await page.keyboard.press('Escape')
  await page.click('#review')
  await page.setInputFiles('#revisionFile', { ...file, buffer: Buffer.from(formatted) })
  await page.waitForSelector('#comparison[open]')
  assert.equal(await page.textContent('#diffCount'), '未发现文字差异')
  await page.click('#closeCompare')
  await page.click('#closeReview')
  await page.click('#theme')
  await page.setViewportSize({ width: 360, height: 680 })
  await pretty.click()
  assert.ok(await body.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.notEqual(
    await page.locator('#plainText').evaluate(el => getComputedStyle(el).backgroundColor),
    'rgb(255, 255, 255)',
  )
  const errors = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const failures = []
    for (const [data, limits] of [
      ['{"x":1,}'],
      ['[1]', { maxCharacters: 2 }],
      ['[1]', { allowedFormats: ['txt'] }],
      ['[1]', { fileLimitsMiB: { json: 2 / 1048576 } }],
    ]) {
      const invalid = await openDocument(new File([data], 'bad.json'), 'text', undefined, {
        limits,
      })
      failures.push(invalid.error.code)
    }
    return failures
  })
  assert.deepEqual(errors, [
    'INVALID_DOCUMENT',
    'INVALID_DOCUMENT',
    'UNSUPPORTED_FORMAT',
    'FILE_TOO_LARGE',
  ])
  assert.equal(await body.textContent(), formatted)
  await checkJsonSdk(page)
  await checkJsonReferences(page)
}

async function checkJsonReferences(page) {
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.evaluate(async () => {
    const { createViewer } = await import('/json-sdk.js')
    const mount = document.body.appendChild(document.createElement('div'))
    mount.style.cssText = 'position:fixed;inset:0;width:900px;height:360px'
    const viewer = createViewer(mount, { baseUrl: '/index.html', toolbar: true })
    try {
      const source = JSON.stringify(
        Array.from({ length: 100 }, (_, id) => ({ id, 站点: '轮渡站' })),
      )
      await viewer.open(new File([source], '观测点.json'))
      await viewer.zoom(150)
      const win = viewer.element.contentWindow
      const doc = win.document
      const controls = doc.querySelector('#jsonView')
      const body = doc.querySelector('#jsonText')
      const workspace = doc.querySelector('#workspace')
      function verify(occurrence) {
        const range =
          win.CSS.highlights?.get('md-selected')?.values().next().value ??
          win.getSelection().getRangeAt(0)
        const start = Array.from(body.textContent.matchAll(/轮渡站/g))[occurrence - 1].index
        if (
          range.startOffset !== start ||
          range.toString() !== '轮渡站' ||
          !body.contains(range.startContainer)
        ) {
          throw Error('JSON 视图切换后命中位置错误')
        }
        const rect = range.getBoundingClientRect()
        const area = workspace.getBoundingClientRect()
        if (
          rect.top < Math.max(area.top, controls.getBoundingClientRect().bottom) ||
          rect.bottom > area.bottom
        ) {
          throw Error('JSON 当前命中被工具栏或工作区边缘遮挡')
        }
      }
      for (const height of [380, 300]) {
        mount.style.height = height + 'px'
        await new Promise(resolve => requestAnimationFrame(resolve))
        for (const occurrence of [1, 55, 100, 1]) {
          await viewer.search('轮渡站', occurrence)
          verify(occurrence)
          for (let i = 0; i < 6; i++) {
            controls.children[1 - (i % 2)].click()
            verify(occurrence)
          }
        }
      }
    } finally {
      viewer.destroy()
      mount.remove()
    }
  })
}

async function checkJsonSdk(page) {
  await page.route('**/json-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  const value = await page.evaluate(async () => {
    const { createViewer } = await import('/json-sdk.js')
    const mount = document.body.appendChild(document.createElement('div'))
    const viewer = createViewer(mount, {
      baseUrl: '/index.html',
      toolbar: false,
      limits: { allowedFormats: ['json'] },
      cache: { namespace: 'sample', history: true, readingPosition: true, files: true },
    })
    try {
      const text = '[\n' + '  "甲",\n'.repeat(400) + '  "乙"\n]'
      const local = await viewer.open(new File([text], '数据.json'), { documentId: 'v1' })
      const accept = viewer.element.contentDocument.querySelector('#file').accept
      const controlsHidden = !viewer.element.contentDocument.querySelector('#jsonView').offsetHeight
      await viewer.zoom(135)
      await viewer.restorePosition({ ...(await viewer.getPosition()), formatted: false })
      const match = await viewer.search('乙')
      const position = await viewer.getPosition()
      const [entry] = await viewer.getHistory()
      const denied = await viewer.restorePosition({ ...position, formatted: 0 }).catch(e => e.code)
      await viewer.open('/records.json')
      const next = await viewer.getPosition()
      await viewer.openCachedFile(entry.key)
      const resumed = await viewer.getPosition()
      return { local, match, position, resumed, next, denied, accept, controlsHidden }
    } finally {
      viewer.destroy()
    }
  })
  assert.deepEqual(value.local, { format: 'json', engine: 'js', warnings: [] })
  assert.equal(value.accept, '.json')
  assert.ok(value.controlsHidden)
  assert.deepEqual(value.match, { total: 1, current: 1 })
  assert.equal(value.position.kind, 'json')
  assert.equal(value.position.formatted, false)
  assert.equal(value.position.zoom, 135)
  assert.ok(value.position.progress > 0.9)
  assert.equal(value.denied, 'INVALID_ARGUMENT')
  assert.equal(value.next.formatted, true)
  assert.deepEqual(value.resumed, value.position)
}
