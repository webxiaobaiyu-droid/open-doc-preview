import { makeCfb } from './cfb.mjs'

export function words(...values) {
  const out = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => out.writeUInt16LE(value, i * 2))
  return out
}

export function record(id, ...parts) {
  const data = Buffer.concat(parts)
  return Buffer.concat([words(id, data.length), data])
}

export const bof = type => record(0x0809, words(0x0600, type), Buffer.alloc(12))
export const eof = record(0x000a)

// 合成难以通过常规界面构造的续接记录和异常边界，仍走完整的 CFB、BIFF 入口。
export function file(globals, cells = []) {
  const tab = record(0x0085, Buffer.alloc(6), Buffer.from([1, 0, 65]))
  const head = Buffer.concat([bof(5), ...globals, tab, eof])
  head.writeUInt32LE(head.length, head.length - tab.length)
  return makeCfb({ Book: Buffer.concat([head, bof(16), ...cells, eof]) })
}
