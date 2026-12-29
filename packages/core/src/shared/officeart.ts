// XLS 与 PPT 共享的 OfficeArt 记录。所有偏移相对传入的字节视图，不越过父记录边界。
function record(bytes: Uint8Array, offset: number, limit: number) {
  if (!Number.isInteger(offset) || offset < 0 || offset + 8 > limit || limit > bytes.length) {
    return
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const start = offset + 8
  const end = start + view.getUint32(offset + 4, true)
  if (end <= limit) {
    const type = view.getUint16(offset + 2, true)
    const instance = view.getUint16(offset, true) >>> 4
    return { start, end, type, instance, view }
  }
}

// OfficeArtFBSE 后面可以直接附图，也可以通过 foDelay 指向 PPT 的 Pictures 流。
// 不使用 FBSE 的文件名，不扫描后续字节猜测图片起点。
export function blip(bytes: Uint8Array, offset = 0, limit = bytes.length, pictures?: Uint8Array) {
  let info = record(bytes, offset, limit)
  if (info?.type === 0xf007) {
    const { start, end, view } = info
    if (start + 36 > end) {
      return
    }
    const next = start + 36 + view.getUint8(start + 33)
    if (next === end && pictures) {
      const delay = view.getUint32(start + 28, true)
      bytes = pictures
      info = record(bytes, delay, bytes.length)
    } else {
      info = record(bytes, next, end)
    }
  }
  if (!info || ![0xf01d, 0xf01e, 0xf02a].includes(info.type)) {
    return
  }
  // 奇数实例有两个 16 字节的 UID，之后一字节为 tag。
  const pos = info.start + (info.instance & 1 ? 33 : 17)
  if (pos + 4 > info.end) {
    return
  }
  const magic = info.view.getUint32(pos, false)
  if (info.type === 0xf01e ? magic === 0x89504e47 : magic >>> 8 === 0xffd8ff) {
    return bytes.subarray(pos, info.end)
  }
}

// FOPT 固定区为 recInstance 个 6 字节属性。复杂属性的值指示尾部数据长度，不能当作颜色或图片索引。
export function properties(bytes: Uint8Array, instance: number, offset = 0, limit = bytes.length) {
  if (
    !Number.isInteger(instance) ||
    instance < 0 ||
    instance > 4095 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset + instance * 6 > limit ||
    limit > bytes.length
  ) {
    return
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const result = new Map<number, number>()
  for (let i = 0; i < instance; i++, offset += 6) {
    const tag = view.getUint16(offset, true)
    if (!(tag & 0x8000)) {
      result.set(tag & 0x3fff, view.getUint32(offset + 2, true))
    }
  }
  return result
}
