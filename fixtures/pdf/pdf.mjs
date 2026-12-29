// 只用 ASCII、PDF 标准字体与矢量路径。点坐标的原点取纸面左上角，便于对照绘制结果。
export function pdfSample() {
  const ink = '0.06 0.12 0.25'
  const slate = '0.28 0.36 0.49'
  const blue = '0.14 0.32 0.90'
  const mint = '0.43 0.93 0.77'
  const light = '0.93 0.95 1'
  const white = '1 1 1'
  const pages = []
  let body = ''
  function rect(x, y, w, h, color) {
    body += `${color} rg ${x} ${780 - y - h} ${w} ${h} re f\n`
  }
  function text(x, y, size, label, color = ink, font = 'B') {
    body += `${color} rg BT /${font} ${size} Tf ${x} ${780 - y} Td (${label}) Tj ET\n`
  }
  function start(title, intro) {
    rect(46, 42, 8, 18, blue)
    rect(57, 36, 8, 24, '0.29 0.72 0.90')
    text(76, 59, 17, 'ODP')
    text(422, 55, 10, 'PRODUCT GUIDE     /     PDF', slate)
    text(46, 148, 49, title)
    text(48, 185, 16, intro, slate, 'R')
  }
  function finish() {
    rect(46, 709, 508, 1, light)
    text(46, 735, 10, 'OPEN DOC PREVIEW', blue)
    text(510, 735, 10, `0${pages.length + 1}   /   03`, slate)
    pages.push(body)
    body = ''
  }

  start('Open Doc Preview', 'Read local files in your browser without uploading them.')
  rect(46, 228, 508, 283, blue)
  // 封面插图。绕页面中心展开三张纸，每张纸上的线条与色块均随纸面旋转。
  for (const [i, color] of [mint, '0.71 0.79 1', white].entries()) {
    const s = [0.36, -0.36, 0][i]
    const c = s ? 0.933 : 1
    body += `q ${c} ${s} ${-s} ${c} ${300 + 68 * s} ${410 - 258 * c} cm\n`
    rect(-74, 426, 148, 192, color)
    rect(-54, 451, 57, 7, ink)
    for (const y of [471, 479, 487]) {
      rect(-54, y, y === 487 ? 68 : 108, 3, i === 2 ? '0.76 0.82 0.90' : slate)
    }
    for (const [n, h] of [19, 32, 47, 38, 62, 82].entries()) {
      rect(-54 + n * 19, 593 - h, 13, h, n === 5 ? mint : blue)
    }
    body += 'Q\n'
  }
  text(46, 572, 12, 'IN THIS GUIDE', blue)
  text(46, 614, 21, '02', blue)
  text(96, 614, 21, 'File size limits')
  text(46, 662, 21, '03', blue)
  text(96, 662, 21, 'From file to screen')
  finish()

  start('File size limits', 'Check the size of a single file before you open it.')
  for (const [i, [name, formats, limit]] of [
    ['Word', 'DOCX, DOC', 50],
    ['Excel', 'XLSX, XLS', 16],
    ['PowerPoint', 'PPTX, PPT', 100],
    ['PDF', 'PDF', 100],
  ].entries()) {
    const y = 236 + i * 81
    text(46, y, 18, name)
    text(164, y, 11, formats, slate)
    text(490, y, 16, limit + ' MiB', blue)
    rect(46, y + 16, 508, 26, light)
    rect(46, y + 16, (508 * limit) / 100, 26, [blue, '0 0.65 0.49', '1 0.43 0.24', ink][i])
  }
  rect(46, 566, 508, 100, light)
  text(66, 597, 16, 'What counts toward the limit?')
  text(
    66,
    624,
    13,
    'One MiB equals 1,048,576 bytes. The chart uses the file size on disk.',
    slate,
    'R',
  )
  text(66, 645, 13, 'After opening, separate limits apply to images and text.', slate, 'R')
  finish()

  start('From file to screen', 'Follow a Word document through the browser.')
  for (const [i, [title, first, second]] of [
    [
      'Open a file',
      'Choose a local DOCX file or drag it onto the viewer.',
      'The browser checks its size and reads the document.',
    ],
    [
      'Lay out the pages',
      'The viewer measures words and wraps them into lines.',
      'It uses the page margins to position text and tables.',
    ],
    [
      'Read and search',
      'Scroll to read the next page or select a thumbnail.',
      'Press Ctrl + F or Command + F to find a phrase.',
    ],
  ].entries()) {
    const y = 235 + i * 155
    rect(46, y, 508, 126, i === 2 ? ink : light)
    rect(46, y, 6, 126, i === 2 ? mint : blue)
    text(72, y + 49, 28, '0' + (i + 1), i === 2 ? mint : blue)
    text(142, y + 43, 21, title, i === 2 ? white : ink)
    text(142, y + 73, 14, first, i === 2 ? light : slate, 'R')
    text(142, y + 96, 14, second, i === 2 ? light : slate, 'R')
  }
  finish()
  return encodePdf(pages)
}

export function encodePdf(pages) {
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] /MediaBox [0 0 600 780] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
  ]
  for (const content of pages) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    )
  }
  // 交叉引用表记录每个间接对象的字节偏移。ASCII 内容长度即为字节数。
  let pdf = '%PDF-1.4\n'
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const [i, obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`
  }
  pdf += `${xref}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${pdf.length}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
