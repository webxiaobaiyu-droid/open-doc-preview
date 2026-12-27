import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { openCfb } from '../web/cfb.js'
import { parseDoc } from '../web/doc.js'
import { makeCfb } from './cfb.mjs'
import { hasWasm } from './server.mjs'

const byte = n => Buffer.from([n])
const short = n => Buffer.from([n, n >>> 8])
const long = n => Buffer.from([n, n >>> 8, n >>> 16, n >>> 24])
const join = (...parts) => Buffer.concat(parts)
const shorts = (...values) => Buffer.concat(values.map(short))
const sized = data => join(short(data.length), data)

// 每个 FKP 的属性从页尾向前填，BX 按双字节寻址。PAPX 有奇偶两种长度编码。
function writeFkp(word, page, start, ranges, paragraph) {
  const fkp = word.subarray(512 * page, 512 * (page + 1))
  fkp[511] = ranges.length
  fkp.writeUInt32LE(start)
  let offset = 510
  const positions = (ranges.length + 1) * 4
  for (const [i, [end, data]] of ranges.entries()) {
    fkp.writeUInt32LE(end, 4 + 4 * i)
    if (!data) {
      continue
    }
    let record = join(byte(data.length), data)
    if (paragraph) {
      const papx = join(short(0), data)
      const size = Math.ceil(papx.length / 2)
      record = join(papx.length % 2 ? byte(size) : Buffer.from([0, size]), papx)
    }
    offset -= record.length + (record.length % 2)
    record.copy(fkp, offset)
    fkp[positions + i * (paragraph ? 13 : 1)] = offset / 2
  }
  assert.ok(offset >= positions + ranges.length * (paragraph ? 13 : 1))
  return join(long(start), long(ranges.at(-1)[0]), long(page))
}

// 两行使用不同数量的物理单元格，首列纵向合并，首行第二格横跨两列。
const inTable = join(short(0x2416), byte(1))
function row(edges, flags, crossPage) {
  const count = edges.length - 1
  const cells = Buffer.alloc(20 * count)
  cells.writeUInt16LE(flags)
  if (crossPage) {
    // 首格与续格的边框颜色不同，分页处应当只重画表格外框。
    cells.set([12, 1, flags === 0xe0 ? 6 : 2, 0], 8)
    cells.set([12, 1, 4, 0], flags === 0xe0 ? 4 : 12)
  }
  const grid = join(byte(count), shorts(...edges), cells)
  const borders = Buffer.alloc(24, Buffer.from([6, 1, 1, 0]))
  if (crossPage) {
    borders.set([12, 1, 2, 0], 0)
    borders.set([12, 1, 6, 0], 8)
  }
  return join(
    inTable,
    short(0x2417),
    byte(1),
    shorts(0xd608, grid.length + 1),
    grid,
    shorts(0x9407, crossPage ? -5400 : -600),
    short(0xd605),
    byte(borders.length),
    borders,
  )
}

function picture(kind, instance, payload) {
  const record = (type, flags, data) => join(short(flags), short(type), long(data.length), data)
  const blip = record(kind, instance << 4, join(Buffer.alloc(16), payload))
  const fbse = Buffer.alloc(36)
  fbse[0] = fbse[1] = kind === 0xf01e ? 6 : 3
  fbse.writeUInt32LE(blip.length, 20)
  fbse.writeUInt32LE(1, 24)
  const shape = record(0xf004, 15, Buffer.alloc(0))
  const container = record(0xf007, (fbse[0] << 4) | 2, join(fbse, blip))
  const header = Buffer.alloc(68)
  header.writeUInt32LE(68 + shape.length + container.length)
  header.writeUInt16LE(68, 4)
  header.writeUInt16LE(100, 6)
  header.set(shorts(600, 300, 1000, 1000), 28)
  return join(header, shape, container)
}

// 自制 WMF，分别写两个文本记录，验证嵌入对象的上下标没有被拼成单行。
function formula() {
  const label = (ch, y, x) => join(long(7), shorts(0x0521, 1, ch.charCodeAt(0), y, x))
  const records = join(
    long(5),
    shorts(0x020c, 20, 40),
    label('x', 7, 2),
    label('2', 0, 11),
    long(3),
    short(0),
  )
  const wmf = join(
    shorts(1, 9, 0x300),
    long(9 + records.length / 2),
    short(0),
    long(7),
    short(0),
    records,
  )
  const packed = deflateSync(wmf)
  return picture(
    0xf01b,
    0x216,
    join(long(wmf.length), Buffer.alloc(24), long(packed.length), byte(0), byte(254), packed),
  )
}

export function docLayoutSample(png, crossPage = false) {
  const word = Buffer.alloc(4096)
  const start = 1024
  const firstRow = sized(row([0, 1800, 5400], crossPage ? 0xe0 : 0x60, crossPage))
  const bitmap = picture(0xf01e, 0x6e0, join(byte(255), png))
  const data = join(firstRow, bitmap, formula())
  const list = join(short(0x260a), byte(0), short(0x460b), short(1))
  const toc = [
    '\x13 TOC \x14分区统计\t\x13 PAGEREF section \x1412\x15\x15\r',
    join(shorts(0x840f, 300, 0xc60d), byte(5), byte(0), byte(1), short(5400), byte(10)),
  ]
  const paragraphs = [
    crossPage ? toc : ['分区统计\r', join(short(0x2403), byte(1))],
    ['场地\r', inTable],
    ['位置\x07', inTable],
    ['次数\x07', inTable],
    ['\x07', join(short(0x6646), long(0))],
    ['\x07', inTable],
    ['日间\x07', inTable],
    ['夜间\x07', inTable],
    ['\x07', row([0, 1800, 3600, 5400], 0x20, crossPage)],
    ['注记\f'],
    ['图例\r', list],
    ['说明\r', list],
    ['\x01\x13 EMBED Drawing \x14\x01\x15\r'],
  ]
  const body = paragraphs.map(([text]) => text).join('')
  const footer = '第\x13 PAGE \x1499\x15页\r\r'
  const text = body + footer
  const fc = cp => start + cp * 2
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0xc1, 2)
  word.writeUInt32LE(start, 24)
  word.writeUInt32LE(fc(text.length), 28)
  word.writeUInt16LE(14, 32)
  word.writeUInt16LE(22, 62)
  word.writeUInt32LE(word.length, 64)
  word.writeUInt32LE(body.length, 76)
  word.writeUInt32LE(footer.length, 84)
  word.writeUInt16LE(93, 152)
  word.write(text, start, 'utf16le')
  const table = []
  let offset = 0
  function part(index, bytes, length = bytes.length) {
    word.writeUInt32LE(offset, 154 + 8 * index)
    word.writeUInt32LE(length, 158 + 8 * index)
    table.push(bytes)
    offset += bytes.length
  }
  part(33, join(byte(2), long(16), long(0), long(text.length), short(0), long(start), short(0)))
  let cp = 0
  const pap = paragraphs.map(([s, props]) => {
    cp += s.length
    return [fc(cp), props]
  })
  part(13, writeFkp(word, 4, start, pap, true))
  const font = Buffer.from('Arial\0', 'utf16le')
  part(15, join(short(1), short(0), byte(39 + font.length), Buffer.alloc(39), font))
  const title = join(short(0x0835), byte(1), shorts(0x4a43, 36, 0x4a50, 0))
  const pic = offset => join(short(0x6a03), long(offset), short(0x0855), byte(1))
  const image = body.indexOf('\x01')
  const math = body.lastIndexOf('\x01')
  const chp = [
    [pap[0][0], title],
    [fc(image)],
    [fc(image + 1), pic(firstRow.length)],
    [fc(math)],
    [fc(math + 1), pic(firstRow.length + bitmap.length)],
    [fc(text.length)],
  ]
  part(12, writeFkp(word, 5, start, chp, false))

  function section(offset, margin) {
    const props = shorts(0xb01f, 9000, 0xb020, 12000, 0xb021, margin, 0x9023, margin)
    sized(props).copy(word, offset)
    return join(short(0), long(offset), Buffer.alloc(6))
  }
  part(
    6,
    join(
      long(0),
      long(body.indexOf('\f') + 1),
      long(text.length),
      section(3072, 900),
      section(3136, 1200),
    ),
  )
  // 只有首节给出默认页脚，第二节继承它，但 PAGE 域应重新求值。
  part(11, join(Buffer.alloc(40), ...Array(9).fill(long(footer.length)), long(footer.length + 2)))
  const lst = join(short(1), long(7), Buffer.alloc(22), short(1))
  const level = join(long(3), Buffer.alloc(11), byte(1), Buffer.alloc(12), shorts(2, 0, 46))
  part(73, join(lst, level), lst.length)
  part(74, join(long(1), long(7), Buffer.alloc(16)))
  return makeCfb({ WordDocument: word, '0Table': Buffer.concat(table), Data: data })
}

export async function checkDocLayout(page) {
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#217bad'
    ctx.fillRect(0, 0, 2, 2)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  const bytes = docLayoutSample(Buffer.from(png))
  const doc = parseDoc(bytes)
  const [title, table] = doc.blocks
  assert.equal(title.align, 'center')
  assert.equal(title.runs[0].size, 24)
  assert.equal(title.runs[0].bold, true)
  assert.equal(title.runs[0].font, 'Arial')
  assert.equal(table.type, 'table')
  assert.deepEqual(table.grid, [120, 120, 120])
  assert.equal(table.rows.length, 2)
  assert.equal(table.rows[0].cells[0].paragraphs.length, 2)
  assert.equal(table.rows[0].cells[1].colSpan, 2)
  assert.equal(table.rows[0].cells[0].vMerge, 'restart')
  assert.equal(table.rows[1].cells[0].vMerge, 'continue')
  assert.deepEqual(
    doc.sections.map(s => [s.page.left, s.page.top]),
    [
      [60, 60],
      [80, 80],
    ],
  )
  assert.deepEqual(
    doc.blocks.flatMap(b => b.runs?.filter(r => r.marker).map(r => r.text) || []),
    ['3.', '4.'],
  )
  assert.equal(doc.images.length, 1)
  assert.deepEqual([...doc.images[0].bytes], png)
  const pictures = doc.blocks.at(-1).runs.filter(r => r.image)
  assert.equal(pictures.length, 2)
  assert.deepEqual(
    pictures[1].image.metafile.items.map(item => [item.text, item.y]),
    [
      ['x', 7],
      ['2', 0],
    ],
  )

  // 损坏的 PICF 不能越过本记录搜索后面的图片，也不能导致余下正文丢失。
  const file = openCfb(bytes)
  const data = Buffer.from(file.get('Data'))
  const firstPic = 2 + data.readUInt16LE(0)
  data.writeUInt32LE(data.length + 1, firstPic)
  const damaged = parseDoc(
    makeCfb({ WordDocument: file.get('WordDocument'), '0Table': file.get('0Table'), Data: data }),
  )
  assert.equal(damaged.images.length, 0)
  assert.ok(damaged.blocks.at(-1).runs.some(r => r.image?.metafile))
  assert.ok(damaged.warnings.length)

  const results = await page.evaluate(
    async ({ bytes, wasm }) => {
      const { parseDoc } = await import('/doc.js')
      const { pictureStore } = await import('/docx-images.js')
      const { layout, fallback, paint } = await import('/layout.js')
      const doc = parseDoc(new Uint8Array(bytes))
      const store = pictureStore(doc)
      await store.prepare()
      const engines = [fallback()]
      if (wasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const results = engines.map(engine => {
        const pages = layout(doc, engine)
        const canvas = document.createElement('canvas')
        paint(canvas, pages[1], 1)
        const ctx = canvas.getContext('2d')
        const row = pages[1].rows.find(r => r.items.some(i => i.image))
        const [png, wmf] = row.items.filter(i => i.image)
        const pixels = i =>
          ctx.getImageData(
            ((i.x + 2) * canvas.width) / pages[1].width,
            ((row.baseline - i.height + 2) * canvas.height) / pages[1].height,
            i.width - 4,
            i.height - 4,
          ).data
        return {
          size: pages.map(p => [p.width, p.height]),
          footer: pages.map(p =>
            p.rows
              .filter(r => r.region === 'footer')
              .flatMap(r => r.items.map(i => i.text))
              .join(''),
          ),
          text: pages.map(p => p.rows.flatMap(r => r.items.map(i => i.text)).join('')),
          cells: pages[0].cells.map(c => [c.x, c.width, c.height, c.borders.top?.width]),
          color: [...pixels(png).slice(0, 4)],
          ink: pixels(wmf).some(value => value < 128),
        }
      })
      store.close()
      return results
    },
    { bytes: [...bytes], wasm: hasWasm },
  )
  const [js, wasm] = results
  if (wasm) {
    assert.deepEqual(wasm, js)
  }
  assert.deepEqual(js.size, [
    [600, 800],
    [600, 800],
  ])
  assert.deepEqual(js.footer, ['第1页', '第2页'])
  assert.match(js.text[0], /分区统计场地位置次数日间夜间注记/)
  assert.match(js.text[1], /3\.\s*图例4\.\s*说明/)
  assert.doesNotMatch(js.text[1], /EMBED|Drawing/)
  assert.deepEqual(js.cells, [
    [60, 120, 80, 1],
    [180, 240, 40, 1],
    [180, 120, 40, 1],
    [300, 120, 40, 1],
  ])
  assert.deepEqual(js.color, [33, 123, 173, 255])
  assert.ok(js.ink, 'WMF 预览须实际绘制到画布')
}
