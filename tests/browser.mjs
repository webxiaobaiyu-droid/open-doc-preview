import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createWebServer, hasWasm, mime } from './server.mjs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { chromium, firefox, webkit } from 'playwright-core'
import { tableSample } from '../examples/table.mjs'

const server = createWebServer()

const first = '文档首页，欢迎阅读。'
const second = '第二页的中文正文'
const fixture = Buffer.from(
  zipSync({
    '[Content_Types].xml': strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/_rels/document.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    'word/styles.xml': strToU8(
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:spacing w:before="90" w:after="120"/></w:pPr>' +
        '<w:rPr><w:rFonts w:eastAsia="宋体"/><w:sz w:val="30"/></w:rPr></w:style>' +
        '<w:style w:type="paragraph" w:styleId="Title"><w:basedOn w:val="Base"/><w:rPr><w:b/></w:rPr></w:style>' +
        '<w:style w:type="character" w:styleId="Accent"><w:rPr><w:color w:val="335577"/></w:rPr></w:style></w:styles>',
    ),
    'word/document.xml': strToU8(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:rPr><w:rStyle w:val="Accent"/><w:b w:val="0"/></w:rPr><w:t>' +
        first +
        '</w:t></w:r></w:p>' +
        '<w:p><w:r><w:br w:type="page"/><w:t>' +
        second +
        '</w:t></w:r></w:p>' +
        '</w:body></w:document>',
    ),
  }),
)

function checkTable(pages) {
  // 基准取自 Microsoft Word 导出的 PDF。样例由 examples/table.mjs 生成，按每英寸 96 CSS 像素测量。
  const reference = [
    { top: 143.5, count: 8, last: '240 米' },
    { top: 50.5, count: 9, last: '280 米' },
    { top: 50.5, count: 3, last: '380 米' },
  ]
  const edges = [74, 202, 394, 913, 1049]
  const header = ['路段', '停靠点', '沿途看点', '步行距离']
  const near = (actual, expected, tolerance = 1) => Math.abs(actual - expected) <= tolerance
  assert.equal(pages.length, reference.length)
  for (const [i, { width, height, rows, cells }] of pages.entries()) {
    const { top, count, last } = reference[i]
    assert.equal(width, 1123)
    assert.equal(height, 794)
    for (const label of header) {
      assert.equal(
        rows.filter(row => row.text === label).length,
        1,
        'Missing or duplicate header ' + label,
      )
    }
    const headings = cells
      .filter(c => c.fill?.toLowerCase() === '#123c5b')
      .sort((a, b) => a.x - b.x)
    assert.equal(headings.length, 4)
    for (const [column, box] of headings.entries()) {
      assert.ok(
        near(box.x, edges[column]) && near(box.x + box.width, edges[column + 1]),
        'Incorrect table grid',
      )
      assert.ok(
        near(box.y, top, i === 0 ? 4 : 1),
        'Unexpected table top on page ' + (i + 1) + ': ' + box.y,
      )
    }
    const distances = rows
      .filter(row => /^[0-9]+ 米$/.test(row.text))
      .sort((a, b) => a.baseline - b.baseline)
    assert.equal(distances.length, count)
    assert.equal(distances.at(-1).text, last)
    assert.equal(rows.filter(row => row.text === '轮渡站').length, i === 1 ? 1 : 0)
    for (const row of rows) {
      assert.ok(
        Math.min(...row.x) >= 73 && row.right <= width - 73,
        'Text beyond horizontal margins',
      )
      assert.ok(row.y >= 49 && row.y + row.height <= height - 49, 'Text beyond vertical margins')
    }
    for (const cell of cells) {
      assert.ok(cell.x >= 73 && cell.x + cell.width <= width - 73, 'Cell beyond horizontal margins')
      assert.ok(cell.y >= 49 && cell.y + cell.height <= height - 49, 'Cell beyond vertical margins')
      assert.ok(
        near(cell.height, 66, 2) || near(cell.height, 132, 3),
        'Unexpected row height ' + cell.height,
      )
    }
  }
  const cells = pages.flatMap(page => page.cells)
  assert.equal(
    cells.filter(cell => near(cell.width, edges[3] - edges[0])).length,
    1,
    'Missing merged total',
  )
  assert.equal(
    cells.filter(cell => near(cell.height, 132, 3)).length,
    9,
    'Nine route names span two rows on one page',
  )
  assert.ok(pages[2].rows.some(row => row.text === '6.0 公里'))

  // 逐字核对，预期文本中要加上两份续页重复的表头。
  const xml = strFromU8(unzipSync(tableSample())['word/document.xml'])
  const original = [...xml.matchAll(/<w:t>([^<]*)<[/]w:t>/g)].map(match => match[1]).join('')
  const rendered = pages.flatMap(page => page.rows.map(row => row.text)).join('')
  const sorted = text => [...text].sort().join('')
  assert.equal(
    sorted(rendered),
    sorted(original + header.join('').repeat(2)),
    'A table character was dropped or duplicated',
  )
}

// 文字行高固定为 20 px，排除平台字体差异。首行和末行靠内的边框宽 4 px，外边框宽 2 px。
function rowHeightSample(mode) {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const line =
    '<w:p><w:pPr><w:spacing w:line="300" w:lineRule="exact"/></w:pPr><w:r><w:t>行</w:t></w:r></w:p>'
  const row = (rule, lines, properties = '') =>
    '<w:tr><w:trPr><w:trHeight w:val="600" w:hRule="' +
    rule +
    '"/></w:trPr>' +
    '<w:tc><w:tcPr>' +
    properties +
    '</w:tcPr>' +
    line.repeat(lines) +
    '</w:tc></w:tr>'
  const margins = '<w:tcMar><w:top w:type="nil"/><w:bottom w:type="dxa" w:w="30"/></w:tcMar>'
  return [
    ...zipSync({
      'word/settings.xml': strToU8(
        '<w:settings xmlns:w="' +
          ns +
          '"><w:compat>' +
          '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="' +
          mode +
          '"/>' +
          '</w:compat></w:settings>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          ns +
          '"><w:body><w:tbl><w:tblPr>' +
          '<w:tblBorders><w:top w:val="single" w:sz="12"/><w:bottom w:val="single" w:sz="12"/>' +
          '<w:insideH w:val="single" w:sz="24"/></w:tblBorders><w:tblCellMar>' +
          '<w:top w:type="dxa" w:w="60"/><w:bottom w:type="dxa" w:w="90"/></w:tblCellMar></w:tblPr>' +
          '<w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>' +
          row('atLeast', 1) +
          row('atLeast', 3) +
          row('exact', 1) +
          row('exact', 3) +
          row('atLeast', 1, margins) +
          '</w:tbl></w:body></w:document>',
      ),
    }),
  ]
}

async function checkDocument(page) {
  const output = await page.evaluate(
    async ({ bytes, hasWasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { fallback, layout } = await import('/layout.js')
      const doc = parseDocx(new Uint8Array(bytes))
      const engines = [fallback()]
      if (hasWasm) {
        const { instance } = await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))
        engines.push(instance.exports)
      }
      const { before, after, runs } = doc.blocks[0]
      const { font, size, bold, color } = runs[0]
      const text = page => page.rows.flatMap(row => row.items.map(item => item.text)).join('')
      const pages = engines.map(engine => ({
        manual: layout(doc, engine).map(text),
        automatic: layout(Array(90).fill(doc.blocks[0]), engine).map(text),
      }))
      return { pages, style: { before, after, font, size, bold, color } }
    },
    { bytes: [...fixture], hasWasm },
  )
  assert.deepEqual(output.style, {
    before: 6,
    after: 8,
    font: '宋体',
    size: 20,
    bold: false,
    color: '#335577',
  })
  assert.deepEqual(output.pages[0].manual, [first, second])
  assert.ok(output.pages[0].automatic.length > 1, 'Long input should trigger automatic pagination')
  assert.equal(output.pages[0].automatic.join(''), first.repeat(90))
  if (hasWasm) {
    assert.deepEqual(
      output.pages[1],
      output.pages[0],
      'WASM and JS should agree on paragraph pagination',
    )
  }
}

async function checkTableLayout(page) {
  const [js, wasm] = await page.evaluate(
    async ({ hasWasm, samples }) => {
      const { parseDocx } = await import('/docx.js')
      const { fallback, layout } = await import('/layout.js')
      const table = parseDocx(new Uint8Array(await (await fetch('/table.docx')).arrayBuffer()))
      const modes = samples.map(sample => parseDocx(new Uint8Array(sample)))
      const engines = [fallback()]
      if (hasWasm) {
        const { instance } = await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))
        engines.push(instance.exports)
      }
      return engines.map(engine => ({
        heights: modes.map(sample =>
          layout(sample, engine).map(page => page.cells.map(cell => cell.height)),
        ),
        table: layout(table, engine).map(({ width, height, rows, cells }) => ({
          width,
          height,
          cells,
          rows: rows.map(row => ({
            text: row.items.map(item => item.text).join(''),
            baseline: row.baseline,
            y: row.y,
            height: row.height,
            x: row.items.map(item => item.x),
            right: Math.max(...row.items.map(item => item.x + item.width)),
          })),
        })),
      }))
    },
    { hasWasm, samples: [14, 15].map(rowHeightSample) },
  )
  checkTable(js.table)
  // 旧兼容模式下，最小行高需计入上下内边距以及上下边框各一半的宽度。
  // 内容自然高度（60 + 4 + 6 + 2 + 2）和固定行高均不受兼容模式影响。
  assert.deepEqual(js.heights[0], [[53, 74, 40, 40, 45]], 'Word compatibility mode 14')
  assert.deepEqual(js.heights[1], [[40, 74, 40, 40, 40]], 'Word compatibility mode 15')
  if (hasWasm) {
    assert.deepEqual(wasm, js, 'WASM and JS should agree on pagination and table geometry')
  }
}

async function checkViewer(page) {
  const paper = page.locator('#paper')
  const snapshot = () => paper.evaluate(canvas => canvas.toDataURL())
  const demo = await snapshot()
  assert.ok(
    await paper.evaluate(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((value, index) => index % 4 === 0 && value < 200 && pixels[index + 3] > 0)
    }),
    'Demo page should contain visible ink',
  )
  const upload = (name, buffer) =>
    page.locator('#file').setInputFiles({ name, buffer, mimeType: mime['.docx'] })
  await upload('分页示例.docx', fixture)
  await page.locator('#filename').filter({ hasText: '分页示例' }).waitFor()
  assert.equal((await page.locator('#total').textContent()).trim(), '2')
  assert.equal(await page.inputValue('#page'), '1')
  const firstPage = await snapshot()
  assert.ok(firstPage !== demo, 'Opening a document should repaint the canvas')
  await page.click('#next')
  assert.equal(await page.inputValue('#page'), '2')
  assert.ok((await snapshot()) !== firstPage, 'Second page should be different')
  await page.click('#prev')
  assert.equal(await page.inputValue('#page'), '1')
  assert.ok((await snapshot()) === firstPage, 'Returning to page one should restore its content')
  const zoom = async () => parseFloat(await page.textContent('#zoom'))
  const initial = await zoom()
  await page.click('#zoomIn')
  assert.ok((await zoom()) > initial)
  await page.click('#zoomOut')
  assert.equal(await zoom(), initial)
  await upload('损坏.docx', Buffer.from('broken file'))
  await page.locator('#error').waitFor({ state: 'visible' })
  assert.ok((await page.textContent('#error')).trim())
}

async function checkTableViewer(page) {
  const paper = page.locator('#paper')
  await page.click('#tableDemo')
  await page.locator('#filename').filter({ hasText: '城市漫步路线表' }).waitFor()
  assert.equal((await page.textContent('#total')).trim(), '3')
  let previous
  for (const number of [1, 2, 3]) {
    if (number > 1) {
      await page.click('#next')
    }
    const current = await paper.evaluate(canvas => canvas.toDataURL())
    assert.ok(current !== previous, 'Each table page should display different rows')
    previous = current
    assert.equal(await page.inputValue('#page'), String(number))
    assert.ok(
      await paper.evaluate(canvas => {
        const { width, height } = canvas
        if (width <= height) {
          return false
        }
        const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data
        let blue = 0
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 0x12 && pixels[i + 1] === 0x3c && pixels[i + 2] === 0x5b) {
            blue++
          }
        }
        return blue > width * height * 0.025
      }),
      'Expected a landscape page with a painted navy header on page ' + number,
    )
  }
}

// 在各测试组内部加载依赖，保证某一组导入失败后，仍能看到其他文档类型的测试结果。
const groups = [
  ['附件容量', async page => (await import('./attachments.mjs')).checkAttachmentLimits(page)],
  ['纯文本附件', async page => (await import('./attachments.mjs')).checkText(page)],
  ['CSV 大表', async page => (await import('./attachments.mjs')).checkCsv(page)],
  ['独立图片', async page => (await import('./attachments.mjs')).checkImages(page)],
  ['分页连续滚动', async page => (await import('./continuous.mjs')).checkContinuous(page)],
  ['预览配置', async page => (await import('./settings.mjs')).checkSettings(page)],
  ['PDF 专项', async page => (await import('./pdf.mjs')).checkPdf(page)],
  [
    '阅读生命周期',
    async page => (await import('./reading-lifecycle.mjs')).checkReadingLifecycle(page),
  ],
  ['大图文演示与 PDF', async page => (await import('./large-files.mjs')).checkLargeFiles(page)],
  ['阅读容量', async page => (await import('./reading-limits.mjs')).checkReadingLimits(page)],
  ['PDF 与 Markdown', async page => (await import('./reading.mjs')).checkReading(page)],
  ['Word 导航与打印', async page => (await import('./word-actions.mjs')).checkWordActions(page)],
  ['Word 标题大纲', async page => (await import('./word-outline.mjs')).checkWordOutline(page)],
  ['多文件标签', async page => (await import('./file-tabs.mjs')).checkFileTabs(page)],
  [
    '暗色阅读与区域复制',
    async page => (await import('./reading-tools.mjs')).checkReadingTools(page),
  ],
  ['Word 连续滚动', async page => (await import('./word-scroll.mjs')).checkWordScroll(page)],
  [
    '视图集成',
    async page => (await import('./viewer-integration.mjs')).checkViewerIntegration(page),
  ],
  ['DOC 书签解析', async page => (await import('./doc-links.mjs')).checkDocLinks(page)],
  ['DOCX 书签解析', async page => (await import('./docx-links.mjs')).checkDocxLinks(page)],
  ['DOC精度', async page => (await import('./doc-precision.mjs')).checkDocPrecision(page)],
  ['跨表查找', async page => (await import('./sheet-search.mjs')).checkSheetSearch(page)],
  ['PPTX对象', async page => (await import('./pptx-objects.mjs')).checkPptxObjects(page)],
  ['PPT对象', async page => (await import('./ppt-objects.mjs')).checkPptObjects(page)],
  ['XLS对象', async page => (await import('./xls-objects.mjs')).checkXlsObjects(page)],
  ['PPTX', async page => (await import('./pptx.mjs')).checkPptx(page)],
  ['PPT', async page => (await import('./ppt.mjs')).checkPpt(page)],
  ['DOC', async page => (await import('./doc.mjs')).checkDoc(page)],
  ['XLS', async page => (await import('./xls.mjs')).checkXls(page)],
  ['错误提示', async page => (await import('./error-messages.mjs')).checkMessages(page)],
  ['格式切换', async page => (await import('./formats.mjs')).checkFormats(page)],
  ['通用预览', checkViewer],
  ['图片', async page => (await import('./pictures.mjs')).checkPictures(page)],
  [
    '段落',
    async page => {
      const { checkParagraphs } = await import('./paragraphs.mjs')
      await checkDocument(page)
      await checkParagraphs(page)
    },
  ],
  [
    '表格',
    async page => {
      const { checkLongRow } = await import('./long-row.mjs')
      await checkTableLayout(page)
      await checkLongRow(page)
      await checkTableViewer(page)
    },
  ],
  ['工作表', async page => (await import('./sheet.mjs')).checkSheet(page)],
  ['图文样例', async page => (await import('./illustrated.mjs')).checkIllustrated(page)],
  ['中文排版', async page => (await import('./typography.mjs')).checkTypography(page)],
  ['编号', async page => (await import('./numbering.mjs')).checkNumbering(page)],
  ['分节', async page => (await import('./sections.mjs')).checkSections(page)],
  ['页眉页脚', async page => (await import('./sections.mjs')).checkHeaders(page)],
  ['工作表图片', async page => (await import('./sheet-images.mjs')).checkSheetImages(page)],
  ['条件格式', async page => (await import('./sheet-conditions.mjs')).checkSheetConditions(page)],
  ['DOCX 折线图', async page => (await import('./charts.mjs')).checkCharts(page)],
  ['XLSX 折线图', async page => (await import('./sheet-charts.mjs')).checkSheetCharts(page)],
  ['按需解码', async page => (await import('./lazy-images.mjs')).checkLazyImages(page)],
  ['分批排版', async page => (await import('./batches.mjs')).checkBatches(page)],
  ['容量边界', async page => (await import('./limits.mjs')).checkLimits(page)],
  ['大图文 Word', async page => (await import('./word-images.mjs')).checkWordImages(page)],
  ['正文查找', async page => (await import('./search.mjs')).checkSearch(page)],
  ['定位与续读', async page => (await import('./locations.mjs')).checkLocations(page)],
]

async function runGroup(browser, check) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error))
  try {
    page.setDefaultTimeout(8000)
    // 对照测试必须实际运行目标内核。给共享运行器的首次编译留出时间。
    const query = hasWasm && process.env.GITHUB_ACTIONS ? '?engineWaitMs=5000' : ''
    await page.goto('http://127.0.0.1:' + server.address().port + '/' + query)
    await page.locator('#paper').waitFor({ state: 'visible' })
    const engine = await page.textContent('#engine')
    if (hasWasm && engine !== 'Rust / WebAssembly') {
      const detail = await page.evaluate(async () => {
        const timings = performance
          .getEntriesByType('resource')
          .find(r => r.name.endsWith('/layout.wasm'))
        const response = await fetch('/layout.wasm')
        const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
        return {
          status: response.status,
          elapsed: timings?.duration,
          exports: Object.keys(instance.exports),
        }
      })
      throw Error('WASM 初始化失败 ' + JSON.stringify(detail))
    }
    assert.equal(engine, hasWasm ? 'Rust / WebAssembly' : 'JavaScript')
    await check(page)
  } catch (error) {
    errors.push(error)
  } finally {
    await page.close()
  }
  if (errors.length === 1) {
    throw errors[0]
  }
  if (errors.length) {
    throw new AggregateError(errors)
  }
}

const requested = process.argv.slice(2)
for (const name of requested) {
  if (!groups.some(([group]) => group === name)) {
    throw Error('未知测试组 ' + name)
  }
}
const selected = requested.length ? groups.filter(([name]) => requested.includes(name)) : groups
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
  browser = await engine.launch(engine === chromium ? { channel } : {})
  console.log(channel, browser.version(), hasWasm ? 'WASM' : 'JS')
  let failed = 0
  for (const [name, check] of selected) {
    try {
      await runGroup(browser, check)
      console.log('[通过]', name)
    } catch (error) {
      failed++
      console.error('[失败]', name, error)
      if (process.env.GITHUB_ACTIONS) {
        const causes = error instanceof AggregateError ? error.errors : [error]
        const detail = causes
          .map(e => e.stack || String(e))
          .join('\n')
          .slice(0, 2000)
        const message = detail
          .replaceAll('%', '%25')
          .replaceAll('\r', '%0D')
          .replaceAll('\n', '%0A')
        console.error('::error title=' + channel + ' · ' + name + '::' + message)
      }
    }
  }
  console.log(
    '浏览器测试共 %d 组，通过 %d 组，失败 %d 组',
    selected.length,
    selected.length - failed,
    failed,
  )
  if (failed) {
    process.exitCode = 1
  }
} finally {
  server.close()
  server.closeAllConnections()
  await browser?.close()
}
