import assert from 'node:assert/strict'

export async function checkFileTabs(page) {
  const tabs = page.locator('#fileTabs [role=tab]')
  const area = page.locator('#workspace')
  const scroll = () => area.evaluate(el => el.scrollTop)
  const active = name =>
    page.waitForFunction(
      name =>
        document.querySelector('#fileTabs [aria-selected=true]')?.textContent === name &&
        document.querySelector('#filename').textContent === name,
      name,
    )
  const choose = async name => {
    await tabs.filter({ hasText: name }).click()
    await active(name)
  }
  const error = page.locator('#error')
  await page.evaluate(() => {
    window.reads = []
    const read = FileReader.prototype.readAsArrayBuffer
    FileReader.prototype.readAsArrayBuffer = function (file) {
      window.reads.push(file.name)
      read.call(this, file)
    }
  })
  await page.setInputFiles('#file', [
    'dist/web/sample.docx',
    'dist/web/sheet.xlsx',
    'dist/web/guide.md',
    'dist/web/report.pdf',
  ])
  await active('sample.docx')
  assert.deepEqual(await page.evaluate(() => window.reads), ['sample.docx'])
  assert.equal(await tabs.count(), 4)
  // 同一帧内取消，或者立即切换到另一份文件，旧的读取任务不得覆盖新文档。
  await tabs.evaluateAll(items => {
    items[3].click()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
  await active('sample.docx')
  assert.ok(await page.isHidden('#loading'))
  await page.click('#showOutline')
  await page.click('#wordOutline button[title="旧书店的地图"]')
  await page.click('#zoomIn')
  const zoom = await page.textContent('#zoom')
  const offset = await scroll()
  await tabs.first().press('ArrowRight')
  assert.equal(await page.inputValue('#page'), '2')
  await page.keyboard.press('Enter')
  await active('sheet.xlsx')
  await page.click('#find')
  await page.fill('#query', '待核对')
  await page.click('#toggleResults')
  await page.locator('#resultItems button', { hasText: '待核对点位!D1' }).click()
  await choose('sample.docx')
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.textContent('#zoom'), zoom)
  assert.ok(Math.abs((await scroll()) - offset) < 2)
  assert.equal(await page.getAttribute('#wordOutline [aria-current]', 'title'), '旧书店的地图')
  assert.ok(await page.isHidden('#findbar'))
  await tabs.evaluateAll(items => {
    items[3].click()
    items[2].click()
  })
  await active('guide.md')
  await area.evaluate(el => (el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.6))
  const progress = await scroll()
  assert.ok(progress > 0)
  await choose('report.pdf')
  await page.click('#next')
  await choose('sheet.xlsx')
  assert.match(await page.getAttribute('#grid canvas', 'aria-label'), /待核对点位 D1/)
  const grid = page.locator('#grid canvas')
  await grid.press('Shift+ArrowLeft')
  assert.equal(await grid.getAttribute('aria-label'), '待核对点位 C1:D1')
  await choose('guide.md')
  assert.ok(Math.abs((await scroll()) - progress) < 2)
  await choose('report.pdf')
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await page.locator('#markdown, #grid canvas, #wordPages').count(), 0)

  // 加入损坏文件，切换失败不能丢失当前文档或阅读位置。
  await page.setInputFiles('#file', {
    name: '损坏.docx',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('bad'),
  })
  await error.waitFor()
  await active('report.pdf')
  assert.equal(await page.inputValue('#page'), '2')
  await page.click('#dismiss')
  await page.click('[aria-label="关闭 report.pdf"]')
  await error.waitFor()
  await active('report.pdf')
  await page.click('[aria-label="关闭 损坏.docx"]')
  assert.equal(await tabs.count(), 4)
  await page.click('#dismiss')
  await page.setViewportSize({ width: 360, height: 680 })
  await page.click('#toolsToggle')
  await choose('sample.docx')
  assert.equal(await page.inputValue('#page'), '2')
  await page.click('#toolsToggle')
  await tabs.first().press('Delete')
  await active('sheet.xlsx')
  await page.click('#closeTools')
  // 反向扩选后切换文件，再次扩选时仍然以 D1 为起点。
  assert.equal(await grid.getAttribute('aria-label'), '待核对点位 C1:D1')
  await grid.press('Shift+ArrowLeft')
  assert.equal(await grid.getAttribute('aria-label'), '待核对点位 B1:D1')
  assert.ok(
    await page.evaluate(
      () =>
        document.scrollingElement.scrollWidth === innerWidth &&
        document.scrollingElement.scrollHeight === innerHeight,
    ),
  )
  await page.click('#toolsToggle')
  await page.click('[aria-label="关闭 guide.md"]')
  await page.click('[aria-label="关闭 report.pdf"]')
  await page.click('[aria-label="关闭 sheet.xlsx"]')
  await page.waitForSelector('#emptyMessage')
  assert.equal(await page.locator('#fileTabs button,#grid canvas,.pageStack,article').count(), 0)
  await page.click('#textDemo')
  await page.waitForSelector('#paper')
  await page.waitForSelector('#emptyMessage', { state: 'hidden' })

  const drop = count =>
    page.evaluate(count => {
      const transfer = new DataTransfer()
      for (let i = 0; i < count; i++) {
        transfer.items.add(new File(['# 记录' + i], '同名.md', { lastModified: 1 }))
      }
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
    }, count)
  await drop(9)
  await error.waitFor()
  assert.match(await error.textContent(), /8 个文件/)
  assert.equal(await tabs.count(), 0)
  // 复用同一段 Blob 构造超出总额一个字节的选择。单个文件都在各自限额内。
  const reads = await page.evaluate(() => {
    const before = window.reads.length
    const mib = new Blob([new Uint8Array(1024 * 1024)])
    const transfer = new DataTransfer()
    for (const name of ['A.pdf', 'B.pptx']) {
      transfer.items.add(new File(Array(100).fill(mib), name))
    }
    transfer.items.add(new File(['x'], '增加.md'))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
    return window.reads.length - before
  })
  assert.equal(reads, 0)
  assert.match(await error.textContent(), /200 MiB/)
  assert.equal(await tabs.count(), 0)
  await drop(2)
  await page.locator('#markdown h1', { hasText: '记录0' }).waitFor()
  await page.click('#toolsToggle')
  await page.click('#zoomIn')
  const saved = await page.textContent('#zoom')
  await tabs.last().click()
  await page.locator('#markdown h1', { hasText: '记录1' }).waitFor()
  assert.equal(await page.textContent('#zoom'), '100%')
  await page.click('#toolsToggle')
  await tabs.first().click()
  await page.locator('#markdown h1', { hasText: '记录0' }).waitFor()
  assert.equal(await page.textContent('#zoom'), saved)
  assert.ok(!page.url().includes(encodeURIComponent('同名')))
}
