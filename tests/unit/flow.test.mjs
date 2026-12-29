import assert from 'node:assert/strict'
import test from 'node:test'
import { createLayoutEngine, KEEP_LINES, KEEP_NEXT, WIDOW_CONTROL } from '../../dist/web/flow.js'

const { fitLines, fitMeasured, fitRows } = createLayoutEngine()

function paragraph(width, height, line, indent = 0) {
  const engine = createLayoutEngine()
  engine.reset(width, height)
  engine.paragraph(line, indent)
  return engine
}

test('悬挂缩进允许首行伸到正文左侧，后续行按新宽度断行', () => {
  const e = paragraph(120, 100, 20, -10)
  e.setWidth(90)
  assert.equal(e.place(45), -10)
  assert.equal(e.place(55), 35)
  assert.equal(e.place(45), 0)
  assert.equal(e.top(), 20)
  assert.equal(e.place(50), 0)
  assert.equal(e.top(), 40)
})

test('段中不分页仅在整段能排入新页时生效', () => {
  assert.equal(fitLines(30, 80, 20, 3, KEEP_LINES, 0), 0)
  assert.equal(fitLines(30, 80, 20, 7, KEEP_LINES, 0), 1)
  assert.equal(fitLines(60, 80, 20, 3, KEEP_LINES, 0), 3)
})

test('混排段落使用实测高度判断是否整段移至新页', () => {
  assert.equal(fitMeasured(60, 100, 70, 2, 1, 50, KEEP_LINES, 0), 0)
  assert.equal(fitMeasured(100, 100, 70, 2, 2, 50, KEEP_LINES, 0), 2)
  assert.equal(fitMeasured(60, 100, 110, 2, 1, 90, KEEP_LINES, 0), 1)
})

test('与下段同页时按当前段末行的实际高度预留空间', () => {
  assert.equal(fitMeasured(90, 100, 90, 2, 2, 20, KEEP_NEXT, 40), 1)
  assert.equal(fitMeasured(90, 100, 90, 2, 2, 70, KEEP_NEXT, 40), 2)
  assert.equal(fitMeasured(70, 100, 70, 2, 2, 50, KEEP_NEXT, 30), 0)
})

test('混排行高按可容纳行数处理孤行和超高首行', () => {
  assert.equal(fitMeasured(40, 100, 100, 4, 1, 20, WIDOW_CONTROL, 0), 0)
  assert.equal(fitMeasured(80, 100, 100, 4, 3, 20, WIDOW_CONTROL, 0), 2)
  assert.equal(fitMeasured(100, 100, 120, 1, 0, 120, KEEP_LINES, 0), 1)
  assert.equal(fitMeasured(100, 100, 0, 0, 0, 0, 0, 0), 0)
})

test('分页时避免在任一页单留一行', () => {
  assert.equal(fitLines(20, 100, 20, 5, WIDOW_CONTROL, 0), 0)
  assert.equal(fitLines(80, 100, 20, 5, WIDOW_CONTROL, 0), 3)
  assert.equal(fitLines(40, 100, 20, 3, WIDOW_CONTROL, 0), 0)
  assert.equal(fitLines(40, 100, 20, 4, WIDOW_CONTROL, 0), 2)
})

test('给下一段预留空间并同时处理孤行', () => {
  assert.equal(fitLines(40, 100, 20, 1, KEEP_NEXT, 25), 0)
  assert.equal(fitLines(45, 100, 20, 1, KEEP_NEXT, 25), 1)
  assert.equal(fitLines(100, 100, 20, 5, KEEP_NEXT, 25), 4)
  assert.equal(fitLines(100, 100, 20, 5, KEEP_NEXT | WIDOW_CONTROL, 25), 3)
})

test('即使分页条件冲突，新页也能接收至少一行', () => {
  for (let flags = 0; flags < 8; flags++) {
    for (let lines = 1; lines <= 15; lines++) {
      for (const height of [0, 12, 35, 80]) {
        const count = fitLines(height, height, 20, lines, flags, 50)
        assert.ok(count >= 1 && count <= lines)
      }
    }
  }
})

test('表格行移到新页时计入重复表头', () => {
  assert.equal(fitRows(60, 100, 60, 20), 1)
  assert.equal(fitRows(60, 100, 80, 20), 0)
  assert.equal(fitRows(60, 100, 81, 20), 2)
  assert.equal(fitRows(100, 100, 120, 0), 2)
})

test('恰好排满后换行，区分自动换页和手动分页', () => {
  const e = paragraph(100, 40, 20, 10)
  assert.equal(e.place(60), 10)
  assert.equal(e.place(30), 70)
  assert.equal(e.place(50), 0)
  assert.equal(e.top(), 20)
  e.place(51)
  assert.equal(e.page(), 1)
  assert.equal(e.top(), 0)
  e.pageBreak()
  assert.equal(e.page(), 2)
  assert.equal(e.place(40), 0)
})

test('段间距触发换页后仍保留缩进', () => {
  const e = createLayoutEngine()
  e.reset(80, 50)
  e.spacing(5)
  e.paragraph(20, 0)
  assert.equal(e.top(), 5)
  e.newline()
  e.spacing(6)
  e.paragraph(20, 10)
  assert.equal(e.page(), 1)
  assert.equal(e.place(60), 10)
  assert.equal(e.top(), 0)
})

test('超高行每次断行只翻一页', () => {
  const e = paragraph(50, 10, 20)
  e.place(55)
  assert.equal(e.page(), 0)
  e.place(15)
  assert.equal(e.page(), 1)
  assert.equal(e.place(35), 15)
  assert.equal(e.page(), 1)
})

test('多份文档交替排版时，重置和换页互不影响', () => {
  const a = paragraph(100, 40, 20, 5)
  const b = paragraph(30, 30, 10)
  assert.equal(a.place(60), 5)
  b.place(30)
  b.place(10)
  assert.equal(a.place(35), 65)
  a.pageBreak()
  a.reset(40, 60)
  assert.equal(b.top(), 10)
  assert.equal(b.place(20), 10)
  assert.equal(a.page(), 0)
  assert.equal(a.top(), 0)
})

test('断行和分页只容忍微小的亚像素误差', () => {
  const e = paragraph(100, 40, 20)
  e.place(90)
  assert.equal(e.place(10.00000005), 90)
  assert.equal(e.place(0.0000002), 0)
  assert.equal(fitRows(60, 100, 60.00000005, 20), 1)
  assert.equal(fitRows(60, 100, 60.0000002, 20), 0)
  assert.equal(fitLines(19.99999995, 100, 20, 3, 0, 0), 1)
  assert.equal(fitLines(19.9999998, 100, 20, 3, 0, 0), 0)
})
