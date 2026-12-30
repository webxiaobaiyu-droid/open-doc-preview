import assert from 'node:assert/strict'
import { monoPng, rgbaPng } from '../helpers/png.mjs'

function monitor(page) {
  const origin = new URL(page.url()).origin
  const unexpected = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (
      request.method() !== 'GET' ||
      url.origin !== origin ||
      /layout\.wasm|worker\.js|marked\.js|local-only/.test(url.href)
    ) {
      unexpected.push(request.method() + ' ' + url.href)
    }
  })
  return unexpected
}

export async function checkText(page) {
  const traffic = monitor(page)
  await page.setViewportSize({ width: 360, height: 690 })
  await page.goto(new URL('?demo=txt', page.url()).href)
  const article = page.locator('#plainText')
  await article.waitFor()
  assert.match(await article.textContent(), /清晨巡查手记/)
  assert.ok((await page.isHidden('aside')) && (await page.isHidden('#pagination')))
  const source =
    '# local-only\r\n  *正文*\t<img src="https://example.invalid/photo.jpg">\r\n' +
    '沿河走走\r\n'.repeat(500) +
    '终点'
  const input = {
    name: 'local-only.TXT',
    mimeType: 'text/html',
    buffer: Buffer.from('\ufeff' + source, 'utf16le').swap16(),
  }
  await page.setInputFiles('#file', input)
  await article.filter({ hasText: '终点' }).waitFor()
  assert.equal(await article.textContent(), source.replaceAll('\r\n', '\n'))
  assert.equal(
    await page.locator('#plainText img, #plainText h1, #markdown, #markdownOutline').count(),
    0,
  )
  assert.equal(await article.evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap')
  await page.click('#toolsToggle')
  await page.click('#theme')
  assert.notEqual(
    await article.evaluate(el => getComputedStyle(el).backgroundColor),
    'rgb(255, 255, 255)',
  )
  await page.click('#zoomIn')
  await page.click('#find')
  await page.fill('#query', '沿河')
  assert.equal(await page.textContent('#matchCount'), '1 / 500')
  await page.press('#query', 'Shift+Enter')
  assert.equal(await page.textContent('#matchCount'), '500 / 500')
  await page.press('#query', 'Escape')
  const top = () => page.locator('#workspace').evaluate(el => el.scrollTop)
  assert.ok((await top()) > 5000)
  const saved = await top()
  const results = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const attempt = (data, limits) =>
      openDocument(new File([data], '错误.txt'), 'text', undefined, { limits })
    const failures = []
    for (const [bytes, limits] of [
      ['😀', { maxCharacters: 1 }],
      ['x'.repeat(150001)],
      ['x'.repeat(2 * 1024 * 1024 + 1)],
      [new Uint8Array([255, 254, 0])],
      ['%PDF-1.6'],
      [new Uint8Array([0, 1, 2])],
      ['abc', { allowedFormats: ['md'] }],
    ]) {
      failures.push((await attempt(bytes, limits)).error.code)
    }
    return failures
  })
  assert.deepEqual(results, [
    'INVALID_DOCUMENT',
    'INVALID_DOCUMENT',
    'FILE_TOO_LARGE',
    'INVALID_DOCUMENT',
    'INVALID_DOCUMENT',
    'INVALID_DOCUMENT',
    'UNSUPPORTED_FORMAT',
  ])
  assert.ok(Math.abs((await top()) - saved) < 3)
  assert.equal(await page.textContent('#filename'), 'local-only.TXT')
  await page.setInputFiles('#file', {
    name: '国标.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('d6d0cec4', 'hex'),
  })
  await article.filter({ hasText: '中文' }).waitFor()
  assert.match(await page.textContent('#help'), /GB18030/)
  assert.ok(await page.isHidden('#error'))
  const length = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    await openDocument(new File(['a'.repeat(150000)], '边界.txt'))
    return document.querySelector('#plainText').textContent.length
  })
  assert.equal(length, 150000)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  // 同一组标签覆盖长文、表格和图片。扩展名伪装和失败切换不能更改当前标签或清空原位图。
  await page.setInputFiles('#file', [
    'dist/web/walk.txt',
    'dist/web/traffic.csv',
    'dist/web/route.png',
  ])
  const choose = async name => {
    const tab = page.locator('#fileTabs [role=tab]').filter({ hasText: name })
    await page.click('#toolsToggle')
    await tab.click()
    await page
      .locator('#fileTabs [aria-selected=true]')
      .filter({ hasText: name })
      .waitFor({ state: 'attached' })
  }
  await article.filter({ hasText: '老桥入口' }).waitFor()
  await page.click('#toolsToggle')
  await page.click('#zoomIn')
  const scale = await page.textContent('#zoom')
  await page.click('#closeTools')
  await choose('traffic.csv')
  await page.locator('#grid canvas').press('Shift+ArrowRight')
  await choose('route.png')
  assert.ok(await page.isHidden('#find'))
  const picture = await page.locator('#paper').evaluate(el => el.toDataURL())
  await page.setInputFiles('#file', {
    name: '伪装.csv',
    mimeType: 'text/csv',
    buffer: rgbaPng([8, 16, 32], 10, 10),
  })
  await page.locator('#error').waitFor()
  assert.equal(await page.textContent('#fileTabs [aria-selected=true]'), 'route.png')
  assert.equal(await page.locator('#paper').evaluate(el => el.toDataURL()), picture)
  await choose('traffic.csv')
  assert.equal(await page.locator('#grid canvas').getAttribute('aria-label'), 'CSV A1:B1')
  await choose('walk.txt')
  assert.equal(await page.textContent('#zoom'), scale)
  assert.equal(await page.locator('#grid canvas, #documentPages, #markdownOutline').count(), 0)
  assert.deepEqual(traffic, [])
}

export async function checkCsv(page) {
  const traffic = monitor(page)
  await page.goto(new URL('?demo=csv', page.url()).href)
  const canvas = page.locator('#grid canvas')
  await canvas.waitFor()
  assert.match(await canvas.getAttribute('aria-label'), /CSV A1 点位编号/)
  await page.click('#find')
  await page.fill('#query', '客流持续')
  assert.equal(await page.textContent('#matchAddress'), 'CSV!F4')
  await page.press('#query', 'Escape')
  const result = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    const large = '001,2,3\n'.repeat(49999) + '末行,=1+2,"跨\n行"'
    const opened = await openDocument(new File([large], 'large.csv'))
    const errors = []
    for (const data of [large + ',', '"坏数据', 'ab"cd,1', 'x'.repeat(32768)]) {
      const result = await openDocument(new File([data], 'bad.csv'))
      errors.push(result.error.code)
    }
    const canceled = await openDocument(new File([large], 'cancel.csv'), 'text', stage => {
      if (stage === 'read') {
        setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), 0)
      }
    })
    return [
      opened.format,
      opened.sheets,
      errors,
      canceled == null,
      document.getElementById('filename').textContent,
    ]
  })
  assert.deepEqual(result, ['csv', ['CSV'], Array(4).fill('INVALID_DOCUMENT'), true, 'large.csv'])
  // 滚到最后一行，用真实指针命中并扩选，确认画布和 DOM 只随视口分配。
  const extent = await canvas.evaluate(async el => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: 2000000, cancelable: true }))
    await new Promise(requestAnimationFrame)
    return [el.clientHeight, el.height / devicePixelRatio, el.parentElement.childElementCount]
  })
  assert.deepEqual(extent, [extent[0], extent[0], 2])
  await canvas.click({ position: { x: 90, y: extent[0] - 62 } })
  assert.match(await canvas.getAttribute('aria-label'), /CSV A50000 末行/)
  await canvas.press('Shift+ArrowRight')
  await canvas.press('Shift+ArrowRight')
  const copied = await canvas.evaluate(el => {
    const data = new DataTransfer()
    const event = new ClipboardEvent('copy', {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(event)
    return event.defaultPrevented ? event.clipboardData.getData('text/plain') : null
  })
  assert.equal(copied, '末行\t\'=1+2\t"跨\n行"')
  await page.click('#find')
  await page.fill('#query', '001')
  assert.equal(await page.textContent('#matchCount'), '1 / 49999')
  await page.fill('#query', '末行')
  assert.equal(await page.textContent('#matchAddress'), 'CSV!A50000')
  await page.press('#query', 'Escape')
  await page.click('#zoomIn')
  await page.setInputFiles('#file', {
    name: 'lines.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('"首行' + '\n'.repeat(30000) + '尾行"'),
  })
  await page.locator('.cellValue').filter({ hasText: '尾行' }).waitFor()
  assert.equal((await page.textContent('.cellValue')).length, 30004)
  await page.setInputFiles('#file', 'dist/web/walk.txt')
  await page.locator('#plainText').waitFor()
  assert.equal(await canvas.count(), 0)
  assert.ok(await page.isHidden('#sheetTools'))
  assert.deepEqual(traffic, [])
}

// 同一底色的自制样本。VP8 由 8 × 5 的实色画布导出，去除色彩配置块以便复测不带 VP8X 的文件。
function pictures() {
  const palette = '47494638396101000100800000123456ffffff'
  const frame = '2c0000000001000100000202440100'
  const bmp = Buffer.alloc(58)
  bmp.write('BM')
  for (const [offset, value] of [
    [2, 58],
    [10, 54],
    [14, 40],
    [18, 1],
    [22, 1],
    [26, 1],
    [28, 24],
    [54, 0x123456],
  ]) {
    bmp.writeUInt32LE(value, offset)
  }
  return {
    png: [...rgbaPng([18, 52, 86], 8, 5)],
    webp: [
      ...Buffer.from(
        '524946463e0000005745425056503820320000003002009d012a0800050000800825880274ba01f801f80004680000fefee75cbff706fb22e7feb45ffd4e0c1cf9f9d9000000',
        'hex',
      ),
    ],
    WEBP: [
      ...Buffer.from(
        '524946461e000000574542505650384c110000002f0700010007509a4ad4aaff8188e87f0000',
        'hex',
      ),
    ],
    gif: [...Buffer.from(palette + frame + frame + '3b', 'hex')],
    bmp: [...bmp],
  }
}

export async function checkImages(page) {
  const traffic = monitor(page)
  await page.goto(new URL('?demo=image', page.url()).href)
  await page.locator('#paper').waitFor()
  assert.equal(await page.textContent('#engine'), 'PNG')
  assert.ok(await page.isHidden('#find'))
  await page.click('#zoomIn')
  const result = await page.evaluate(async inputs => {
    const { openDocument } = await import('/app.js')
    const canvas = document.createElement('canvas')
    canvas.width = 8
    canvas.height = 5
    const context = canvas.getContext('2d')
    context.fillStyle = '#123456'
    context.fillRect(0, 0, 8, 5)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'))
    inputs.JPEG = [...new Uint8Array(await blob.arrayBuffer())]
    const statuses = []
    const errors = []
    let decoded = 0
    const bitmaps = []
    const decode = window.createImageBitmap
    let cancel = false
    window.createImageBitmap = async (...args) => {
      decoded++
      if (cancel) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      }
      const bitmap = await decode(...args)
      bitmaps.push(bitmap)
      return bitmap
    }
    const open = (bytes, ext, limits) =>
      openDocument(new File([Uint8Array.from(bytes)], 'test.' + ext), 'text', undefined, { limits })
    try {
      for (const [ext, bytes] of Object.entries(inputs)) {
        const size = ['bmp', 'gif'].includes(ext) ? 1 : 40
        const doc = await open(bytes, ext, { maxImagePixels: size })
        if (doc.error) {
          throw Error(ext + JSON.stringify(doc))
        }
        const paper = document.querySelector('#paper')
        const pixel = [...paper.getContext('2d').getImageData(0, 0, 1, 1).data]
        statuses.push([doc.format, doc.engine, doc.pages, pixel, doc.warnings.length])
        if (size > 1) {
          errors.push((await open(bytes, ext, { maxImagePixels: size - 1 })).error.code)
        }
        errors.push((await open(bytes, ext === 'png' ? 'jpg' : 'png')).error.code)
      }
      const count = decoded
      const old = document.querySelector('#paper').toDataURL()
      const truncated = inputs.png.slice()
      truncated.fill(0, 41, -12)
      const failure = await open(truncated, 'png')
      const denied = await open(inputs.JPEG, 'jpeg', { allowedFormats: ['png'] })
      cancel = true
      const canceled = await open(inputs.png, 'png')
      cancel = false
      const kept =
        old === document.querySelector('#paper').toDataURL() &&
        document.querySelector('#filename').textContent === 'test.JPEG'
      await openDocument(null, 'txt')
      return {
        statuses,
        errors,
        count,
        kept,
        closed: bitmaps.every(b => b.width === 0),
        canceled: canceled == null,
        failure: failure.error?.code,
        denied: denied.error?.code,
      }
    } finally {
      window.createImageBitmap = decode
    }
  }, pictures())
  for (const [index, format] of ['png', 'webp', 'webp', 'gif', 'bmp', 'jpg'].entries()) {
    const [ext, engine, pages, color, warnings] = result.statuses[index]
    assert.deepEqual([ext, engine, pages, warnings], [format, 'js', 1, Number(format === 'gif')])
    assert.ok(
      color.every((v, i) => Math.abs([18, 52, 86, 255][i] - v) <= 5),
      format + ' ' + color,
    )
  }
  assert.deepEqual(result.errors, Array(10).fill('INVALID_DOCUMENT'))
  assert.equal(result.count, 6)
  assert.equal(result.failure, 'INVALID_DOCUMENT')
  assert.equal(result.denied, 'UNSUPPORTED_FORMAT')
  assert.ok(result.kept && result.closed && result.canceled, JSON.stringify(result))
  assert.ok(await page.isVisible('#find'))
  assert.deepEqual(traffic, [])
}

export async function checkAttachmentSdk(page) {
  const result = await page.evaluate(async () => {
    const { createViewer } = await import('/sdk/index.js')
    const reader = createViewer('main', {
      toolbar: false,
      limits: { allowedFormats: ['txt', 'csv', 'png'] },
    })
    const events = []
    reader.on('loaded', doc => events.push(doc.format))
    const code = promise =>
      promise.then(
        () => null,
        e => e.code,
      )
    const data = new TextEncoder().encode('无关' + '本地内容\n'.repeat(120) + '目标词\n尾部')
    const bytes = new DataView(data.buffer, 6, data.byteLength - 12)
    const txt = () => reader.open(bytes, { fileName: '手记.txt', documentId: 'v1' })
    try {
      const opened = await txt()
      const view = reader.element.contentDocument
      const accept = view.querySelector('#file').accept
      const text = view.querySelector('#plainText').textContent
      await reader.zoom(135)
      const found = await reader.search('目标词')
      const saved = await reader.getPosition()
      const csv = new File(['a,b\n001,末行'], 'data.csv')
      await reader.open(csv, { documentId: 'v1' })
      const hit = await reader.search('末行')
      await reader.goToCell('CSV', 'A2')
      const selection = await reader.getPosition()
      const rejected = [
        await code(reader.restorePosition(saved)),
        await code(reader.open('/stream.csv', { limits: { fileLimitsMiB: { csv: 3 / 1048576 } } })),
        await code(reader.open('/web/guide.md', { limits: { allowedFormats: ['md'] } })),
        await code(
          reader.open(new Blob(['a,b']), { fileName: 'data.csv', limits: { maxCells: 1 } }),
        ),
        await code(reader.open('/web/route.png', { limits: { maxImagePixels: 1 } })),
      ]
      const after = await reader.getPosition()
      const image = await reader.open('/web/route.png', { documentId: 'v2' })
      await reader.zoom(150)
      const position = await reader.getPosition()
      rejected.push(await code(reader.search('步道')))
      await reader.open(csv, { documentId: 'v1' })
      await reader.restorePosition(selection)
      const restored = await reader.getPosition()
      await txt()
      await reader.restorePosition(saved)
      const resumed = await reader.getPosition()
      await reader.open('/web/route.png', { documentId: 'v2' })
      await reader.restorePosition(position)
      const back = await reader.getPosition()
      await reader.setOptions({ limits: { allowedFormats: ['jpg'] } })
      const filters = [
        view.querySelector('#file').accept,
        view.querySelector('.demos').hidden,
        view.querySelector('#find').hidden,
      ]
      return {
        opened,
        events,
        accept,
        text,
        found,
        saved,
        hit,
        selection,
        rejected,
        after,
        image,
        position,
        restored,
        resumed,
        back,
        filters,
      }
    } finally {
      reader.destroy()
    }
  })
  assert.deepEqual(result.opened, { format: 'txt', engine: 'js', warnings: [] })
  assert.deepEqual(result.events, ['txt', 'csv', 'png', 'csv', 'txt', 'png'])
  assert.equal(result.accept, '.txt,.csv,.png')
  assert.equal(result.text, '本地内容\n'.repeat(120) + '目标词\n')
  assert.deepEqual(result.found, { current: 1, total: 1 })
  assert.ok(result.saved.progress > 0.9 && result.saved.kind === 'txt' && result.saved.zoom === 135)
  assert.deepEqual(result.hit, { current: 1, total: 1, sheet: 'CSV', address: 'B2' })
  assert.equal(result.selection.address, 'A2')
  assert.deepEqual(result.rejected, [
    'POSITION_MISMATCH',
    'FILE_TOO_LARGE',
    'UNSUPPORTED_FORMAT',
    'INVALID_DOCUMENT',
    'INVALID_DOCUMENT',
    'INVALID_ARGUMENT',
  ])
  assert.deepEqual(result.after, result.selection)
  assert.deepEqual(result.restored, result.selection)
  assert.deepEqual(result.resumed, result.saved)
  assert.deepEqual(result.image, { format: 'png', engine: 'js', pages: 1, warnings: [] })
  assert.equal(result.position.zoom, 150)
  assert.deepEqual(result.back, result.position)
  assert.deepEqual(result.filters, ['.jpg,.jpeg', true, true])
  console.log('[通过] SDK 附件查找、续读、格式隔离、分块下载和失败保留选区')
}

export async function checkAttachmentLimits(page) {
  await page.setViewportSize({ width: 360, height: 720 })
  const stats = await page.evaluate(
    async ([exact, over]) => {
      const { openDocument } = await import('/app.js')
      const doc = (bytes, name) => new File([Uint8Array.from(bytes)], name)
      const source = doc(exact, '最大.png')
      const decode = window.createImageBitmap
      let calls = 0
      let bitmap
      window.createImageBitmap = async (...args) => {
        calls++
        bitmap = await decode(...args)
        return bitmap
      }
      const stats = {}
      try {
        stats.format = (await openDocument(source)).format
        const area = document.querySelector('#workspace')
        stats.fits =
          area.scrollWidth === area.clientWidth &&
          document.querySelector('#paper').clientWidth > 200
        document.querySelector('#zoom').click()
        const canvas = document.querySelector('#paper')
        stats.pixels = bitmap.width * bitmap.height
        stats.canvas = [canvas.width, canvas.height]
        stats.pixel = Array.from(canvas.getContext('2d').getImageData(100, 100, 1, 1).data)
        stats.large = (await openDocument(doc(over, '超限.png'))).error.code
        stats.reduced = (
          await openDocument(source, 'text', undefined, { limits: { maxImagePixels: 31999999 } })
        ).error.code
        stats.calls = calls
        stats.kept =
          bitmap.width === 8000 && document.querySelector('#filename').textContent === source.name
        // UTF-16LE 含 BOM。每条记录 32768 码元，末尾省去一个换行。转义后字段合计小于 800 万。
        const row = '"' + '""'.repeat(16382) + 'x"\n'
        const content = '\ufeff' + row.repeat(256).slice(0, -1)
        const bytes = new Uint16Array(content.length)
        for (let i = 0; i < content.length; i++) {
          bytes[i] = content.charCodeAt(i)
        }
        const csv = new File([bytes], '边界.csv')
        stats.bytes = csv.size
        stats.csv = (await openDocument(csv)).format
        stats.closed = !bitmap.width
        const tooLarge = new File([csv, 'x'], '超限.csv')
        stats.extra = (await openDocument(tooLarge)).error.code
        stats.name = document.querySelector('#filename').textContent
        stats.recovered = (await openDocument(null, 'text')).format
        return stats
      } finally {
        window.createImageBitmap = decode
      }
    },
    [[...monoPng(8000, 4000)], [...monoPng(8001, 4000)]],
  )
  assert.deepEqual(stats, {
    format: 'png',
    pixels: 32000000,
    fits: true,
    canvas: [5657, 2828],
    pixel: [0, 0, 0, 255],
    large: 'INVALID_DOCUMENT',
    reduced: 'INVALID_DOCUMENT',
    calls: 1,
    kept: true,
    bytes: 16777216,
    csv: 'csv',
    closed: true,
    extra: 'FILE_TOO_LARGE',
    name: '边界.csv',
    recovered: 'docx',
  })
}
