import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreviewError } from '../../dist/web/errors.js'
import { readFile } from 'node:fs/promises'
import {
  checkFileSize,
  fileLimitsMiB,
  MiB,
  defaults,
  restrictLimits,
} from '../../dist/web/file-limits.js'
import { address } from '../../dist/web/grid-index.js'
import { formatNumber } from '../../dist/web/xlsx-format.js'

test('数字格式把货币、引号和转义当作字面量', () => {
  const usd = new Map([[0, '[$USD-409]#,##0.00']])
  assert.equal(formatNumber('1234.56', 0, usd, false), 'USD1,234.56')
  assert.equal(formatNumber('-1234.56', 0, usd, false), '-USD1,234.56')
  assert.equal(formatNumber('0', 0, usd, false), 'USD0.00')
  assert.equal(formatNumber('12.5', 0, new Map([[0, '0.00" 元"']]), false), '12.50 元')
  assert.equal(formatNumber('12.5', 0, new Map([[0, '0.00\\元']]), false), '12.50元')
})

test('数字格式按正数、负数和零分别取段，并保留百分号与科学计数法', () => {
  const signed = new Map([[0, '0.00;[Red]-0.00']])
  assert.equal(formatNumber('12', 0, signed, false), '12.00')
  assert.equal(formatNumber('-12', 0, signed, false), '-12.00')
  assert.equal(formatNumber('0', 0, new Map([[0, '#,##0.00;(#,##0.00);"-"']]), false), '-')
  assert.equal(formatNumber('0.5', 9, new Map(), false), '50%')
  assert.equal(formatNumber('1234', 11, new Map(), false), '1.23E+03')
  assert.equal(formatNumber('abc', 0, new Map([[0, '0.00']]), false), 'abc')
  assert.equal(formatNumber('', 0, new Map([[0, '0.00']]), false), '')
})

test('日期格式按 1900 与 1904 纪元换算，未知格式保留原值', () => {
  assert.equal(formatNumber('45000', 14, new Map(), false), '3/15/23')
  assert.equal(formatNumber('45000', 50, new Map(), false), '2023/3/15')
  assert.equal(formatNumber('45000', 14, new Map(), true), '3/16/27')
  assert.equal(formatNumber('45000', 999, new Map(), false), '45000')
})

test('文件上限对每种格式恰好等于上限时放行，超出一字节即拒绝', () => {
  for (const [format, limit] of Object.entries(fileLimitsMiB)) {
    assert.doesNotThrow(() => checkFileSize(format, limit * MiB))
    assert.throws(
      () => checkFileSize(format, limit * MiB + 1),
      error => error instanceof PreviewError && error.code === 'FILE_TOO_LARGE',
    )
  }
})

test('列标在同一字母组内进位', () => {
  assert.deepEqual(
    [0, 25, 26, 51, 52, 701, 702].map(column => address(column)),
    ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA'],
  )
  assert.equal(address(0, 0), 'A1')
  assert.equal(address(2, 9), 'C10')
})

test('部署配置单独扩展字数上限，实例和单次打开保留各自限制', async () => {
  const config = JSON.parse(
    await readFile(new URL('../../dist/web/config.json', import.meta.url), 'utf8'),
  )
  assert.equal(defaults.maxCharacters, 150000)
  assert.deepEqual(config.limits, { ...defaults, maxCharacters: 250000 })
  assert.equal(restrictLimits(config.limits, { maxCharacters: 150000 }).maxCharacters, 150000)
  assert.equal(restrictLimits(config.limits, { maxCharacters: 300000 }).maxCharacters, 250000)
  const instance = restrictLimits(defaults, {
    allowedFormats: ['pdf', 'md'],
    fileLimitsMiB: { pdf: 2 },
    maxPages: 10,
  })
  const once = restrictLimits(instance, {
    allowedFormats: ['pdf', 'ppt'],
    fileLimitsMiB: { pdf: 0.5 },
    maxPages: 20,
  })
  assert.deepEqual(once.allowedFormats, ['pdf'])
  assert.equal(once.maxPages, 10)
  assert.doesNotThrow(() => checkFileSize('pdf', MiB / 2, once))
  assert.throws(() => checkFileSize('pdf', MiB / 2 + 1, once), { code: 'FILE_TOO_LARGE' })
  assert.throws(() => checkFileSize('md', 1, once), { code: 'UNSUPPORTED_FORMAT' })
  assert.doesNotThrow(() => checkFileSize('md', 1, instance))
  assert.equal(instance.fileLimitsMiB.pdf, 2)
  assert.equal(defaults.fileLimitsMiB.pdf, 100)
})
