import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename, dirname, relative } from 'node:path/posix'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { sheetSample } from '../fixtures/excel/sheet.mjs'
import { tableSample } from '../fixtures/word/table.mjs'
import { illustratedSample } from '../fixtures/word/illustrated.mjs'
import { docSample } from '../fixtures/word/doc.mjs'
import { xlsSample } from '../fixtures/excel/xls.mjs'
import { pptSample } from '../fixtures/powerpoint/ppt.mjs'
import { pptxObjects } from '../fixtures/powerpoint/pptx-objects.mjs'
import { pptxSample } from '../fixtures/powerpoint/pptx.mjs'
import { sample } from '../fixtures/word/sample.mjs'
import { pdfSample } from '../fixtures/pdf/pdf.mjs'

// 完整构建统一重编译，避免增量缓存影响 Vue 推断声明的字段顺序及安装包摘要。
const previewOnly = process.argv.includes('--preview')
const project = previewOnly ? 'packages/viewer' : 'tsconfig.build.json'
const compiler = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))
execFileSync(process.execPath, [compiler, '-b', project, '--force'], {
  stdio: 'inherit',
})

// 用平铺文件名延续原来的 web/* 路径。构建只遍历当前源码，忽略编译目录中的旧模块。
const entries = new Map([
  ['@open-doc-preview/sdk', 'sdk/index.js'],
  ['@open-doc-preview/sdk/binding', 'packages/binding.js'],
  ['fflate/browser', 'web/fflate.js'],
  ['marked', 'web/marked.js'],
])
const browserModules = new Map()
for (const pkg of ['core', 'viewer']) {
  const root = 'packages/' + pkg
  for (const file of readdirSync(root + '/src', { recursive: true })) {
    if (
      !file.endsWith('.ts') ||
      file.endsWith('.d.ts') ||
      (pkg === 'core' && file === 'index.ts')
    ) {
      continue
    }
    const source = root + '/dist/' + file.replaceAll('\\', '/').slice(0, -3) + '.js'
    const name = basename(source)
    if (browserModules.has(name) || [...entries.values()].includes('web/' + name)) {
      throw Error('静态模块重名 ' + name + '，请检查 ' + source)
    }
    browserModules.set(name, source)
  }
}

// 修改 ESM 和声明中的模块说明符，保留动态导入以及 new URL(..., import.meta.url)。
function relocate(source, output) {
  let code = readFileSync(source, 'utf8')
  for (const { fileName, pos, end } of ts.preProcessFile(code).importedFiles.reverse()) {
    let target = entries.get(fileName)
    if (
      output.startsWith('web/') &&
      (fileName.startsWith('.') || fileName.startsWith('@open-doc-preview/core/'))
    ) {
      const name = fileName.startsWith('.') ? basename(fileName) : basename(fileName) + '.js'
      if (!browserModules.has(name)) {
        throw Error(source + ' 引用了未部署的模块 ' + fileName)
      }
      target = 'web/' + name
    } else if (output.startsWith('packages/binding.') && fileName === './index.js') {
      target = 'sdk/index.js'
    }
    if (target) {
      const path = relative(dirname(output), target)
      code =
        code.slice(0, pos + 1) + (path.startsWith('.') ? path : './' + path) + code.slice(end + 1)
    } else if (!fileName.startsWith('.') && !['react', 'vue'].includes(fileName)) {
      throw Error(source + ' 未配置部署路径 ' + fileName)
    }
  }
  writeFileSync('dist/' + output, code)
}

function reset(dir) {
  rmSync('dist/' + dir, { recursive: true, force: true })
  mkdirSync('dist/' + dir, { recursive: true })
}
reset('web')
for (const [name, source] of browserModules) {
  relocate(source, 'web/' + name)
}
for (const file of [
  'index.html',
  'compat.js',
  'config.json',
  'assets/mark.svg',
  'styles/style.css',
  'styles/markdown.css',
  'styles/review.css',
  'styles/mobile.css',
]) {
  copyFileSync('apps/preview/' + file, 'dist/web/' + basename(file))
}
copyFileSync('node_modules/fflate/esm/browser.js', 'dist/web/fflate.js')
copyFileSync('node_modules/fflate/LICENSE', 'dist/web/fflate-LICENSE.txt')
copyFileSync('LICENSE', 'dist/web/LICENSE.txt')
copyFileSync('node_modules/marked/lib/marked.esm.js', 'dist/web/marked.js')
copyFileSync('node_modules/marked/LICENSE', 'dist/web/marked-LICENSE.txt')
cpSync('apps/preview/pdf-assets', 'dist/web/pdf-assets', { recursive: true })
cpSync('apps/preview/fonts', 'dist/web/fonts', { recursive: true })
copyFileSync('fixtures/attachments/guide.md', 'dist/web/guide.md')
copyFileSync('fixtures/art/route.png', 'dist/web/route.png')
copyFileSync('fixtures/attachments/walk.txt', 'dist/web/walk.txt')
copyFileSync('fixtures/attachments/records.json', 'dist/web/records.json')
copyFileSync('fixtures/attachments/traffic.csv', 'dist/web/traffic.csv')
writeFileSync('dist/web/report.pdf', pdfSample())
writeFileSync('dist/web/sample.docx', sample())
writeFileSync('dist/web/table.docx', tableSample())
writeFileSync('dist/web/illustrated.docx', illustratedSample())
writeFileSync('dist/web/sheet.xlsx', sheetSample())
writeFileSync('dist/web/sample.doc', docSample())
writeFileSync('dist/web/sheet.xls', xlsSample())
writeFileSync('dist/web/slides.pptx', pptxSample())
writeFileSync('dist/web/objects.pptx', pptxObjects({ demo: true }))
copyFileSync('fixtures/excel/objects.xls', 'dist/web/objects.xls')
writeFileSync('dist/web/walk.ppt', pptSample())

// 保留相同编译结果的未分包副本，供本机对照实验和按源码注入的排版测试使用。
if (!previewOnly) {
  reset('web-dev')
  cpSync('dist/web', 'dist/web-dev', { recursive: true })
}
await import('./build-preview.mjs')

if (!previewOnly) {
  reset('sdk')
  reset('packages')
  for (const name of ['react', 'vue']) {
    mkdirSync('dist/packages/' + name)
  }
  for (const ext of ['.js', '.d.ts']) {
    for (const name of ['index', 'protocol', 'binding']) {
      const dest = name === 'binding' ? 'packages/' : 'sdk/'
      relocate('packages/sdk/dist/' + name + ext, dest + name + ext)
    }
    for (const name of ['react', 'vue']) {
      relocate('packages/' + name + '/dist/index' + ext, 'packages/' + name + '/index' + ext)
    }
  }
  copyFileSync('packages/sdk/src/style.css', 'dist/sdk/style.css')
  reset('assets')
  relocate('apps/website/dist/main.js', 'assets/main.js')
  const { assemblePackage } = await import('./package.mjs')
  assemblePackage()
  await import('./build-admin.mjs')
}
