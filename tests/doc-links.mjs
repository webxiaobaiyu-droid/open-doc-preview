import assert from 'node:assert/strict'
import { parseDoc } from '../web/doc.js'
import { makeCfb } from './cfb.mjs'
import { hasWasm } from './server.mjs'

// 目录和内部域使用真实的 Word 97 控制码，超链接代码末尾保留对象标志字符。
export function docLinksSample(variant) {
  let text =
    '目录\r' +
    '\x13 TOC \\o "1-3" \\h \x14附录说明\t\x13 PAGEREF _TocExample \\h \x142\x15\x15\r' +
    '\x13 HYPERLINK \\l "图表注记"\x01\x14前往细节\x15\r' +
    '\x13 HYPERLINK "https://example.invalid/" \\l "图表注记"\x01\x14外站\x15\r' +
    '\x13 HYPERLINK \\l Missing \x14缺失目标\x15\r' +
    '\f附录说明\r' +
    '锚点在此：细节与数据\r' +
    '\x13 HYPERLINK "" \\l Start \x14返回目录\x15\r'
  if (variant === 'nested') {
    text = text
      .replace('2\x15\x15', '2\x15\r目录下一项\t\x13 PAGEREF "detail" \x142\x15\x15')
      .replace('外站', '外站\x13 PAGEREF detail \x14外站页码\x15')
  }
  const names = ['Start', '_TocExample', '图表注记', 'detail']
  const positions = [0, text.indexOf('\f'), text.indexOf('细节与'), text.indexOf('细节与')]
  const start = 1024
  const word = Buffer.alloc(start + 2 * text.length)
  word.writeUInt16LE(0xa5ec)
  word.writeUInt16LE(0xc1, 2)
  word.writeUInt32LE(start, 24)
  word.writeUInt32LE(word.length, 28)
  word.writeUInt16LE(14, 32)
  word.writeUInt16LE(22, 62)
  word.writeUInt32LE(word.length, 64)
  word.writeUInt32LE(text.length, 76)
  word.writeUInt16LE(93, 152)
  word.write(text, start, 'utf16le')
  const parts = []
  let offset = 0
  function part(index, data) {
    word.writeUInt32LE(offset, 154 + 8 * index)
    word.writeUInt32LE(data.length, 158 + 8 * index)
    parts.push(data)
    offset += data.length
  }
  const strings = Buffer.from([255, 255, names.length, 0, 0, 0])
  const header = Buffer.concat([
    strings,
    ...names.flatMap(name => [Buffer.from([name.length, 0]), Buffer.from(name, 'utf16le')]),
  ])
  const starts = Buffer.alloc(8 * names.length + 4)
  const ends = Buffer.alloc(4 * names.length + 4)
  for (const [i, cp] of [...positions, text.length].entries()) {
    starts.writeUInt32LE(cp, 4 * i)
    ends.writeUInt32LE(cp, 4 * i)
    if (i < names.length) {
      starts.writeUInt16LE(i, 4 * (names.length + 1 + i))
    }
  }
  part(21, header)
  part(22, starts)
  part(23, ends)
  const clx = Buffer.alloc(21)
  clx[0] = 2
  clx.writeUInt32LE(16, 1)
  clx.writeUInt32LE(text.length, 9)
  clx.writeUInt32LE(start, 15)
  part(33, clx)
  if (variant === 'offset') {
    word.writeUInt32LE(0xffffffff, 154 + 8 * 22)
  } else if (variant === 'length') {
    header.writeUInt16LE(0xffff, 6)
  }
  return makeCfb({ WordDocument: word, '0Table': Buffer.concat(parts) })
}

export async function checkDocLinks(page) {
  const bytes = docLinksSample()
  const doc = parseDoc(bytes)
  assert.deepEqual(doc.warnings, [])
  const runs = doc.blocks.flatMap(block => block.runs)
  const linked = name =>
    runs
      .filter(run => run.link === name)
      .map(run => run.text)
      .join('')
  assert.equal(linked('_TocExample'), '附录说明\t2')
  assert.equal(linked('图表注记'), '前往细节')
  assert.equal(linked('Start'), '返回目录')
  assert.equal(linked('Missing'), '缺失目标')
  assert.equal(runs.find(run => run.text === '外站').link, undefined)
  const nested = parseDoc(docLinksSample('nested')).blocks.flatMap(block => block.runs)
  assert.equal(nested.find(run => run.text === '附录说明').link, '_TocExample')
  assert.equal(nested.find(run => run.text === '目录下一项').link, 'detail')
  assert.equal(nested.find(run => run.text === '外站页码').link, undefined)
  assert.deepEqual(
    runs.filter(run => run.bookmarks).map(run => [run.text, run.bookmarks]),
    [
      ['目录', ['Start']],
      ['附录说明', ['_TocExample']],
      ['细节与数据', ['图表注记', 'detail']],
    ],
  )
  for (const damage of ['offset', 'length']) {
    const broken = parseDoc(docLinksSample(damage))
    assert.match(broken.warnings.join(''), /书签/)
    assert.equal(broken.blocks.at(-1).runs[0].text, '返回目录')
  }
  const [js, wasm] = await page.evaluate(
    async ({ bytes, wasm }) => {
      const { parseDoc } = await import('/doc.js')
      const { layout, fallback } = await import('/layout.js')
      const engines = [fallback()]
      if (wasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      return engines.map(engine =>
        layout(parseDoc(new Uint8Array(bytes)), engine).map(page => {
          const items = page.rows.flatMap(row => row.items)
          return {
            targets: items.filter(item => item.bookmarks).map(item => [item.text, item.bookmarks]),
            links: items
              .filter(item => item.link)
              .map(item => item.text)
              .join('')
              .replace(/\s/g, ''),
            text: items.map(item => item.text).join(''),
          }
        }),
      )
    },
    { bytes: [...bytes], wasm: hasWasm },
  )
  if (hasWasm) {
    assert.deepEqual(wasm, js)
  }
  assert.equal(js.length, 2)
  assert.deepEqual(js[0].targets, [['目', ['Start']]])
  assert.deepEqual(js[1].targets, [
    ['附', ['_TocExample']],
    ['细', ['图表注记', 'detail']],
  ])
  assert.equal(js[0].links, '附录说明2前往细节缺失目标')
  assert.equal(js[1].links, '返回目录')
  assert.doesNotMatch(js[0].text, /HYPERLINK|PAGEREF|https:/)
}
