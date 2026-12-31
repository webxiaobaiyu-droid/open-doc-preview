const integers = new Intl.NumberFormat('zh-CN')
export const formatNumber = (n: number) => integers.format(n)
// 时间在交互页面、日期筛选及导出的数据中均以 UTC 为准。
export function formatTime(iso: string) {
  return new Date(iso).toISOString().slice(0, 19).replace('T', ' ')
}
export function downloadJson(value: unknown, filename: string) {
  const file = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.download = filename
  link.href = url
  try {
    link.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
