import { PreviewError } from '../../shared/errors.js'
export const u16 = (data: DataView, at = 0) => data.getUint16(at, true)
export const u32 = (data: DataView, at = 0) => data.getUint32(at, true)

export function requireValid(valid: unknown): asserts valid {
  if (!valid) {
    throw new PreviewError('XLS 工作簿记录损坏或不完整')
  }
}

// BIFF8 压缩字符串是 Unicode 低字节，不能按本地代码页或 UTF-8 解码。
export function characters(data: DataView, offset: number, count: number, wide: number) {
  requireValid(offset + count * (wide ? 2 : 1) <= data.byteLength)
  if (!wide) {
    return String.fromCharCode(...new Uint8Array(data.buffer, data.byteOffset + offset, count))
  }
  const units = new Uint16Array(count)
  for (let i = 0; i < count; i++) {
    units[i] = u16(data, offset + i * 2)
  }
  return String.fromCharCode(...units)
}

export function shortString(data: DataView, at: number) {
  return characters(data, at + 2, data.getUint8(at), data.getUint8(at + 1) & 1)
}
