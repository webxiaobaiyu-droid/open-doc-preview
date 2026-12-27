import assert from 'node:assert/strict'

export async function checkPictures(page) {
  const result = await page.evaluate(async () => {
    const { zipSync, strToU8 } = await import('/fflate.js')
    const { parseDocx } = await import('/docx.js')
    const { decodePictures } = await import('/docx-images.js')
    const { layout, paint } = await import('/layout.js')
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#123456'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const png = await new Promise(resolve => canvas.toBlob(resolve))
    const paragraph =
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>' +
      '<wp:inline><wp:extent cx="1905000" cy="952500"/><a:blip r:embed="img"/></wp:inline>' +
      '</w:drawing></w:r></w:p>'
    const doc = parseDocx(
      zipSync({
        'word/media/test.png': new Uint8Array(await png.arrayBuffer()),
        'word/_rels/document.xml.rels': strToU8(
          '<Relationships><Relationship Id="img" Type="test/image" Target="media/test.png"/></Relationships>',
        ),
        'word/document.xml': strToU8(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
            'xmlns:wp="urn:wp" xmlns:a="urn:a" xmlns:r="urn:r"><w:body>' +
            paragraph.repeat(2) +
            '</w:body></w:document>',
        ),
      }),
    )
    await decodePictures(doc)
    doc.page = { width: 300, height: 240, top: 30, bottom: 30, left: 20, right: 20 }
    const pages = layout(doc)
    paint(canvas, pages[0], 1)
    return {
      count: pages.length,
      images: doc.images.length,
      warnings: doc.warnings,
      x: pages[0].rows[0].items[0].x,
      pixel: [...ctx.getImageData(canvas.width / 2, canvas.height / 3, 1, 1).data],
    }
  })
  assert.deepEqual(result, { count: 2, images: 1, warnings: [], x: 50, pixel: [18, 52, 86, 255] })
  await checkPictureViewer(page)
}

// 在内存中生成文档，让两个不同的关系引用同一张 PNG，验证资源复用。
async function pictureSamples(external) {
  const { zipSync, strToU8 } = await import('/fflate.js')
  const { parseDocx } = await import('/docx.js')
  const { decodePictures } = await import('/docx-images.js')
  const { layout, paint } = await import('/layout.js')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')

  async function bitmap(color, type) {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type))
    return new Uint8Array(await blob.arrayBuffer())
  }

  const picture = (id, width, attr = 'embed') =>
    '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline>' +
    '<wp:extent cx="' +
    width * 9525 +
    '" cy="' +
    (width / 2) * 9525 +
    '"/><a:blip r:' +
    attr +
    '="' +
    id +
    '"/>' +
    '</wp:inline></w:drawing></w:r></w:p>'
  const text = (value, props = '') =>
    '<w:p><w:pPr>' +
    props +
    '<w:spacing w:line="300" w:lineRule="exact"/>' +
    '</w:pPr><w:r><w:t>' +
    value +
    '</w:t></w:r></w:p>'
  const relation = (id, path, mode = 'Internal') =>
    '<Relationship Id="' +
    id +
    '" Type="test/image" Target="' +
    path +
    '" TargetMode="' +
    mode +
    '"/>'
  const pack = (body, relations, media) =>
    zipSync({
      ...media,
      'word/_rels/document.xml.rels': strToU8('<Relationships>' + relations + '</Relationships>'),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
          'xmlns:wp="urn:wp" xmlns:a="urn:a" xmlns:r="urn:r"><w:body>' +
          body +
          '<w:sectPr><w:pgSz w:w="4500" w:h="3600" w:orient="landscape"/>' +
          '<w:pgMar w:top="450" w:bottom="450" w:left="300" w:right="300"/></w:sectPr></w:body></w:document>',
      ),
    })
  const table =
    '<w:tbl><w:tblPr><w:tblCellMar><w:left w:w="150"/><w:right w:w="150"/></w:tblCellMar></w:tblPr>' +
    '<w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>' +
    text('示意图') +
    '</w:tc></w:tr><w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>' +
    picture('jpeg', 300) +
    '</w:tc></w:tr></w:tbl>'
  const bytes = pack(
    picture('a', 120) + picture('b', 120) + text('图例', '<w:pageBreakBefore/>') + table,
    relation('a', 'media/a.png') +
      relation('b', './media/a.png') +
      relation('jpeg', 'media/b.jpeg'),
    {
      'word/media/a.png': await bitmap('#123456', 'image/png'),
      'word/media/b.jpeg': await bitmap('#c04020', 'image/jpeg'),
    },
  )
  const doc = parseDocx(bytes)
  let decodes = 0
  const decode = window.createImageBitmap
  try {
    window.createImageBitmap = (...args) => {
      decodes++
      return decode.apply(window, args)
    }
    await decodePictures(doc)
  } finally {
    window.createImageBitmap = decode
  }
  const pages = layout(doc)
  const boxes = pages.map(({ rows }) =>
    rows.flatMap(row =>
      row.items
        .filter(item => item.image)
        .map(item => [item.x, row.baseline - item.height, item.width, item.height]),
    ),
  )
  const labels = pages.flatMap(page =>
    page.rows
      .filter(row => row.clip)
      .map(row => ({
        text: row.items.map(item => item.text).join(''),
        fits:
          row.y >= row.clip.y &&
          row.y + row.height <= row.clip.y + row.clip.height &&
          row.items.every(
            item => item.x >= row.clip.x && item.x + item.width <= row.clip.x + row.clip.width,
          ),
      })),
  )
  const broken = parseDocx(
    pack(
      text('前文') + picture('bad', 40) + picture('url', 40, 'link') + text('后文'),
      relation('bad', 'media/bad.png') + relation('url', external, 'External'),
      { 'word/media/bad.png': strToU8('invalid png') },
    ),
  )
  const linkWarnings = [...broken.warnings]
  await decodePictures(broken)
  const body = layout(broken)
    .flatMap(page => page.rows.flatMap(row => row.items.map(item => item.text)))
    .join('')
  // 正文区域为 260 × 180 px，图片为 120 × 60 px。即使锚点在文本片段中间，
  // 首张浮动图片也要在栏内居中，上下分别预留 10 px 和 4 px。
  const anchor = (wrap, horizontal, vertical = 'paragraph', width = 120) =>
    '<w:drawing><wp:anchor distT="57150" distB="38100" simplePos="0">' +
    '<wp:positionH relativeFrom="column">' +
    horizontal +
    '</wp:positionH>' +
    '<wp:positionV relativeFrom="' +
    vertical +
    '"><wp:posOffset>95250</wp:posOffset></wp:positionV>' +
    '<wp:extent cx="' +
    width * 9525 +
    '" cy="' +
    (width * 9525) / 2 +
    '"/>' +
    '<wp:' +
    wrap +
    '/><a:blip r:embed="a"/></wp:anchor></w:drawing>'
  const center = '<wp:align>center</wp:align>'
  const floating = (drawing, before = '', after = '', props = '') =>
    '<w:p><w:pPr>' +
    props +
    '<w:spacing w:line="300" w:lineRule="exact"/></w:pPr>' +
    '<w:r><w:t>' +
    before +
    '</w:t>' +
    drawing +
    '<w:t>' +
    after +
    '</w:t></w:r></w:p>'
  const bytesPng = await bitmap('#123456', 'image/png')
  const anchored = content =>
    pack(content, relation('a', 'media/a.png'), { 'word/media/a.png': bytesPng })
  const topBottom = parseDocx(
    anchored(
      floating(anchor('wrapTopAndBottom', center), '图前', '图后') +
        text('图注一') +
        floating(
          anchor('wrapTopAndBottom', '<wp:posOffset>285750</wp:posOffset>'),
          '',
          '',
          '<w:keepNext/>',
        ) +
        text('图注二'),
    ),
  )
  await decodePictures(topBottom)
  const inspect = pages =>
    pages.map(({ rows }) =>
      rows.map(row => {
        const item = row.items.find(item => item.image)
        return item
          ? [item.x, row.baseline - item.height, item.width, item.height, row.items.length]
          : [row.items.map(item => item.text).join(''), row.y]
      }),
    )
  const floats = layout(topBottom)
  paint(canvas, floats[0], 1)
  const pixel = y => [...ctx.getImageData(canvas.width / 2, (y * canvas.height) / 240, 1, 1).data]
  const large = parseDocx(
    anchored(floating(anchor('wrapTopAndBottom', '<wp:align>right</wp:align>', 'line', 520))),
  )
  const absolute = parseDocx(
    anchored(
      floating(
        anchor('wrapTopAndBottom', '<wp:posOffset>285750</wp:posOffset>').replace(
          '"column"',
          '"page"',
        ),
      ),
    ),
  )
  const complexBytes = anchored(
    floating(anchor('wrapSquare', center, 'line', 40), '甲', '乙') +
      floating(anchor('wrapTight', center, 'line', 40), '丙', '丁'),
  )
  const complex = parseDocx(complexBytes)
  await decodePictures(complex)
  const anchors = {
    boxes: inspect(floats),
    large: inspect(layout(large)),
    absolute: inspect(layout(absolute)),
    warnings: topBottom.warnings,
    images: topBottom.images.length,
    pixels: [pixel(55), pixel(90), pixel(122)],
    complexBytes: [...complexBytes],
    complexWarnings: complex.warnings,
    inline: layout(complex).flatMap(page =>
      page.rows.map(row => row.items.map(i => (i.image ? '图' : i.text)).join('')),
    ),
  }
  const wasm = await fetch('/layout.wasm')
  if (wasm.ok) {
    const { instance } = await WebAssembly.instantiateStreaming(wasm)
    anchors.wasm = inspect(layout(topBottom, instance.exports))
  }
  return {
    bytes: [...bytes],
    boxes,
    labels,
    decodes,
    warnings: doc.warnings,
    body,
    anchors,
    linkWarnings,
    decodeWarnings: broken.warnings.slice(linkWarnings.length),
  }
}

async function checkPictureViewer(page) {
  const external = 'https://example.invalid/linked.png'
  let requests = 0
  const intercept = route => {
    requests++
    return route.abort()
  }
  await page.route(external, intercept)
  try {
    const result = await page.evaluate(pictureSamples, external)
    assert.equal(requests, 0, 'Linked images must never be requested')
    assert.match(result.linkWarnings.join(''), /图片/)
    assert.match(result.decodeWarnings.join(''), /损坏/)
    assert.equal(result.body, '前文后文')
    assert.equal(result.decodes, 2, 'Decode the shared PNG and JPEG exactly once each')
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.boxes, [
      [
        [90, 30, 120, 60],
        [90, 90, 120, 60],
      ],
      [[30, 70, 100, 50]],
    ])
    assert.deepEqual(result.labels, [
      { text: '示意图', fits: true },
      { text: '', fits: true },
    ])

    const { anchors } = result
    assert.deepEqual(anchors.boxes, [
      [
        ['图前', 30],
        [90, 60, 120, 60, 1],
        ['图后', 124],
        ['图注一', 144],
      ],
      [
        [50, 40, 120, 60, 1],
        ['图注二', 104],
      ],
    ])
    assert.deepEqual(anchors.warnings, [])
    assert.deepEqual(anchors.large, [[[20, 40, 260, 130, 1]]])
    assert.deepEqual(anchors.absolute, [[[30, 40, 120, 60, 1]]])
    if (anchors.wasm) {
      assert.deepEqual(anchors.wasm, anchors.boxes)
    }
    assert.equal(anchors.images, 1)
    const white = [255, 255, 255, 255]
    assert.deepEqual(anchors.pixels, [white, [18, 52, 86, 255], white])
    assert.deepEqual(anchors.inline, ['甲图乙', '丙图丁'])
    assert.equal(anchors.complexWarnings.length, 1)
    assert.match(anchors.complexWarnings[0], /浮动.*行内/)
    await page.locator('#file').setInputFiles({
      name: '浮动图.docx',
      buffer: Buffer.from(anchors.complexBytes),
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    await page.locator('#filename').filter({ hasText: '浮动图' }).waitFor()
    assert.match(await page.textContent('#help'), /浮动.*行内/)

    await page.locator('#file').setInputFiles({
      name: '图文测试.docx',
      buffer: Buffer.from(result.bytes),
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    await page.locator('#filename').filter({ hasText: '图文测试' }).waitFor()
    assert.equal(await page.textContent('#total'), '2')
    // 缩略图由观察器异步绘制，等纸张底色变为不透明后再取样。
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#thumbs canvas')].every(
        canvas => canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3] === 255,
      ),
    )
    const pixel = async (selector, x, y, expected, tolerance = 0) => {
      const rgba = await page
        .locator(selector)
        .evaluate(
          (canvas, [x, y]) => [
            ...canvas
              .getContext('2d')
              .getImageData((x * canvas.width) / 300, (y * canvas.height) / 240, 1, 1).data,
          ],
          [x, y],
        )
      assert.ok(
        rgba.every((channel, i) => Math.abs(channel - expected[i]) <= tolerance),
        selector + ' pixel at ' + [x, y] + ' was ' + rgba + ', expected ' + expected,
      )
    }
    const png = [18, 52, 86, 255]
    const jpeg = [192, 64, 32, 255]
    for (const selector of ['#paper', '#thumbs canvas[data-index="0"]']) {
      await pixel(selector, 150, 60, png)
      await pixel(selector, 150, 120, png)
    }
    await pixel('#thumbs canvas[data-index="1"]', 80, 95, jpeg, 3)
    await page.click('#next')
    await pixel('#paper', 80, 95, jpeg, 3)
    const width = await page.locator('#paper').evaluate(canvas => canvas.width)
    await page.click('#zoomIn')
    assert.ok((await page.locator('#paper').evaluate(canvas => canvas.width)) > width)
    await pixel('#paper', 80, 95, jpeg, 3)
    await pixel('#paper', 135, 95, [255, 255, 255, 255])
    await page.click('#prev')
    await pixel('#paper', 150, 120, png)
    await page.click('#textDemo')
    await page.locator('#filename').filter({ hasText: '城市漫步手记' }).waitFor()
  } finally {
    await page.unroute(external, intercept)
  }
}
