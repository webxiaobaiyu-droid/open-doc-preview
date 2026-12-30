import assert from 'node:assert/strict'

// 用 Chrome 多点触控驱动真实手势，同时检查外层页面没有被跟着缩放。
export async function checkMobile(page) {
  const phone = await page
    .context()
    .browser()
    .newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    })
  phone.setDefaultTimeout(5000)
  const errors = []
  phone.on('pageerror', error => errors.push(error.message))
  try {
    const input = await phone.context().newCDPSession(phone)
    const touch = (type, ...points) =>
      input.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      })
    const pinch = async (y, start, end, cancel = false) => {
      await touch('touchStart', [175 - start, y], [175 + start, y])
      for (const d of [(start + end) / 2, end]) {
        await touch('touchMove', [175 - d, y], [175 + d, y])
      }
      await touch(cancel ? 'touchCancel' : 'touchEnd')
      // 等浏览器提交放大后的滚动区域，再开始下一次单指拖动。
      await phone.evaluate(
        () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
      assert.equal(await phone.evaluate(() => visualViewport.scale), 1)
    }
    const zoom = async () => parseFloat(await phone.textContent('#zoom'))
    const workspace = phone.locator('#workspace')
    const full = async () => {
      const { width, height } = phone.viewportSize()
      assert.deepEqual(await workspace.boundingBox(), { x: 0, y: 0, width, height })
      for (const selector of ['header', 'nav', 'footer', 'aside']) {
        assert.ok(await phone.isHidden(selector), selector)
      }
    }
    const open = async demo => {
      await phone.goto(new URL('/?demo=' + demo, page.url()).href)
      await phone.waitForSelector('.pageStack canvas, article')
      await full()
    }
    await open('text')
    const initial = await zoom()
    const canvas = phone.locator('.pageStack canvas[data-index="1"]')
    const anchor = async () => {
      const { x, y, width, height } = await canvas.boundingBox()
      return [(175 - x) / width, (670 - y) / height]
    }
    const before = await anchor()
    await pinch(670, 60, 120)
    assert.equal(await zoom(), initial * 2)
    assert.equal(await phone.inputValue('#page'), '2')
    const after = await anchor()
    assert.ok(
      after.every((n, i) => Math.abs(n - before[i]) < 0.003),
      '缩放后指下仍应是第二页的同一处正文',
    )
    const left = await workspace.evaluate(el => el.scrollLeft)
    await touch('touchStart', [260, 460])
    for (const x of [240, 210, 180, 150, 120, 90]) {
      await touch('touchMove', [x, 460])
    }
    await touch('touchEnd')
    await phone.waitForFunction(x => document.querySelector('#workspace').scrollLeft > x + 40, left)
    await pinch(670, 120, 40)
    assert.equal(await zoom(), initial)
    assert.equal(await workspace.evaluate(el => el.scrollLeft), 0)
    await pinch(240, 40, 130, true)
    assert.equal(await zoom(), initial)
    assert.equal(await phone.locator('.pageStack').evaluate(el => el.style.transform), '')
    await touch('touchStart', [180, 620])
    await touch('touchMove', [180, 470])
    await touch('touchMove', [180, 210])
    await touch('touchEnd')
    await phone.waitForFunction(() => document.querySelector('#workspace').scrollTop > 200)
    await phone.tap('#toolsToggle')
    assert.ok(await phone.isVisible('#find'))
    assert.ok(await phone.isVisible('#review'))
    await phone.touchscreen.tap(90, 120)
    await full()
    await phone.setViewportSize({ width: 844, height: 390 })
    await full()
    await phone.setViewportSize({ width: 390, height: 844 })
    for (const demo of ['pdf', 'pptx', 'image', 'md', 'txt']) {
      await open(demo)
      const start = await zoom()
      if (demo === 'image') {
        const box = await phone.locator('#paper').boundingBox()
        assert.ok(Math.abs(box.y + box.height / 2 - 422) < 1)
      }
      await pinch(demo === 'image' ? 422 : 150, 60, 90)
      assert.equal(await zoom(), Math.round(start * 1.5), demo)
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    const quote = await phone.locator('#plainText > div').evaluate(el => {
      const range = new Range()
      range.setStart(el.firstChild, 0)
      range.setEnd(el.firstChild, 6)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      return range.toString().trimEnd()
    })
    await phone.tap('#toolsToggle')
    await phone.tap('#review')
    await phone.locator('#noteQuote').waitFor()
    assert.equal(await phone.textContent('#noteQuote'), quote)
    await open('text&toolbar=false')
    assert.ok(await phone.isHidden('#toolsToggle'))
    await pinch(200, 60, 120)
    assert.equal(await zoom(), initial * 2)
    assert.deepEqual(errors, [])
  } finally {
    await phone.close()
  }
}
