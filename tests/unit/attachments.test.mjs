import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCsv } from '../../dist/web/csv.js'
import { parseImage } from '../../dist/web/image.js'
import { decodeText } from '../../dist/web/text-encoding.js'
import { defaults, MiB, restrictLimits } from '../../dist/web/file-limits.js'
import { deployment, createSettings } from '../../dist/web/config.js'
import { formatOf } from '../../dist/web/formats.js'
import { indexSheet, findCells } from '../../dist/web/grid-index.js'
import { rangeText } from '../../dist/web/grid-copy.js'
import { rgbaPng } from '../helpers/png.mjs'

const signal = new AbortController().signal
const csv = (text, limits = {}) => parseCsv(Buffer.from(text), signal, { ...defaults, ...limits })

test('TXT 和 CSV 按 BOM 解码，规范换行，严格拒绝错误的编码声明、控制字符和空文档', () => {
  const message = '步道 😀\r\n01\r02\n'
  for (const format of ['txt', 'csv']) {
    for (const data of [
      Buffer.from(message),
      Buffer.from('\ufeff' + message),
      Buffer.from('\ufeff' + message, 'utf16le'),
      Buffer.from('\ufeff' + message, 'utf16le').swap16(),
    ]) {
      assert.deepEqual(decodeText(data, format), { text: '步道 😀\n01\n02\n', warnings: [] })
    }
    const chinese = decodeText(Buffer.from('d6d0cec4', 'hex'), format)
    assert.equal(chinese.text, '中文')
    assert.match(chinese.warnings[0], /GB18030/)
    for (const data of [
      [],
      [255],
      [255, 254, 1],
      [239, 187, 191, 214, 208],
      ' \n',
      'x\u0000y',
      '%PDF-1.7',
      'PK\x03\x04',
    ]) {
      assert.throws(() => decodeText(Buffer.from(data), format), { code: 'INVALID_DOCUMENT' })
    }
  }
})

test('CSV 双引号、跨行字段、末尾空格、空行、不等宽记录与复制时的公式保护', async () => {
  const { sheets, warnings } = await csv(
    '\ufeff编号,说明,值,\r\n001,"步道, ""北""\r\n入口",=1+1,\r\n\n -3 ,+5,尾部 ',
  )
  assert.deepEqual(warnings, [])
  const [sheet] = sheets
  assert.deepEqual([sheet.name, sheet.rows, sheet.cols, sheet.cells.size], ['CSV', 4, 4, 9])
  assert.equal(sheet.cells.get('1,1').text, '步道, "北"\n入口')
  assert.equal(sheet.cells.get('3,2').text, '尾部 ')
  assert.equal(findCells(sheets, '入口')[0].address, 'B2')
  assert.equal(
    rangeText(indexSheet(sheet), { r: 1, c: 0, r2: 3, c2: 3 }),
    '001\t"步道, ""北""\n入口"\t\'=1+1\t\n\t\t\t\n\' -3 \t+5\t尾部 \t',
  )
  for (const row of ['1,,', ',,\n', '"",,\r', '1,"2,3",4']) {
    const [model] = (await csv(row)).sheets
    assert.deepEqual([model.rows, model.cols], [1, 3])
  }
  for (const bad of ['"未闭合', '未"转义', '"额外"字符', '"a""']) {
    await assert.rejects(csv(bad), /引号/)
  }
})

test('CSV 单格、空字段、列数、总文本和字节额度包含边界，分批解析可取消', async () => {
  await csv('1,,', { maxCells: 3 })
  await assert.rejects(csv('1,,', { maxCells: 2 }), /单元格/)
  await csv(','.repeat(16383))
  await assert.rejects(csv(','.repeat(16384)), /16384/)
  await csv('"' + '""'.repeat(32767) + '"')
  await assert.rejects(csv('a'.repeat(32768)), /32767/)
  const large = ('a'.repeat(32000) + '\n').repeat(250)
  await csv(large)
  await assert.rejects(csv(large + 'x'), /800 万/)
  const limits = restrictLimits(defaults, { fileLimitsMiB: { csv: 3 / MiB } })
  await csv('1,2', limits)
  await assert.rejects(csv('1,23', limits), { code: 'FILE_TOO_LARGE' })
  const controller = new AbortController()
  const pending = parseCsv(Buffer.from('abc,012\n'.repeat(20000)), controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('JPEG 别名共用白名单及大小上限，未注册的格式不回退为文本或图片', () => {
  const limits = restrictLimits(defaults, { allowedFormats: ['jpg'], fileLimitsMiB: { jpg: 1 } })
  for (const extension of ['jPg', 'JPEG']) {
    assert.equal(formatOf('a.' + extension, MiB, limits).extension, 'jpg')
    assert.throws(() => formatOf('a.' + extension, MiB + 1, limits), { code: 'FILE_TOO_LARGE' })
  }
  assert.throws(() => formatOf('a.png', 1, limits), { code: 'UNSUPPORTED_FORMAT' })
  assert.equal(formatOf('a.JsOn', 1).extension, 'json')
  for (const extension of ['svg', 'jsonl', 'zip', 'ofd', 'html', 'png.exe']) {
    assert.throws(() => formatOf('a.' + extension, 1), { code: 'UNSUPPORTED_FORMAT' })
  }
})

test('独立图片按切片检查源像素，拒绝超长边、损坏文件和错误扩展名', async () => {
  const png = rgbaPng([20, 40, 60], 10, 12)
  const padded = Buffer.concat([Buffer.alloc(3), png, Buffer.alloc(5)]).subarray(3, -5)
  await assert.rejects(
    parseImage(padded, 'png', signal, { ...defaults, maxImagePixels: 119 }),
    /像素/,
  )
  for (const format of ['jpg', 'gif', 'webp', 'bmp']) {
    await assert.rejects(parseImage(png, format, signal), /扩展名/)
  }
  for (const format of ['jpg', 'gif', 'webp', 'bmp', 'png']) {
    await assert.rejects(parseImage(png.subarray(0, 13), format, signal), {
      code: 'INVALID_DOCUMENT',
    })
  }
  const wide = rgbaPng([0, 0, 0], 16385, 1)
  await assert.rejects(parseImage(wide, 'png', signal), /16384/)
  png[41] ^= 1
  await assert.rejects(parseImage(png, 'png', signal), /损坏/)
})

test('保留旧部署的显式白名单，单次请求不能重新开放附件或提高限额', () => {
  const old = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf', 'md']
  const settings = createSettings(deployment({ limits: { allowedFormats: old } }), {})
  assert.deepEqual(settings.limits().allowedFormats, old)
  assert.throws(() => formatOf('表.csv', 10, settings.limits({ allowedFormats: ['csv'] })), {
    code: 'UNSUPPORTED_FORMAT',
  })
  const updated = createSettings(
    deployment({
      demo: 'image',
      limits: { allowedFormats: ['jpg', 'csv', 'txt', 'png'], fileLimitsMiB: { png: 1 } },
    }),
    { limits: { allowedFormats: ['csv', 'png'] } },
  )
  assert.deepEqual(updated.limits().allowedFormats, ['csv', 'png'])
  assert.throws(() => formatOf('图.png', MiB + 1, updated.limits({ fileLimitsMiB: { png: 3 } })), {
    code: 'FILE_TOO_LARGE',
  })
  assert.throws(() => deployment({ limits: { allowedFormats: ['jpeg'] } }))
})
