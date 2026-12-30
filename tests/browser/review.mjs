import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'

const input = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
async function select(page, selector, term) {
  await page
    .locator(selector)
    .first()
    .evaluate((element, term) => {
      const node = element.firstChild
      const range = new Range()
      const start = node.data.lastIndexOf(term)
      range.setStart(node, start)
      range.setEnd(node, start + term.length)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    }, term)
}
async function review(page) {
  if (await page.isVisible('#toolsToggle')) {
    await page.click('#toolsToggle')
  }
  await page.click('#review')
  await page.waitForSelector('#addNote:enabled')
}
async function add(page, text) {
  await page.fill('#noteText', text)
  await page.click('#addNote')
  await page.locator('#noteList button').filter({ hasText: text }).waitFor()
}
async function printPixels(page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'))
    const canvas = document.querySelector('#wordPrint canvas')
    const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    window.dispatchEvent(new Event('afterprint'))
    return bytes.reduce((sum, v) => sum + v, 0)
  })
}
export async function checkReview(page) {
  const before = await printPixels(page)
  await select(page, '.wordRow span', 'CITY')
  await review(page)
  assert.equal(await page.textContent('#noteQuote'), 'CITY')
  await add(page, '核对标题')
  await page.click('#watermarkTools summary')
  await page.fill('#wmUser', '审阅员 07')
  await page.click('#watermarkForm .primary')
  assert.ok((await printPixels(page)) < before)
  assert.match(
    await page.evaluate(
      () => getComputedStyle(document.querySelector('#preview'), '::after').backgroundImage,
    ),
    /data:image/,
  )
  await page.click('#wmClear')
  assert.equal(await printPixels(page), before)
  await page.click('#closeReview')
  await page.click('#next')
  await review(page)
  await page.click('#noteList button:first-child')
  await page.waitForFunction(() => document.querySelector('#page').value === '1')
  assert.equal(await page.isVisible('#reviewPanel'), false)
  await page.keyboard.press('Escape')

  const source = '核对\n' + '沿河\n'.repeat(100) + '请核对'
  await page.setInputFiles('#file', input('原文.txt', source))
  await select(page, '#plainText div', '核对')
  await review(page)
  assert.equal(await page.textContent('#noteQuote'), '核对')
  await add(page, '<b>按原值显示</b>')
  await add(page, '第二条')
  assert.equal(await page.locator('#noteList b').count(), 2)
  const pending = page.waitForEvent('download')
  await page.click('#exportNotes')
  const file = await pending
  const saved = await readFile(await file.path(), 'utf8')
  const { notes } = JSON.parse(saved)
  assert.equal(notes[0].quote.offset, source.lastIndexOf('核对'))
  assert.equal(notes[0].position.documentId, notes[1].position.documentId)
  assert.match(notes[0].position.documentId, /^sha256-/)
  await page.click('#noteList button:first-child')
  await page.waitForFunction(() => document.querySelector('#workspace').scrollTop > 500)
  await page.reload()
  await page.waitForSelector('#paper')
  await page.setInputFiles('#file', input('原文.txt', source.replace('请', '需')))
  await page.waitForSelector('#plainText')
  await review(page)
  await page.setInputFiles('#noteFile', input('批注.json', saved))
  await page.locator('#noteStatus').filter({ hasText: '导入失败' }).waitFor()
  assert.equal(await page.textContent('#noteCount'), '0')
  await page.setInputFiles('#file', input('重命名.txt', source))
  await page.locator('#filename').filter({ hasText: '重命名' }).waitFor()
  await review(page)
  for (const n of [2, 0]) {
    await page.setInputFiles('#noteFile', input('批注.json', saved))
    await page
      .locator('#noteStatus')
      .filter({ hasText: '新增 ' + n + ' 条' })
      .waitFor()
    assert.equal(await page.textContent('#noteCount'), '2')
  }
  await page.click('#noteList button:first-child')
  await page.waitForFunction(() => document.querySelector('#workspace').scrollTop > 500)
  await review(page)
  await page.locator('#noteList button:last-child').first().click()
  assert.equal(await page.textContent('#noteCount'), '1')
  await page.setInputFiles('#file', 'dist/web/traffic.csv')
  await page.waitForSelector('#grid canvas')
  await page.locator('#grid canvas').focus()
  await page.keyboard.press('ArrowDown')
  await review(page)
  await add(page, '核对单元格')
  await page.click('#closeReview')
  await page.locator('#grid canvas').focus()
  await page.keyboard.press('ArrowUp')
  await review(page)
  await page.click('#noteList button:first-child')
  assert.match(await page.getAttribute('#grid canvas', 'aria-label'), /A2/)

  await page.route('**/review-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  const result = await page.evaluate(async () => {
    const { createViewer } = await import('/review-sdk.js')
    const host = document.createElement('div')
    document.body.append(host)
    const viewer = createViewer(host, {
      baseUrl: '/index.html',
      showReview: true,
      watermark: { text: 'PrivateNotice', user: 'LiMing', time: true },
    })
    const error = promise =>
      promise.then(
        () => null,
        e => e.code,
      )
    const out = []
    try {
      await viewer.open('/sample.docx', { documentId: 'v1' })
      const doc = viewer.element.contentDocument
      const tile = () => doc.documentElement.style.getPropertyValue('--watermark')
      out.push(
        !/LiMing|PrivateNotice|watermark/.test(viewer.element.src),
        !!tile(),
        doc.querySelector('#review').hidden,
        doc.querySelector('#watermarkTools').hidden,
      )
      out.push(
        await error(viewer.setOptions({ watermark: { text: '无效', opacity: -1 } })),
        !!tile(),
      )
      await viewer.setOptions({ watermark: false, showReview: false })
      out.push(!!tile(), doc.querySelector('#review').hidden)
    } finally {
      viewer.destroy()
    }
    const invalid = createViewer(host, { baseUrl: '/index.html', watermark: { text: '' } })
    out.push(await error(invalid.open('/sample.docx')), host.childElementCount)
    host.remove()
    return out
  })
  assert.deepEqual(result, [
    true,
    true,
    false,
    true,
    'INVALID_ARGUMENT',
    true,
    false,
    true,
    'INVALID_ARGUMENT',
    0,
  ])
}

export async function checkComparison(page) {
  await review(page)
  // 在同一轮事件内取消，确保读取完成后不会打开过期的对比面板。
  await page.evaluate(async () => {
    const bytes = await (await fetch('/sample.docx')).blob()
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], '取消.docx'))
    const input = document.querySelector('#revisionFile')
    input.files = transfer.files
    input.dispatchEvent(new Event('change'))
    document.querySelector('#chooseRevision').click()
  })
  assert.equal(await page.textContent('#chooseRevision'), '选择对比文件')
  assert.equal(await page.isVisible('#comparison'), false)
  await page.setInputFiles('#revisionFile', 'dist/web/sample.docx')
  await page.waitForSelector('#comparison')
  assert.match(await page.textContent('#diffCount'), /未发现/)
  await page.keyboard.press('Escape')
  await page.waitForSelector('#comparison', { state: 'hidden' })
  await page.setInputFiles('#revisionFile', input('错误.docx', 'abc'))
  await page.locator('#compareStatus').filter({ hasText: /文件/ }).waitFor()
  assert.equal(await page.isVisible('#paper'), true)
  await page.setViewportSize({ width: 320, height: 640 })
  const source = Array.from({ length: 320 }, (_, i) => '第' + i + '行内容')
  await page.setInputFiles('#file', input('v1.txt', source.join('\n')))
  await page.waitForSelector('#plainText')
  await review(page)
  source[2] = '第2行修改'
  source[318] = '<img src="test">'
  await page.setInputFiles('#revisionFile', input('v2.txt', source.join('\n')))
  await page.waitForSelector('#comparison')
  assert.equal(await page.textContent('#diffCount'), '1 / 2 处差异')
  assert.deepEqual(await page.locator('#diffRows mark').allTextContents(), ['内容', '修改'])
  await page.click('#nextDiff')
  assert.equal(await page.textContent('#diffCount'), '2 / 2 处差异')
  assert.equal(await page.locator('#diffRows img').count(), 0)
  assert.ok(await page.locator('#comparison').evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.equal(await page.locator('#diffRows > div').count(), 20)
  await page.click('#prevBatch')
  assert.equal(await page.locator('#diffRows > div').count(), 150)
  await page.click('#prevDiff')
  assert.match(await page.textContent('#diffBatch'), /^1–150/)
  await page.click('#closeCompare')
  assert.equal(await page.textContent('#filename'), 'v1.txt')
  await page.setInputFiles('#file', input('v1.csv', '列1,列2\n甲,20'))
  await page.waitForSelector('#grid canvas')
  await review(page)
  await page.setInputFiles('#revisionFile', input('v2.csv', '列1,列2\n甲,25'))
  await page.waitForSelector('#comparison')
  assert.equal(await page.textContent('#diffCount'), '1 / 1 处差异')
  assert.deepEqual(await page.locator('#diffRows .changed small').allTextContents(), [
    'CSV!B2',
    'CSV!B2',
  ])
  await page.click('#closeCompare')
  await page.setInputFiles('#file', 'dist/web/route.png')
  await page.locator('#filename').filter({ hasText: 'route.png' }).waitFor({ state: 'attached' })
  await review(page)
  await page.setInputFiles('#revisionFile', 'dist/web/sample.docx')
  await page.locator('#compareStatus').filter({ hasText: '没有可对比' }).waitFor()
}
