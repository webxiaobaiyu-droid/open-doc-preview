import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export async function checkLocalPanel(page) {
  const tools = async () => {
    if (await page.isVisible('#toolsToggle')) {
      await page.click('#toolsToggle')
    }
    await page.click('#localTools')
    await page.waitForSelector('#localPanel[open]')
  }
  const clear = async id => {
    page.once('dialog', dialog => dialog.accept())
    await page.click(id)
    await page.waitForSelector(id + ':enabled')
  }
  const filename = '私人项目-请勿导出.docx'
  const note = '批注内容-请勿导出'
  const bytes = await readFile('dist/web/sample.docx')
  const open = async () => {
    await page.setInputFiles('#file', {
      name: filename,
      mimeType: 'application/octet-stream',
      buffer: bytes,
    })
    await page.locator('#filename').filter({ hasText: filename }).waitFor()
  }
  const record = page.locator('.localRecord').filter({ hasText: filename })
  await open()
  await tools()
  assert.equal(await page.locator('#localPanel input:checked').count(), 0)
  assert.equal(await page.inputValue('#localLogLevel'), 'off')
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  await page.check('#localReading')
  await page.check('#localPreferences')
  await page.check('#localFiles')
  await page.check('#localAnnotations')
  await page.selectOption('#localLogLevel', 'debug')
  await page.click('#closeLocal')
  await page.click('#textDemo')
  await page.locator('#filename').filter({ hasText: '城市漫步手记' }).waitFor()
  await open()
  await page.click('#next')
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
  await page.fill('#noteText', note)
  await page.click('#addNote')
  assert.match(await page.textContent('#noteStorage'), /已保存/)
  await page.click('#closeReview')
  await tools()
  await record.getByRole('button', { name: '打开 ' + filename }).waitFor()
  assert.match(await page.textContent('#cacheInfo'), /1 份原件/)
  const downloading = page.waitForEvent('download')
  await page.click('#saveLogs')
  const download = await downloading
  assert.equal(download.suggestedFilename(), 'odp-diagnostics.json')
  const logs = await readFile(await download.path(), 'utf8')
  assert.ok(JSON.parse(logs).some(entry => entry.format === 'docx' && entry.stage === 'paint'))
  assert.doesNotMatch(logs, /请勿导出|sha256-|城市漫步/)
  await page.click('#clearLogs')
  assert.ok(await page.isDisabled('#saveLogs'))
  await page.keyboard.press('Escape')
  // 已经缓存的文件也需按本次启动的限制重新检查。
  const strict = route => route.fulfill({ json: { limits: { maxPages: 1 }, blank: true } })
  await page.route('**/config.json', strict)
  await page.reload()
  await tools()
  await record.getByRole('button', { name: '打开 ' + filename }).click()
  await page.waitForSelector('#error')
  assert.match(await page.textContent('#error'), /1 页/)
  await page.unroute('**/config.json', strict)
  await page.reload()
  await page.waitForSelector('#paper')
  await tools()
  assert.equal(await page.inputValue('#localLogLevel'), 'off')
  await record.getByRole('button', { name: '打开 ' + filename }).click()
  await page.locator('#filename').filter({ hasText: filename }).waitFor()
  assert.equal(await page.inputValue('#page'), '2')
  await page.click('#review')
  await page.locator('#noteList button').filter({ hasText: note }).waitFor()
  await page.click('#closeReview')
  // 打开远程、示例、嵌入页和损坏文档均不能将其写入本机的最近阅读或缓存。
  await page.route('**/local-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  const result = await page.evaluate(async () => {
    const { createViewer } = await import('/local-sdk.js')
    const { openDocument } = await import('/app.js')
    const mount = document.body.appendChild(document.createElement('div'))
    const viewer = createViewer(mount, { baseUrl: '/index.html', showReview: true })
    await viewer.open(new File(['只读'], '嵌入.txt'))
    const hidden = viewer.element.contentDocument.querySelector('#localTools').hidden
    viewer.destroy()
    mount.remove()
    await openDocument('/report.pdf')
    await openDocument(null, 'md')
    const bad = await openDocument(new File(['broken'], '损坏.pdf'))
    return [hidden, bad.error?.code]
  })
  assert.deepEqual(result, [true, 'INVALID_DOCUMENT'])
  await page.click('#dismiss')
  await page.setViewportSize({ width: 320, height: 560 })
  await tools()
  await record.waitFor()
  assert.equal(await page.locator('.localRecord').count(), 1)
  assert.ok(
    await page
      .locator('#localPanel')
      .evaluate(
        el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
      ),
  )
  await clear('#clearFiles')
  await record.filter({ hasText: '需重新选择原件' }).waitFor()
  await clear('#clearAnnotations')
  await clear('#clearReading')
  await page.waitForSelector('.localRecord', { state: 'detached' })
  await page.click('#closeLocal')
  await page.reload()
  await page.setViewportSize({ width: 1280, height: 720 })
  await open()
  assert.equal(await page.inputValue('#page'), '1')
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
  assert.equal(await page.textContent('#noteCount'), '0')
  await page.click('#closeReview')
  await tools()
  await record.waitFor()
  page.once('dialog', dialog => dialog.accept())
  await record.getByRole('button', { name: '移除 ' + filename }).click()
  await record.waitFor({ state: 'detached' })
  const cleared = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const { clearCachedFiles, cachedFiles } = await import('/local-settings.js')
    const { clearReadingHistory } = await import('/reading-history.js')
    const opening = openDocument(new File(['本地文件'], '读取中.txt'))
    clearReadingHistory()
    await clearCachedFiles()
    await opening
    return cachedFiles()
  })
  assert.deepEqual(cleared, [])
  await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
  })
  await page.uncheck('#localPreferences')
  assert.match(await page.textContent('#localStatus'), /无法访问/)
  await page.click('#closeLocal')
  assert.equal(await page.textContent('#plainText'), '本地文件')
  await page.click('#textDemo')
  await page.waitForSelector('#paper')
}
