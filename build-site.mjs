import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { siteSample } from './examples/site-sample.mjs'
import { siteReport } from './site/report.mjs'

// 官网和预览器可分别发布，安装包中保留原有 web 目录和入口。
const out = 'target/site'
rmSync(out, { recursive: true, force: true })
mkdirSync(out + '/sdk', { recursive: true })
mkdirSync(out + '/assets')
copyFileSync('sdk/index.js', out + '/sdk/index.js')
copyFileSync('site/main.js', out + '/assets/main.js')
copyFileSync('site/style.css', out + '/style.css')
cpSync('site/assets', out + '/assets', {
  recursive: true,
  filter: path => !path.endsWith('.png'), // 插图已嵌入 Word 样例
})
cpSync('web', out + '/preview', { recursive: true })
writeFileSync(out + '/alpine.docx', siteSample())

// 仅内嵌演示使用精简页头，独立预览页保持完整。
const viewer = readFileSync('web/index.html', 'utf8')
const extra = '<link rel="stylesheet" href="embed.css" />'
writeFileSync(out + '/preview/embed.html', viewer.replace('</head>', extra + '</head>'))
copyFileSync('site/embed.css', out + '/preview/embed.css')

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
execFileSync('npm', ['pack', '--silent', '--ignore-scripts', '--pack-destination', out], {
  stdio: 'inherit',
})
const data = siteReport(out, version)
const home = readFileSync('site/index.html', 'utf8').replace(/{{(\w+)}}/g, (_, key) => {
  if (!Object.hasOwn(data, key)) {
    throw Error('未知官网字段 ' + key)
  }
  return data[key]
})
writeFileSync(out + '/index.html', home)
