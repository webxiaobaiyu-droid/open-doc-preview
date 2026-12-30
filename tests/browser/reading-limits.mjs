import assert from 'node:assert/strict'

export async function checkReadingLimits(page) {
  const results = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const filename = document.querySelector('#filename')
    const rows = []
    // 示例 PDF 全为 ASCII。在 startxref 前补空白，不移动任何对象或交叉引用表。
    const pdf = await (await fetch('/report.pdf')).text()
    const trailer = pdf.lastIndexOf('startxref')
    for (const [format, size] of [
      ['pdf', 100],
      ['md', 2],
    ]) {
      const file = (delta, name) => {
        const length = size * 1024 * 1024 + delta
        const data =
          format === 'pdf'
            ? [
                pdf.slice(0, trailer),
                new Uint8Array(length - pdf.length).fill(32),
                pdf.slice(trailer),
              ]
            : ['# MD\n', '\n'.repeat(length - 5)]
        const input = new File(data, name + '.' + format)
        if (input.size !== length) {
          throw Error('样例字节数不符')
        }
        return input
      }
      const below = await openDocument(file(-1, '小于'))
      const equal = await openDocument(file(0, '等于'))
      const above = await openDocument(file(1, '超出'))
      // 在读取完成、解析器已拿到字节但尚未提交视图时按 Esc。
      const canceled = await openDocument(file(0, '取消'), 'text', stage => {
        if (stage === 'read') {
          queueMicrotask(() =>
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
          )
        }
      })
      rows.push([
        below.format,
        equal.format,
        above.error?.code,
        canceled == null,
        filename.textContent,
      ])
    }
    const errors = []
    for (const text of ['正文\n\n'.repeat(25001), '> '.repeat(65) + '正文']) {
      const result = await openDocument(new File([text], '超限.markdown'))
      errors.push(result.error?.message)
    }
    return { rows, errors, kept: document.querySelector('#markdown h1')?.textContent }
  })
  assert.deepEqual(
    results.rows,
    ['pdf', 'md'].map(format => [format, format, 'FILE_TOO_LARGE', true, '等于.' + format]),
  )
  assert.equal(results.kept, 'MD')
  for (const message of results.errors) {
    assert.match(message, /Markdown 内容过于复杂/)
  }

  // 超限后用真实文件选择入口恢复，验证窄屏查找跳到文末后重新展开目录。
  await page.setViewportSize({ width: 360, height: 640 })
  await page.setInputFiles('#file', {
    name: '恢复.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 章节\n\n内容\n\n'.repeat(40) + '# 末节\n\n最后一段'),
  })
  await page.locator('#markdown h1').filter({ hasText: '末节' }).waitFor()
  assert.equal(await page.isVisible('#error'), false)
  await page.click('#toolsToggle')
  await page.click('#find')
  await page.fill('#query', '最后一段')
  await page.click('#toolsToggle')
  await page.click('#sidebar')
  await page.waitForFunction(() => {
    const sidebar = document.querySelector('aside').getBoundingClientRect()
    const current = document.querySelector('#markdownOutline button[aria-current]')
    const rect = current.getBoundingClientRect()
    return (
      current.textContent === '末节' && rect.top >= sidebar.top && rect.bottom <= sidebar.bottom + 1
    )
  })
}
