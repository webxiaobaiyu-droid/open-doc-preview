import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreviewError } from '../web/errors.js'
import { checkFileSize, fileLimitsMiB, MiB } from '../web/file-limits.js'
import { address } from '../web/grid-index.js'
import { formatNumber } from '../web/xlsx-format.js'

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
