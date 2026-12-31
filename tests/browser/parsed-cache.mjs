import assert from 'node:assert/strict'

export async function checkParsedCache(page) {
  // 让当前视图强引用排版结果，避免依赖浏览器何时回收后台文档。
  await page.route('**/config.json', route => route.fulfill({ json: { cache: { files: true } } }))
  await page.goto(new URL('/?blank=true', page.url()).href)
  const result = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const { clearCachedFiles, setLocalSetting } = await import('/local-settings.js')
    const doc = await (await fetch('/sample.docx')).blob()
    const file = () => new File([doc], 'sample.docx')
    const stages = []
    async function open(source = file(), options = {}) {
      stages.length = 0
      const response = await openDocument(source, 'text', value => stages.push(value), options)
      return response
    }
    const parsed = () => stages.includes('unzip')
    const first = await open()
    const cold = parsed()
    const original = JSON.stringify(first)
    first.warnings.push('宿主侧修改')
    const second = await open()
    const warm = [...stages]
    const equal = JSON.stringify(second) === original
    const restricted = (await open(file(), { limits: { maxPages: 1 } })).error?.code
    const kept = document.querySelector('#total').textContent
    const changed = (await open(new File(['PKinvalid'], 'sample.docx'))).error?.code
    await open('/sample.docx')
    const remote = parsed()
    await open()
    await clearCachedFiles()
    await open()
    const cleared = parsed()
    setLocalSetting('files', false)
    await open()
    const disabled = parsed()
    setLocalSetting('files', true)
    const illustrated = await (await fetch('/illustrated.docx')).blob()
    await open(new File([illustrated], 'photo.docx'))
    await open(new File([illustrated], 'photo.docx'))
    const pictures = parsed()
    const csv = text => new File([text], 'data.csv')
    const options = { documentId: 'same-id' }
    const sheet = await open(csv('001,002'), options)
    sheet.sheets[0] = 'changed'
    const again = (await open(csv('001,002'), options)).sheets
    await open(csv('003,004'), options)
    const latest = document.querySelector('#grid canvas').getAttribute('aria-label')
    const limit = (await open(csv('003,004'), { ...options, limits: { maxCells: 1 } })).error?.code
    return {
      cold,
      warm,
      equal,
      restricted,
      kept,
      changed,
      remote,
      cleared,
      disabled,
      pictures,
      again,
      latest,
      limit,
    }
  })
  assert.equal(result.cold, true)
  assert.deepEqual(result.warm, ['read', 'parse', 'layout', 'decode', 'paint'])
  assert.equal(result.equal, true)
  assert.equal(result.restricted, 'INVALID_DOCUMENT')
  assert.equal(result.kept, '3')
  assert.equal(result.changed, 'INVALID_DOCUMENT')
  assert.equal(result.remote, true)
  assert.equal(result.cleared, true)
  assert.equal(result.disabled, true)
  assert.equal(result.pictures, true)
  assert.deepEqual(result.again, ['CSV'])
  assert.match(result.latest, /003/)
  assert.equal(result.limit, 'INVALID_DOCUMENT')
}
