import assert from 'node:assert/strict'
import { docxSample } from '../../helpers/docx-sample.mjs'
import { docLinksSample } from './doc-links.mjs'
import { benchmarkSamples } from '../../benchmark/bench-samples.mjs'
import { mime } from '../../helpers/server.mjs'

// 横竖混排。用第二页的中段书签排除只跳到页首的实现。
function navigationSample() {
  const run = text => '<w:r><w:t>' + text + '</w:t></w:r>'
  const p = text => '<w:p>' + text + '</w:p>'
  const paper = direction =>
    '<w:sectPr><w:pgSz w:w="9000" w:h="12000" w:orient="' + direction + '"/></w:sectPr>'
  const body =
    p('<w:hyperlink w:anchor="目标">' + run('前往第二页') + '</w:hyperlink>') +
    p('<w:hyperlink w:anchor="无效">' + run('失效链接') + '</w:hyperlink>') +
    p(run('第一行')) +
    p('<w:pPr>' + paper('portrait') + '</w:pPr>' + run('第二行')) +
    p(run('第三行')) +
    p(run('正文')).repeat(12) +
    p('<w:bookmarkStart w:id="1" w:name="目标"/>' + run('锚点文字')) +
    paper('landscape')
  return docxSample(body)
}

export async function checkWordActions(page) {
  const load = (ext, buffer) =>
    page.setInputFiles('#file', { name: '导航.' + ext, mimeType: mime['.' + ext], buffer })
  await page.setViewportSize({ width: 740, height: 510 })
  const requests = []
  page.on('request', req => {
    if (req.url().includes('example.invalid')) {
      requests.push(req.url())
    }
  })
  const back = page.locator('#wordBack')
  const links = page.locator('.wordText [role=link]')
  const scroll = () => page.locator('#workspace').evaluate(el => [el.scrollLeft, el.scrollTop])
  await load('doc', docLinksSample())
  await links.filter({ hasText: '附录说明' }).first().click()
  assert.equal(await page.inputValue('#page'), '2')
  await back.click()
  assert.equal(await page.inputValue('#page'), '1')
  assert.equal(await links.filter({ hasText: /外站|缺失目标/ }).count(), 0)
  await load('docx', navigationSample())
  await page.locator('#filename', { hasText: '导航.docx' }).waitFor({ state: 'attached' })
  await page.evaluate(() => {
    for (let i = 0; i < 10; i++) {
      document.querySelector('#zoomIn').click()
    }
  })
  assert.equal(await links.count(), 1)
  await page.locator('#workspace').evaluate(el => el.scrollTo(54, 80))
  const before = await scroll()
  await links.first().press('Enter')
  assert.equal(await page.inputValue('#page'), '2')
  const target = page.locator('.wordText span', { hasText: '锚点文字' }).first()
  const area = await page.locator('#workspace').boundingBox()
  const dest = await target.boundingBox()
  assert.ok(
    dest.y >= area.y &&
      dest.y + dest.height <= area.y + area.height &&
      dest.x >= area.x &&
      dest.x < area.x + area.width,
  )
  await back.press('Enter')
  assert.deepEqual(await scroll(), before)
  assert.ok(await back.isHidden())
  assert.deepEqual(requests, [])
  await page.click('#toolsToggle')
  await page.click('#zoom')
  await page.locator('#workspace').evaluate(el => el.scrollTo(0, 630))
  await page.waitForFunction(() => document.querySelectorAll('.wordText').length === 2)
  const copied = await page.evaluate(() => {
    const row = text =>
      [...document.querySelectorAll('.wordText span')].find(el => el.textContent === text)
        .firstChild
    const range = document.createRange()
    range.setStart(row('第一行'), 1)
    range.setEnd(row('第三行'), 2)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    const clipboardData = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true }))
    return clipboardData.getData('text/plain')
  })
  assert.equal(copied, '一行\n第二行\n第三')
  // 用浏览器真实拖选覆盖两页，再核对复制事件提供的纯文本。
  await page.setViewportSize({ width: 1280, height: 1200 })
  await page.locator('#workspace').evaluate(el => el.scrollTo(0, 0))
  await page.evaluate(() => {
    window.getSelection().removeAllRanges()
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const from = await page.locator('.wordText span', { hasText: '第一行' }).boundingBox()
  const to = await page.locator('.wordText span', { hasText: '第三行' }).boundingBox()
  await page.mouse.move(from.x + 1, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  const dragged = await page.evaluate(() => {
    const clipboardData = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true }))
    return clipboardData.getData('text/plain')
  })
  assert.equal(dragged, '第一行\n第二行\n第三行')
  await page.click('#find')
  await page.fill('#query', '正文')
  await page.click('#theme')
  assert.match(await page.locator('#paper').evaluate(c => getComputedStyle(c).filter), /invert/)
  await page.evaluate(() => {
    window.print = () => {
      window.printCalls = (window.printCalls || 0) + 1
    }
  })
  await page.click('#printWord')
  await page.waitForFunction(() => window.printCalls === 1)
  const print = await page.evaluate(() =>
    [...document.querySelectorAll('#wordPrint canvas')].map(c => {
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      const ink = data.some((v, i) => i % 4 === 0 && v < 120)
      const highlight = data.some(
        (v, i) => i % 4 === 0 && v === 255 && data[i + 1] === 189 && data[i + 2] === 82,
      )
      return [c.style.width, c.style.height, ink, highlight, getComputedStyle(c).filter]
    }),
  )
  assert.deepEqual(print, [
    ['600px', '800px', true, false, 'none'],
    ['800px', '600px', true, false, 'none'],
  ])
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
  const sizes = await page.evaluate(
    async bytes => {
      const { parsePdf } = await import('/pdf.js')
      const doc = await parsePdf(new Uint8Array(bytes), new AbortController().signal)
      const result = doc.pages.map(p => [Math.round(p.width), Math.round(p.height), p.rows.length])
      doc.destroy()
      return result
    },
    [...pdf],
  )
  assert.deepEqual(sizes, [
    [600, 800, 0],
    [800, 600, 0],
  ])
  assert.equal(await page.locator('#wordPrint').count(), 0)
  // 长文档的最后一页从未滚入视口，打印必须先等待它的图片。
  await load('docx', Buffer.from(benchmarkSamples().pictures))
  await page.waitForFunction(() => document.querySelector('#total').textContent === '16')
  assert.match(await page.locator('#paper').evaluate(c => getComputedStyle(c).filter), /brightness/)
  await page.keyboard.press('Control+p')
  await page.waitForFunction(() => window.printCalls === 2)
  const images = await page.evaluate(() => {
    const pages = [...document.querySelectorAll('#wordPrint canvas')]
    return pages.map(c =>
      [
        ...c.getContext('2d').getImageData((515 * c.width) / 720, (113 * c.height) / 960, 1, 1)
          .data,
      ].slice(0, 3),
    )
  })
  assert.deepEqual(images, Array(16).fill([216, 124, 54]))
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.evaluate(() => {
    document.querySelector('#printWord').click()
    document.querySelector('#sheetDemo').click()
  })
  await page.waitForSelector('#grid canvas')
  assert.equal(await page.locator('.wordText,#wordBack,#wordPrint').count(), 0)
  assert.equal(await page.evaluate(() => window.printCalls), 2)
  assert.equal(await page.isVisible('#printWord'), false)
}
