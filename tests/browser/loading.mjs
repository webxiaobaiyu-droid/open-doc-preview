import assert from 'node:assert/strict'

// 统一加载层覆盖启动、等待下载、首屏预览、取消和配置失败，并保持底部进度条原有语义。
export async function checkLoading(page) {
  const base = new URL(page.url()).origin
  const idle = await page.evaluate(() => {
    const boot = document.getElementById('bootLoading')
    return {
      bootHidden: boot.hidden,
      loadingHidden: document.getElementById('loading').hidden,
      mark: boot.querySelector('.odp-loading-mark')?.getAttribute('src'),
      card: !!boot.querySelector('.odp-loading-card'),
      spin: !!boot.querySelector('.odp-loading-spin'),
      progressSpin: !!document.querySelector('#loading .odp-loading-spin'),
    }
  })
  assert.deepEqual(idle, {
    bootHidden: true,
    loadingHidden: true,
    mark: 'mark.svg',
    card: true,
    spin: true,
    progressSpin: true,
  })

  const dark = await page.evaluate(() => {
    const root = document.documentElement
    const boot = document.getElementById('bootLoading')
    const wasHidden = boot.hidden
    const wasDark = root.classList.contains('dark')
    root.classList.add('dark')
    boot.hidden = false
    const card = boot.querySelector('.odp-loading-card')
    const result = {
      overlay: getComputedStyle(boot).backgroundColor,
      card: getComputedStyle(card).backgroundColor,
      spin: getComputedStyle(boot.querySelector('.odp-loading-spin')).borderTopColor,
    }
    boot.hidden = wasHidden
    root.classList.toggle('dark', wasDark)
    return result
  })
  assert.deepEqual(dark, {
    overlay: 'rgba(0, 0, 0, 0)',
    card: 'rgb(25, 35, 52)',
    spin: 'rgb(156, 191, 255)',
  })

  // 下载挂起时显示悬浮 ODP 加载层，可直接从加载层取消并恢复旧文档。
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  const path = '**/sample.docx'
  const route = async request => {
    await gate
    try {
      await request.continue()
    } catch {
      // 取消后请求已中止，无需继续。
    }
  }
  await page.route(path, route)
  const oldName = await page.textContent('#filename')
  let opening
  try {
    opening = page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      const result = await openDocument('/sample.docx', 'text', undefined, {
        fileName: '慢速.docx',
      })
      return result ?? null
    })
    await page.waitForFunction(() => !document.getElementById('bootLoading').hidden)
    const shown = await page.evaluate(() => {
      const boot = document.getElementById('bootLoading')
      const card = boot.querySelector('.odp-loading-card')
      const mark = boot.querySelector('.odp-loading-mark')
      const spin = boot.querySelector('.odp-loading-spin')
      return {
        background: getComputedStyle(boot).backgroundColor,
        cardRadius: getComputedStyle(card).borderRadius,
        cardBorder: getComputedStyle(card).borderTopColor,
        markLoaded: mark.complete && mark.naturalWidth > 0,
        spinName: getComputedStyle(spin).animationName,
        text: document.getElementById('bootProgress').textContent,
        cancelHidden: document.getElementById('bootCancel').hidden,
      }
    })
    assert.equal(shown.background, 'rgba(0, 0, 0, 0)')
    assert.equal(await page.textContent('#stageLabel'), '下载文件')
    assert.equal(await page.textContent('#stageValue'), '0%')
    assert.ok((await page.locator('.odp-loading-card').boundingBox()).height < 60)
    assert.equal(shown.cardRadius, '14px')
    assert.equal(shown.cardBorder, 'rgb(221, 226, 233)')
    assert.equal(shown.markLoaded, true)
    assert.notEqual(shown.spinName, 'none')
    assert.equal(shown.text, '正在打开 慢速.docx')
    assert.equal(shown.cancelHidden, false)
    await page.click('#bootCancel')
    assert.equal(await opening, null)
  } finally {
    release()
    await page.unroute(path, route)
  }
  assert.deepEqual(
    await page.evaluate(() => ({
      bootHidden: document.getElementById('bootLoading').hidden,
      cancelHidden: document.getElementById('bootCancel').hidden,
      loadingHidden: document.getElementById('loading').hidden,
      earlyHidden: document.getElementById('earlyPage').hidden,
      name: document.getElementById('filename').textContent,
      errorHidden: document.getElementById('error').hidden,
    })),
    {
      bootHidden: true,
      cancelHidden: true,
      loadingHidden: true,
      earlyHidden: true,
      name: oldName,
      errorHidden: true,
    },
  )

  // 按实际字节更新下载进度。未知长度时仅报告接收量。
  for (const known of [true, false]) {
    const result = await page.evaluate(async known => {
      const { openDocument } = await import('/app.js')
      const original = window.fetch
      let stream
      const body = new ReadableStream({
        start(controller) {
          stream = controller
        },
      })
      window.fetch = async () =>
        new Response(body, { headers: known ? { 'Content-Length': '8' } : {} })
      try {
        const opening = openDocument('/split.txt')
        stream.enqueue(new TextEncoder().encode('abcd'))
        await new Promise(resolve => setTimeout(resolve, 0))
        const partial = document.getElementById('stageValue').textContent
        stream.enqueue(new TextEncoder().encode('efgh'))
        stream.close()
        const opened = await opening
        return {
          partial,
          format: opened?.format,
          complete: document.getElementById('stageValue').textContent,
        }
      } finally {
        window.fetch = original
      }
    }, known)
    assert.deepEqual(result, { partial: known ? '50%' : '4 B', format: 'txt', complete: '100%' })
  }

  // 模块延迟期间保持悬浮加载层；进入 PDF 临时首屏后撤下悬浮层，只保留底部进度条。
  let releasePdf
  const pdfGate = new Promise(resolve => {
    releasePdf = resolve
  })
  const pdfRoute = async request => {
    await pdfGate
    await request.continue()
  }
  const pdfChunk = /[/]odp-pdf-[A-Z0-9]{8}[.]js$/
  await page.route(pdfChunk, pdfRoute)
  let pdfOpening
  try {
    pdfOpening = page.evaluate(async () => {
      const { openDocument } = await import('/app.js')
      let preview = null
      const result = await openDocument(
        '/report.pdf',
        'text',
        stage => {
          if (stage === 'preview') {
            preview = {
              percent: document.getElementById('earlyProgress').textContent,
              bootHidden: document.getElementById('bootLoading').hidden,
              earlyHidden: document.getElementById('earlyPage').hidden,
              loadingHidden: document.getElementById('loading').hidden,
              spin: !!document.querySelector('#loading .odp-loading-spin'),
              progress: document.getElementById('progress').textContent,
            }
          }
        },
        { fileName: '渐进预览.pdf' },
      )
      return {
        format: result?.format,
        preview,
        bootHidden: document.getElementById('bootLoading').hidden,
        loadingHidden: document.getElementById('loading').hidden,
        earlyHidden: document.getElementById('earlyPage').hidden,
        name: document.getElementById('filename').textContent,
      }
    })
    await page.waitForFunction(() => !document.getElementById('bootLoading').hidden)
    assert.equal(await page.textContent('#bootProgress'), '正在打开 渐进预览.pdf')
    assert.equal(await page.evaluate(() => document.getElementById('bootCancel').hidden), false)
    await page.locator('#stageLabel').filter({ hasText: '加载预览组件' }).waitFor()
    releasePdf()
    const pdf = await pdfOpening
    assert.equal(pdf.format, 'pdf')
    assert.equal(pdf.name, '渐进预览.pdf')
    const { percent, ...preview } = pdf.preview
    assert.match(percent, /^解析页面 [0-9]+%$/)
    assert.deepEqual(preview, {
      bootHidden: true,
      earlyHidden: false,
      loadingHidden: false,
      spin: true,
      progress: '正在打开 渐进预览.pdf',
    })
    assert.equal(pdf.bootHidden, true)
    assert.equal(pdf.loadingHidden, true)
    assert.equal(pdf.earlyHidden, true)
  } finally {
    releasePdf()
    await page.unroute(pdfChunk, pdfRoute)
  }

  // 配置加载期间先显示启动层；配置失败时隐藏启动层并露出错误提示。
  let releaseConfig = () => {}
  const configGate = new Promise(resolve => {
    releaseConfig = resolve
  })
  const configRoute = async request => {
    await configGate
    try {
      await request.continue()
    } catch {
      // 导航或关闭时可能已撤销。
    }
  }
  await page.route('**/config.json', configRoute)
  try {
    await page.goto(base + '/', { waitUntil: 'commit' })
    await page.waitForFunction(() => {
      const boot = document.getElementById('bootLoading')
      return !!boot && !boot.hidden
    })
    assert.deepEqual(
      await page.evaluate(() => ({
        text: document.getElementById('bootProgress').textContent,
        cancelHidden: document.getElementById('bootCancel').hidden,
        loadingHidden: document.getElementById('loading').hidden,
        earlyHidden: document.getElementById('earlyPage').hidden,
      })),
      {
        text: '正在加载预览…',
        cancelHidden: true,
        loadingHidden: true,
        earlyHidden: true,
      },
    )
    releaseConfig()
    await page.waitForFunction(() => document.getElementById('bootLoading').hidden)
    await page.locator('#paper').waitFor({ state: 'visible' })
  } finally {
    releaseConfig()
    await page.unroute('**/config.json', configRoute)
  }

  const abortConfig = request => request.abort()
  await page.route('**/config.json', abortConfig)
  try {
    await page.goto(base + '/')
    await page.waitForFunction(() => {
      const error = document.getElementById('error')
      return !!error && !error.hidden
    })
    const failed = await page.evaluate(() => ({
      bootHidden: document.getElementById('bootLoading').hidden,
      cancelHidden: document.getElementById('bootCancel').hidden,
      loadingHidden: document.getElementById('loading').hidden,
      message: document.getElementById('error').textContent,
    }))
    assert.equal(failed.bootHidden, true)
    assert.equal(failed.cancelHidden, true)
    assert.equal(failed.loadingHidden, true)
    assert.match(failed.message, /预览配置加载失败/)
  } finally {
    await page.unroute('**/config.json', abortConfig)
  }

  await page.goto(base + '/?blank=true&showDemos=false')
  await page.waitForFunction(() => document.getElementById('bootLoading').hidden)
  assert.deepEqual(
    await page.evaluate(() => ({
      bootHidden: document.getElementById('bootLoading').hidden,
      loadingHidden: document.getElementById('loading').hidden,
      earlyHidden: document.getElementById('earlyPage').hidden,
    })),
    { bootHidden: true, loadingHidden: true, earlyHidden: true },
  )
}
