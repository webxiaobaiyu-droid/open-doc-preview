import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deflateSync } from 'node:zlib'
import { openPdfParser, parsePdfDocument } from '../../dist/web/pdf-engine.js'
import { PreviewError } from '../../dist/web/errors.js'
import {
  PDF_DECODE_LIMIT,
  PdfDecodeLimitError,
  createPdfDecodeBudget,
  decodePdfStream,
} from '../../dist/web/pdf-filters.js'
import { PdfName, PdfStream } from '../../dist/web/pdf-syntax.js'

function buildPdf(pages, { images = [] } = {}) {
  const chunks = []
  let length = 0
  function write(value) {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'latin1') : Buffer.from(value)
    chunks.push(buffer)
    length += buffer.length
  }
  const imageIds = images.map((_, index) => 4 + index)
  const pageStart = 4 + images.length
  const pageIds = pages.map((_, index) => pageStart + index * 2)
  const total = 3 + images.length + pages.length * 2
  const refs = imageIds.map((id, index) => '/Im' + index + ' ' + id + ' 0 R').join(' ')
  const resources =
    '<< /Font << /F1 3 0 R >>' + (images.length ? ' /XObject << ' + refs + ' >>' : '') + ' >>'
  const offsets = []
  write('%PDF-1.4\n')
  for (let id = 1; id <= total; id++) {
    offsets.push(length)
    write(id + ' 0 obj\n')
    if (id === 1) {
      write('<< /Type /Catalog /Pages 2 0 R >>')
    } else if (id === 2) {
      write(
        '<< /Type /Pages /Count ' +
          pages.length +
          ' /Kids [' +
          pageIds.map(pageId => pageId + ' 0 R').join(' ') +
          '] /MediaBox [0 0 300 200] /Resources ' +
          resources +
          ' >>',
      )
    } else if (id === 3) {
      write('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    } else if (id < pageStart) {
      const image = images[id - 4]
      write(
        '<< /Type /XObject /Subtype /Image /Width ' +
          image.width +
          ' /Height ' +
          image.height +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' +
          image.data.length +
          ' >>\nstream\n',
      )
      write(image.data)
      write('\nendstream')
    } else {
      const pageIndex = Math.floor((id - pageStart) / 2)
      if (id === pageIds[pageIndex]) {
        write('<< /Type /Page /Parent 2 0 R /Contents ' + (pageIds[pageIndex] + 1) + ' 0 R >>')
      } else {
        const page = pages[pageIndex]
        write(
          '<< /Length ' + Buffer.byteLength(page, 'latin1') + ' >>\nstream\n' + page + 'endstream',
        )
      }
    }
    write('\nendobj\n')
  }
  const xref = length
  write('xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n')
  for (const offset of offsets) {
    write(String(offset).padStart(10, '0') + ' 00000 n \n')
  }
  write('trailer\n<< /Root 1 0 R /Size ' + (total + 1) + ' >>\nstartxref\n' + xref + '\n%%EOF\n')
  return new Uint8Array(Buffer.concat(chunks))
}
const limits = { maxPages: 10, maxCharacters: 1000, maxImagePixels: 100 }
const textPage = text => 'BT /F1 10 Tf 10 100 Td (' + text + ') Tj ET\n'
const imagePage = (text, name = 'Im0') =>
  textPage(text) + 'q 20 0 0 20 10 10 cm /' + name + ' Do Q\n'

test('PDF 渐进解析按页推进，记录可延迟解码的图片并在跨页复用时去重', () => {
  const red = Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0])
  const blue = Uint8Array.from([0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255])
  const bytes = buildPdf([imagePage('one'), imagePage('two'), imagePage('three', 'Im1')], {
    images: [
      { width: 2, height: 2, data: red },
      { width: 2, height: 2, data: blue },
    ],
  })
  const parser = openPdfParser(bytes, limits)
  assert.equal(parser.pageCount, 3)
  assert.equal(parser.parsedCount, 0)
  assert.equal(parser.images.length, 0)
  const first = parser.parseNextPage()
  assert.ok(first)
  assert.equal(parser.parsedCount, 1)
  assert.ok(Math.abs(first.width - 400) < 1e-9)
  assert.ok(Math.abs(first.height - 800 / 3) < 1e-9)
  assert.equal(first.rows.map(row => row.items.map(item => item.text).join('')).join(''), 'one')
  assert.deepEqual(first.images, [0])
  assert.equal(parser.images.length, 1)
  const source = parser.images[0]
  assert.equal(source.width, 2)
  assert.equal(source.height, 2)
  assert.equal('rgba' in source, false)
  assert.equal('bytes' in source, false)

  const second = parser.parseNextPage()
  assert.deepEqual(second.images, [0])
  assert.equal(parser.images.length, 1)
  const third = parser.parseNextPage()
  assert.deepEqual(third.images, [1])
  assert.equal(parser.images.length, 2)
  assert.equal(parser.parseNextPage(), undefined)

  const finished = parser.finish()
  assert.equal(finished.pages, parser.pages)
  assert.equal(finished.pages.length, 3)
  const decoded = parser.images[0].decode()
  assert.equal(decoded.kind, 'rgba')
  assert.equal(decoded.width, 2)
  assert.deepEqual([...decoded.rgba.slice(0, 4)], [255, 0, 0, 255])
  assert.equal('rgba' in parser.images[1], false)

  const stepped = openPdfParser(bytes, limits)
  stepped.parseNextPage()
  const rest = stepped.finish()
  assert.equal(rest.pages.length, 3)
  assert.deepEqual(
    rest.pages.map(page => page.images),
    [[0], [0], [1]],
  )
  assert.equal(rest.images.length, 2)

  const sync = parsePdfDocument(bytes, limits)
  assert.deepEqual(
    sync.pages.map(page => page.images),
    [[0], [0], [1]],
  )
  assert.equal(sync.images.length, 2)
  assert.equal('rgba' in sync.images[0], false)
  assert.deepEqual([...sync.images[1].decode().rgba.slice(0, 4)], [0, 0, 255, 255])
})

test('PDF 渐进解析保留全局文字预算，并按页响应取消', () => {
  const bytes = buildPdf([textPage('one'), textPage('a'.repeat(20)), textPage('b'.repeat(20))])
  const budget = { ...limits, maxCharacters: 25 }
  let expected
  try {
    parsePdfDocument(bytes, budget)
  } catch (error) {
    expected = error
  }
  assert.ok(expected instanceof PreviewError)
  assert.match(expected.message, /PDF 文字量超出限制/)

  const parser = openPdfParser(bytes, budget)
  assert.ok(parser.parseNextPage())
  assert.ok(parser.parseNextPage())
  assert.throws(
    () => parser.parseNextPage(),
    error => error instanceof PreviewError && error.message === expected.message,
  )

  const controller = new AbortController()
  const active = openPdfParser(bytes, limits)
  active.parseNextPage()
  controller.abort(new DOMException('打开任务已取消', 'AbortError'))
  assert.throws(
    () => active.parseNextPage(controller.signal),
    error => error.name === 'AbortError',
  )
  assert.throws(
    () => openPdfParser(bytes, limits, controller.signal),
    error => error.name === 'AbortError',
  )
})

test('PDF 单图像素超出上限时跳过图片，等于上限时只在 decode 时展开', () => {
  const data = new Uint8Array(4 * 4 * 3).fill(255)
  const bytes = buildPdf([imagePage('image')], {
    images: [{ width: 4, height: 4, data }],
  })
  const skipped = parsePdfDocument(bytes, { ...limits, maxImagePixels: 15 })
  assert.deepEqual(skipped.pages[0].images, [])
  assert.equal(skipped.images.length, 0)
  assert.equal(
    skipped.pages[0].ops.some(op => op.type === 'image'),
    false,
  )

  const allowed = parsePdfDocument(bytes, { ...limits, maxImagePixels: 16 })
  assert.deepEqual(allowed.pages[0].images, [0])
  assert.equal(allowed.images.length, 1)
  assert.equal('rgba' in allowed.images[0], false)
  const decoded = allowed.images[0].decode()
  assert.equal(decoded.kind, 'rgba')
  assert.equal(decoded.rgba.length, 4 * 4 * 4)
})

test('PDF Flate 流按预算立即中止，不先分配完整输出', () => {
  const resolver = { resolve: value => value ?? null }
  const filtered = (name, raw) => new PdfStream(new Map([['Filter', new PdfName(name)]]), raw)
  const payload = new TextEncoder().encode('hello '.repeat(2000))
  const normal = createPdfDecodeBudget()
  const decoded = decodePdfStream(
    resolver,
    filtered('FlateDecode', new Uint8Array(deflateSync(payload))),
    normal,
  )
  assert.deepEqual(Buffer.from(decoded), Buffer.from(payload))
  assert.equal(normal.remaining, PDF_DECODE_LIMIT - payload.length)

  const bomb = new Uint8Array(deflateSync(new Uint8Array(1024 * 1024)))
  const squeezed = { remaining: 64 * 1024 }
  assert.throws(
    () => decodePdfStream(resolver, filtered('FlateDecode', bomb), squeezed),
    error => error instanceof PdfDecodeLimitError && error.message === 'PDF 流解压结果过大',
  )
  assert.equal(squeezed.remaining, 0)
  assert.throws(
    () => decodePdfStream(resolver, filtered('FlateDecode', bomb), squeezed),
    PdfDecodeLimitError,
  )
})

test('PDF 非 Flate 过滤器同样在输出过程中受限', () => {
  const resolver = { resolve: value => value ?? null }
  const stream = raw => new PdfStream(new Map([['Filter', new PdfName('RunLengthDecode')]]), raw)
  assert.equal(decodePdfStream(resolver, stream(Uint8Array.from([251, 65]))).length, 6)
  assert.throws(
    () => decodePdfStream(resolver, stream(Uint8Array.from([251, 65])), { remaining: 3 }),
    PdfDecodeLimitError,
  )
  const hex = new PdfStream(
    new Map([['Filter', new PdfName('ASCIIHexDecode')]]),
    new TextEncoder().encode('4142'),
  )
  assert.equal(decodePdfStream(resolver, hex).length, 2)
  assert.throws(() => decodePdfStream(resolver, hex, { remaining: 1 }), PdfDecodeLimitError)
})
