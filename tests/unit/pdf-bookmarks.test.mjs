import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openPdfParser, parsePdfDocument } from '../../dist/web/pdf-engine.js'
import { bookmarkedPdf } from '../browser/pdf/bookmarks.mjs'

const limits = { maxPages: 3, maxCharacters: 100, maxImagePixels: 100 }

test('PDF 书签保留层级和非页码顺序，解析直接、间接以及命名目标', () => {
  const input = bookmarkedPdf(
    [
      '<< /Title <feff7b2c4e097ae0> /Dest [5 0 R /Fit] /Next 8 0 R /First 9 0 R >>',
      '<< /Title (Accent \\200) /Dest /First /Next 7 0 R >>',
      '<< /Title <efbbbfe4b8ade69687> /A 10 0 R /First 7 0 R >>',
      '<< /S /GoTo /D (named) >>',
      '<< /Kids [11 0 R 12 0 R] >>',
      '<< /Names [(named) << /D 13 0 R >>] >>',
      '[4 0 R /XYZ 0 0 null]',
    ],
    '/Names << /Dests 11 0 R >> /Dests << /First [3 0 R /Fit] >>',
  )
  const parser = openPdfParser(input, limits)
  parser.parseNextPage()
  const { bookmarks } = parser.finish()
  assert.deepEqual(bookmarks, [
    { label: '第三章', level: 0, index: 2 },
    { label: '中文', level: 1, index: 1 },
    { label: 'Accent •', level: 0, index: 0 },
  ])
  assert.equal(parser.finish().bookmarks, bookmarks)
  assert.deepEqual(parsePdfDocument(input, limits).bookmarks, bookmarks)
})

test('PDF 书签跳过非本文件页面、外部动作与空标题，循环不影响正文及有效子项', () => {
  const input = bookmarkedPdf([
    '<< /Title (Remote) /A << /S /GoToR /D [3 0 R /Fit] >> /Next 8 0 R >>',
    '<< /Title (URL) /A << /S /URI /URI (https://example.invalid/) >> /Next 9 0 R >>',
    '<< /Title (Other) /Dest [15 0 R /Fit] /Next 10 0 R >>',
    '<< /Title (Unknown) /Dest [3 0 R /Invalid] /Next 11 0 R >>',
    '<< /Title (Past) /Dest [200 0 R /Fit] /Next 12 0 R >>',
    '<< /Title (   ) /Dest [3 0 R /Fit] /Next 13 0 R >>',
    '<< /Title (Group) /First 14 0 R /Next 13 0 R >>',
    '<< /Title (Child) /Dest [3 0 R /Fit] /First 7 0 R >>',
    '<< /Type /Page >>',
  ])
  const result = parsePdfDocument(input, limits)
  assert.equal(result.pages.length, 3)
  assert.deepEqual(result.bookmarks, [{ label: 'Child', level: 0, index: 0 }])
})

test('PDF 目录限制遍历层数、节点数与展示标题长度', () => {
  function chain(key, count) {
    const input = bookmarkedPdf(
      Array.from(
        { length: count },
        (_, i) =>
          '<< /Title (' +
          'a'.repeat(i ? 1 : 300) +
          ') /Dest [3 0 R /Fit] /' +
          key +
          ' ' +
          (i + 8) +
          ' 0 R >>',
      ),
    )
    return parsePdfDocument(input, limits).bookmarks
  }
  const nested = chain('First', 50)
  assert.equal(nested.length, 32)
  assert.equal(nested[0].label, 'a'.repeat(255) + '…')
  assert.equal(chain('Next', 2010).length, 2000)
})
