import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { strToU8, zipSync } from 'fflate'

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const paragraph = (text, section = '') =>
  '<w:p><w:pPr>' + section + '</w:pPr><w:r><w:t>' + text + '</w:t></w:r></w:p>'
const paper = (w, h, margin, orientation, type = 'nextPage', extra = '') =>
  '<w:sectPr>' +
  extra +
  '<w:type w:val="' +
  type +
  '"/><w:pgSz w:w="' +
  w * 15 +
  '" w:h="' +
  h * 15 +
  '" w:orient="' +
  orientation +
  '"/><w:pgMar w:left="' +
  margin * 15 +
  '" w:top="' +
  margin * 15 +
  '" w:bottom="900" w:right="900" w:header="300" w:footer="300"/></w:sectPr>'

function sample(body, parts = {}) {
  return Buffer.from(
    zipSync({
      ...parts,
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          word +
          '" xmlns:r="' +
          rel +
          '"><w:body>' +
          body +
          '</w:body></w:document>',
      ),
    }),
  )
}

const portrait = paper(680, 920, 60, 'portrait')

async function measure(page, files) {
  const [js, wasm] = await page.evaluate(
    async ({ files, wasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { layout, fallback } = await import('/layout.js')
      const engines = [fallback()]
      if (wasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      return engines.map(engine =>
        files.map(bytes => {
          const doc = parseDocx(new Uint8Array(bytes))
          return {
            warnings: doc.warnings,
            pages: layout(doc, engine).map(p => ({
              size: [p.width, p.height],
              rows: p.rows.map(row => [
                row.items.map(i => i.text).join(''),
                row.items[0].x,
                row.y,
                row.height,
              ]),
            })),
          }
        }),
      )
    },
    { files: files.map(file => [...file]), wasm: hasWasm },
  )
  if (wasm) {
    assert.deepEqual(wasm, js)
  }
  return js
}

export async function checkSections(page) {
  const file = sample(
    paragraph('首节', portrait) +
      paragraph('中节', paper(720, 1120, 48, 'landscape')) +
      paragraph('尾节') +
      paper(760, 1080, 72, 'portrait'),
  )
  const [mixed, continuous, parity] = await measure(page, [
    file,
    sample(
      paragraph('甲', portrait) + paragraph('乙') + paper(680, 920, 60, 'portrait', 'continuous'),
    ),
    sample(
      paragraph('甲', portrait) + paragraph('乙') + paper(680, 920, 60, 'portrait', 'oddPage'),
    ),
  ])
  assert.deepEqual(
    mixed.pages.map(p => p.size),
    [
      [680, 920],
      [1120, 720],
      [760, 1080],
    ],
  )
  assert.deepEqual(
    mixed.pages.map(p => p.rows[0].slice(0, 3)),
    [
      ['首节', 60, 60],
      ['中节', 48, 48],
      ['尾节', 72, 72],
    ],
  )
  assert.deepEqual(mixed.warnings, [])
  assert.equal(continuous.pages.length, 1)
  assert.deepEqual(
    continuous.pages[0].rows.map(r => r[0]),
    ['甲', '乙'],
  )
  assert.deepEqual(
    parity.pages.map(p => p.rows.length),
    [1, 0, 1],
  )
  await page.setInputFiles('#file', {
    name: '分节.docx',
    mimeType: 'application/zip',
    buffer: file,
  })
  await page.locator('#filename', { hasText: '分节.docx' }).waitFor()
  await page.click('#fit')
  assert.deepEqual(
    await page.locator('#thumbs canvas').evaluateAll(nodes => nodes.map(n => n.width > n.height)),
    [false, true, false],
  )
  for (const {
    size: [width, height],
  } of mixed.pages) {
    const view = await page.evaluate(() => {
      const paper = document.querySelector('#paper')
      const ws = document.querySelector('#workspace')
      return [
        paper.clientWidth,
        paper.clientHeight,
        ws.clientWidth - 2 * parseFloat(getComputedStyle(ws).paddingLeft),
      ]
    })
    assert.ok(Math.abs(view[0] / view[1] - width / height) < 0.003)
    assert.ok(view[0] <= view[2] + 1 && view[0] > view[2] - width / 100 - 1)
    if (width !== 760) {
      await page.click('#next')
    }
  }
}

export async function checkHeaders(page) {
  const parts = {}
  const links = []

  function ref(kind, type, index, xml) {
    const name = kind + index
    const tag = kind === 'header' ? 'hdr' : 'ftr'
    parts['word/' + name + '.xml'] = strToU8(
      '<w:' + tag + ' xmlns:w="' + word + '">' + xml + '</w:' + tag + '>',
    )
    links.push(
      '<Relationship Id="' + name + '" Type="' + rel + '/' + kind + '" Target="' + name + '.xml"/>',
    )
    return '<w:' + kind + 'Reference w:type="' + type + '" r:id="' + name + '"/>'
  }

  const fields =
    '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>第</w:t></w:r>' +
    '<w:fldSimple w:instr=" PAGE "><w:r><w:t>99</w:t></w:r></w:fldSimple><w:r><w:t>页/</w:t></w:r>' +
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> NUM</w:instrText></w:r>' +
    '<w:r><w:instrText>PAGES </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:t>88</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
  const one =
    '<w:titlePg/>' +
    ref('header', 'first', 1, paragraph('封面')) +
    ref('header', 'default', 2, paragraph('刊名')) +
    ref('footer', 'default', 1, fields)
  const two = '<w:pgNumType w:start="7"/>'
  const three = ref('header', 'default', 3, paragraph('附录'))
  parts['word/_rels/document.xml.rels'] = strToU8(
    '<Relationships>' + links.join('') + '</Relationships>',
  )
  const file = sample(
    paragraph(
      '正文一</w:t><w:br w:type="page"/><w:t>正文二',
      paper(680, 920, 60, 'portrait', 'nextPage', one),
    ) +
      paragraph('正文三', paper(720, 1120, 60, 'landscape', 'nextPage', two)) +
      paragraph('正文四') +
      paper(680, 920, 60, 'portrait', 'nextPage', three),
    parts,
  )
  const [{ pages, warnings }] = await measure(page, [file])
  assert.deepEqual(warnings, [])
  const ordered = pages.map(p => p.rows.sort((a, b) => a[2] - b[2]))
  assert.deepEqual(
    ordered.map(rows => rows.map(r => r[0])),
    [
      ['封面', '正文一'],
      ['刊名', '正文二', '第2页/4'],
      ['刊名', '正文三', '第7页/4'],
      ['附录', '正文四', '第8页/4'],
    ],
  )
  for (const [i, rows] of ordered.entries()) {
    const [w, h] = pages[i].size
    assert.equal(rows[0][2], 20)
    assert.ok(rows[0][2] + rows[0][3] <= rows[1][2] && rows[1][2] === 60)
    if (i) {
      assert.equal(rows[2][2] + rows[2][3], h - 20)
      assert.ok(rows[2][2] >= h - 60 && rows[2][1] > w / 2 - 65 && rows[2][1] < w / 2)
    }
  }

  const cover = one + '<w:footerReference w:type="first" r:id="footer1"/>'
  const line = '<w:spacing w:lineRule="exact" w:line="300"/>'
  const compact = (type, refs = '') => paper(340, 400, 60, 'portrait', type, refs)
  const narrow = compact('continuous').replace('w:bottom="900"', 'w:bottom="150"')
  const [odd, empty, shared] = await measure(page, [
    sample(
      paragraph('首节', portrait) +
        paragraph('次节') +
        paper(680, 920, 60, 'portrait', 'oddPage', cover + two),
      parts,
    ),
    sample(
      paragraph('', compact('nextPage', cover)) + paragraph('次节') + compact('nextPage'),
      parts,
    ),
    sample(
      paragraph('首节', line + compact('nextPage', cover)) +
        paragraph('续', line).repeat(15) +
        narrow,
      parts,
    ),
  ])
  const labels = doc => doc.pages.map(p => p.rows.toSorted((a, b) => a[2] - b[2]).map(r => r[0]))
  assert.deepEqual(
    { odd: labels(odd), empty: labels(empty), shared: shared.pages.length },
    {
      odd: [['首节'], [], ['封面', '次节', '第7页/3']],
      empty: [
        ['封面', '第1页/2'],
        ['刊名', '次节', '第2页/2'],
      ],
      shared: 2,
    },
  )
  // 共用页面保留第一节的页脚。即使下一节缩小下边距，正文也不能覆盖该页脚。
  const rows = shared.pages[0].rows
  const footer = rows.find(r => r[0] === '第1页/2')
  const continued = rows.filter(r => r[0] === '续')
  assert.ok(footer && continued.length && continued.every(row => row[2] + row[3] <= footer[2]))
  assert.equal(
    labels(shared)
      .flat()
      .filter(text => text === '续').length,
    15,
  )
}
