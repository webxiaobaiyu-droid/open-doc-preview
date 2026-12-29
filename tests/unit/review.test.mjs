import assert from 'node:assert/strict'
import test from 'node:test'
import { compareCells, compareLines, linesOf } from '../../dist/web/review-diff.js'
import { importNotes } from '../../dist/web/review-notes.js'
import { deployment, urlOptions } from '../../dist/web/config.js'

test('水印只允许合法字段和数值，URL 不承载水印身份', () => {
  const watermark = { text: '内部评审', user: '张三', time: true, angle: -30, opacity: 0.3 }
  assert.deepEqual(deployment({ watermark }).display.watermark, watermark)
  assert.deepEqual(urlOptions(new URLSearchParams('watermark=abc&showReview=false')), {
    showReview: false,
  })
  for (const value of [
    { text: ' ' },
    { text: 'a'.repeat(81) },
    { time: 1 },
    { opacity: 0 },
    { angle: -95 },
    { user: true },
    { unknown: 1 },
  ]) {
    assert.throws(() => deployment({ watermark: { ...watermark, ...value } }))
  }
})

test('批注校验版本、位置、数量和选中原文，丢弃未知字段', () => {
  const position = {
    kind: 'pages',
    format: 'docx',
    page: 1,
    zoom: 'fit',
    x: 0,
    y: 2,
    documentId: 'v1',
  }
  const note = { position, body: '待复核', quote: { offset: 5, text: '一处' } }
  const payload = notes => ({ version: 1, notes })
  assert.deepEqual(importNotes(payload([{ ...note, extra: 3 }]), position), [note])
  for (const invalid of [
    { body: '' },
    { body: 'a'.repeat(1001) },
    { position: { ...position, documentId: 'v2' } },
    { position: { ...position, page: 0 } },
    { quote: { offset: -1, text: 'abc' } },
  ]) {
    assert.throws(() => importNotes(payload([note, { ...note, ...invalid }]), position))
  }
  assert.throws(() => importNotes(payload(Array(101).fill(note)), position))
})

test('正文对比对齐插入和删除，长文重复行仍保留两端原文和顺序', () => {
  const lines = list => list.map((text, i) => ({ text, label: String(i + 1) }))
  const a = lines(['甲', '乙', '丙', '丁', '戊'])
  const b = lines(['新增', '甲', '丙', '改', '戊'])
  assert.deepEqual(
    compareLines(a, b).map(row => [row.left?.text, row.right?.text]),
    [
      [undefined, '新增'],
      ['甲', '甲'],
      ['乙', undefined],
      ['丙', '丙'],
      ['丁', '改'],
      ['戊', '戊'],
    ],
  )
  for (const n of [0, 1, 64, 5000]) {
    const left = lines(Array.from({ length: n }, (_, i) => String(i % 8)))
    const right = lines(Array.from({ length: 3700 }, (_, i) => String(i % 3)))
    const rows = compareLines(left, right)
    assert.deepEqual(
      rows.flatMap(row => row.left ?? []),
      left,
    )
    assert.deepEqual(
      rows.flatMap(row => row.right ?? []),
      right,
    )
  }
})

test('工作簿按可见地址对比，忽略隐藏和被合并覆盖的值', () => {
  const sheet = {
    name: '客户',
    widths: [30, 40, 0],
    heights: [22, 0],
    cols: 3,
    rows: 2,
    merges: [{ r: 0, c: 0, r2: 0, c2: 1 }],
    cells: new Map([
      ['0,0', { text: 'A' }],
      ['0,1', { text: '覆盖' }],
      ['0,2', { text: '隐藏列' }],
      ['1,0', { text: '隐藏行' }],
    ]),
  }
  const lines = linesOf({ kind: 'sheets', book: { sheets: [sheet] } })
  assert.deepEqual(lines, [{ label: '客户!A1', text: 'A' }])
  assert.deepEqual(
    compareCells(lines, [{ label: '客户!B1', text: 'C' }, ...lines]).map(row => row.changed),
    [false, true],
  )
  assert.throws(() => linesOf({ kind: 'pages', pages: [{ rows: [] }] }), /没有可对比/)
})
