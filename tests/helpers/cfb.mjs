import assert from 'node:assert/strict'
import { openCfb } from '../../dist/web/cfb.js'

const free = 0xffffffff
const end = 0xfffffffe

// 测试专用。把提供的流按顺序放在同一层目录中，便于定点修改扇区和流长度。
export function makeCfb(streams, size = 512) {
  const items = Object.entries(streams).map(([name, bytes]) => ({ name, bytes }))
  const directory = Buffer.alloc(Math.ceil(((items.length + 1) * 128) / size) * size)
  const fat = []
  const mini = []
  const data = []
  function allocate(table, n) {
    const start = table.length
    for (let i = 0; i < n; i++) {
      table.push(i + 1 === n ? end : start + i + 1)
    }
    return n ? start : end
  }
  function append(bytes) {
    const start = allocate(fat, Math.ceil(bytes.length / size))
    data.push({ start, bytes })
    return start
  }
  append(directory)
  for (const item of items) {
    item.small = item.bytes.length < 4096
    item.start = item.small ? allocate(mini, Math.ceil(item.bytes.length / 64)) : append(item.bytes)
  }
  const root = Buffer.alloc(mini.length * 64)
  const rootStart = append(root)
  const miniBytes = Buffer.alloc(Math.ceil((mini.length * 4) / size) * size, 255)
  mini.forEach((value, i) => miniBytes.writeUInt32LE(value, 4 * i))
  const miniStart = append(miniBytes)
  items.unshift({ name: 'Root Entry', bytes: root, start: rootStart })
  items.forEach(({ name, bytes, start, small }, i) => {
    if (small && bytes.length) {
      root.set(bytes, start * 64)
    }
    const pos = i * 128
    directory.write(name, pos, 'utf16le')
    directory.writeUInt16LE(2 * (name.length + 1), pos + 64)
    directory[pos + 66] = i ? 2 : 5
    directory[pos + 67] = 1
    directory.writeUInt32LE(free, pos + 68)
    directory.writeUInt32LE(i && i + 1 < items.length ? i + 1 : free, pos + 72)
    directory.writeUInt32LE(!i && items.length > 1 ? 1 : free, pos + 76)
    directory.writeUInt32LE(start, pos + 116)
    directory.writeUInt32LE(bytes.length, pos + 120)
  })

  const per = size / 4
  let nFat = 0
  let nDifat = 0
  while (nFat * per < fat.length + nFat + nDifat) {
    nFat++
    nDifat = Math.max(0, Math.ceil((nFat - 109) / (per - 1)))
  }
  const fatStart = fat.length
  const difatStart = fatStart + nFat
  const out = Buffer.alloc((difatStart + nDifat + 1) * size)
  for (const { start, bytes } of data) {
    if (bytes.length) {
      out.set(bytes, (start + 1) * size)
    }
  }
  out.set(Buffer.from('d0cf11e0a1b11ae1', 'hex'))
  out.writeUInt16LE(62, 24)
  out.writeUInt16LE(size === 512 ? 3 : 4, 26)
  out.writeUInt16LE(0xfffe, 28)
  out.writeUInt16LE(Math.log2(size), 30)
  out.writeUInt16LE(6, 32)
  out.writeUInt32LE(size === 512 ? 0 : directory.length / size, 40)
  out.writeUInt32LE(nFat, 44)
  out.writeUInt32LE(4096, 56)
  out.writeUInt32LE(miniStart, 60)
  out.writeUInt32LE(miniBytes.length / size, 64)
  out.writeUInt32LE(nDifat ? difatStart : end, 68)
  out.writeUInt32LE(nDifat, 72)
  out.fill(255, 76, 512)
  out.fill(255, (fatStart + 1) * size)
  let pos = 76
  for (let i = 0; i < nFat; i++) {
    if (i >= 109 && (i - 109) % (per - 1) === 0) {
      const sid = difatStart + (i - 109) / (per - 1)
      pos = (sid + 1) * size
      out.writeUInt32LE(sid + 1 === difatStart + nDifat ? end : sid + 1, pos + size - 4)
    }
    out.writeUInt32LE(fatStart + i, pos)
    pos += 4
    fat.push(0xfffffffd)
  }
  fat.push(...Array(nDifat).fill(0xfffffffc))
  fat.forEach((value, i) => out.writeUInt32LE(value, (fatStart + 1) * size + i * 4))
  return out
}

// 模拟 WPS 导出等工具省略最后一个扇区补齐字节的普通流容器。
function makeTrailingSectorCfb() {
  const fat = 0xfffffffd
  const data = Uint8Array.from({ length: 4097 }, (_, i) => (i * 7) % 251)
  const full = Buffer.alloc(512 + 11 * 512)
  full.write('d0cf11e0a1b11ae1', 0, 'hex')
  full.writeUInt16LE(0x3e, 24)
  full.writeUInt16LE(3, 26)
  full.writeUInt16LE(0xfffe, 28)
  full.writeUInt16LE(9, 30)
  full.writeUInt16LE(6, 32)
  full.writeUInt32LE(1, 44)
  full.writeUInt32LE(0, 48)
  full.writeUInt32LE(4096, 56)
  full.writeUInt32LE(end, 60)
  full.writeUInt32LE(0, 64)
  full.writeUInt32LE(end, 68)
  full.writeUInt32LE(0, 72)
  full.fill(255, 76, 512)
  full.writeUInt32LE(1, 76)
  const dir = 512
  full.write('Root Entry', dir, 'utf16le')
  full.writeUInt16LE(22, dir + 64)
  full.writeUInt8(5, dir + 66)
  full.writeUInt8(1, dir + 67)
  full.writeUInt32LE(free, dir + 68)
  full.writeUInt32LE(free, dir + 72)
  full.writeUInt32LE(1, dir + 76)
  full.writeUInt32LE(end, dir + 116)
  full.writeUInt32LE(0, dir + 120)
  const book = dir + 128
  full.write('Book', book, 'utf16le')
  full.writeUInt16LE(10, book + 64)
  full.writeUInt8(2, book + 66)
  full.writeUInt8(1, book + 67)
  full.writeUInt32LE(free, book + 68)
  full.writeUInt32LE(free, book + 72)
  full.writeUInt32LE(free, book + 76)
  full.writeUInt32LE(2, book + 116)
  full.writeUInt32LE(data.length, book + 120)
  const fatPos = 1024
  full.fill(255, fatPos, fatPos + 512)
  full.writeUInt32LE(end, fatPos)
  full.writeUInt32LE(fat, fatPos + 4)
  for (let id = 2; id <= 9; id++) {
    full.writeUInt32LE(id + 1, fatPos + id * 4)
  }
  full.writeUInt32LE(end, fatPos + 10 * 4)
  full.set(data, 1536)
  return { data, bytes: full.subarray(0, 512 + 10 * 512 + 1) }
}

export function checkCfb() {
  const small = Uint8Array.from({ length: 4095 }, (_, i) => (i * 31) % 247)
  const regular = Uint8Array.from({ length: 6001 }, (_, i) => (i * 13) % 251)
  for (const size of [512, 4096]) {
    const bytes = makeCfb({ 小流: small, Book: regular, Empty: new Uint8Array() }, size)
    const cfb = openCfb(bytes)
    assert.deepEqual(cfb.get('小流'), small)
    assert.deepEqual(cfb.get('BOOK'), regular)
    assert.ok(cfb.has('bOoK'))
    assert.equal(cfb.get('empty').length, 0)
    assert.equal(cfb.get('missing'), undefined)
    const dir = size
    const fat = (bytes.readUInt32LE(76) + 1) * size
    const mini = (bytes.readUInt32LE(60) + 1) * size
    const textutil = Buffer.from(bytes)
    textutil.writeUInt32LE(end, fat + bytes.readUInt32LE(76) * 4)
    assert.deepEqual(openCfb(textutil).get('BOOK'), regular)
    function broken(offset, value) {
      const copy = Buffer.from(bytes)
      copy.writeUInt32LE(value, offset)
      assert.throws(() => openCfb(copy), /损坏/)
    }
    broken(44, free)
    broken(48, end)
    broken(76, 0)
    broken(dir + 128 + 72, 1)
    broken(dir + 256 + 120, 0x7fffffff)
    broken(fat + 4, 1)
    broken(fat + 4, end)
    broken(mini, 0)
    broken(mini, free)
    assert.throws(() => openCfb(bytes.subarray(0, -1)), /损坏/)
    // 交换前两个普通扇区并更新链，读取结果仍应按逻辑顺序拼接。
    const swapped = Buffer.from(bytes)
    swapped.set(bytes.subarray(3 * size, 4 * size), 2 * size)
    swapped.set(bytes.subarray(2 * size, 3 * size), 3 * size)
    swapped.writeUInt32LE(2, dir + 256 + 116)
    swapped.writeUInt32LE(bytes.readUInt32LE(fat + 8), fat + 4)
    swapped.writeUInt32LE(1, fat + 8)
    assert.deepEqual(openCfb(swapped).get('book'), regular)
    // 子存储中的同名流不应出现在根目录。
    bytes[dir + 128 + 66] = 1
    bytes.writeUInt32LE(free, dir + 128 + 72)
    bytes.writeUInt32LE(2, dir + 128 + 76)
    assert.equal(openCfb(bytes).has('Book'), false)
  }
  assert.throws(() => openCfb(makeCfb({ EncryptedPackage: small })), /加密/)
  assert.throws(() => openCfb(makeCfb({ Book: small, BOOK: regular })), /损坏/)
  assert.throws(() => openCfb(new Uint8Array(512)), /格式/)
  // 超过首部的 109 项后需要读取独立的 DIFAT 扇区。
  const large = makeCfb({ Data: Buffer.alloc(8 * 1024 * 1024, 42) })
  assert.equal(openCfb(large).get('Data').at(-1), 42)
  large.writeUInt32LE(0, 68)
  assert.throws(() => openCfb(large), /损坏/)
  // 最后扇区只写了流所需字节、缺少补齐字节时应正常读取；缺到数据本身则仍拒绝。
  const trailing = makeTrailingSectorCfb()
  assert.deepEqual(openCfb(trailing.bytes).get('Book'), trailing.data)
  assert.throws(() => openCfb(trailing.bytes.subarray(0, trailing.bytes.length - 1)), /损坏/)
}
