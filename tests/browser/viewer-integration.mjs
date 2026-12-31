import assert from 'node:assert/strict'

// 页面本身不能跟着长画布滚动，预览区应占满工具栏、查找栏和页脚之间的可用空间。
async function checkViewport(page, selector = '#workspace') {
  const bounds = await page.locator(selector).evaluate(view => {
    const root = document.scrollingElement
    const bar = document.querySelector('#findbar')
    const header = bar.hidden ? document.querySelector('nav') : bar
    const footer = document.querySelector('footer')
    const rect = view.getBoundingClientRect()
    return {
      scrollHeight: root.scrollHeight,
      scrollTop: root.scrollTop,
      height: innerHeight,
      top: rect.top,
      bottom: rect.bottom,
      headerBottom: header.getBoundingClientRect().bottom,
      footerHeight: footer.getBoundingClientRect().height,
    }
  })
  assert.equal(bounds.scrollHeight, bounds.height)
  assert.equal(bounds.scrollTop, 0)
  assert.equal(bounds.top, bounds.headerBottom)
  assert.equal(bounds.bottom, bounds.height - bounds.footerHeight)
  assert.ok(bounds.bottom > bounds.top)
}

// 字节已在内存中，挂起的只有动态导入。超时和取消都必须早于模块响应。
async function checkDelayedReader(page) {
  const gate = Promise.withResolvers()
  const path = /[/]odp-markdown-[A-Z0-9]{8}[.]js$/
  // 自动撤销单次拦截可能与紧接着的 guide.md 请求竞争。等示例加载完再移除路由。
  const delay = async route => {
    await gate.promise
    await route.continue()
  }
  await page.route(path, delay)
  const requested = page.waitForRequest(path)
  const result = page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const bytes = new TextEncoder().encode('# 仍在加载')
    const options = { fileName: '等待.md' }
    const old = document.querySelector('#filename').textContent
    const timed = await openDocument(bytes, 'text', undefined, { ...options, timeout: 100 })
    const pending = openDocument(bytes, 'text', undefined, options)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    return [
      timed.error?.code,
      (await pending) === undefined,
      document.querySelector('#filename').textContent === old,
    ]
  })
  let timer
  try {
    await requested
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('取消仍在等待解析模块')), 3000)
    })
    assert.deepEqual(await Promise.race([result, deadline]), ['TIMEOUT', true, true])
    assert.equal(await page.isHidden('#loading'), true)
  } finally {
    clearTimeout(timer)
    gate.resolve()
  }
  // 迟到的模块应可复用，之前取消的内容不得重新覆盖画面。
  await page.evaluate(() => document.querySelector('#mdDemo').click())
  await page.locator('#markdown h1').first().waitFor()
  assert.equal(await page.textContent('#filename'), '给网页加上文档预览.md')
  await page.unroute(path, delay)
}

export async function checkViewerIntegration(page) {
  await checkViewport(page)
  await page.click('#find')
  await page.setViewportSize({ width: 1134, height: 470 })
  await checkViewport(page)
  await page.click('#closeFind')
  await checkViewport(page)
  await page.goto(new URL('/?demo=doc&toolbar=false', page.url()).href)
  await page.locator('#paper').waitFor()
  assert.equal(await page.isVisible('nav'), false)
  await checkViewport(page)

  const mobile = await page
    .context()
    .browser()
    .newPage({
      viewport: { width: 320, height: 540 },
      deviceScaleFactor: 2,
    })
  try {
    mobile.setDefaultTimeout(8000)
    await mobile.goto(new URL('/?zoom=200', page.url()).href)
    await mobile.locator('#paper').waitFor()
    await checkViewport(mobile)
    await mobile.click('#toolsToggle')
    await mobile.click('#legacy summary')
    await mobile.click('#objectsDemo')
    await mobile.locator('#engine').filter({ hasText: 'PPTX' }).waitFor({ state: 'attached' })
    assert.equal(new URL(mobile.url()).searchParams.get('demo'), 'objects')
    await mobile.keyboard.press('Control+f')
    await mobile.fill('#query', '北岸')
    await checkViewport(mobile)
    // 文字随组合旋转到右侧。放大后视口不足以同时容纳变换前后的两个命中位置。
    const visible = () =>
      mobile.evaluate(() => {
        const rect = document.querySelector('#paper').getBoundingClientRect()
        const area = document.querySelector('#workspace').getBoundingClientRect()
        const x = rect.left + (rect.width * 886.5) / 960
        const y = rect.top + (rect.height * 296.5) / 540
        return x > area.left && x < area.right && y > area.top && y < area.bottom
      })
    assert.ok(await visible())
    await mobile.click('#toolsToggle')
    await mobile.click('#zoomOut')
    assert.ok(await visible())
    await mobile.click('#legacy summary')
    await mobile.click('#curveDemo')
    await mobile
      .locator('#sheetTabs button')
      .filter({ hasText: '客流曲线' })
      .waitFor({ state: 'attached' })
    assert.equal(await mobile.textContent('#sheetTabs button:first-child'), '客流曲线')
    await mobile.click('#toolsToggle')
    await mobile.click('#sheetDemo')
    await mobile
      .locator('#sheetTabs button')
      .filter({ hasText: '城市漫步点位表' })
      .waitFor({ state: 'attached' })
    await mobile.locator('#grid canvas').waitFor()
    await checkViewport(mobile, '#grid')
    await mobile.click('#toolsToggle')
    await mobile.click('#find')
    await mobile.fill('#query', '原表序号')
    await checkViewport(mobile, '#grid')
    assert.equal(await mobile.textContent('#matchAddress'), '待核对点位!A1')
    const address = await mobile.locator('#matchAddress').boundingBox()
    const grid = await mobile.locator('#grid').boundingBox()
    assert.ok(
      address.x >= 0 && address.x + address.width <= 320 && address.y + address.height <= grid.y,
    )
    await mobile.click('#toolsToggle')
    await mobile.click('#textDemo')
    await mobile.locator('#paper').waitFor()
    assert.equal(await mobile.textContent('#matchAddress'), '')
    assert.equal(await mobile.isVisible('#findbar'), false)
  } finally {
    await mobile.close()
  }

  await checkDelayedReader(page)

  // 部分 WebView 只有 AbortController。缺少合并信号和超时的静态方法时仍需打开 Office 文档。
  await page.goto(new URL('/?blank=true', page.url()).href)
  assert.equal(await page.isVisible('aside'), false)
  const opened = await page.evaluate(async () => {
    delete AbortSignal.any
    delete AbortSignal.timeout
    const { openDocument } = await import('/app.js')
    const word = await openDocument(null, 'text')
    const slides = await openDocument(null, 'pptx')
    return [word.format, word.engine, slides.format, slides.engine]
  })
  assert.deepEqual(opened, ['docx', 'js', 'pptx', 'js'])

  // 旧部署可能仍带有等待选项，禁用 WebAssembly 时 Office 也要正常打开。
  await page.addInitScript(() => {
    Object.defineProperty(window, 'WebAssembly', { value: undefined, configurable: true })
  })
  await page.goto(new URL('/?demo=doc&engineWaitMs=15000', page.url()).href)
  await page.locator('#paper').waitFor()
  assert.equal(await page.textContent('#engine'), 'JavaScript')
  assert.match(await page.textContent('#pageText'), /滨河步道巡查记录/)
  assert.deepEqual(
    await page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      const formats = []
      for (const demo of ['text', 'ppt', 'pptx']) {
        const result = await openDocument(null, demo)
        formats.push([result.format, result.engine])
      }
      return formats
    }),
    [
      ['docx', 'js'],
      ['ppt', 'js'],
      ['pptx', 'js'],
    ],
  )
}
