import assert from 'node:assert/strict'
import { unzipSync, zipSync } from 'fflate'
import { pptxSample } from '../../fixtures/powerpoint/pptx.mjs'
import { pptObjects } from '../browser/powerpoint/ppt-objects.mjs'
import { rgbaPng } from './png.mjs'

export const limit = 104_857_600
const colors = [
  [45, 87, 183],
  [8, 127, 121],
  [216, 124, 54],
]

// 沿用 fixtures/art/draw-art.mjs 的逐小时客流，直接绘制柱形图。PNG 各行首字节是滤波标志。
function traffic(pixels, width, height, channels, stride) {
  const counts = [48, 72, 96, 84, 60, 66, 90, 126, 108, 78]
  const filter = stride - width * channels
  for (const [i, count] of counts.entries()) {
    const left = Math.round((width * (i + 0.2)) / counts.length) * channels
    const right = Math.round((width * (i + 0.8)) / counts.length) * channels
    const top = Math.round(height * (0.9 - count / 160))
    for (let y = top; y < height * 0.9; y++) {
      const offset = y * stride + filter
      pixels.fill(255, offset + left, offset + right)
    }
  }
}

// 每页有一张独立、未压缩的 RGB 图和可查找标题。直接写二进制流，避免大字符串转码。
function illustratedPdf() {
  const pdf = Buffer.alloc(limit + 1, 32)
  const offsets = []
  let pos = 0
  function write(text) {
    pos += pdf.write(text, pos, 'ascii')
  }
  function object(body) {
    offsets.push(pos)
    write(offsets.length + ' 0 obj\n' + body + '\n')
  }
  write('%PDF-1.4\n')
  object('<< /Type /Catalog /Pages 2 0 R >>\nendobj')
  object('<< /Type /Pages /Count 3 /Kids [4 0 R 7 0 R 10 0 R] /MediaBox [0 0 600 400] >>\nendobj')
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj')
  const length = 4096 * 2844 * 3
  for (const [index, color] of colors.entries()) {
    const id = 4 + index * 3
    object(
      '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F 3 0 R >> /XObject << /Map ' +
        (id + 2) +
        ' 0 R >> >> /Contents ' +
        (id + 1) +
        ' 0 R >>\nendobj',
    )
    const content =
      'BT /F 24 Tf 40 350 Td (River walk ' +
      (index + 1) +
      '  /  Hourly traffic) Tj ET\nq 520 0 0 300 40 20 cm /Map Do Q\n'
    object('<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream\nendobj')
    object(
      '<< /Type /XObject /Subtype /Image /Width 4096 /Height 2844 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' +
        length +
        ' >>\nstream',
    )
    pdf.fill(Buffer.from(color), pos, pos + length)
    traffic(pdf.subarray(pos, pos + length), 4096, 2844, 3, 4096 * 3)
    pos += length
    write('\nendstream\nendobj\n')
  }
  const xref = pos
  write('xref\n0 13\n0000000000 65535 f \n')
  for (const offset of offsets) {
    write(String(offset).padStart(10, '0') + ' 00000 n \n')
  }
  write('trailer\n<< /Root 1 0 R /Size 13 >>\n')
  const tail = 'startxref\n' + xref + '\n%%EOF\n'
  assert.ok(pos < limit - tail.length - 1)
  pos = limit - tail.length - 1
  write(tail)
  return pdf
}

// 在已有图文页上替换真实图片。三种样例的可见图片数据均超过 99 MiB。
export async function largeSample(page, format) {
  if (format === 'pdf') {
    const pdf = illustratedPdf()
    return (delta = 0) => pdf.subarray(0, limit + delta)
  }
  let bytes
  if (format === 'ppt') {
    const jpeg = await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 20
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'))
      return [...new Uint8Array(await blob.arrayBuffer())]
    })
    bytes = pptObjects(rgbaPng(colors[0], 4096, 6346, traffic), Buffer.from(jpeg))
  } else {
    const parts = unzipSync(pptxSample())
    for (const [i, key] of ['route', 'method', 'trend'].entries()) {
      parts['ppt/media/' + key + '.png'] = rgbaPng(colors[i], 2048, 4264, traffic)
    }
    bytes = zipSync(parts, { level: 0 })
  }
  // PPT 的尾部空闲区和 PPTX 的 ZIP 注释补齐不足 64 KiB 的差额。
  assert.ok(bytes.length < limit - 1 && limit + 1 - bytes.length <= 65535)
  const file = Buffer.alloc(limit + 1)
  file.set(bytes)
  // 三个尺寸共享同一份图像和正文，上一份写完再调整 ZIP 注释长度。
  const end = bytes.length
  return (delta = 0) => {
    const size = limit + delta
    if (format === 'pptx') {
      file.writeUInt16LE(size - end, end - 2)
    }
    return file.subarray(0, size)
  }
}
