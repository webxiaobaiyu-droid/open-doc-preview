import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { largeSample, limit } from '../helpers/large-samples.mjs'

// 观察实际的文件读取和浏览器资源，不替换读取结果或解码结果。
function observe() {
  const input = document.createElement('input')
  input.id = 'samples'
  input.type = 'file'
  input.multiple = input.hidden = true
  document.body.append(input)
  const state = { reads: [], bitmaps: [], workers: new Set(), buffers: [] }
  window.large = state
  const read = FileReader.prototype.readAsArrayBuffer
  FileReader.prototype.readAsArrayBuffer = function (file) {
    state.reads.push(file.size)
    this.addEventListener('load', () => {
      state.buffers.push(new WeakRef(this.result))
      if (file.name === '104857600.pdf') {
        state.pdfInput = this.result
      }
    })
    read.call(this, file)
    // 自研 PDF 在主线程解析，可在读取阶段响应取消；Office 的后台任务在后续解码或 Worker 启动时取消。
    if (file.name.endsWith('.pdf')) {
      cancel()
    }
  }
  function cancel() {
    if (state.cancel) {
      state.cancel = false
      queueMicrotask(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    }
  }
  const decode = window.createImageBitmap
  window.createImageBitmap = async (...args) => {
    const pending = decode(...args)
    if (args[0].size > 16 * 1024 * 1024) {
      cancel()
    }
    const bitmap = await pending
    state.bitmaps.push(bitmap)
    return bitmap
  }
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args)
      state.workers.add(this)
      cancel()
    }
    terminate() {
      state.workers.delete(this)
      super.terminate()
    }
  }
}

async function direct(format) {
  const parse = { ppt: 'parsePpt', pptx: 'parsePptx', pdf: 'parsePdf' }[format]
  const module = await import('/' + format + '.js')
  const results = []
  for (const file of document.querySelector('#samples').files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    try {
      const doc = await module[parse](
        bytes,
        format === 'pdf' ? new AbortController().signal : undefined,
      )
      try {
        const large = doc.images?.filter(image => image.bytes.length > 16 * 1024 * 1024) ?? []
        results.push([
          bytes.byteLength,
          doc.pages.length,
          large.length,
          large.every(image => image.bytes.buffer === bytes.buffer),
        ])
      } finally {
        doc.destroy?.()
      }
    } catch (error) {
      if (error.code !== 'FILE_TOO_LARGE') {
        throw error
      }
      results.push([bytes.byteLength, error.code])
    }
  }
  return results
}

async function pixel(page, x, y, rgb) {
  await page.waitForFunction(
    ({ x, y, rgb }) => {
      const c = document.querySelector('#paper')
      if (!c.width) {
        return false
      }
      const data = c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data
      return rgb.every((v, i) => Math.abs(v - data[i]) <= 1) && data[3] === 255
    },
    { x, y, rgb },
  )
}

async function checkFormat(page, folder, format, cdp) {
  const sample = await largeSample(page, format)
  const paths = []
  for (const delta of [-1, 0, 1]) {
    const path = join(folder, String(limit + delta) + '.' + format)
    await writeFile(path, sample(delta))
    paths.push(path)
  }
  await page.setInputFiles('#samples', paths)
  const count = { ppt: 1, pptx: 3, pdf: 0 }[format]
  assert.deepEqual(await page.evaluate(direct, format), [
    [limit - 1, 3, count, true],
    [limit, 3, count, true],
    [limit + 1, 'FILE_TOO_LARGE'],
  ])
  const opened = async size => {
    const name = page.locator('#filename', { hasText: String(size) + '.' + format })
    const error = page.locator('#error:visible')
    await name.or(error).waitFor({ timeout: 30000 })
    assert.equal(await error.count(), 0, await page.textContent('#error'))
    assert.equal(await page.textContent('#total'), '3')
    assert.doesNotMatch(await page.textContent('#help'), /损坏|超过|未显示/)
    await pixel(page, 0.5, format === 'pptx' ? 0.76 : 0.5, [45, 87, 183])
  }
  await page.setInputFiles('#file', paths[0])
  await opened(limit - 1)
  const start = performance.now()
  await page.evaluate(() => {
    const transfer = new DataTransfer()
    transfer.items.add(document.querySelector('#samples').files[1])
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
  })
  await opened(limit)
  const ms = Math.round(performance.now() - start)
  if (format === 'pdf') {
    const retained = await page.evaluate(() => {
      const length = window.large.pdfInput.byteLength
      delete window.large.pdfInput
      return length
    })
    assert.equal(retained, limit, '自研解析不应分离调用方的 PDF 缓冲区')
  }
  // 同时取峰值时段的白色柱体和较低柱体上方的底色，确认实际图表已画出。
  const y = format === 'pptx' ? 0.76 : 0.5
  const span = format === 'pdf' ? 520 / 600 : 780 / 960
  await pixel(page, 0.5 + span * 0.25, y, [255, 255, 255])
  await pixel(page, 0.5 - span * 0.45, y, [45, 87, 183])
  await page.click('#next')
  if (format === 'ppt') {
    await pixel(page, 0.1, 0.2, [45, 87, 183])
    // 复用首页 PNG 后还须等第二页内联 JPEG 画完，才可比较失败前后的整页。
    await pixel(page, 0.77, 0.12, [0, 0, 0])
    assert.match(await page.textContent('#pageText'), /沿河记录/)
  } else {
    await pixel(page, 0.5, format === 'pptx' ? 0.65 : 0.5, [8, 127, 121])
    await page.click('#next')
    await pixel(page, format === 'pdf' ? 0.5 : 0.35, 0.55, [216, 124, 54])
    assert.match(
      await page.textContent('#pageText'),
      format === 'pdf' ? /River walk 3/ : /双向合计人次/,
    )
  }
  const snapshot = () =>
    page.evaluate(() => [
      document.querySelector('#filename').textContent,
      document.querySelector('#page').value,
      document.querySelector('#pageText').textContent,
      document.querySelector('#paper').toDataURL(),
    ])
  const previous = await snapshot()
  await page.setInputFiles('#file', paths[2])
  await page.locator('#error').waitFor()
  assert.match(
    await page.textContent('#error'),
    new RegExp(format.toUpperCase() + ' 文件最大支持 100 MB'),
  )
  assert.deepEqual(await page.evaluate(() => window.large.reads), [limit - 1, limit])
  assert.deepEqual(await snapshot(), previous, '旧文档的文件名、页码、文字或画布有变动')
  // 在 PDF 读取或真实的大位图正在解码时取消候选文档。
  const result = await page.evaluate(async format => {
    const { openDocument } = await import('/app.js')
    const sample = document.querySelector('#samples').files[1]
    window.large.cancel = true
    const pending = await openDocument(new File([sample], '取消.' + format))
    const damaged = await openDocument(new File([sample.slice(0, 32)], '损坏.' + format))
    return [window.large.cancel, pending?.format, pending?.error, damaged?.error?.code]
  }, format)
  assert.deepEqual(result, [false, undefined, undefined, 'INVALID_DOCUMENT'])
  assert.deepEqual(await snapshot(), previous, '旧文档的文件名、页码、文字或画布有变动')
  await page.click('#textDemo')
  await page.locator('#filename', { hasText: '城市漫步手记.docx' }).waitFor()
  assert.equal(await page.isVisible('#error'), false)
  await page.waitForFunction(
    () => !window.large.workers.size && window.large.bitmaps.every(b => !b.width),
  )
  await cdp.send('HeapProfiler.collectGarbage')
  const released = await page.evaluate(() => {
    const { reads, buffers, bitmaps } = window.large
    const result = [
      reads.slice(0, 4),
      buffers.filter(ref => ref.deref()?.byteLength >= 104857599).length,
      bitmaps.length,
    ]
    reads.length = buffers.length = bitmaps.length = 0
    return result
  })
  assert.deepEqual(released.slice(0, 2), [[limit - 1, limit, limit, 32], 0])
  if (format !== 'pdf') {
    assert.ok(released[2] >= 3)
  }
  console.log(
    format,
    'JS',
    '100 MiB 拖入至首页像素',
    ms,
    'ms，超限未读，切换后大缓冲、位图、Worker 归零',
  )
}

export async function checkLargeFiles(page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    await page.evaluate(observe)
    for (const format of ['ppt', 'pptx', 'pdf']) {
      const folder = await mkdtemp(join(tmpdir(), 'odp-limit-'))
      try {
        await checkFormat(page, folder, format, cdp)
      } finally {
        await page.setInputFiles('#samples', [])
        await rm(folder, { recursive: true, force: true })
      }
    }
  } finally {
    await cdp.detach()
  }
}
