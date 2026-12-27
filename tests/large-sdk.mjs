import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { largeSample, limit } from './large-samples.mjs'
import { hasWasm } from './server.mjs'

// 同一个真实文件分别走 SDK 文件/字节、已知长度下载和分块下载。超限响应故意不结束。
const closed = new Set()
let sample
export function serveLarge(request, response) {
  const path = request.url.slice('/large'.length)
  if (!sample) {
    return response.writeHead(404).end()
  }
  if (path === '/file') {
    response.setHeader('Content-Length', limit)
    return response.end(sample)
  }
  if (path === '/chunks') {
    response.write(sample.subarray(0, limit / 2))
    return response.end(sample.subarray(limit / 2))
  }
  if (path === '/encoded') {
    // 声明的是传输长度，解码后的正文超过 100 MiB。
    const data = gzipSync(Buffer.concat([sample, Buffer.from(' ')]), { level: 1 })
    response.setHeader('Content-Encoding', 'gzip')
    response.setHeader('Content-Length', data.length)
    return response.end(data)
  }
  response.on('close', () => closed.add(path))
  if (path === '/header') {
    response.setHeader('Content-Length', limit + 1)
    return response.flushHeaders()
  }
  response.write(sample)
  response.write(' ')
}

export async function checkLargeSdk(page) {
  const base = '/large'
  for (const format of ['ppt', 'pptx', 'pdf']) {
    closed.clear()
    const atLimit = await largeSample(page, format)
    sample = atLimit()
    const result = await page.evaluate(
      async ({ base, format, limit }) => {
        const { createViewer } = await import('/sdk/index.js')
        const reader = createViewer('main')
        const fileName = '图文.' + format.toUpperCase()
        const options = { fileName, timeout: 15000 }
        const loaded = []
        const errors = []
        reader.on('loaded', doc => loaded.push([doc.format, doc.pages, doc.engine]))
        reader.on('error', error => errors.push(error.code))
        try {
          await reader.open(base + '/file', options)
          await reader.goToPage(2)
          const view = reader.element.contentDocument
          const codes = []
          for (const path of ['/header', '/stream', '/encoded']) {
            codes.push(
              await reader.open(base + path, options).then(
                () => 'accepted',
                e => e.code,
              ),
            )
          }
          const kept = [
            view.querySelector('#filename').textContent,
            view.querySelector('#page').value,
          ]
          await reader.open(base + '/chunks', options)
          const data = await (await fetch(base + '/file')).arrayBuffer()
          if (data.byteLength !== limit) {
            throw Error('下载长度不符')
          }
          if (format === 'ppt') {
            await reader.open(new File([data], fileName))
          } else if (format === 'pptx') {
            const padded = new Uint8Array(limit + 2)
            padded.set(new Uint8Array(data), 1)
            await reader.open(padded.subarray(1, -1), options)
          } else {
            await reader.open(data, options)
          }
          const original = data.byteLength
          const tooLarge = await reader.open(new Blob([data, ' ']), options).catch(e => e.code)
          const recovered = await reader.open('/web/sample.docx')
          return { loaded, errors, codes, kept, original, tooLarge, recovered: recovered.format }
        } finally {
          reader.destroy()
        }
      },
      { base, format, limit },
    )
    const engine = hasWasm ? 'wasm' : 'js'
    assert.deepEqual(result, {
      loaded: [
        ...Array(3).fill([format, 3, format === 'pdf' ? 'js' : engine]),
        ['docx', 3, engine],
      ],
      errors: Array(4).fill('FILE_TOO_LARGE'),
      codes: Array(3).fill('FILE_TOO_LARGE'),
      kept: ['图文.' + format.toUpperCase(), '2'],
      original: limit,
      tooLarge: 'FILE_TOO_LARGE',
      recovered: 'docx',
    })
    for (let i = 0; closed.size < 2 && i < 100; i++) {
      await delay(20)
    }
    assert.deepEqual(closed, new Set(['/header', '/stream']))
    sample = undefined
    console.log(
      '[通过] SDK/iframe',
      format,
      '100 MiB 文件或字节、有长度与分块 URL、超 1 字节断流和恢复',
    )
  }
}
