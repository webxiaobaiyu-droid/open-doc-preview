import { PreviewError } from './errors.js'
import { fileLimitsMiB, MiB } from './file-limits.js'

const FREE = 0xffffffff
const END = 0xfffffffe
const FAT = 0xfffffffd
const DIFAT = 0xfffffffc
const miniSize = 64
const cutoff = 4096
const directoryLimit = 10000
// 容器按支持的最大二进制格式兜底。DOC、XLS、PPT 各自在读取目录前检查自己的上限。
const containerLimitMiB = Math.max(fileLimitsMiB.doc, fileLimitsMiB.xls, fileLimitsMiB.ppt)

function check(ok: unknown): asserts ok {
  if (!ok) {
    throw new PreviewError('OLE 复合文档损坏，目录、扇区链或流长度无效')
  }
}

// MS-CFB 2.2–2.6。只索引根目录下的直接流，不把嵌入对象中的同名流当成主文档。
export function openCfb(bytes: Uint8Array, limitMiB = containerLimitMiB) {
  if (bytes.byteLength > limitMiB * MiB) {
    throw new PreviewError('OLE 复合文档超过 ' + limitMiB + ' MB')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (offset: number) => {
    check(offset >= 0 && offset + 2 <= bytes.length)
    return view.getUint16(offset, true)
  }
  const u32 = (offset: number) => {
    check(offset >= 0 && offset + 4 <= bytes.length)
    return view.getUint32(offset, true)
  }
  if (bytes.length < 512 || u32(0) !== 0xe011cfd0 || u32(4) !== 0xe11ab1a1) {
    throw new PreviewError('无法识别 OLE 复合文档，请检查文件格式和扩展名')
  }
  const version = u16(26)
  check((version === 3 || version === 4) && u16(28) === 0xfffe)
  check(u16(30) === (version === 3 ? 9 : 12) && u16(32) === 6 && u32(56) === cutoff)
  const size = 1 << u16(30)
  const count = Math.ceil(bytes.length / size) - 1
  const offset = (id: number) => (id + 1) * size
  // 有些工具保存的文档不会补齐最后一个扇区；仅在它承载普通流数据时容忍。
  const partial = bytes.length % size ? count - 1 : -1
  const fatCount = u32(44)
  const difatCount = u32(72)
  const entries = size / 4
  check(fatCount > 0 && fatCount + difatCount < count)
  // 只为真实存在的扇区分配空间。所有已用扇区只能归属一条链，既防循环也防重复读取。
  const used = new Uint8Array(count)
  function reserve(id: number, taken = used) {
    check(id < taken.length && !taken[id])
    taken[id] = 1
  }

  const fatIds: number[] = []
  const difatIds: number[] = []
  function readDifat(start: number, length: number) {
    for (let i = 0; i < length && fatIds.length < fatCount; i++) {
      const id = u32(start + i * 4)
      reserve(id)
      fatIds.push(id)
    }
  }
  readDifat(76, 109)
  let next = u32(68)
  for (let i = 0; i < difatCount; i++) {
    reserve(next)
    difatIds.push(next)
    readDifat(offset(next), entries - 1)
    next = u32(offset(next) + size - 4)
  }
  check(fatIds.length === fatCount && (!difatCount || next === END))
  check(partial < 0 || (!fatIds.includes(partial) && !difatIds.includes(partial)))

  function readFat(ids: number[], limit: number) {
    const table = new Uint32Array(Math.min(limit, ids.length * entries))
    let i = 0
    for (const id of ids) {
      const start = offset(id)
      for (let j = 0; j < entries && i < table.length; j++) {
        table[i++] = u32(start + j * 4)
      }
    }
    return table
  }
  const fat = readFat(fatIds, count)
  // macOS textutil 导出的 DOC 将 FAT 扇区本身也串成链。这些扇区已独占，普通流不可复用。
  const marked = fatIds.every(id => fat[id] === FAT)
  const linked = fatIds.every((id, i) => fat[id] === (fatIds[i + 1] ?? END))
  check((marked || linked) && difatIds.every(id => fat[id] === DIFAT))
  function chain(start: number, length: number | undefined, table = fat, taken = used) {
    const ids = []
    let id = start
    while (id !== END) {
      const next = table[id]
      check(next !== undefined && (length == null || ids.length < length))
      reserve(id, taken)
      ids.push(id)
      id = next
    }
    check(length == null || ids.length === length)
    return ids
  }

  const directory = chain(u32(48), version === 4 ? u32(40) : undefined)
  check(partial < 0 || !directory.includes(partial))
  const decoder = new TextDecoder('utf-16le', { ignoreBOM: true })
  const visited = new Set<number>()
  function entry(id: number) {
    const sector = directory[Math.floor((id * 128) / size)]
    check(!visited.has(id) && sector !== undefined)
    visited.add(id)
    if (visited.size > directoryLimit) {
      throw new PreviewError('OLE 复合文档目录项过多')
    }
    const pos = offset(sector) + ((id * 128) % size)
    const length = u16(pos + 64)
    check(length >= 4 && length <= 64 && !(length % 2) && u16(pos + length - 2) === 0)
    const name = decoder.decode(bytes.subarray(pos, pos + length - 2)).toUpperCase()
    check(!name.includes('\0') && (version === 3 || !u32(pos + 124)))
    return {
      name,
      type: bytes[pos + 66],
      left: u32(pos + 68),
      right: u32(pos + 72),
      child: u32(pos + 76),
      start: u32(pos + 116),
      length: u32(pos + 120),
    }
  }
  const root = entry(0)
  check(root.type === 5)
  const streams = new Map<string, ReturnType<typeof entry> & { ids: number[]; data?: Uint8Array }>()
  const stack = [root.child]
  while (stack.length) {
    const id = stack.pop()!
    if (id === FREE) {
      continue
    }
    const item = entry(id)
    stack.push(item.left, item.right)
    check(item.type === 1 || item.type === 2)
    if (item.type === 2) {
      check(!streams.has(item.name))
      streams.set(item.name, { ...item, ids: [] })
    }
  }
  const has = (name: string) => streams.has(name.toUpperCase())
  if (has('EncryptedPackage') || has('EncryptionInfo')) {
    throw new PreviewError('暂不支持加密的 Office 文件')
  }

  // MiniFAT 的编号相对于根流。保留根流扇区索引，取小流时直接定位，避免复制整个根流。
  const rootIds = root.length ? chain(root.start, Math.ceil(root.length / size)) : []
  const miniIds = u32(64) ? chain(u32(60), u32(64)) : []
  check(partial < 0 || !miniIds.includes(partial))
  const miniFat = readFat(miniIds, Math.floor(root.length / miniSize))
  const miniUsed = new Uint8Array(miniFat.length)
  for (const item of streams.values()) {
    const { length, start } = item
    if (!length) {
      item.ids = []
    } else if (length < cutoff) {
      item.ids = chain(start, Math.ceil(length / miniSize), miniFat, miniUsed)
    } else {
      item.ids = chain(start, Math.ceil(length / size))
    }
  }

  function get(name: string) {
    const item = streams.get(name.toUpperCase())
    if (!item || item.data) {
      return item?.data
    }
    const small = item.length < cutoff
    // 预览只读。若普通流连续，直接引用原文件，避免大文档再分配一份同尺寸的缓冲区。
    if (!small && item.ids.every((id, i) => id === item.start + i)) {
      check(offset(item.start) + item.length <= bytes.length)
      item.data = new Uint8Array(bytes.buffer, bytes.byteOffset + offset(item.start), item.length)
      return item.data
    }
    const data = new Uint8Array(item.length)
    const unit = small ? miniSize : size
    let pos = 0
    for (const id of item.ids) {
      let start = offset(id)
      if (small) {
        const sector = rootIds[Math.floor((id * miniSize) / size)]
        check(sector !== undefined)
        start = offset(sector) + ((id * miniSize) % size)
      }
      const take = Math.min(unit, data.length - pos)
      check(start + take <= bytes.length)
      data.set(bytes.subarray(start, start + take), pos)
      pos += unit
    }
    item.data = data
    return data
  }
  return { has, get }
}
