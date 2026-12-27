import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fallback } from '../web/flow.js'

// 此项专门验证两个内核。未生成 WASM 时直接失败，避免把两次 JS 运行算作对照。
const bytes = await readFile(new URL('../web/layout.wasm', import.meta.url))
const { instance } = await WebAssembly.instantiate(bytes)
const wasm = instance.exports
const js = fallback()
const functions = Object.keys(wasm).filter(key => typeof wasm[key] === 'function')
assert.deepEqual(functions.sort(), Object.keys(js).sort())
for (const name of functions) {
  assert.equal(wasm[name].length, js[name].length, name + ' 参数个数')
}

let comparisons = 0
function compare(name, ...args) {
  assert.equal(wasm[name](...args), js[name](...args), name + '(' + args.join(', ') + ')')
  comparisons++
}

// 每次操作后对照页号和纵坐标，包含悬挂缩进、超宽单元、刚好装满和显式换页。
for (const [name, ...args] of [
  ['reset', 100, 40],
  ['paragraph', 20, -10],
  ['place', 80],
  ['place', 30.00000005],
  ['place', 0.0000002],
  ['set_width', 24],
  ['place', 36],
  ['newline'],
  ['spacing', -2],
  ['spacing', 5.5],
  ['paragraph', 20, 6],
  ['place', 4],
  ['page_break'],
  ['place', 50],
  ['reset', 30, 10],
  ['paragraph', 15, 0],
  ['place', 31],
  ['place', 10],
]) {
  compare(name, ...args)
  compare('page')
  compare('top')
}

// 穷举三种分页标志的组合。取子像素误差容限内外的值，避免常见整数样例掩盖比较符的漂移。
for (const space of [-1, 0, 19.9999998, 19.99999995, 20, 40, 60, 80, 99.99999995, 100]) {
  for (let flags = 0; flags < 8; flags++) {
    for (const next of [0, 20, 35.5, 120]) {
      for (const count of [0, 1, 2, 3, 4, 5, 8]) {
        for (const height of [0, 20, 25.25, 125]) {
          compare('fit_lines', space, 100, height, count, flags, next)
          const preceding = Math.max(0, count - 1) * 20
          const total = count ? preceding + height : 0
          const fit =
            total <= space ? count : Math.max(0, Math.min(count - 1, Math.floor(space / 20)))
          compare('fit_measured', space, 100, total, count, fit, height, flags, next)
        }
      }
    }
  }
  for (const row of [0, 20, 80, 80.0000002, 100, 150]) {
    for (const header of [-1, 0, 20, 90]) {
      compare('fit_rows', space, 100, row, header)
    }
  }
}
console.log('[通过] JS 与 WASM', functions.length, '个接口，', comparisons, '次对照')
