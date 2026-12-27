import assert from 'node:assert/strict'

// 各基准都取正奇数轮有效样本，预热轮由调用方剔除。逐列排序不改变原始采样顺序。
export function median(rows, precision = 2) {
  assert.ok(rows.length % 2 === 1, '中位数需要奇数轮样本')
  const middle = Math.floor(rows.length / 2)
  return Object.fromEntries(
    Object.keys(rows[0]).map(key => {
      const values = rows.map(row => row[key]).sort((a, b) => a - b)
      return [key, Number(values[middle].toFixed(precision))]
    }),
  )
}
