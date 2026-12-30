import assert from 'node:assert/strict'
import { sample } from './excel/sheet-search.mjs'
import { mime } from '../helpers/server.mjs'

export async function checkReadingTools(page) {
  const paper = page.locator('#paper')
  const filter = locator => locator.evaluate(el => getComputedStyle(el).filter)
  const theme = page.locator('#theme')
  assert.equal(await filter(paper), 'none')
  await page.click('#next')
  const before = await paper.evaluate(el => el.toDataURL())
  await theme.press('Enter')
  assert.equal(await theme.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.inputValue('#page'), '2')
  assert.match(await filter(paper), /invert/)
  assert.equal(await paper.evaluate(el => el.toDataURL()), before)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await filter(paper), 'none')
  await page.emulateMedia({ media: 'screen' })
  await page.setInputFiles('#file', 'dist/web/report.pdf')
  await page.locator('#filename', { hasText: 'report.pdf' }).waitFor()
  assert.match(await filter(paper), /brightness/)
  await page.click('#illustratedDemo')
  await page.locator('#filename', { hasText: '步道客流观察' }).waitFor()
  assert.match(await filter(paper), /brightness/)
  await page.setInputFiles('#file', 'dist/web/guide.md')
  await page.waitForSelector('#markdown')
  assert.equal(
    await page.locator('#markdown').evaluate(el => getComputedStyle(el).backgroundColor),
    'rgb(25, 35, 52)',
  )
  await page.setViewportSize({ width: 320, height: 640 })
  await page.setInputFiles('#file', {
    name: '区域.xlsx',
    mimeType: mime['.xlsx'],
    buffer: sample(),
  })
  const grid = page.locator('#grid canvas')
  await grid.waitFor()
  assert.match(await filter(grid), /invert/)
  await page.click('#toolsToggle')
  for (const selector of ['#theme', '#open', '#extendRange', '#copyCells', '#find']) {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= 321, selector)
  }
  await theme.click()
  assert.equal(await filter(grid), 'none')
  await grid.click({ position: { x: 50, y: 30 } })
  for (const key of ['Shift+ArrowDown', 'Shift+ArrowRight', 'Shift+ArrowRight']) {
    await page.keyboard.press(key)
  }
  assert.equal(await grid.getAttribute('aria-label'), '东岸 A1:D3')
  const expected = '河岸 River\t河岸\t\n\t50%\t1/1/25'
  const read = () =>
    grid.evaluate(el => {
      el.focus()
      const clipboardData = new DataTransfer()
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData })
      el.dispatchEvent(event)
      return event.defaultPrevented ? event.clipboardData.getData('text/plain') : null
    })
  assert.equal(await read(), expected)
  await grid.press('Shift+ArrowLeft')
  assert.equal(await grid.getAttribute('aria-label'), '东岸 A1:B3')
  await grid.press('Escape')
  assert.match(await grid.getAttribute('aria-label'), / B3 /)
  await page.click('#toolsToggle')
  await page.click('#extendRange')
  assert.equal(await page.getAttribute('#extendRange', 'aria-pressed'), 'true')
  await grid.click({ position: { x: 50, y: 30 } })
  assert.equal(await grid.getAttribute('aria-label'), '东岸 A1:B3')
  assert.equal(await page.getAttribute('#extendRange', 'aria-pressed'), 'false')
  await page.click('#toolsToggle')
  await page.click('#sheetTabs button:last-child')
  await page.click('#toolsToggle')
  await page.click('#sheetTabs button:first-child')
  assert.equal(await grid.getAttribute('aria-label'), '东岸 A1:B3')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async text => {
          window.written = text
        },
      },
    })
  })
  await page.click('#toolsToggle')
  await page.click('#copyCells')
  assert.equal(await page.evaluate(() => window.written), '河岸 River\t河岸\n\t50%')
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(Error('clipboard denied'))
  })
  await page.click('#toolsToggle')
  await page.click('#copyCells')
  const fallback = page.locator('#copyFallback textarea')
  await fallback.waitFor()
  assert.equal(await fallback.inputValue(), await page.evaluate(() => window.written))
  await page.click('#copyFallback button')
  await page.waitForFunction(() => document.querySelector('#copyFallback textarea').value === '')
  await page.click('#toolsToggle')
  await page.click('#find')
  await page.fill('#query', 'River 河岸')
  await page.click('#closeFind')
  assert.equal(await read(), '河岸 River 河岸\t\t\n\t\t')
  await page.setInputFiles('#file', 'dist/web/sheet.xls')
  await page.locator('#filename', { hasText: 'sheet.xls' }).waitFor({ state: 'attached' })
  await page.click('#toolsToggle')
  await page.click('#find')
  await page.fill('#query', '8,482')
  await page.click('#closeFind')
  assert.equal(await read(), '8,482')
  await page.click('#toolsToggle')
  await page.click('#textDemo')
  await paper.waitFor()
  assert.ok(await page.isHidden('#sheetTools'))
  assert.equal(await theme.getAttribute('aria-pressed'), 'false')
}
