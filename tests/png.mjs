import { crc32, deflateSync } from 'node:zlib'

function chunk(name, data = Buffer.alloc(0)) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(data.length)
  header.write(name, 4)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(data, crc32(header.subarray(4))))
  return [header, data, checksum]
}

export function rgbaPng(rgb, width, height, draw) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const row = Buffer.alloc(1 + width * 4)
  row.fill(Buffer.from([...rgb, 255]), 1) // 每行首字节为 0，表示无滤波。
  const pixels = Buffer.alloc(row.length * height, row)
  draw?.(pixels, width, height, 4, row.length)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    ...chunk('IHDR', header),
    ...chunk('IDAT', deflateSync(pixels, { level: 0 })),
    ...chunk('IEND'),
  ])
}

// 单色一位图让 3200 万像素样本仅需约 4 MiB 原始行数据，避免测试进程另占一份 RGBA 位图。
export function monoPng(width, height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 1
  const pixels = Buffer.alloc((Math.ceil(width / 8) + 1) * height)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    ...chunk('IHDR', header),
    ...chunk('IDAT', deflateSync(pixels)),
    ...chunk('IEND'),
  ])
}
