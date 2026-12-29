import { MiB } from './file-limits.js'

// unzipSync 会复制存储模式的每个条目。只给大图片附加一个按中央目录顺序
// 查询的字节视图，仍由原筛选器统一决定配额、重复项及允许的媒体类型。
// ZIP64、分卷包、异常偏移或不一致的本地头均交回 unzipSync 处理。
export function mediaViews(bytes: Uint8Array) {
  const views = new Map<number, Uint8Array>()
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (i: number) => data.getUint16(i, true)
  const u32 = (i: number) => data.getUint32(i, true)
  let end = bytes.length - 22
  while (end >= 0 && bytes.length - end <= 65557 && u32(end) !== 0x06054b50) {
    end--
  }
  if (
    end < 0 ||
    u32(end) !== 0x06054b50 ||
    end + 22 + u16(end + 20) !== bytes.length ||
    u32(end + 4)
  ) {
    return views
  }
  const count = u16(end + 8)
  const central = u32(end + 16)
  if (count > 10000 || count !== u16(end + 10) || central + u32(end + 12) !== end) {
    return views
  }
  let pos = central
  for (let i = 1; i <= count && pos + 46 <= end && u32(pos) === 0x02014b50; i++) {
    const local = u32(pos + 42)
    const nameSize = u16(pos + 28)
    const size = u32(pos + 20)
    const method = u16(pos + 10)
    const next = pos + 46 + nameSize + u16(pos + 30) + u16(pos + 32)
    if (
      next <= end &&
      u32(pos + 24) >= 8 * MiB &&
      (method === 0 || method === 8) &&
      local + 30 <= central &&
      u32(local) === 0x04034b50 &&
      u16(local + 8) === method &&
      u16(local + 6) === u16(pos + 8) &&
      !(u16(local + 6) & 1) &&
      (u16(local + 6) & 8 || (u32(local + 18) === size && u32(local + 22) === u32(pos + 24))) &&
      u16(local + 26) === nameSize
    ) {
      const start = local + 30 + nameSize + u16(local + 28)
      if (
        start + size <= central &&
        bytes.subarray(pos + 46, pos + 46 + nameSize).every((v, j) => bytes[local + 30 + j] === v)
      ) {
        views.set(i, bytes.subarray(start, start + size))
      }
    }
    pos = next
  }
  return views
}
