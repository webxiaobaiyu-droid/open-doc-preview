import assert from 'node:assert/strict'

// 用入口已有的阶段回调模拟浏览器和外部依赖报错。不要把语言、Error.name 或 code 当作来源证明。
export async function checkMessages(page) {
  const { attempts, original, restored } = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const { PreviewError } = await import('/errors.js')
    const filename = () => document.querySelector('#filename').textContent
    const original = filename()
    const errors = [
      new Error('内部详情 /tmp/文件'),
      new Error('internal detail'),
      { name: 'Error', message: '任意中文内容', code: 'HTTP_ERROR' },
      Object.assign(new Error('不应透出'), { code: 'FILE_TOO_LARGE' }),
      new PreviewError('Unsupported document', { cause: new Error('内部详情') }),
    ]
    const attempts = []
    for (const error of errors) {
      const result = await openDocument(null, 'sheet', () => {
        throw error
      })
      attempts.push({
        issue: result.error,
        alert: document.querySelector('#error').textContent,
        name: filename(),
      })
    }
    await openDocument(null, 'sheet')
    return {
      attempts,
      original,
      restored: document.querySelector('#error').hidden && filename() !== original,
    }
  })
  for (const [i, { issue, alert, name }] of attempts.entries()) {
    const message = i === 4 ? 'Unsupported document' : '无法读取文档，请检查文件是否损坏或加密'
    assert.deepEqual(issue, { name: 'Error', code: 'INVALID_DOCUMENT', message })
    assert.equal(alert, message)
    assert.equal(name, original)
  }
  assert.ok(restored)
}
