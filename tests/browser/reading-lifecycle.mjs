import assert from 'node:assert/strict'

export async function checkReadingLifecycle(page) {
  const origin = new URL(page.url()).origin
  const unexpected = []
  page.on('request', request => {
    if (request.method() !== 'GET' || new URL(request.url()).origin !== origin) {
      unexpected.push(request.url())
    }
  })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await page.goto(origin + '/?url=report.pdf')
    await page.locator('#paper').waitFor()
    assert.equal(await page.textContent('#filename'), 'report.pdf')
    await page.goto(origin + '/?url=guide.md')
    await page.waitForSelector('#markdown')
    const article = page.locator('#markdown')
    await article.locator('a', { hasText: '回到操作清单' }).press('Enter')
    assert.equal(await article.locator('h3:focus').textContent(), '试一试')
    assert.equal(
      await article
        .locator('h3')
        .last()
        .evaluate(el => document.activeElement === el),
      true,
    )
    if (width === 320) {
      await page.click('#toolsToggle')
    }
    await page.click('#find')
    await page.fill('#query', '跨过加粗文字的短语')
    assert.equal(await page.textContent('#matchCount'), '1 / 1')
    if (width === 320) {
      for (const selector of ['pre', '.md-table']) {
        assert.ok(
          await article.locator(selector).evaluateAll(blocks =>
            blocks.some(el => {
              el.scrollLeft = 20
              return el.scrollLeft > 0
            }),
          ),
        )
      }
    }
    const states = await page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      const results = []
      for (const path of [
        'sample.docx',
        'report.pdf',
        'guide.md',
        'sheet.xlsx',
        'slides.pptx',
        'sample.docx',
      ]) {
        const result = await openDocument(path)
        results.push([
          result.format,
          document.querySelector('#query').value,
          document.querySelectorAll(
            '#markdown,#grid canvas,.pageStack,#workspace > canvas:not([hidden])',
          ).length,
        ])
      }
      return results
    })
    assert.deepEqual(
      states,
      ['docx', 'pdf', 'md', 'xlsx', 'pptx', 'docx'].map(format => [format, '', 1]),
    )
    for (const file of ['report.pdf', 'guide.md']) {
      await page.evaluate(async file => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([await (await fetch(file)).blob()], 'drop-' + file))
        window.dispatchEvent(new DragEvent('drop', { dataTransfer }))
      }, file)
      await page.locator('#filename', { hasText: 'drop-' + file }).waitFor({ state: 'attached' })
    }
  }
  // 跟踪真实 Worker。创建后立即在下一次微任务取消，核对迟到的清理及已挂载文档的销毁。
  // PDF 使用内置解析器，不创建 Worker；用 Markdown 的解析 Worker 触发取消。
  const workers = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const WorkerClass = window.Worker
    const counts = { started: 0, closed: 0 }
    window.Worker = class extends WorkerClass {
      constructor(...args) {
        super(...args)
        counts.started++
        queueMicrotask(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      }
      terminate() {
        counts.closed++
        super.terminate()
      }
    }
    const results = []
    for (const path of ['guide.md']) {
      const result = await openDocument(path)
      results.push([!result, document.querySelector('#filename').textContent])
    }
    window.Worker = WorkerClass
    for (const [name, text] of [
      ['empty.md', ' '],
      ['bad.md', '%PDF-1.4'],
      ['bad.md', 'a\0b'],
      ['bad.pdf', '# MD'],
      ['empty.pdf', ''],
    ]) {
      const result = await openDocument(new File([text], name))
      if (result?.error?.code !== 'INVALID_DOCUMENT') {
        throw Error(name)
      }
    }
    const success = await openDocument(new File(['\ufeff# 测试\r\n\r\n正文'], 'test.MARKDOWN'))
    const old = document.querySelector('#markdown')
    window.dispatchEvent(new PageTransitionEvent('pagehide'))
    const after = await openDocument(null)
    await new Promise(resolve => setTimeout(resolve, 100))
    return {
      counts,
      results,
      success,
      clean: !old.isConnected && !document.body.childElementCount && !after,
    }
  })
  assert.deepEqual(workers.counts, { started: 1, closed: 1 })
  assert.deepEqual(workers.results, [[true, 'drop-guide.md']])
  assert.deepEqual(workers.success, { format: 'md', engine: 'js', warnings: [] })
  assert.equal(workers.clean, true)
  assert.deepEqual(unexpected, [])
}
