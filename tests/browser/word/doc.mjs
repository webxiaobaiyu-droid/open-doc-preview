import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { docSample } from '../../../fixtures/word/doc.mjs'
import { openCfb } from '../../../dist/web/cfb.js'
import { parseDoc } from '../../../dist/web/doc.js'
import { checkCfb, makeCfb } from '../../helpers/cfb.mjs'
import { checkDocLayout } from './doc-layout.mjs'
import { mime } from '../../helpers/server.mjs'

// 构造含两个片段的 CLX，磁盘中 Unicode 先于单字节文本，逻辑顺序相反。
// 第二片段包含非正文内容，用 ccpText 截断。Prc 应被跳过。
function mixedDoc(body, edit) {
  const prefix = 'River\x92s edge\r'
  const suffix = '页脚不可见\r'
  const first = 2048
  const second = first + (body.length + suffix.length) * 2
  const word = Buffer.alloc(second + prefix.length)
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0xc1, 2)
  word.writeUInt32LE(first, 24)
  word.writeUInt32LE(word.length, 28)
  word.writeUInt16LE(14, 32)
  word.writeUInt16LE(22, 62)
  word.writeUInt32LE(prefix.length + body.length, 76)
  word.writeUInt16LE(93, 152)
  word.write(body + suffix, first, 'utf16le')
  word.write(prefix, second, 'latin1')
  const table = Buffer.alloc(38)
  table.set([1, 2, 0, 0, 0, 2])
  table.writeUInt32LE(28, 6)
  table.writeUInt32LE(prefix.length, 14)
  table.writeUInt32LE(prefix.length + body.length + suffix.length, 18)
  table.writeUInt32LE(0x40000000 + second * 2, 24)
  table.writeUInt32LE(first, 32)
  word.writeUInt32LE(table.length, 422)
  edit?.(word, table)
  return makeCfb({ WordDocument: word, '0Table': table })
}

function checkStructure() {
  checkCfb()
  const doc = parseDoc(docSample())
  assert.equal(doc.blocks.length, 10)
  assert.equal(doc.blocks[5].pageBreakBefore, true)
  assert.equal(doc.blocks[2].runs[1].break, 'line')
  const mixed = mixedDoc('域\x13 HYPERLINK "https://example.invalid/"\x14链接\x15\v站点\f末页\r')
  const [title, body] = parseDoc(mixed).blocks
  assert.equal(title.runs[0].text, 'River’s edge')
  assert.deepEqual(body.runs, [
    { text: '域' },
    { text: '链接' },
    { break: 'line' },
    { text: '站点' },
    { break: 'page' },
    { text: '末页' },
  ])
  const broken = edit => parseDoc(mixedDoc('异常样例', edit))
  assert.throws(() => broken(word => word.writeUInt16LE(0x100, 10)), /加密/)
  assert.throws(() => broken(word => word.writeUInt16LE(0x8000, 10)), /加密/)
  assert.throws(() => broken(word => word.writeUInt16LE(0x65, 2)), /Word 97/)
  assert.throws(() => broken(word => word.writeUInt32LE(1000001, 76)), /过多/)
  assert.throws(() => broken(word => word.writeUInt32LE(0xfffffffe, 418)), /损坏/)
  assert.throws(() => broken((_, table) => table.writeUInt32LE(0, 14)), /损坏/)
  assert.throws(() => broken((_, table) => table.writeUInt32LE(0xfffffffe, 32)), /损坏/)
  assert.throws(() => parseDoc(makeCfb({ Workbook: Buffer.alloc(4096) })), /格式/)
  return mixed
}

// 真实 DOC 的正文和索引重装到完整的 50 MiB 复合文档中，扩展 WordDocument 流。
// 共 102400 个 512 字节扇区，扣除文件头、目录、FAT、DIFAT、MiniFAT 和索引小流。
async function checkLargeDoc(page) {
  const source = openCfb(docSample())
  const table = source.get('1Table')
  const sectors = 102400 - 1 - 1 - 800 - 6 - 1 - Math.ceil(table.length / 512)
  const word = Buffer.alloc(sectors * 512)
  word.set(source.get('WordDocument'))
  word.writeUInt32LE(word.length, 64)
  const bytes = makeCfb({ WordDocument: word, '1Table': table })
  assert.equal(bytes.length, 50 * 1024 * 1024)
  assert.equal(openCfb(bytes).get('WordDocument').buffer, bytes.buffer)
  assert.equal(parseDoc(bytes).blocks[5].runs[0].text, '旧码头与轮渡站')
  const dir = mkdtempSync(join(tmpdir(), 'odp-doc-'))
  try {
    const path = join(dir, '大流.doc')
    writeFileSync(path, bytes)
    await page.locator('#file').setInputFiles(path)
    await page.locator('#filename').filter({ hasText: '大流.doc' }).waitFor()
    assert.equal(await page.textContent('#total'), '2')
    await page.click('#next')
    assert.match(await page.textContent('#pageText'), /^旧码头与轮渡站/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// 用原始 DOC 加尾部填充验证字节上限。窗口事件与直接调用解析器分别检查，超限时不读取 File。
async function checkLimits() {
  const { parseDoc } = await import('/doc.js')
  const { MiB } = await import('/file-limits.js')
  const sample = await (await fetch('/sample.doc')).arrayBuffer()
  const limit = 50 * MiB
  const data = new Uint8Array(limit + 1)
  data.set(new Uint8Array(sample))
  const blob = new Blob([data])
  const input = document.getElementById('file')
  const filename = document.getElementById('filename')
  const error = document.getElementById('error')
  const results = []
  const read = FileReader.prototype.readAsArrayBuffer
  let reads = 0
  FileReader.prototype.readAsArrayBuffer = function (file) {
    reads++
    return read.call(this, file)
  }
  try {
    for (const size of [limit - 1, limit, limit + 1, sample.byteLength]) {
      let direct
      try {
        direct = parseDoc(data.subarray(0, size)).blocks[0].runs[0].text
      } catch (e) {
        direct = e.message
      }
      const name = size + '.DOC'
      const transfer = new DataTransfer()
      transfer.items.add(new File([blob.slice(0, size)], name))
      const done = new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (!error.hidden || filename.textContent === name) {
            observer.disconnect()
            clearTimeout(timer)
            resolve()
          }
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error('等待打开超时 ' + name))
        }, 10000)
        observer.observe(filename, { childList: true })
        observer.observe(error, { attributes: true, childList: true })
      })
      reads = 0
      const start = performance.now()
      if (size === limit) {
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer }))
      } else {
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      await done
      results.push({
        name: filename.textContent,
        read: reads,
        ms: +(performance.now() - start).toFixed(1),
        direct,
        error: error.hidden ? '' : error.textContent,
        text: document.getElementById('pageText').textContent,
      })
    }
  } finally {
    FileReader.prototype.readAsArrayBuffer = read
  }
  return results
}

export async function checkDoc(page) {
  await checkDocLayout(page)
  const mixed = checkStructure()
  await page.click('#legacy summary')
  await page.click('#docDemo')
  await page.locator('#filename').filter({ hasText: '滨河步道巡查记录.doc' }).waitFor()
  assert.equal(await page.textContent('#engine'), 'JavaScript')
  assert.equal(await page.textContent('#total'), '2')
  assert.equal(await page.locator('#thumbs canvas').count(), 2)
  assert.doesNotMatch(await page.textContent('#help'), /表格转为文本|省略图片/)
  const text = () => page.textContent('#pageText')
  assert.match(await text(), /^滨河步道巡查记录\n清晨 · Riverside Walk/)
  assert.match(await text(), /泛黄。\n桥下有两处台阶/)
  assert.doesNotMatch(await text(), /旧码头/)
  const ink = () =>
    page.locator('#paper').evaluate(canvas => {
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 100 && data[i + 3] > 200) {
          count++
        }
      }
      return count
    })
  assert.ok((await ink()) > 300)
  await page.click('#find')
  await page.fill('#query', '轮渡站')
  assert.equal(await page.textContent('#matchCount'), '1 / 1')
  assert.equal(await page.inputValue('#page'), '2')
  assert.match(await text(), /^旧码头与轮渡站\n傍晚 · Ferry Stop/)
  await page.keyboard.press('Escape')
  await page.click('#zoomIn')
  assert.ok((await ink()) > 300)
  await page.click('#prev')
  assert.equal(await page.inputValue('#page'), '1')

  const upload = (name, buffer) =>
    page.locator('#file').setInputFiles({ name, buffer, mimeType: mime['.doc'] })
  await upload('片段.doc', mixed)
  await page.locator('#filename').filter({ hasText: '片段.doc' }).waitFor()
  assert.equal(await text(), 'River’s edge\n域链接\n站点')
  await page.click('#next')
  assert.equal(await text(), '末页')
  for (const [name, buffer, reason] of [
    ['加密.doc', mixedDoc('隐藏', word => word.writeUInt16LE(0x100, 10)), /加密/],
    ['页数.doc', mixedDoc('\f页'.repeat(300)), /300 页/],
    ['字素.doc', mixedDoc('河'.repeat(150001)), /15 万/],
  ]) {
    await upload(name, buffer)
    await page.locator('#error').waitFor({ state: 'visible' })
    assert.match(await page.textContent('#error'), reason)
    assert.equal(await text(), '末页')
    await page.keyboard.press('Escape')
  }

  await checkLargeDoc(page)
  const results = await page.evaluate(checkLimits)
  const [below, equal, above, recovery] = results
  for (const item of [below, equal, recovery]) {
    assert.equal(item.error, '')
    assert.equal(item.direct, '滨河步道巡查记录')
    assert.match(item.text, /^滨河步道巡查记录/)
    assert.equal(item.read, 1)
  }
  assert.match(above.direct, /DOC.*50 MB/)
  assert.equal(above.error, above.direct)
  assert.equal(above.read, 0)
  assert.equal(above.name, equal.name)
  assert.equal(above.text, equal.text)
  if (process.argv.includes('DOC')) {
    console.log('DOC 低于/等于/超出 50 MiB/恢复（ms）', results.map(item => item.ms).join('/'))
  }
}
