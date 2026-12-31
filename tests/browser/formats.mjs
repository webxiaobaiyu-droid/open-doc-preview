import assert from 'node:assert/strict'
import { makeCfb } from '../helpers/cfb.mjs'

export const fixtures = {
  docx: ['sample.docx', '清晨，沿河走进老城', 3],
  xls: ['sheet.xls', '客流记录', 2],
  pptx: ['slides.pptx', '滨河步道观察报告', 3],
  doc: ['sample.doc', '滨河步道巡查记录', 2],
  xlsx: ['sheet.xlsx', '城市漫步点位表', 3],
  ppt: ['walk.ppt', '沿河慢行指南', 3],
}

async function exercise({ paths, encrypted }) {
  const { openDocument } = await import('/app.js')
  const byId = id => document.getElementById(id)
  const file = byId('file')
  const types = Object.keys(paths)
  const source = {}
  for (const ext of types) {
    source[ext] = await (await fetch(paths[ext][0])).blob()
  }
  const upload = (type, blob = source[type]) => new File([blob], '小路.' + type.toUpperCase())
  const results = []
  const error = () => (byId('error').hidden ? '' : byId('error').textContent)
  const state = () => ({
    name: byId('filename').textContent,
    engine: byId('engine').textContent,
    text: byId('pageText').textContent,
    tabs: [...byId('sheetTabs').children].map(tab => tab.textContent),
    sheet: !byId('grid').hidden,
    page: !byId('pagination').hidden,
    thumbs: byId('thumbs').children.length,
    find: !byId('find').hidden,
    search: location.search,
    loading: !byId('loading').hidden,
  })
  // 按两种入口各走一轮。第二轮倒序，确保工作表、幻灯片和正文可以相互切回。
  for (const drop of [false, true]) {
    for (const ext of drop ? [...types.slice(0, -1).reverse(), types.at(-1)] : types) {
      const data = new DataTransfer()
      const next = upload(ext)
      data.items.add(next)
      const ready = new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (!error() && byId('filename').textContent !== next.name) {
            return
          }
          observer.disconnect()
          clearTimeout(timer)
          resolve()
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error('等待打开超时 ' + ext))
        }, 8000)
        observer.observe(byId('filename'), { childList: true })
        observer.observe(byId('error'), { attributes: true, childList: true })
      })
      if (drop) {
        window.dispatchEvent(new DragEvent('dragover', { dataTransfer: data }))
        if (!document.body.classList.contains('dragging')) {
          throw Error('缺少拖放提示')
        }
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: data }))
      } else {
        file.files = data.files
        file.dispatchEvent(new Event('change'))
      }
      await ready
      if (error() || document.body.classList.contains('dragging') || file.files.length) {
        throw Error(ext + ' 切换异常 ' + error())
      }
      results.push({ ext, ...state() })
    }
  }
  // 直接传给读取器也必须执行相同的上限检查，不能依赖文件选择器。
  const { formatOf } = await import('/formats.js')
  const limits = { doc: 50, docx: 50, ppt: 100, pptx: 100, xls: 16, xlsx: 16 }
  for (const ext of types) {
    const limit = limits[ext]
    const size = limit * 1024 * 1024
    const parse = await formatOf('样例.' + ext, size).load()
    let message = ''
    try {
      parse({ length: size + 1, byteLength: size + 1 })
    } catch (e) {
      message = e.message
    }
    if (!message.includes(limit + ' MB')) {
      throw Error(ext + ' 解析器未按预期检查容量')
    }
  }
  await openDocument(null, 'pptx')
  byId('next').click()
  byId('zoomIn').click()
  const snapshot = () =>
    JSON.stringify([
      state(),
      byId('page').value,
      byId('zoom').textContent,
      byId('paper').toDataURL(),
    ])
  const previous = snapshot()
  async function reject(file, reason) {
    const result = await openDocument(file)
    const matches = reason instanceof RegExp ? reason.test(error()) : result?.error?.code === reason
    if (!matches || !error() || error() !== result.error.message || snapshot() !== previous) {
      throw Error(file.name + ' 未按预期拒绝并保留上个视图 ' + error())
    }
  }
  let reads = 0
  const reader = FileReader.prototype.readAsArrayBuffer
  FileReader.prototype.readAsArrayBuffer = function (blob) {
    reads++
    return reader.call(this, blob)
  }
  try {
    for (const type of types) {
      const limit = limits[type]
      await reject(
        { name: '过大.' + type, size: limit * 1024 * 1024 + 1 },
        new RegExp(limit + ' MB'),
      )
    }
    await reject(upload('rtf'), /当前支持/)
    if (reads) {
      throw Error('格式或容量不合法的文件在拒绝前已被读取')
    }
  } finally {
    FileReader.prototype.readAsArrayBuffer = reader
  }
  for (const type of types) {
    for (const actual of types) {
      if (actual !== type) {
        await reject(upload(type, source[actual]), 'INVALID_DOCUMENT')
      }
    }
    await reject(upload(type, new Uint8Array(encrypted)), /加密/)
    await reject(upload(type, new Uint8Array(3)), 'INVALID_DOCUMENT')
  }
  // 读文件开始后立即取消，不能提交旧数据或误报损坏。紧接着发起多次跨格式打开。
  const stale = openDocument(upload('doc'))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await stale
  if (error() || previous !== snapshot()) {
    throw Error('取消后上一个视图丢失')
  }
  await Promise.all(types.map(ext => openDocument(upload(ext))))
  return { results, last: state(), error: error() }
}

export async function checkFormats(page) {
  const types = Object.keys(fixtures)
  const requests = []
  const { origin, search } = new URL(page.url())
  page.on('request', request => {
    if (request.method() !== 'GET' || new URL(request.url()).origin !== origin) {
      requests.push(request.url())
    }
  })
  const accept = await page.getAttribute('#file', 'accept')
  assert.deepEqual(
    accept.split(',').sort(),
    [
      ...types,
      'pdf',
      'md',
      'markdown',
      'txt',
      'json',
      'csv',
      'png',
      'jpg',
      'jpeg',
      'gif',
      'webp',
      'bmp',
    ]
      .map(ext => '.' + ext)
      .sort(),
  )
  const encrypted = [...makeCfb({ EncryptedPackage: Buffer.from('encrypted') })]
  const { results, last, error } = await page.evaluate(exercise, { paths: fixtures, encrypted })
  assert.equal(error, '')
  assert.equal(results.length, 12)
  for (const state of results) {
    const { ext, engine, text, tabs, sheet, thumbs } = state
    const [, title, count] = fixtures[ext]
    assert.equal(state.name, '小路.' + ext.toUpperCase())
    assert.equal(sheet, ext.startsWith('xls'))
    assert.equal(state.find, true)
    assert.equal(state.page, !sheet)
    assert.equal(state.loading, false)
    assert.equal(state.search, search)
    assert.equal(thumbs, sheet ? 0 : count)
    assert.equal(tabs.length, sheet ? count : 0)
    assert.ok(sheet ? tabs[0] === title && !text : text.includes(title))
    assert.equal(engine, ext.startsWith('doc') ? 'JavaScript' : ext.toUpperCase())
  }
  assert.equal(last.name, '小路.PPT')
  // 从示例切回本地文件应清除 demo，同时保留启动时的其他配置。
  assert.equal(last.search, search)
  assert.match(last.text, /沿河慢行指南/)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.click('#toolsToggle')
  await page.click('#find')
  await page.fill('#query', '清晨')
  await page.click('#toolsToggle')
  await page.click('#legacy summary')
  await page.keyboard.press('Escape')
  assert.equal(await page.inputValue('#query'), '清晨')
  assert.equal(await page.locator('#query').isVisible(), true)
  await page.click('#legacy summary')
  await page.click('#xlsDemo')
  await page.locator('#grid canvas').waitFor()
  await page
    .locator('#file')
    .setInputFiles({ name: '损坏.doc', mimeType: 'application/msword', buffer: Buffer.alloc(10) })
  await page.click('#dismiss')
  assert.ok(await page.locator('#error').isHidden())
  assert.equal(await page.textContent('#sheetTabs button:first-child'), '客流记录')
  await page.click('#toolsToggle')
  await page.click('#pptxDemo')
  await page
    .locator('#filename')
    .filter({ hasText: '滨河步道观察报告.pptx' })
    .waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 320)
  assert.deepEqual(requests, [])
}
