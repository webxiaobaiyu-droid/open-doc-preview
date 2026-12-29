import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { siteSample } from '../fixtures/word/site-sample.mjs'
import { siteReport } from '../apps/website/report.mjs'

// 官网和预览器可分别发布，安装包中保留原有 web 目录和入口。
const out = 'dist/website'
rmSync(out, { recursive: true, force: true })
mkdirSync(out + '/sdk', { recursive: true })
mkdirSync(out + '/assets')
copyFileSync('dist/sdk/index.js', out + '/sdk/index.js')
copyFileSync('dist/assets/main.js', out + '/assets/main.js')
copyFileSync('apps/website/style.css', out + '/style.css')
cpSync('apps/website/assets', out + '/assets', {
  recursive: true,
  filter: path => !path.endsWith('.png'), // 插图已嵌入 Word 样例
})
cpSync('dist/web', out + '/preview', { recursive: true })
writeFileSync(out + '/alpine.docx', siteSample())

// 仅内嵌演示使用精简页头，独立预览页保持完整。
const viewer = readFileSync('dist/web/index.html', 'utf8')
const extra = '<link rel="stylesheet" href="embed.css" />'
writeFileSync(out + '/preview/embed.html', viewer.replace('</head>', extra + '</head>'))
copyFileSync('apps/website/embed.css', out + '/preview/embed.css')

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
execFileSync('npm', ['pack', './dist', '--silent', '--ignore-scripts', '--pack-destination', out], {
  stdio: 'inherit',
})
const data = siteReport(out, version)
const home = readFileSync('apps/website/index.html', 'utf8').replace(/{{(\w+)}}/g, (_, key) => {
  if (!Object.hasOwn(data, key)) {
    throw Error('未知官网字段 ' + key)
  }
  return data[key]
})
writeFileSync(out + '/index.html', home)
