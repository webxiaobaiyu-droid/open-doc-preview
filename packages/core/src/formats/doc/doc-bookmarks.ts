import type { Part } from './doc-binary.js'
import { u16, u32, unicode } from './doc-binary.js'

// SttbfBkmk 与 PlcfBkf 按相同的序号关联名字和起始 CP。定位只需要起点，
// 重叠和零长度书签无需根据 PlcfBkl 的结束顺序重排。
export function readBookmarks(part: Part, bodyLength: number, warnings: Set<string>) {
  const entries: { cp: number; name: string }[] = []
  const skipped = '部分 DOC 书签无法定位'
  let names
  let starts
  try {
    names = part(21)
    starts = part(22)
  } catch {
    // 可选的导航索引损坏时仍保留正文。
    warnings.add(skipped)
    return entries
  }
  if (!names.length && !starts.length) {
    return entries
  }
  if (names.length < 6 || u16(names) !== 0xffff) {
    warnings.add(skipped)
    return entries
  }
  const count = u16(names, 2)
  const extra = u16(names, 4)
  if (starts.length !== 8 * count + 4) {
    warnings.add(skipped)
    return entries
  }
  let at = 6
  let previous = 0
  for (let i = 0; i < count; i++) {
    if (at + 2 > names.length) {
      warnings.add(skipped)
      break
    }
    const cp = u32(starts, i * 4)
    const length = u16(names, at)
    at += 2
    const end = at + 2 * length
    if (end + extra > names.length || cp < previous) {
      warnings.add(skipped)
      break
    }
    if (cp < bodyLength && length && length <= 255) {
      entries.push({ cp, name: unicode.decode(names.subarray(at, end)) })
    }
    previous = cp
    at = end + extra
  }
  return entries
}
