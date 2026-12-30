import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'

function searchSample() {
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const line = text =>
    '<w:p><w:pPr><w:spacing w:line="450" w:lineRule="exact"/></w:pPr><w:r><w:t>' +
    text +
    '</w:t></w:r></w:p>'
  const body =
    line('段落').repeat(24) +
    line('漫</w:t><w:br/><w:t>步') +
    line('河</w:t><w:br w:type="page"/><w:t>岸') +
    line('漫步河岸') +
    line('END')
  return Buffer.from(
    zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          word +
          '" xmlns:r="' +
          rel +
          '"><w:body>' +
          body +
          '<w:sectPr><w:headerReference w:type="default" r:id="h"/></w:sectPr></w:body></w:document>',
      ),
      'word/header1.xml': strToU8('<w:hdr xmlns:w="' + word + '">' + line('漫步河岸') + '</w:hdr>'),
      'word/_rels/document.xml.rels': strToU8(
        '<Relationships><Relationship Id="h" Type="' +
          rel +
          '/header" Target="header1.xml"/></Relationships>',
      ),
    }),
  )
}

export async function checkSearch(page) {
  await page.locator('#file').setInputFiles({
    name: '查找测试.docx',
    buffer: searchSample(),
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
  await page.locator('#filename').filter({ hasText: '查找测试' }).waitFor()
  assert.equal(await page.textContent('#total'), '2')
  const find = page.getByRole('button', { name: '查找正文', exact: true })
  assert.equal(await find.count(), 1)
  await page.keyboard.press('Control+f')
  const query = page.getByRole('searchbox', { name: '查找内容' })
  assert.equal(await query.evaluate(input => input === document.activeElement), true)
  await query.fill('漫步河岸')
  const result = () => page.textContent('#matchCount')
  const number = () => page.inputValue('#page')
  assert.match(await page.textContent('#pageText'), /漫步河岸/)
  assert.equal(await page.textContent('#searchNotice'), '第 1 页，第 1 处，共 2 处')
  assert.equal(await result(), '1 / 2')
  assert.equal(await number(), '1')
  // 缩放前后，当前匹配项在本页的三行高亮都应与文字对齐。
  const inspect = () =>
    page.locator('#paper').evaluate(canvas => {
      const ctx = canvas.getContext('2d')
      const paper = canvas.getBoundingClientRect()
      const area = document.getElementById('workspace').getBoundingClientRect()
      const samples = [808, 838, 868].map(y =>
        [
          ...ctx.getImageData((90 * canvas.width) / 794, ((y + 2) * canvas.height) / 1123, 1, 1)
            .data,
        ].slice(0, 3),
      )
      return {
        samples,
        visible:
          paper.top + (808 * paper.height) / 1123 >= area.top &&
          paper.top + (898 * paper.height) / 1123 <= area.bottom,
      }
    })
  const first = await inspect()
  assert.ok(first.visible)
  assert.ok(first.samples.every(([r, g, b]) => r > 225 && g > 135 && g < 230 && b < 150))
  // 两页同时可见时，跨页的命中应在相邻画布上同步绘制。滚动不能反复拉回命中点。
  await page.locator('#workspace').evaluate(area => {
    area.scrollTop = 850
  })
  const neighbor = page.locator('#wordPages canvas[data-index="1"]')
  await neighbor.waitFor()
  const highlight = () =>
    neighbor.evaluate(canvas =>
      [
        ...canvas
          .getContext('2d')
          .getImageData((90 * canvas.width) / 794, (90 * canvas.height) / 1123, 1, 1).data,
      ].slice(0, 3),
    )
  assert.deepEqual(await highlight(), first.samples[0])
  assert.equal(await page.locator('#workspace').evaluate(area => area.scrollTop), 850)
  await query.fill('不存在')
  assert.notDeepEqual(await highlight(), first.samples[0])
  await query.fill('漫步河岸')
  await page.click('#next')
  const continuation = await page.locator('#paper').evaluate(canvas => {
    const pixel = y =>
      [
        ...canvas
          .getContext('2d')
          .getImageData((90 * canvas.width) / 794, (y * canvas.height) / 1123, 1, 1).data,
      ].slice(0, 3)
    return [pixel(90), pixel(120)]
  })
  assert.deepEqual(continuation[0], first.samples[0])
  assert.notDeepEqual(continuation[1], continuation[0])
  await page.click('#prev')
  await page.click('#zoomIn')
  assert.deepEqual(await inspect(), first)
  await query.press('Enter')
  assert.equal(await result(), '2 / 2')
  assert.equal(await number(), '2')
  await query.press('Shift+Enter')
  assert.equal(await number(), '1')
  await query.press('Shift+Enter')
  assert.equal(await number(), '2')
  await query.fill('end')
  assert.equal(await result(), '1 / 1')
  await query.fill('没有匹配')
  assert.equal(await result(), '0 / 0')
  await query.evaluate(input => {
    input.value = '漫步'
    input.dispatchEvent(new InputEvent('input', { isComposing: true }))
  })
  assert.equal(await result(), '0 / 0')
  await query.dispatchEvent('compositionend')
  assert.equal(await result(), '1 / 2')
  await query.press('Escape')
  assert.equal(await query.isVisible(), false)
  assert.equal(await find.evaluate(button => button === document.activeElement), true)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await number(), '1')
  await page.keyboard.press('ArrowRight')
  assert.equal(await number(), '2')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.click('#toolsToggle')
  await find.click()
  await query.fill('漫步')
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320)
  await page.click('#toolsToggle')
  await page.click('#textDemo')
  await page.locator('#filename').filter({ hasText: '城市漫步手记' }).waitFor({ state: 'attached' })
  assert.equal(await query.isVisible(), false)
  await page.click('#toolsToggle')
  await find.click()
  assert.equal(await query.inputValue(), '')
  assert.equal(await result(), '')
  await page.click('#toolsToggle')
  await page.click('#sheetDemo')
  await page.click('#toolsToggle')
  await page.locator('#sheetTabs').waitFor({ state: 'visible' })
  const bookFind = page.getByRole('button', { name: '查找工作簿', exact: true })
  assert.ok(await bookFind.isVisible())
  await bookFind.click()
  assert.equal(await query.inputValue(), '')
  await query.fill('路')
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320)
  await query.press('Escape')
  assert.equal(await query.isVisible(), false)
}
