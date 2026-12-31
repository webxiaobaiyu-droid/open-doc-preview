import assert from 'node:assert/strict'
import { once } from 'node:events'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { chromium, firefox, webkit } from 'playwright-core'
import { sample } from '../browser/excel/sheet-search.mjs'
import { createWebServer, mime } from '../helpers/server.mjs'

// 通过生产 SDK 和真实 iframe 往返。用页面可见的 Range 和画布颜色检查实际渲染。
export async function checkCitations(browser) {
  const server = createWebServer('dist', (request, response) => {
    if (request.url === '/') {
      return response
        .writeHead(200, { 'Content-Type': mime['.html'] })
        .end('<main style="height:520px"></main><aside style="height:320px"></aside>')
    }
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const requests = []
  page.on('request', request => requests.push(request.url()))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.evaluate(async () => {
      const { createViewer } = await import('/sdk/index.js')
      const options = { toolbar: false, sidebar: false, logLevel: 'debug' }
      const reader = (window.reader = createViewer('main', options))
      const other = (window.other = createViewer('aside', { ...options, showSearch: false }))
      window.code = promise =>
        promise.then(
          () => 'resolved',
          error => error.code,
        )
      window.text = (query, extra) => ({ kind: 'text', query, ...extra })
      window.roundTrip = value => JSON.parse(JSON.stringify(value))
      window.marks = (viewer = reader) => {
        const win = viewer.element.contentWindow
        if (!win.CSS.highlights) {
          return [win.getSelection().toString()]
        }
        const ranges = key =>
          Array.from(win.CSS.highlights.get(key) ?? [], range => range.toString())
        return [...ranges('md-selected'), ...ranges('md-matches')]
      }
      await Promise.all([reader.ready, other.ready])
    })
    await checkText(page)
    await checkPages(page)
    await checkCells(page)
    await checkBoundaries(page)
    await checkLifecycle(page)
    assert.deepEqual(errors, [])
    assert.doesNotMatch(
      decodeURIComponent(requests.join(' ')),
      /kb-private|核对甲|File size limits/,
    )
    console.log('[通过] 引用消歧、原文恢复、跨页与跨表绘制、失败回滚和多实例隔离')
  } finally {
    await page.close()
    server.close()
    server.closeAllConnections()
  }
}

async function checkText(page) {
  const result = await page.evaluate(async () => {
    const { reader, other, text, code, marks, roundTrip } = window
    const documentId = 'kb-private-v1'
    const data = '😀核对甲：A+B。' + '换行\n'.repeat(80) + '核对乙：a+b。终点'
    const file = new File([data], 'notes.txt')
    const before = await code(reader.locate(text('核对甲')))
    await Promise.all([reader.open(file, { documentId }), other.open(file, { documentId })])
    const empty = await reader.captureCitation()
    const second = await reader.locate(text('A+B', { occurrence: 2, documentId }))
    const duplicate = await reader.locate(text('A+B', { prefix: '核对乙：', suffix: '。终点' }))
    const initial = await reader.getPosition()
    const invalid = []
    for (const target of [
      text('A+B'),
      text('缺失'),
      text('A+B', { occurrence: 3 }),
      text('A+B', { occurrence: 0 }),
      text(''),
      text(' '.repeat(4097)),
      text('A+B', { page: 1 }),
      text('终点', { documentId: 'other' }),
      { kind: 'page', page: 1 },
      { kind: 'cell', sheet: 1, address: 'A1' },
    ]) {
      invalid.push(await code(reader.locate(target)))
    }
    const after = await reader.getPosition()
    const target = text('核对甲')
    const pending = reader.highlightCitations([second, target], 2)
    target.query = '缺失'
    const batch = await pending
    const active = await reader.captureCitation()
    await reader.zoom(130)
    const multiple = marks()
    const failed = []
    for (const promise of [
      reader.highlightCitations([second, text('缺失')]),
      reader.highlightCitations([second, { ...second, prefix: '' }]),
      reader.highlightCitations([second], 2),
      reader.highlightCitations(Array(33).fill(second)),
      reader.highlightCitations(new Array(2)),
      reader.restoreCitation({ ...second, offset: 1 }),
      reader.restoreCitation({ ...second, version: 2 }),
      reader.restoreCitation({ ...second, format: 'json' }),
      reader.restoreCitation({ ...second, offset: -1 }),
    ]) {
      failed.push(await code(promise))
    }
    const preserved = marks()
    await other.restoreCitation(roundTrip(second))
    await reader.clearCitations()
    const cleared = marks()
    const isolated = marks(other)
    const search = await reader.search('A+B', 2)
    await reader.clearCitations()
    const fromSearch = await reader.captureCitation()
    const doc = reader.element.contentDocument
    const node = doc.querySelector('#plainText div').firstChild
    const range = doc.createRange()
    range.setStart(node, data.lastIndexOf('a+b'))
    range.setEnd(node, data.lastIndexOf('a+b') + 3)
    doc.getSelection().removeAllRanges()
    doc.getSelection().addRange(range)
    const selection = await reader.captureCitation()
    doc.getSelection().removeAllRanges()
    const log = JSON.stringify(await reader.getDiagnostics())
    await reader.open(file, { documentId: 'kb-private-v2' })
    const switched = marks()
    const wrong = await code(reader.restoreCitation(second))
    await reader.open(new File([data.replace('核对乙', '核对丙')], 'notes.txt'), { documentId })
    const stale = await code(reader.restoreCitation(second))
    await reader.open(file, { documentId })
    const restored = await reader.restoreCitation(roundTrip(second))
    const progress = (await reader.getPosition()).progress
    const view = await reader.getPosition()
    await reader.restorePosition(view)
    const reading = marks()
    return {
      before,
      empty,
      second,
      duplicate,
      initial,
      invalid,
      after,
      batch,
      active,
      multiple,
      failed,
      preserved,
      cleared,
      isolated,
      search,
      fromSearch,
      selection,
      log,
      switched,
      wrong,
      stale,
      restored,
      progress,
      reading,
      expected: data.lastIndexOf('a+b'),
      supportsMulti: !!doc.defaultView.CSS.highlights,
    }
  })
  assert.equal(result.before, 'INVALID_ARGUMENT')
  assert.equal(result.empty, null)
  assert.equal(result.second.offset, result.expected)
  assert.equal(result.second.quote, 'a+b')
  for (const name of ['duplicate', 'fromSearch', 'selection', 'restored']) {
    assert.deepEqual(result[name], result.second, name)
  }
  assert.deepEqual(result.invalid, [
    'CITATION_AMBIGUOUS',
    'CITATION_NOT_FOUND',
    'MATCH_OUT_OF_RANGE',
    ...Array(4).fill('INVALID_ARGUMENT'),
    'CITATION_MISMATCH',
    'INVALID_ARGUMENT',
    'INVALID_ARGUMENT',
  ])
  assert.deepEqual(result.initial, result.after)
  assert.deepEqual(result.batch[0], result.second)
  assert.deepEqual(result.active, result.batch[1])
  assert.deepEqual(result.multiple, result.supportsMulti ? ['核对甲', '核对甲', 'a+b'] : ['核对甲'])
  assert.deepEqual(result.failed, [
    'CITATION_NOT_FOUND',
    'CITATION_MISMATCH',
    ...Array(3).fill('INVALID_ARGUMENT'),
    'CITATION_MISMATCH',
    'INVALID_ARGUMENT',
    'CITATION_MISMATCH',
    'INVALID_ARGUMENT',
  ])
  assert.deepEqual(result.preserved, result.multiple)
  for (const name of ['cleared', 'switched', 'reading']) {
    assert.deepEqual(result[name], result.supportsMulti ? [] : [''], name)
  }
  assert.equal(result.isolated[0], 'a+b')
  assert.deepEqual(result.search, { current: 2, total: 2 })
  assert.doesNotMatch(result.log, /kb-private|核对甲|a\+b/i)
  assert.equal(result.wrong, 'CITATION_MISMATCH')
  assert.equal(result.stale, 'CITATION_MISMATCH')
  assert.ok(result.progress > 0.8)

  const formats = await page.evaluate(async () => {
    const { reader, text, marks, code, roundTrip } = window
    await reader.open(new File(['# 核对\n\n包含**分段**短语。'], 'a.md'))
    const md = await reader.locate(text('包含分段短语'))
    const selected = marks()[0]
    const mdView = reader.element.contentDocument
    const wholeParagraph = mdView.createRange()
    wholeParagraph.selectNodeContents(mdView.querySelector('#markdown p'))
    mdView.getSelection().removeAllRanges()
    mdView.getSelection().addRange(wholeParagraph)
    const elementSelection = await reader.captureCitation()
    mdView.getSelection().removeAllRanges()
    await reader.open(new File(['# 核对\n\n包含**分段**短语。'], 'a.md'))
    const transient = await code(reader.restoreCitation(md))
    const file = new File(['{"同名":1,"同名":2}'], 'records.json')
    await reader.open(file, { documentId: 'json-v1' })
    const pretty = await reader.locate(text('"同名": 2'))
    const view = reader.element.contentDocument
    view.querySelector('#jsonView button:last-child').click()
    const changed = await reader.captureCitation()
    const raw = await reader.locate(text('"同名":2'))
    const mixed = await code(reader.highlightCitations([pretty, raw]))
    const preserved = marks()[0]
    await reader.restoreCitation(roundTrip(pretty))
    const restored = [(await reader.getPosition()).formatted, marks()[0]]
    await reader.highlightCitations([])
    return {
      selected,
      elementSelection: elementSelection.quote,
      transient,
      changed,
      mixed,
      preserved,
      restored,
      cleared: await reader.captureCitation(),
    }
  })
  assert.deepEqual(formats, {
    selected: '包含分段短语',
    elementSelection: '包含分段短语。',
    transient: 'CITATION_MISMATCH',
    changed: null,
    mixed: 'INVALID_ARGUMENT',
    preserved: '"同名":2',
    restored: [true, '"同名": 2'],
    cleared: null,
  })
}

function citationDocx() {
  const paragraph = content => '<w:p><w:r><w:t>' + content + '</w:t></w:r></w:p>'
  return [
    ...zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          paragraph('甲段原文与重复内容。') +
          paragraph('跨</w:t><w:br w:type="page"/><w:t>页') +
          paragraph('乙段原文更长与重复内容。') +
          '<w:sectPr><w:pgSz w:w="11906" w:h="6000"/></w:sectPr></w:body></w:document>',
      ),
    }),
  ]
}

async function checkPages(page) {
  const result = await page.evaluate(async bytes => {
    const { reader, text, code, roundTrip } = window
    window.paintCounts = async (viewer = reader) => {
      const view = viewer.element.contentWindow
      await new Promise(resolve =>
        view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)),
      )
      let active = 0
      let secondary = 0
      for (const canvas of viewer.element.contentDocument.querySelectorAll('.pageStack canvas')) {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        for (let i = 0; i < data.length; i += 4) {
          active += Number(data[i] === 255 && data[i + 1] === 189 && data[i + 2] === 82)
          secondary += Number(data[i] === 255 && data[i + 1] === 235 && data[i + 2] === 152)
        }
      }
      return { active, secondary }
    }
    await reader.setOptions({ showSearch: false })
    await reader.open(new Uint8Array(bytes), { fileName: 'citations.docx', documentId: 'word-v1' })
    const cross = await reader.locate(text('跨页'))
    const duplicate = await code(reader.locate(text('重复内容')))
    const filtered = await reader.locate(text('重复内容', { page: 2 }))
    const batch = await reader.highlightCitations([text('甲段原文'), text('乙段原文更长')], 2)
    const focus = await reader.captureCitation()
    await reader.zoom(40)
    const before = await window.paintCounts()
    const saved = await reader.getPosition()
    const failed = await code(reader.highlightCitations([batch[0], text('缺失')]))
    const unchanged = await window.paintCounts()
    const after = await reader.getPosition()
    const doc = reader.element.contentDocument
    const node = Array.from(doc.querySelectorAll('.wordText span')).find(el =>
      el.textContent.includes('乙段'),
    ).firstChild
    const range = doc.createRange()
    range.setStart(node, 0)
    range.setEnd(node, 3)
    doc.getSelection().removeAllRanges()
    doc.getSelection().addRange(range)
    const selection = await reader.captureCitation()
    doc.getSelection().removeAllRanges()
    await reader.clearCitations()
    const cleared = await window.paintCounts()
    const pageCitations = await reader.highlightCitations(
      [
        { kind: 'page', page: 1 },
        { kind: 'page', page: 2 },
      ],
      2,
    )
    const pageMarks = Array.from(
      doc.querySelectorAll('canvas[data-citation]'),
      canvas => canvas.dataset.citation,
    ).sort()
    await reader.setOptions({ continuous: false })
    const single = doc.querySelector('#paper').dataset.citation
    await reader.clearCitations()
    const outlinesCleared = doc.querySelectorAll('canvas[data-citation]').length
    await reader.restoreCitation(roundTrip(cross))
    await reader.goToPage(2)
    const crossPixels = await window.paintCounts()
    await reader.search('甲').catch(() => {})
    await reader.setOptions({ showSearch: true, continuous: true })
    const legacy = await reader.search('重复内容', 2)
    await reader.open('/web/report.pdf', { documentId: 'pdf-v1' })
    const pdf = await reader.locate(text('file size limits', { occurrence: 2 }))
    const pdfPages = await reader.highlightCitations(
      [text('file size limits', { occurrence: 1 }), pdf],
      2,
    )
    await reader.zoom(35)
    const pdfPixels = await window.paintCounts()
    await reader.clearCitations()
    const pdfCleared = await window.paintCounts()
    await reader.restoreCitation(roundTrip(pdf))
    const restoredPdf = await reader.captureCitation()
    await reader.open('/web/slides.pptx', { documentId: 'slides-v1' })
    const pptx = await reader.locate(text('72 人次'))
    const slides = await reader.highlightCitations([pptx, { kind: 'page', page: 1 }], 2)
    const slidePage = doc.querySelector('#paper').dataset.citation
    const reused = await code(reader.restoreCitation(pdf))
    await reader.open('/web/route.png', { documentId: 'image-v1' })
    const image = await reader.captureCitation()
    await reader.restoreCitation(roundTrip(image))
    const imageMark = doc.querySelector('#paper').dataset.citation
    const noOcr = await code(reader.locate(text('不存在')))
    return {
      cross,
      duplicate,
      filtered,
      batch,
      focus,
      before,
      failed,
      unchanged,
      saved,
      after,
      selection,
      cleared,
      pageCitations,
      pageMarks,
      single,
      outlinesCleared,
      crossPixels,
      legacy,
      pdf,
      pdfPages,
      pdfPixels,
      pdfCleared,
      restoredPdf,
      pptx,
      slides,
      slidePage,
      reused,
      image,
      imageMark,
      noOcr,
    }
  }, citationDocx())
  assert.equal(result.cross.page, 1)
  assert.equal(result.cross.endPage, 2)
  assert.equal(result.duplicate, 'CITATION_AMBIGUOUS')
  assert.equal(result.filtered.page, 2)
  assert.deepEqual(result.focus, result.batch[1])
  assert.equal(result.selection.quote, '乙段原')
  assert.ok(
    result.before.active > 10 && result.before.secondary > 10,
    JSON.stringify(result.before),
  )
  assert.deepEqual(result.unchanged, result.before)
  assert.deepEqual(result.after, result.saved)
  assert.equal(result.failed, 'CITATION_NOT_FOUND')
  assert.deepEqual(result.cleared, { active: 0, secondary: 0 })
  assert.deepEqual(result.pageMarks, ['active', 'secondary'])
  assert.equal(result.single, 'active')
  assert.equal(result.outlinesCleared, 0)
  assert.ok(result.crossPixels.active > 0)
  assert.deepEqual(result.legacy, { current: 2, total: 2, page: 2 })
  assert.equal(result.pdf.page, 2)
  assert.equal(result.pdf.endPage, 2)
  assert.equal(result.pdfPages[0].page, 1)
  assert.deepEqual(result.restoredPdf, result.pdf)
  assert.ok(
    result.pdfPixels.active > 10 && result.pdfPixels.secondary > 10,
    JSON.stringify(result.pdfPixels),
  )
  assert.deepEqual(result.pdfCleared, { active: 0, secondary: 0 })
  assert.equal(result.pptx.page, 3)
  assert.equal(result.slidePage, 'active')
  assert.equal(result.reused, 'CITATION_MISMATCH')
  assert.equal(result.image.kind, 'page')
  assert.equal(result.imageMark, 'active')
  assert.equal(result.noOcr, 'INVALID_ARGUMENT')
}

async function checkCells(page) {
  const result = await page.evaluate(
    async bytes => {
      const { reader, text, code, roundTrip } = window
      const file = new Uint8Array(bytes)
      await reader.open(file, { fileName: 'cells.xlsx', documentId: 'cells-v1' })
      const merged = await reader.locate({ kind: 'cell', sheet: 1, address: '$AA$100' })
      const capture = await reader.captureCitation()
      const ambiguous = await code(reader.locate(text('河岸')))
      const occurrence = await reader.locate(text('河岸', { occurrence: 4 }))
      const context = await reader.locate(text('河岸', { prefix: 'River ' }))
      const active = await reader.highlightCitations(
        [
          { kind: 'cell', sheet: 1, address: 'A1' },
          { kind: 'cell', sheet: 2, address: 'D1' },
          { kind: 'cell', sheet: 1, address: 'B1' },
        ],
        1,
      )
      const paint = async () => {
        const doc = reader.element.contentDocument
        await new Promise(resolve =>
          doc.defaultView.requestAnimationFrame(() =>
            doc.defaultView.requestAnimationFrame(resolve),
          ),
        )
        const canvas = doc.querySelector('#grid canvas')
        const ctx = canvas.getContext('2d')
        const colors = new Set()
        for (const x of [48, 106, 235]) {
          colors.add(
            Array.from(ctx.getImageData(x * devicePixelRatio, 32 * devicePixelRatio, 1, 1).data)
              .slice(0, 3)
              .join(','),
          )
        }
        return [...colors]
      }
      await reader.zoom(100)
      const pixels = await paint()
      const before = await reader.getPosition()
      const invalid = []
      for (const target of [
        { kind: 'cell', sheet: 1, address: 'C1' },
        { kind: 'cell', sheet: 1, address: 'B2' },
        { kind: 'cell', sheet: '内部', address: 'A1' },
        { kind: 'cell', sheet: 1, address: 'A0' },
      ]) {
        invalid.push(await code(reader.highlightCitations([active[1], target])))
      }
      const after = await reader.getPosition()
      const unchanged = await paint()
      await reader.selectSheet(2)
      const otherSheet = await paint()
      await reader.clearCitations()
      const cleared = await paint()
      await reader.selectSheet(1)
      const firstCleared = await paint()
      await reader.restoreCitation(roundTrip(merged))
      const restored = await reader.captureCitation()
      const stale = await code(reader.restoreCitation({ ...merged, quote: '错误' }))
      const legacy = await reader.search('河岸', 4)
      await reader.goToCell(1, 'B1')
      const ordinary = await reader.captureCitation()
      await reader.open(new File(['first,second\nvalue,value'], 'data.csv'), {
        documentId: 'csv-v1',
      })
      const csv = await reader.locate(text('value', { occurrence: 2 }))
      const blank = await reader.locate({ kind: 'cell', sheet: 1, address: 'A1' })
      await reader.open('/web/sheet.xls', { documentId: 'xls-v1' })
      const xls = await reader.locate({ kind: 'cell', sheet: '客流记录', address: 'E11' })
      return {
        merged,
        capture,
        ambiguous,
        occurrence,
        context,
        active,
        pixels,
        invalid,
        before,
        after,
        unchanged,
        otherSheet,
        cleared,
        firstCleared,
        restored,
        stale,
        legacy,
        ordinary,
        csv,
        blank,
        xls,
      }
    },
    [...sample()],
  )
  assert.equal(result.merged.address, 'Z99')
  assert.equal(result.merged.quote, '河岸 River 河岸')
  assert.deepEqual(result.capture, result.merged)
  assert.equal(result.ambiguous, 'CITATION_AMBIGUOUS')
  assert.equal(result.occurrence.sheet, '西岸')
  assert.equal(result.context.address, 'Z99')
  assert.deepEqual(result.invalid, Array(4).fill('INVALID_ARGUMENT'))
  assert.deepEqual(result.before, result.after)
  assert.deepEqual(result.pixels, result.unchanged)
  assert.ok(result.pixels.length > 1, JSON.stringify(result.pixels))
  assert.notDeepEqual(result.otherSheet, result.cleared)
  assert.notDeepEqual(result.firstCleared, result.pixels)
  assert.deepEqual(result.restored, result.merged)
  assert.equal(result.stale, 'CITATION_MISMATCH')
  assert.deepEqual(result.legacy, { current: 4, total: 4, sheet: '西岸', address: 'D1' })
  assert.equal(result.ordinary.address, 'B1')
  assert.equal(result.csv.address, 'B2')
  assert.equal(result.blank.quote, 'first')
  assert.equal(result.xls.address, 'E11')
}

async function checkBoundaries(page) {
  const result = await page.evaluate(async () => {
    const { reader, text, code } = window
    await reader.open(new File(['x'.repeat(4096) + '😀尾'], 'limits.txt'), {
      documentId: 'limits-v1',
    })
    const maximum = await reader.locate(text('x'.repeat(4096)))
    const tooLong = await code(reader.locate(text('x'.repeat(4097))))
    const doc = reader.element.contentDocument
    const range = doc.createRange()
    range.selectNodeContents(doc.querySelector('#plainText div'))
    doc.getSelection().removeAllRanges()
    doc.getSelection().addRange(range)
    const selection = await code(reader.captureCitation())
    doc.getSelection().removeAllRanges()
    const context = await code(reader.locate(text('尾', { prefix: 'x'.repeat(257) })))
    const full = await reader.highlightCitations(Array(32).fill(text('尾')), 32)
    const view = doc.defaultView
    const previous = Object.getOwnPropertyDescriptor(view.CSS, 'highlights')
    await reader.clearCitations()
    Object.defineProperty(view.CSS, 'highlights', { configurable: true, value: undefined })
    let fallback
    let cleared
    try {
      await reader.highlightCitations([maximum, text('尾')], 2)
      fallback = doc.getSelection().toString()
      await reader.clearCitations()
      cleared = doc.getSelection().toString()
    } finally {
      if (previous) {
        Object.defineProperty(view.CSS, 'highlights', previous)
      } else {
        delete view.CSS.highlights
      }
    }
    await reader.open(new File(['x'.repeat(4095) + '😀尾,'], 'long.csv'), {
      documentId: 'long-cell-v1',
    })
    const cell = await reader.locate({ kind: 'cell', sheet: 1, address: 'A1' })
    const emptyCell = await reader.locate({ kind: 'cell', sheet: 1, address: 'B1' })
    await reader.restoreCitation(cell)
    return {
      maximum: maximum.quote.length,
      tooLong,
      selection,
      context,
      full: full.length,
      fallback,
      cleared,
      cellLength: cell.quote.length,
      truncated: cell.truncated,
      emptyCell,
    }
  })
  assert.equal(result.maximum, 4096)
  assert.equal(result.tooLong, 'INVALID_ARGUMENT')
  assert.equal(result.selection, 'INVALID_ARGUMENT')
  assert.equal(result.context, 'INVALID_ARGUMENT')
  assert.equal(result.full, 32)
  assert.equal(result.fallback, '尾')
  assert.equal(result.cleared, '')
  assert.equal(result.cellLength, 4095)
  assert.equal(result.truncated, true)
  assert.equal(result.emptyCell.quote, '')
  assert.equal(result.emptyCell.truncated, false)
}

async function checkLifecycle(page) {
  const result = await page.evaluate(async () => {
    const { reader, other, code, text, marks } = window
    const file = new File(['切换核对'], 'race.txt')
    await reader.open(file, { documentId: 'race-v1' })
    const citation = await reader.locate(text('核对'))
    const before = await reader.getPosition()
    const error = await code(reader.open(new File(['bad'], 'broken.docx')))
    const preserved = [marks()[0], await reader.getPosition()]
    await reader.restoreCitation(citation)
    await other.setOptions({ cache: { namespace: 'citations-isolation' } })
    const otherClosed = await code(other.captureCitation())
    await reader.setOptions({ cache: { namespace: 'another-user' } })
    const closed = await code(reader.restoreCitation(citation))
    await reader.open(file, { documentId: 'race-v2' })
    const race = await code(reader.locate(text('核对', { documentId: 'race-v1' })))
    const unknownFields = await code(
      reader.highlightCitations([{ ...citation, version: undefined }]),
    )
    const destroyed = reader.restoreCitation(citation)
    reader.destroy()
    reader.destroy()
    const aborted = await code(destroyed)
    await other.open(new File(['另一个实例'], 'other.txt'), { documentId: 'other-v1' })
    const working = await other.locate(text('实例'))
    other.destroy()
    return { before, error, preserved, otherClosed, closed, race, unknownFields, aborted, working }
  })
  assert.equal(result.error, 'INVALID_DOCUMENT')
  assert.deepEqual(result.preserved, ['核对', result.before])
  assert.equal(result.otherClosed, 'INVALID_ARGUMENT')
  assert.equal(result.closed, 'INVALID_ARGUMENT')
  assert.equal(result.race, 'CITATION_MISMATCH')
  assert.equal(result.unknownFields, 'INVALID_ARGUMENT')
  assert.equal(result.aborted, 'ABORTED')
  assert.equal(result.working.quote, '实例')
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
  const browser = await engine.launch(engine === chromium ? { channel } : {})
  try {
    console.log(channel, browser.version())
    await checkCitations(browser)
  } finally {
    await browser.close()
  }
}
