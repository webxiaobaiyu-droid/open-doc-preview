import assert from 'node:assert/strict'

// 直接在浏览器生成各个文档包，避免通过 Playwright 传输大型字节数组。
// 从触发文件选择框的 change 事件计时，直到界面更新完成或显示错误。
async function measureLimits() {
  const { unzipSync, zipSync, strToU8 } = await import('/fflate.js')
  const { parseDocx } = await import('/docx.js')
  const MiB = 1024 * 1024
  const wordLimit = 50 * MiB
  const sheetLimit = 16 * MiB
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const body = 'word/document.xml'
  const normal =
    '<w:p><w:pPr><w:spacing w:line="300" w:lineRule="exact"/></w:pPr><w:r><w:t>容量</w:t></w:r></w:p>'

  function xml(tag, content, size) {
    const data = strToU8(
      '<w:' +
        tag +
        ' xmlns:w="' +
        ns +
        '" xmlns:r="urn:r" xmlns:a="urn:a" xmlns:wp="urn:wp">' +
        content +
        '</w:' +
        tag +
        '>',
    )
    if (size == null) {
      return data
    }
    const padded = new Uint8Array(size).fill(32)
    padded.set(data)
    return padded
  }

  const documentXml = (content = normal, size) =>
    xml('document', '<w:body>' + content + '</w:body>', size)
  const base = { [body]: documentXml() }
  const small = zipSync(base)
  const file = document.getElementById('file')
  const error = document.getElementById('error')
  const filename = document.getElementById('filename')
  const help = document.getElementById('help')
  const paper = document.getElementById('paper')
  let serial = 0

  async function open(bytes, extension = 'docx') {
    const name = '容量样例' + ++serial + '.' + extension
    const data = new DataTransfer()
    data.items.add(new File([bytes], name))
    file.files = data.files
    const done = new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (error.hidden && filename.textContent !== name) {
          return
        }
        observer.disconnect()
        clearTimeout(timer)
        resolve()
      })
      const timer = setTimeout(() => {
        observer.disconnect()
        reject(Error('等待打开超时 ' + name))
      }, 30000)
      observer.observe(filename, { childList: true })
      observer.observe(error, { attributes: true, childList: true })
    })
    const start = performance.now()
    file.dispatchEvent(new Event('change', { bubbles: true }))
    await done
    return {
      ms: +(performance.now() - start).toFixed(1),
      error: error.hidden ? '' : error.textContent,
      warning: error.hidden && help.classList.contains('warning') ? help.textContent : '',
      pages: Number(document.getElementById('total').textContent),
    }
  }

  async function png(width, height) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#123456'
    ctx.fillRect(0, 0, width, height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    canvas.width = canvas.height = 0
    return new Uint8Array(await blob.arrayBuffer())
  }

  function images(parts, padding = 0) {
    const zip = {}
    // 包内未被引用的图片文件也计入图片解压总量。
    if (padding) {
      // 复用同一块零字节，避免压缩时同时分配两份 50 MiB 缓冲区。
      const block = new Uint8Array(MiB)
      for (let offset = 0; offset < padding; offset += MiB) {
        zip['word/media/filler' + offset + '.png'] = block.subarray(0, padding - offset)
      }
    }
    let links = ''
    let drawings = ''
    for (const [i, bytes] of parts.entries()) {
      const path = 'media/p' + i + '.png'
      zip['word/' + path] = bytes
      links += '<Relationship Id="i' + i + '" Type="test/image" Target="' + path + '"/>'
      drawings +=
        '<w:drawing><wp:inline><wp:extent cx="304800" cy="304800"/>' +
        '<a:blip r:embed="i' +
        i +
        '"/></wp:inline></w:drawing>'
    }
    zip['word/_rels/document.xml.rels'] = strToU8('<Relationships>' + links + '</Relationships>')
    zip[body] = documentXml(normal + '<w:p><w:r>' + drawings + '</w:r></w:p>')
    return zipSync(zip, { level: 1 })
  }

  const rows = []

  async function probe(label, limit, generate, imageCount = 0, extension = 'docx') {
    const samples = []
    for (const delta of [-1, 0, 1]) {
      const bytes = await generate(limit + delta)
      const sample = await open(bytes, extension)
      if (imageCount) {
        sample.painted = 0
        for (let i = 0; i < imageCount; i++) {
          const rgba = paper
            .getContext('2d')
            .getImageData(
              ((104 + 32 * i) * paper.width) / 794,
              (124 * paper.height) / 1123,
              1,
              1,
            ).data
          if (rgba[0] === 18 && rgba[1] === 52 && rgba[2] === 86) {
            sample.painted++
          }
        }
      }
      samples.push(sample)
    }
    const recovery = await open(small)
    rows.push({
      label,
      limit,
      samples,
      recovery,
      restored: document.getElementById('pageText').textContent,
    })
  }

  // 每种格式只构造一个大包。ZIP 尾部的两个字节是注释长度，追加 0、1、2 字节的注释
  // 即可得到边界两侧的有效文件，三个 File 共享相同的 Blob 数据。
  function sized(parts, limit) {
    const pack = size => zipSync({ ...parts, 'padding.bin': new Uint8Array(size) }, { level: 0 })
    const data = pack(limit - 1 - pack(0).length)
    const prefix = new Blob([data.subarray(0, -2)])
    return size => {
      const length = size - (limit - 1)
      const blob = new Blob([prefix, Uint8Array.of(length, 0), new Uint8Array(length)])
      if (blob.size !== size) {
        throw Error('未达到目标压缩文件大小')
      }
      return blob
    }
  }
  await probe('本地文件', wordLimit, sized(base, wordLimit))
  const sheet = unzipSync(new Uint8Array(await (await fetch('/sheet.xlsx')).arrayBuffer()))
  await probe('XLSX 文件', sheetLimit, sized(sheet, sheetLimit), 0, 'xlsx')
  // 绕过文件选择器，确保解析器在尝试解压之前也会独立检查输入长度。
  let directError = ''
  try {
    parseDocx({ length: wordLimit + 1, byteLength: wordLimit + 1 })
  } catch (error) {
    directError = error.message
  }
  await probe('正文', 4 * MiB, n => zipSync({ [body]: documentXml(normal, n) }))
  for (const [label, part] of [
    ['样式', 'styles'],
    ['编号', 'numbering'],
  ]) {
    await probe(label, 2 * MiB, n =>
      zipSync({ ...base, ['word/' + part + '.xml']: xml(part, '', n) }),
    )
  }
  await probe('页眉页脚', 2 * MiB, n =>
    zipSync({
      ...base,
      'word/header1.xml': xml('hdr', normal, MiB),
      'word/footer1.xml': xml('ftr', normal, n - MiB),
    }),
  )
  await probe('图表', 4 * MiB, n =>
    zipSync({
      ...base,
      'word/charts/chart1.xml': xml('chartSpace', '', 2 * MiB),
      'word/charts/chart2.xml': xml('chartSpace', '', n - 2 * MiB),
    }),
  )
  await probe('ZIP 条目', 10000, n => {
    const parts = { ...base }
    const empty = new Uint8Array(0)
    for (let i = 1; i < n; i++) {
      parts['entry' + i] = empty
    }
    return zipSync(parts, { level: 0 })
  })
  await probe('字素', 150000, n =>
    zipSync({ [body]: documentXml(normal.replace('容量', '汉'.repeat(n))) }),
  )
  await probe('页数', 300, n =>
    zipSync({
      [body]: documentXml(
        normal.replace('容量', '起' + '</w:t><w:br w:type="page"/><w:t>续'.repeat(n - 1)),
      ),
    }),
  )
  const dot = await png(1, 1)
  await probe('图片解压量', 50 * MiB, n => images([dot], n - dot.length), 1)
  // 同一张 400 万像素的 PNG 存到不同路径即可分别计数，无需创建 3200 万像素的画布。
  // 前 8 张图共 31996000 像素，最后一张只调宽度，以 1 像素为步长探测上限。
  const fixed = [...Array(7).fill(await png(4000, 1000)), await png(4000, 999)]
  await probe('位图像素', 32000000, async n => images([...fixed, await png(n - 31996000, 1)]), 9)
  return { engine: document.getElementById('engine').textContent, rows, directError }
}

export async function checkLimits(page) {
  const throttle = Number(process.env.ODP_CPU_RATE ?? 1)
  assert.ok(Number.isFinite(throttle) && throttle >= 1)
  if (throttle > 1) {
    const session = await page.context().newCDPSession(page)
    await session.send('Emulation.setCPUThrottlingRate', { rate: throttle })
  }
  const { engine, rows, directError } = await page.evaluate(measureLimits)
  const reasons = {
    本地文件: /50 MB/,
    'XLSX 文件': /16 MB/,
    正文: /正文 XML/,
    样式: /样式 XML/,
    编号: /编号 XML/,
    页眉页脚: /页眉页脚 XML/,
    图表: /图表 XML/,
    'ZIP 条目': /资源过多/,
    字素: /15 万/,
    页数: /300 页/,
    图片解压量: /图片.*50 MB/,
    位图像素: /图片.*上限/,
  }
  assert.match(directError, reasons.本地文件, '直接调用 parseDocx 时应拒绝超限文件')
  assert.deepEqual(rows.map(row => row.label).sort(), Object.keys(reasons).sort())
  for (const { label, limit, samples, recovery, restored } of rows) {
    const [below, equal, above] = samples
    for (const result of [below, equal, recovery]) {
      assert.equal(result.error + result.warning, '', label + ' 在边界内或恢复时失败')
    }
    assert.equal(restored, '容量', label + ' 超限后应能打开正常文档')
    assert.equal(recovery.pages, 1)
    if (label === '页数') {
      assert.deepEqual([below.pages, equal.pages], [limit - 1, limit])
    }
    if (label === '位图像素' || label === '图片解压量') {
      assert.match(above.warning, reasons[label])
      assert.equal(above.error, '')
      const count = label === '位图像素' ? 9 : 1
      assert.deepEqual(
        samples.map(s => s.painted),
        [count, count, count - 1],
      )
    } else {
      assert.match(above.error, reasons[label])
    }
    if (process.argv.includes('容量边界')) {
      console.log(
        engine,
        label,
        limit,
        '低于/等于/超出/恢复（ms）',
        [...samples, recovery].map(s => s.ms).join('/'),
        above.error || above.warning,
      )
    }
  }
}
