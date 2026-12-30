import assert from 'node:assert/strict'
import { sample } from './excel/sheet-search.mjs'

export async function checkLocations(page) {
  const rows = page.locator('#resultItems button')
  const toggle = page.locator('#toggleResults')
  const find = page.locator('#find')
  const query = page.locator('#query')
  const count = () => page.textContent('#matchCount')
  const open = async name => {
    await page.setInputFiles('#file', 'dist/web/' + name)
    await page.locator('#filename').filter({ hasText: name }).waitFor()
  }
  await open('illustrated.docx')
  await find.click()
  await toggle.click()
  await query.fill('人次')
  assert.ok((await rows.count()) > 2)
  assert.equal(await rows.first().locator('mark').textContent(), '人次')
  await rows.last().press('Enter')
  assert.equal(await page.inputValue('#page'), '2')
  assert.ok(await rows.last().getAttribute('aria-current'))
  await query.fill('没有这一项')
  assert.equal(await rows.count(), 0)
  assert.equal(await page.textContent('#resultsRange'), '无匹配内容')
  await query.press('Escape')
  assert.ok(await page.isHidden('#searchResults'))
  await page.click('#zoomIn')
  const zoom = await page.textContent('#zoom')
  const y = await page.locator('#workspace').evaluate(el => {
    el.scrollTop += 45
    return el.scrollTop
  })
  await open('sheet.xlsx')
  await find.click()
  await query.fill('待核对')
  await toggle.click()
  await rows.filter({ hasText: '待核对点位!D1' }).click()
  assert.equal(await page.textContent('#matchAddress'), '待核对点位!D1')
  assert.match(await page.getAttribute('#grid canvas', 'aria-label'), /待核对点位 D1/)
  await open('illustrated.docx')
  assert.equal(await rows.count(), 0)
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.textContent('#zoom'), zoom)
  assert.ok(Math.abs((await page.locator('#workspace').evaluate(el => el.scrollTop)) - y) <= 2)
  await open('sheet.xlsx')
  assert.match(await page.getAttribute('#grid canvas', 'aria-label'), /待核对点位 D1/)
  await open('report.pdf')
  await find.click()
  await query.fill('file size limits')
  await toggle.click()
  await rows.last().click()
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await rows.last().locator('mark').textContent(), 'File size limits')
  await open('slides.pptx')
  await page.setViewportSize({ width: 320, height: 650 })
  await page.click('#toolsToggle')
  await find.click()
  await query.fill('72 人次')
  await toggle.click()
  await rows.first().click()
  assert.equal(await page.inputValue('#page'), '3')
  assert.ok(await page.isHidden('#searchResults'))
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await page.setInputFiles('#file', {
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('重复**短语** [A+B] <i>字</i>。'.repeat(95)),
  })
  await page.locator('#markdown').waitFor()
  await page.click('#toolsToggle')
  await find.click()
  await query.fill('重复短语')
  await toggle.click()
  assert.equal(await rows.count(), 30)
  assert.equal(await count(), '1 / 95')
  await page.click('#laterResults')
  assert.equal(await page.textContent('#resultsRange'), '31 – 60 / 95')
  assert.equal(await rows.first().locator('mark').textContent(), '重复短语')
  assert.equal(await page.locator('#resultItems i').count(), 0)
  await rows.last().click()
  assert.equal(await count(), '60 / 95')
  assert.ok(await page.locator('#workspace').evaluate(el => el.scrollTop > 0))
  await query.press('Enter')
  await toggle.click()
  assert.equal(await page.textContent('#resultsRange'), '61 – 90 / 95')
  await query.fill('[A+B]')
  assert.equal(await count(), '1 / 95')
  assert.equal(await rows.first().locator('mark').textContent(), '[A+B]')
  assert.ok(await page.evaluate(() => document.querySelector('#findbar').scrollWidth <= innerWidth))
  await query.press('Escape')
}

export async function checkLocationSdk(page) {
  const results = await page.evaluate(
    async bytes => {
      const { createViewer } = await import('/sdk/index.js')
      const reader = createViewer('main', { toolbar: false, sidebar: false })
      const code = promise =>
        promise.then(
          () => 'resolved',
          e => e.code,
        )
      const result = {}
      result.empty = await code(reader.getPosition())
      const source = '/web/illustrated.docx'
      await reader.open(source, { documentId: 'v1' })
      const view = reader.element.contentDocument
      await reader.zoom(140)
      result.hit = await reader.search('126 人次')
      result.hidden = view.getElementById('findbar').hidden
      result.invalid = await code(reader.search('126 人次', 2))
      result.saved = await reader.getPosition()
      result.url = view.location.href
      result.blank = await reader.search('此处无内容')
      await reader.open(source, { documentId: 'v2' })
      result.wrong = await code(reader.restorePosition(result.saved))
      await reader.open(source, { documentId: 'v1' })
      await reader.restorePosition(JSON.parse(JSON.stringify(result.saved)))
      result.restored = await reader.getPosition()
      result.bad = await code(reader.restorePosition({ ...result.saved, y: NaN }))
      await reader.open('/web/report.pdf')
      result.pdf = await reader.search('file size limits', 2)
      const pdf = await reader.getPosition()
      await reader.open('/web/report.pdf')
      result.noId = await code(reader.restorePosition(pdf))
      await reader.open('/web/slides.pptx')
      result.slide = await reader.search('72 人次')
      await reader.open(new Uint8Array(bytes), { fileName: 'cells.xlsx' })
      result.cell = await reader.search('河岸', 4)
      await reader.goToCell(1, '$AA$100')
      result.merge = view.querySelector('#grid canvas').ariaLabel
      result.position = await reader.getPosition()
      result.errors = await Promise.all(
        [
          reader.goToCell(2, 'AA99'),
          reader.goToCell('东岸', 'A2'),
          reader.goToCell(1, 'C1'),
          reader.goToCell(1, 'A0'),
          reader.goToCell('内部', 'A1'),
          reader.search('河岸', 0),
        ].map(code),
      )
      result.after = await reader.getPosition()
      await reader.selectSheet(2)
      await reader.restorePosition(result.position)
      result.back = await reader.getPosition()
      await reader.open('/web/guide.md')
      result.md = await reader.search('跨过加粗文字')
      const saved = await reader.getPosition()
      await reader.search('')
      await reader.zoom(180)
      await reader.restorePosition(saved)
      result.progress = [saved.progress, (await reader.getPosition()).progress]
      await reader.setOptions({ showSearch: false })
      result.disabled = await code(reader.search('加粗'))
      reader.destroy()
      return result
    },
    [...sample()],
  )
  assert.equal(results.empty, 'INVALID_ARGUMENT')
  assert.deepEqual(results.hit, { current: 1, total: 1, page: 2 })
  assert.ok(results.hidden)
  assert.equal(results.invalid, 'MATCH_OUT_OF_RANGE')
  assert.deepEqual(results.blank, { current: 0, total: 0 })
  assert.equal(results.saved.zoom, 140)
  assert.equal(results.saved.page, 2)
  assert.ok(!results.url.includes('documentId') && !results.url.includes('126'))
  assert.deepEqual(results.saved, results.restored)
  assert.equal(results.bad, 'INVALID_ARGUMENT')
  assert.equal(results.wrong, 'POSITION_MISMATCH')
  assert.equal(results.noId, 'POSITION_MISMATCH')
  assert.deepEqual(results.pdf, { current: 2, total: 2, page: 2 })
  assert.deepEqual(results.slide, { current: 1, total: 1, page: 3 })
  assert.deepEqual(results.cell, { current: 4, total: 4, sheet: '西岸', address: 'D1' })
  assert.match(results.merge, /东岸 Z99 河岸/)
  assert.deepEqual(results.errors, Array(6).fill('INVALID_ARGUMENT'))
  assert.equal(results.position.address, 'Z99')
  assert.deepEqual(results.after, results.position)
  assert.deepEqual(results.back, results.position)
  assert.deepEqual(results.md, { current: 1, total: 1 })
  assert.ok(results.progress[0] > 0 && Math.abs(results.progress[0] - results.progress[1]) < 0.002)
  assert.equal(results.disabled, 'INVALID_ARGUMENT')
  console.log('[通过] SDK 精准查找、合并格定位、阅读位置与版本校验')
}
