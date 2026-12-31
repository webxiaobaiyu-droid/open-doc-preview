import assert from 'node:assert/strict'

function escapeText(text) {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')
}

function textPage(text, extra = '') {
  return 'BT /F1 12 Tf 20 170 Td (' + escapeText(text) + ') Tj ET\n' + extra
}

function imagePage(imageIndex) {
  return 'q 300 0 0 200 0 0 cm /Im' + imageIndex + ' Do Q\n'
}

// 生成带 DCTDecode 图片或多页内容的测试 PDF。只写 ASCII 对象与原始 JPEG 字节。
function encodePdf(pages, images = []) {
  const chunks = []
  let length = 0
  function write(value) {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'latin1') : Buffer.from(value)
    chunks.push(buffer)
    length += buffer.length
  }
  const imageIds = images.map((_, index) => 4 + index)
  const pageStart = 4 + images.length
  const pageIds = pages.map((_, index) => pageStart + index * 2)
  const total = 3 + images.length + pages.length * 2
  const refs = imageIds.map((id, index) => '/Im' + index + ' ' + id + ' 0 R').join(' ')
  const resources =
    '<< /Font << /F1 3 0 R >>' + (images.length ? ' /XObject << ' + refs + ' >>' : '') + ' >>'
  const offsets = []
  write('%PDF-1.4\n')
  for (let id = 1; id <= total; id++) {
    offsets.push(length)
    write(id + ' 0 obj\n')
    if (id === 1) {
      write('<< /Type /Catalog /Pages 2 0 R >>')
    } else if (id === 2) {
      write(
        '<< /Type /Pages /Count ' +
          pages.length +
          ' /Kids [' +
          pageIds.map(pageId => pageId + ' 0 R').join(' ') +
          '] /MediaBox [0 0 300 200] /Resources ' +
          resources +
          ' >>',
      )
    } else if (id === 3) {
      write('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    } else if (id < pageStart) {
      const image = images[id - 4]
      write(
        '<< /Type /XObject /Subtype /Image /Width ' +
          image.width +
          ' /Height ' +
          image.height +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
          image.bytes.length +
          ' >>\nstream\n',
      )
      write(image.bytes)
      write('\nendstream')
    } else {
      const pageIndex = Math.floor((id - pageStart) / 2)
      if (id === pageIds[pageIndex]) {
        write('<< /Type /Page /Parent 2 0 R /Contents ' + (pageIds[pageIndex] + 1) + ' 0 R >>')
      } else {
        const page = pages[pageIndex]
        write(
          '<< /Length ' + Buffer.byteLength(page, 'latin1') + ' >>\nstream\n' + page + 'endstream',
        )
      }
    }
    write('\nendobj\n')
  }
  const xref = length
  write('xref\n0 ' + (total + 1) + '\n0000000000 65535 f \n')
  for (const offset of offsets) {
    write(String(offset).padStart(10, '0') + ' 00000 n \n')
  }
  write('trailer\n<< /Root 1 0 R /Size ' + (total + 1) + ' >>\nstartxref\n' + xref + '\n%%EOF\n')
  return Buffer.concat(chunks)
}

const jpeg = (r, g, b) => ({ width: 16, height: 16, color: [r, g, b], bytes: null })

export async function checkPdfProgressive(page) {
  // 先打开旧文档，后续失败或取消都必须保持它的画面和文字不变。
  const old = await page.evaluate(async () => {
    const { openDocument } = await import('/app.js')
    await openDocument('/report.pdf')
    const signature = () => ({
      name: document.querySelector('#filename').textContent,
      total: document.querySelector('#total').textContent,
      page: document.querySelector('#page').value,
      text: document.querySelector('#pageText').textContent,
      paper: document.querySelector('#paper').toDataURL(),
    })
    return { result: (await openDocument('/report.pdf')).pages, before: signature() }
  })
  assert.equal(old.result, 3)

  const cancelPdf = encodePdf([
    '0.1 0.3 0.8 rg 20 120 160 40 re f\n' + textPage('first page'),
    textPage('second page'),
  ])
  const cancel = await page.evaluate(
    async bytes => {
      const { openDocument } = await import('/app.js')
      const signature = () => ({
        name: document.querySelector('#filename').textContent,
        total: document.querySelector('#total').textContent,
        page: document.querySelector('#page').value,
        text: document.querySelector('#pageText').textContent,
        paper: document.querySelector('#paper').toDataURL(),
      })
      const before = signature()
      const events = []
      let preview
      const result = await openDocument(
        new File([Uint8Array.from(bytes)], '取消预览.pdf'),
        undefined,
        stage => {
          events.push(stage)
          if (stage === 'preview') {
            const box = document.getElementById('earlyPage')
            const canvas = box.querySelector('canvas')
            const data = canvas.width
              ? canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
              : new Uint8ClampedArray()
            let ink = 0
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) {
                ink++
              }
            }
            preview = {
              hidden: box.hidden,
              loadingHidden: document.getElementById('loading').hidden,
              width: canvas.width,
              height: canvas.height,
              ink,
              name: document.querySelector('#filename').textContent,
              toolbarInert: document.querySelector('nav').inert,
            }
            queueMicrotask(() =>
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
            )
          }
        },
      )
      return {
        result: result ?? null,
        events,
        preview,
        before,
        after: signature(),
        earlyHidden: document.getElementById('earlyPage').hidden,
        earlyWidth: document.querySelector('#earlyPage canvas').width,
        loadingHidden: document.getElementById('loading').hidden,
        toolbarInert: document.querySelector('nav').inert,
        errorHidden: document.getElementById('error').hidden,
      }
    },
    [...cancelPdf],
  )
  assert.equal(cancel.result, null)
  assert.deepEqual(cancel.events, ['read', 'preview'])
  assert.equal(cancel.preview.hidden, false)
  assert.equal(cancel.preview.loadingHidden, false)
  assert.ok(cancel.preview.width > 0 && cancel.preview.height > 0)
  assert.ok(cancel.preview.ink > 100)
  assert.equal(cancel.preview.name, old.before.name)
  assert.equal(cancel.preview.toolbarInert, true)
  assert.deepEqual(cancel.after, old.before)
  assert.equal(cancel.earlyHidden, true)
  assert.equal(cancel.earlyWidth, 0)
  assert.equal(cancel.loadingHidden, true)
  assert.equal(cancel.toolbarInert, false)
  assert.equal(cancel.errorHidden, true)

  const overPdf = encodePdf([
    '0.8 0.2 0.1 rg 20 120 160 40 re f\n' + textPage('first page'),
    textPage('x'.repeat(150001)),
  ])
  const failed = await page.evaluate(
    async bytes => {
      const { openDocument } = await import('/app.js')
      const signature = () => ({
        name: document.querySelector('#filename').textContent,
        total: document.querySelector('#total').textContent,
        page: document.querySelector('#page').value,
        text: document.querySelector('#pageText').textContent,
        paper: document.querySelector('#paper').toDataURL(),
      })
      const before = signature()
      const events = []
      let preview
      const result = await openDocument(
        new File([Uint8Array.from(bytes)], '超限预览.pdf'),
        undefined,
        stage => {
          events.push(stage)
          if (stage === 'preview') {
            preview = {
              hidden: document.getElementById('earlyPage').hidden,
              width: document.querySelector('#earlyPage canvas').width,
              name: document.querySelector('#filename').textContent,
            }
          }
        },
        { limits: { maxCharacters: 150000 } },
      )
      return {
        error: result?.error,
        events,
        preview,
        before,
        after: signature(),
        earlyHidden: document.getElementById('earlyPage').hidden,
        earlyWidth: document.querySelector('#earlyPage canvas').width,
        loadingHidden: document.getElementById('loading').hidden,
        toolbarInert: document.querySelector('nav').inert,
        errorHidden: document.getElementById('error').hidden,
        errorText: document.getElementById('error').textContent,
      }
    },
    [...overPdf],
  )
  assert.equal(failed.error.code, 'INVALID_DOCUMENT')
  assert.match(failed.error.message, /15 万/)
  assert.deepEqual(failed.events, ['read', 'preview'])
  assert.equal(failed.preview.hidden, false)
  assert.ok(failed.preview.width > 0)
  assert.equal(failed.preview.name, old.before.name)
  assert.deepEqual(failed.after, old.before)
  assert.equal(failed.earlyHidden, true)
  assert.equal(failed.earlyWidth, 0)
  assert.equal(failed.loadingHidden, true)
  assert.equal(failed.toolbarInert, false)
  assert.equal(failed.errorHidden, false)
  assert.match(failed.errorText, /15 万/)

  const switchPdf = encodePdf([textPage('first page'), textPage('second page')])
  const switched = await page.evaluate(
    async bytes => {
      const { openDocument } = await import('/app.js')
      let replacement
      const stale = await openDocument(
        new File([Uint8Array.from(bytes)], '切换预览.pdf'),
        undefined,
        stage => {
          if (stage === 'preview') {
            replacement = openDocument(null, 'table')
          }
        },
      )
      await replacement
      return {
        stale: stale ?? null,
        name: document.querySelector('#filename').textContent,
        total: document.querySelector('#total').textContent,
        earlyHidden: document.getElementById('earlyPage').hidden,
        earlyWidth: document.querySelector('#earlyPage canvas').width,
        loadingHidden: document.getElementById('loading').hidden,
        toolbarInert: document.querySelector('nav').inert,
        errorHidden: document.getElementById('error').hidden,
      }
    },
    [...switchPdf],
  )
  assert.equal(switched.stale, null)
  assert.equal(switched.name, '城市漫步路线表.docx')
  assert.equal(switched.total, '3')
  assert.equal(switched.earlyHidden, true)
  assert.equal(switched.earlyWidth, 0)
  assert.equal(switched.loadingHidden, true)
  assert.equal(switched.toolbarInert, false)
  assert.equal(switched.errorHidden, true)

  const colors = [
    [24, 160, 72],
    ...Array.from({ length: 15 }, (_, index) => [
      30 + ((index * 37) % 180),
      60 + ((index * 53) % 170),
      50 + ((index * 71) % 180),
    ]),
  ]
  const jpegBytes = await page.evaluate(async list => {
    const out = []
    for (const [r, g, b] of list) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')'
      ctx.fillRect(0, 0, 16, 16)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95))
      out.push([...new Uint8Array(await blob.arrayBuffer())])
    }
    return out
  }, colors)
  const images = jpegBytes.map((bytes, index) => ({
    ...jpeg(...colors[index]),
    bytes: Uint8Array.from(bytes),
  }))

  const single = encodePdf([imagePage(0)], [images[0]])
  const singleColor = colors[0]
  const redraw = await page.evaluate(
    async ({ bytes, color }) => {
      const { openDocument } = await import('/app.js')
      const original = window.createImageBitmap
      const calls = []
      window.createImageBitmap = async (...args) => {
        calls.push(performance.now())
        await new Promise(resolve => setTimeout(resolve, 80))
        return original(...args)
      }
      const pixel = () => {
        const canvas = document.querySelector('#paper')
        if (!canvas.width) {
          return null
        }
        return [
          ...canvas
            .getContext('2d')
            .getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data,
        ]
      }
      const near = (data, expected, tolerance = 10) =>
        !!data && expected.every((value, index) => Math.abs(value - data[index]) <= tolerance)
      try {
        const result = await openDocument(new File([Uint8Array.from(bytes)], '延迟图片.pdf'))
        const before = pixel()
        const beforeCalls = calls.length
        const deadline = performance.now() + 5000
        let after = pixel()
        while (performance.now() < deadline && !near(after, color)) {
          await new Promise(resolve => requestAnimationFrame(resolve))
          after = pixel()
        }
        return {
          error: result?.error ?? null,
          pages: result?.pages,
          before,
          beforeCalls,
          after,
          calls: calls.length,
        }
      } finally {
        window.createImageBitmap = original
      }
    },
    { bytes: [...single], color: singleColor },
  )
  assert.equal(redraw.error, null)
  assert.equal(redraw.pages, 1)
  assert.ok(
    redraw.before && redraw.before[0] > 240 && redraw.before[1] > 240 && redraw.before[2] > 240,
    JSON.stringify(redraw.before),
  )
  assert.equal(redraw.beforeCalls, 0)
  assert.equal(redraw.calls, 1)
  assert.ok(
    singleColor.every((value, index) => Math.abs(value - redraw.after[index]) <= 10),
    JSON.stringify(redraw.after),
  )

  const shared = encodePdf([imagePage(0), imagePage(0)], [images[0]])
  const reuse = await page.evaluate(
    async ({ bytes, color }) => {
      const { openDocument } = await import('/app.js')
      const original = window.createImageBitmap
      let calls = 0
      window.createImageBitmap = async (...args) => {
        calls++
        return original(...args)
      }
      const near = (data, expected, tolerance = 12) =>
        !!data && expected.every((value, index) => Math.abs(value - data[index]) <= tolerance)
      const center = canvas =>
        canvas.width
          ? [
              ...canvas
                .getContext('2d')
                .getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1)
                .data,
            ]
          : null
      try {
        const result = await openDocument(new File([Uint8Array.from(bytes)], '复用图片.pdf'))
        const deadline = performance.now() + 5000
        let ready = false
        while (performance.now() < deadline) {
          const paper = document.querySelector('#paper')
          const thumbs = [...document.querySelectorAll('#thumbs canvas')]
          ready =
            near(center(paper), color) &&
            thumbs.length === 2 &&
            thumbs.every(canvas => near(center(canvas), color))
          if (ready) {
            break
          }
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
        return { error: result?.error ?? null, ready, calls }
      } finally {
        window.createImageBitmap = original
      }
    },
    { bytes: [...shared], color: singleColor },
  )
  assert.equal(reuse.error, null)
  assert.equal(reuse.ready, true)
  assert.equal(reuse.calls, 1, '同一图片流跨页和缩略图只应解码一次')

  const many = encodePdf(
    colors.map((_, index) => imagePage(index)),
    images,
  )
  const lazy = await page.evaluate(
    async ({ bytes, colors }) => {
      const { openDocument } = await import('/app.js')
      const original = window.createImageBitmap
      let calls = 0
      window.createImageBitmap = async (...args) => {
        calls++
        return original(...args)
      }
      const pixel = () => {
        const canvas = document.querySelector('#paper')
        return canvas.width
          ? [
              ...canvas
                .getContext('2d')
                .getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1)
                .data,
            ]
          : null
      }
      const near = (data, expected, tolerance = 12) =>
        !!data && expected.every((value, index) => Math.abs(value - data[index]) <= tolerance)
      try {
        const result = await openDocument(new File([Uint8Array.from(bytes)], '懒解码多页.pdf'))
        const deadline = performance.now() + 5000
        while (performance.now() < deadline && !near(pixel(), colors[0])) {
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
        await new Promise(resolve => setTimeout(resolve, 150))
        const initialCalls = calls
        const initialColor = pixel()
        const input = document.querySelector('#page')
        input.value = '16'
        input.dispatchEvent(new Event('change'))
        const jumpDeadline = performance.now() + 5000
        while (performance.now() < jumpDeadline && !near(pixel(), colors[15])) {
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
        await new Promise(resolve => setTimeout(resolve, 150))
        return {
          error: result?.error ?? null,
          pages: result?.pages,
          initialCalls,
          finalCalls: calls,
          initialColor,
          finalColor: pixel(),
          page: document.querySelector('#page').value,
        }
      } finally {
        window.createImageBitmap = original
      }
    },
    { bytes: [...many], colors },
  )
  assert.equal(lazy.error, null)
  assert.equal(lazy.pages, 16)
  assert.ok(lazy.initialCalls >= 1 && lazy.initialCalls < 16, String(lazy.initialCalls))
  assert.ok(nearColor(lazy.initialColor, colors[0]), JSON.stringify(lazy.initialColor))
  assert.ok(lazy.finalCalls > lazy.initialCalls)
  assert.equal(lazy.page, '16')
  assert.ok(nearColor(lazy.finalColor, colors[15]), JSON.stringify(lazy.finalColor))
}

function nearColor(data, expected, tolerance = 12) {
  return !!data && expected.every((value, index) => Math.abs(value - data[index]) <= tolerance)
}
