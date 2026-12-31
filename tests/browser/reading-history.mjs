import assert from 'node:assert/strict'

export async function checkReadingHistory(page) {
  // 单页模式下翻页无需滚动，单独验证页码变化的自动保存。
  await page.goto(new URL('?blank=true&continuous=false', page.url()).href)
  // WebKit 的导航完成事件可能先于异步部署配置，等存储空间初始化后再取键。
  await page.evaluate(async () => {
    await import('/app.js')
  })
  const records = () =>
    page.evaluate(async () => {
      await import('/app.js')
      return (await import('/reading-history.js')).readingHistory()
    })
  const key = await page.evaluate(async () =>
    (await import('/local-settings.js')).storageKey('reading-history'),
  )
  const waitForPosition = (field, value) =>
    page.waitForFunction(
      ({ key, field, value }) => {
        const actual = JSON.parse(localStorage.getItem(key))?.[0]?.position[field]
        return typeof value === 'number' ? Math.abs(actual - value) < 0.001 : actual === value
      },
      { key, field, value },
    )
  const clear = key =>
    page.evaluate(async key => (await import('/reading-history.js')).clearReadingHistory(key), key)
  const text = '沿河阅读，记录当日观察。\n\n'.repeat(160)
  const open = async (name, content = text) => {
    const result = await page.evaluate(
      async ({ name, content }) => {
        const { openDocument } = await import('/app.js')
        const source = content ?? (await (await fetch(name)).blob())
        return openDocument(new File([source], name, { lastModified: 1 }))
      },
      { name, content },
    )
    assert.equal(result?.format, name.split('.').at(-1), name)
  }
  const workspace = page.locator('#workspace')
  const scroll = ratio =>
    workspace.evaluate((el, ratio) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * ratio
    }, ratio)
  const progress = () =>
    workspace.evaluate(el => el.scrollTop / (el.scrollHeight - el.clientHeight))
  const zoom = () => page.textContent('#zoom')

  // 关闭开关时，只在本页内续读。
  await open('日记.txt')
  await page.click('#zoomIn')
  await scroll(0.4)
  await open('其他.txt', '另一篇')
  await open('日记.txt')
  assert.ok(Math.abs((await progress()) - 0.4) < 0.001)
  assert.equal(await zoom(), '110%')
  // 临时续读同样不能依靠文件名、大小和修改时间匹配不同内容。
  await open('日记.txt', text.replace('沿河', '山间'))
  assert.equal(await progress(), 0)
  assert.equal(await zoom(), '100%')
  await page.click('#theme')
  assert.equal(await page.evaluate(() => localStorage.length), 0)
  await page.reload()
  await open('日记.txt')
  assert.equal(await progress(), 0)
  assert.equal(await page.getAttribute('#theme', 'aria-pressed'), 'false')
  assert.ok(
    await page.evaluate(async () => {
      const { setLocalSetting } = await import('/local-settings.js')
      return setLocalSetting('reading', true) && setLocalSetting('preferences', true)
    }),
  )

  await open('日记.txt')
  await page.click('#theme')
  await page.click('#zoomIn')
  await scroll(0.6)
  await waitForPosition('progress', 0.6)
  const [first] = await records()
  assert.equal(first.position.zoom, 110)
  assert.match(first.position.documentId, /^sha256-[a-f0-9]{64}$/)
  assert.equal(first.key, JSON.stringify(['txt', first.position.documentId]))
  assert.ok(!JSON.stringify(first).includes('沿河阅读'))

  // 同名、同大小、同修改时间，内容已换。切换前的最后一次滚动也要落盘。
  await scroll(0.75)
  await open('日记.txt', text.replace('沿河', '山间'))
  assert.equal(await progress(), 0)
  assert.equal(await zoom(), '100%')
  const versions = await records()
  assert.equal(versions.length, 2)
  assert.notEqual(versions[0].key, first.key)
  assert.ok(Math.abs(versions[1].position.progress - 0.75) < 0.001)
  await open('日记.md')
  assert.equal(await progress(), 0)
  assert.equal((await records())[0].key, JSON.stringify(['md', first.position.documentId]))
  await page.click('#sidebar')
  await page.reload()
  await open('改名.txt')
  assert.ok(Math.abs((await progress()) - 0.75) < 0.001)
  assert.equal(await zoom(), '110%')
  assert.equal(await page.getAttribute('#theme', 'aria-pressed'), 'true')
  assert.equal((await records()).length, 3)

  await open('report.pdf', null)
  assert.equal(await page.getAttribute('#sidebar', 'aria-expanded'), 'false')
  await page.dispatchEvent('#localPanel', 'keydown', { key: 'ArrowRight', bubbles: true })
  assert.equal(await page.inputValue('#page'), '1')
  await page.click('#next')
  await waitForPosition('page', 2)
  await page.reload()
  await open('report.pdf', null)
  assert.equal(await page.inputValue('#page'), '2')
  const before = await records()
  const other = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const failed = await openDocument(new File(['bad'], '损坏.pdf'))
    const cancelled = openDocument(new File(['旧任务'], '取消.txt'))
    await openDocument(null, 'pdf')
    const demo = document.querySelector('#page').value
    await openDocument('/report.pdf')
    return [failed?.error?.code, !!(await cancelled), demo, document.querySelector('#page').value]
  })
  assert.deepEqual(other, ['INVALID_DOCUMENT', false, '1', '1'])
  assert.deepEqual(await records(), before)

  // 同源 iframe 也不能套用独立页的外观或本地位置。
  await page.evaluate(
    () =>
      new Promise(resolve => {
        const frame = document.createElement('iframe')
        frame.id = 'embedded'
        frame.src = '/?blank=true'
        frame.onload = () => resolve()
        document.body.append(frame)
      }),
  )
  const embedded = page.frameLocator('#embedded')
  await embedded.locator('#bootLoading').waitFor({ state: 'hidden' })
  await embedded
    .locator('#file')
    .setInputFiles({ name: '嵌入.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  await embedded.locator('#filename', { hasText: '嵌入.txt' }).waitFor({ state: 'attached' })
  assert.equal(await embedded.locator('#theme').getAttribute('aria-pressed'), 'false')
  assert.equal(await embedded.locator('#zoom').textContent(), '100%')
  await page.reload()
  assert.deepEqual(await records(), before)

  await open('sheet.xlsx', null)
  await page.locator('#sheetTabs button').last().click()
  await waitForPosition('sheet', '说明')
  const grid = page.locator('#grid canvas')
  await grid.press('ArrowRight')
  const cell = await grid.getAttribute('aria-label')
  assert.equal((await records())[0].position.address, cell.split(' ')[1])
  await page.reload()
  await open('sheet.xlsx', null)
  assert.equal(await grid.getAttribute('aria-label'), cell)

  // 删除当前记录同时取消待写入的位置，后续切换和退出也不能补回。
  const [sheet] = await records()
  await grid.press('ArrowRight')
  await clear(sheet.key)
  await grid.press('ArrowRight')
  await open('日记.txt')
  assert.ok(!(await records()).some(entry => entry.key === sheet.key))
  await scroll(0.2)
  await clear()
  await scroll(0.3)
  await page.reload()
  assert.deepEqual(await records(), [])
  await open('日记.txt')
  assert.equal(await progress(), 0)
  await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const { clearReadingHistory } = await import('/reading-history.js')
    const opening = openDocument(new File(['打开中'], '打开中.txt'))
    clearReadingHistory()
    await opening
  })
  assert.deepEqual(await records(), [])

  // 即使能读到已开启的开关，写入配额不足也不应让文档打开失败。
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  await open('空间不足.txt')
  await page.click('#theme')
  await page.reload()
  assert.deepEqual(await records(), [])

  await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    for (let i = 0; i < 21; i++) {
      await openDocument(new File([String(i)], i + '.txt'))
    }
  })
  assert.deepEqual(
    (await records()).map(item => item.name),
    Array.from({ length: 20 }, (_, i) => 20 - i + '.txt'),
  )
  await page.evaluate(async () => {
    const { setLocalSetting } = await import('/local-settings.js')
    setLocalSetting('reading', false)
    setLocalSetting('preferences', false)
  })
  await page.click('#zoomIn')
  await open('不再保存.txt')
  assert.equal((await records())[0].position.zoom, 'auto')
  await page.reload()
  await open('日记.txt')
  assert.equal(await page.getAttribute('#theme', 'aria-pressed'), 'false')

  // 读取存储本身抛错时仍可打开、切换、在内存中续读。
  await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
  })
  await page.click('#zoomIn')
  await open('另存.txt', '其他')
  await open('日记.txt')
  assert.equal(await zoom(), '110%')
  assert.deepEqual(await records(), [])
}
