// JPEG SOF 段在第一段扫描数据之前。跳过填充和 APP 等可变长度标记。
export function jpegSize(data: DataView) {
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) {
    return
  }
  let pos = 2
  while (pos + 4 <= data.byteLength && data.getUint8(pos++) === 255) {
    while (pos < data.byteLength && data.getUint8(pos) === 255) {
      pos++
    }
    if (pos + 3 > data.byteLength) {
      break
    }
    const type = data.getUint8(pos++)
    const len = data.getUint16(pos)
    if (type === 0xda || type === 0xd9 || len < 2 || pos + len > data.byteLength) {
      break
    }
    if (type >= 0xc0 && type <= 0xc3 && len >= 8) {
      return { width: data.getUint16(pos + 5), height: data.getUint16(pos + 3) }
    }
    pos += len
  }
}
