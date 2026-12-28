import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { median } from '../tests/bench-stats.mjs'

const kib = 1024
const mib = kib ** 2
const size = n => (n >= mib ? (n / mib).toFixed(2) + ' MiB' : (n / kib).toFixed(1) + ' KiB')
const fixed = n => n.toFixed(1)
const details = (value, unit) => fixed(value) + ' <small>' + unit + '</small>'
const escape = str => str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// 每份响应独立 gzip。静态部署目录不含官网专用的内嵌页和样式。
function sizes(paths) {
  let raw = 0
  let gzip = 0
  for (const path of paths) {
    const data = readFileSync(path)
    raw += data.length
    gzip += gzipSync(data).length
  }
  return { raw, gzip }
}

export function siteReport(out, version) {
  const report = JSON.parse(readFileSync('site/benchmark.json', 'utf8'))
  const { large, medians, repeat, cpu, browser, viewport, date } = report
  const files = readdirSync('web', { recursive: true, withFileTypes: true })
    .filter(f => f.isFile())
    .map(f => f.parentPath + '/' + f.name)
  const sdk = sizes(['sdk/index.js', 'sdk/style.css'])
  const startup = sizes(
    report.startup
      .filter(path => path !== 'layout.wasm' || files.includes('web/layout.wasm'))
      .map(path => 'web/' + path),
  )
  const wasm = files.includes('web/layout.wasm') ? sizes(['web/layout.wasm']) : null
  const assets = {
    sdk,
    startup,
    wasm,
    pdf: sizes(['web/pdf-lib.js', 'web/pdf.worker.js']),
    web: sizes(files),
    archive: statSync(out + '/open-doc-preview-' + version + '.tgz').size,
  }
  const rows = Object.entries(large).map(([format, row]) => {
    const { ms } = median(row.runs.map(ms => ({ ms })))
    return { ...row, format: format.toUpperCase(), ms }
  })
  const max = Math.ceil(Math.max(...rows.flatMap(row => row.runs)) / 40) * 40
  const table = rows
    .map(({ format, bytes, runs, ms, pages }) => {
      const lo = Math.min(...runs)
      const hi = Math.max(...runs)
      return (
        '<div class="sample"><div class="format"><strong>' +
        format +
        '</strong><span>' +
        Number((bytes / mib).toFixed(1)) +
        ' MiB · ' +
        pages +
        ' 页</span></div>' +
        '<div class="plot" aria-hidden="true"><i style="width:' +
        (ms / max) * 100 +
        '%"></i><b style="left:' +
        (lo / max) * 100 +
        '%;width:' +
        ((hi - lo) / max) * 100 +
        '%"></b></div>' +
        '<div class="result">' +
        details(ms, 'ms') +
        '</div><div class="range">' +
        fixed(lo) +
        ' – ' +
        fixed(hi) +
        '</div></div>'
      )
    })
    .join('')
  const names = {
    illustrated: '图文混排',
    long: '10 万字',
    tables: '24 张表格',
    pictures: '48 张图片',
    limit: '15 万字',
  }
  const docx = Object.entries(names)
    .map(([key, name]) => {
      const row = medians.WASM[key]
      const js = medians.JS[key]
      return (
        '<tr><th scope="row">' +
        name +
        '</th><td>' +
        row.pages +
        '</td>' +
        [row.visible, js.visible, row.full, js.full]
          .map(n => '<td>' + fixed(n) + '</td>')
          .join('') +
        '</tr>'
      )
    })
    .join('')
  const memory = Object.entries(names)
    .map(([key, name]) => {
      const row = medians.WASM[key]
      return (
        '<tr><th scope="row">' +
        name +
        '</th>' +
        [row.next, row.jump, row.zoom, row.heapMiB, row.canvasMiB]
          .map(n => '<td>' + fixed(n) + '</td>')
          .join('') +
        '</tr>'
      )
    })
    .join('')
  const modules = [
    ['宿主 SDK', 'index.js + style.css', sdk],
    ['DOCX 首次预览', 'HTML、CSS、脚本及可用的排版内核', startup],
    ['WASM 排版内核', 'layout.wasm', wasm],
    ['PDF.js 与 Worker', '按需加载，不含字体和字符映射', assets.pdf],
    ['完整部署目录', 'web/ · 含所有格式、静态资源及示例', assets.web],
  ]
    .map(
      ([name, description, row]) =>
        '<tr><th scope="row">' +
        name +
        '<span>' +
        description +
        '</span></th><td>' +
        (row ? size(row.raw) : '未构建') +
        '</td><td>' +
        (row ? size(row.gzip) : '—') +
        '</td></tr>',
    )
    .join('')
  writeFileSync(
    out + '/benchmark.json',
    JSON.stringify({ ...report, assets, version }, null, 2) + '\n',
  )
  return {
    version,
    table,
    docx,
    memory,
    modules,
    ticks: Array.from({ length: 5 }, (_, i) => '<span>' + (i * max) / 4 + '</span>').join(''),
    cold: fixed(medians.WASM.illustrated.cold),
    pdf: fixed(rows.find(row => row.format === 'PDF').ms),
    sdk: fixed(sdk.gzip / kib),
    archive: (assets.archive / mib).toFixed(2),
    environment:
      escape(cpu) +
      ' · Chromium ' +
      escape(browser.split('.')[0]) +
      ' · ' +
      viewport.width +
      ' × ' +
      viewport.height,
    repeat,
    date: date.slice(0, 10),
    node: escape(report.node),
  }
}
