import assert from 'node:assert/strict'
import { docxSample } from '../../helpers/docx-sample.mjs'
import { mime } from '../../helpers/server.mjs'

// 第二页横向，其余页纵向。每页的编号也用于核对远距离跳转后的正文与查找。
function sections(count) {
  const body = Array.from({ length: count }, (_, i) => {
    const orientation = i === 1 ? 'landscape' : 'portrait'
    const section =
      '<w:sectPr><w:pgSz w:w="10500" w:h="15000" w:orient="' + orientation + '"/></w:sectPr>'
    const text = '<w:r><w:t>第' + (i + 1) + '节</w:t></w:r></w:p>'
    return i === count - 1 ? '<w:p>' + text + section : '<w:p><w:pPr>' + section + '</w:pPr>' + text
  })
  return docxSample(body.join(''))
}

async function current(page, number, text = '第' + number + '节') {
  await page.waitForFunction(n => document.querySelector('#page').value === String(n), number)
  assert.equal(await page.locator('#paper').count(), 1)
  assert.equal(await page.getAttribute('#paper', 'data-index'), String(number - 1))
  assert.ok((await page.textContent('#pageText')).startsWith(text))
  const thumb = page.locator('#thumbs [aria-current="page"]')
  assert.deepEqual(await thumb.allTextContents(), [String(number)])
  if (await page.isVisible('aside')) {
    assert.ok(
      await thumb.evaluate(button => {
        const rect = button.getBoundingClientRect()
        const side = button.closest('aside').getBoundingClientRect()
        return rect.top >= side.top - 1 && rect.bottom <= side.bottom + 1
      }),
      '侧栏应跟随阅读位置滚动',
    )
  }
  assert.ok(
    await page.locator('#paper').evaluate(canvas => {
      const rect = canvas.getBoundingClientRect()
      const area = document.querySelector('#workspace').getBoundingClientRect()
      return (
        canvas.width &&
        canvas.height &&
        rect.bottom > area.top &&
        rect.top < area.bottom &&
        rect.left < area.right &&
        rect.right > area.left
      )
    }),
    '当前页应已绘制且在阅读区内',
  )
}

async function crossBoundary(page) {
  const area = await page.locator('#workspace').boundingBox()
  const first = await page.locator('#paper').boundingBox()
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  // Firefox 会限制单次滚轮事件的滚动距离。每步不超过半个视口，用实际位置确认进度。
  const target = Math.round(first.y + first.height - area.y - area.height / 2)
  const step = Math.max(1, Math.floor(area.height / 2))
  for (let y = 0; y < target; y += step) {
    const distance = Math.min(step, target - y)
    await page.mouse.wheel(0, distance)
    await page.waitForFunction(
      top => document.querySelector('#workspace').scrollTop >= top - 2,
      y + distance,
    )
  }
  // 滚动到两页交界处，两张纸都须在视口内，且均有有效位图。
  await page.waitForFunction(() => {
    const area = document.querySelector('#workspace').getBoundingClientRect()
    return [0, 1].every(i => {
      const canvas = document.querySelector('#wordPages canvas[data-index="' + i + '"]')
      const rect = canvas?.getBoundingClientRect()
      if (!canvas?.width || !canvas.height || rect.bottom <= area.top || rect.top >= area.bottom) {
        return false
      }
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 180 && pixels[i + 3]) {
          return true
        }
      }
      return false
    })
  })
  await page.mouse.wheel(0, area.height * 0.7)
}

export async function checkWordScroll(page) {
  await page.setViewportSize({ width: 600, height: 500 })
  await page.goto(new URL('/?zoom=200', page.url()).href)
  await page.waitForSelector('#wordPages canvas')
  await page.focus('#workspace')
  const area = page.locator('#workspace')
  const position = () => area.evaluate(w => [w.scrollLeft, w.scrollTop])
  for (const [key, y, n] of [
    ['ArrowLeft', 160, 1],
    ['ArrowRight', 1e6, 3],
  ]) {
    await area.evaluate((w, top) => w.scrollTo(30, top), y)
    await page.waitForFunction(n => document.querySelector('#page').value === String(n), n)
    const before = await position()
    await page.keyboard.press(key)
    await page.waitForTimeout(220)
    assert.deepEqual(await position(), before)
  }
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(220)
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal((await position())[0], 0)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(new URL('/', page.url()).href)
  await page.waitForSelector('#wordPages canvas')
  await page.click('#legacy summary')
  await page.click('#docDemo')
  await page.locator('#filename', { hasText: '滨河步道巡查记录.doc' }).waitFor()
  await crossBoundary(page)
  await current(page, 2, '旧码头与轮渡站')
  const workspace = page.locator('#workspace')
  await workspace.evaluate(area => area.scrollTo(0, 0))
  await current(page, 1, '滨河步道巡查记录')

  const count = 40
  await page.setInputFiles('#file', {
    name: '滚动分节.docx',
    mimeType: mime['.docx'],
    buffer: sections(count),
  })
  await page.locator('#filename', { hasText: '滚动分节.docx' }).waitFor()
  assert.equal(await page.textContent('#total'), String(count))
  await current(page, 1)
  const canvases = page.locator('#wordPages canvas')
  assert.ok((await canvases.count()) <= 5, '长文档只为可见页及邻页分配画布')
  await crossBoundary(page)
  await current(page, 2)
  assert.ok(await page.locator('#paper').evaluate(c => c.width > c.height))

  await workspace.evaluate(area => area.scrollTo(0, area.scrollHeight))
  await current(page, count)
  assert.ok(await page.isDisabled('#next'))
  assert.ok((await canvases.count()) <= 5)
  assert.equal(await page.locator('#wordPages canvas[data-index="0"]').count(), 0)

  await page.locator('#thumbs button').nth(17).click()
  await current(page, 18)
  await page.keyboard.press('ArrowLeft')
  await current(page, 17)
  await page.fill('#page', '1')
  await page.press('#page', 'Enter')
  await current(page, 1)
  assert.ok(await page.isDisabled('#prev'))

  await page.click('#find')
  await page.fill('#query', '第27节')
  await current(page, 27)
  const pixels = () => page.locator('#paper').evaluate(c => c.toDataURL())
  const highlighted = await pixels()
  await page.press('#query', 'Escape')
  await current(page, 27)
  assert.ok((await pixels()) !== highlighted, '关闭查找后当前页应清除高亮')
  await page.click('#zoomIn')
  await current(page, 27)
  // 文档中有横页时，放大的竖页左缘仍须可见，不能按最宽横页居中到屏幕之外。
  await page.setViewportSize({ width: 320, height: 360 })
  await page.evaluate(() => {
    for (let i = 0; i < 9; i++) {
      document.querySelector('#zoomIn').click()
    }
  })
  assert.equal(await page.textContent('#zoom'), '200%')
  await current(page, 27)
  assert.ok(
    await page.locator('#paper').evaluate(canvas => canvas.getBoundingClientRect().left < 20),
  )
  await page.click('#toolsToggle')
  await page.click('#fit')
  for (const [width, height] of [
    [375, 550],
    [1280, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#paper')
      const area = document.querySelector('#workspace')
      const space = area.clientWidth - 2 * parseFloat(getComputedStyle(area).paddingLeft)
      return Math.abs(canvas.clientWidth - space) < 10
    })
    await current(page, 27)
    assert.ok(
      await workspace.evaluate(area => {
        const footer = document.querySelector('footer').getBoundingClientRect()
        return (
          document.documentElement.scrollHeight === innerHeight &&
          (footer.height
            ? area.getBoundingClientRect().bottom === footer.top && footer.bottom === innerHeight
            : area.getBoundingClientRect().bottom === innerHeight)
        )
      }),
      '窗口变化后阅读区应填满可用空间，外层页面不滚动',
    )
  }

  // 缩小后倒数第二页和末页同时可见。滚动条到头时仍应保留显式指定的页码。
  await page.click('#zoom')
  await page.fill('#page', '39')
  await page.press('#page', 'Enter')
  await page.evaluate(() => {
    for (let i = 0; i < 8; i++) {
      document.querySelector('#zoomOut').click()
    }
  })
  await page.waitForFunction(() => document.querySelector('#zoom').textContent === '20%')
  await page.evaluate(
    () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  await current(page, 39)
  // 拉高窗口会压缩可滚动距离，不能把所选的倒数第二页误改为末页。
  await page.setViewportSize({ width: 1280, height: 1120 })
  await current(page, 39)
  await page.click('#prev')
  await current(page, 38)
  const order = await canvases.evaluateAll(nodes => nodes.map(n => Number(n.dataset.index)))
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  )

  // 还没收到上一帧的 scroll 就刷新高亮，也应从实际滚动位置恢复当前页。
  await page.click('#find')
  await workspace.evaluate(area => {
    area.scrollTop = 0
    const query = document.querySelector('#query')
    query.value = '无匹配'
    query.dispatchEvent(new Event('input'))
  })
  await current(page, 1)
}
