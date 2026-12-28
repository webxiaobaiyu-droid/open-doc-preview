import { copyFileSync, cpSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { sheetSample } from './examples/sheet.mjs'
import { tableSample } from './examples/table.mjs'
import { illustratedSample } from './examples/illustrated.mjs'
import { docSample } from './examples/doc.mjs'
import { xlsSample } from './examples/xls.mjs'
import { pptSample } from './examples/ppt.mjs'
import { pptxObjects } from './examples/pptx-objects.mjs'
import { pptxSample } from './examples/pptx.mjs'
import { sample } from './examples/sample.mjs'
import { pdfSample } from './examples/pdf.mjs'

// 直接运行构建脚本和 npm pack 都先做严格编译。编译失败时不复制旧声明。
const compiler = fileURLToPath(import.meta.resolve('typescript/bin/tsc'))
const compile = spawnSync(process.execPath, [compiler, '--project', 'tsconfig.build.json'], {
  stdio: 'inherit',
})
if (compile.error) {
  throw compile.error
}
if (compile.status !== 0) {
  process.exit(compile.status ?? 1)
}

// 仅 SDK 和框架适配器需要在安装包中发布声明。
for (const dir of ['sdk', 'packages']) {
  cpSync('target/types/' + dir, dir, { recursive: true })
}

copyFileSync('node_modules/fflate/esm/browser.js', 'web/fflate.js')
copyFileSync('node_modules/fflate/LICENSE', 'web/fflate-LICENSE.txt')
copyFileSync('LICENSE', 'web/LICENSE.txt')
copyFileSync('node_modules/marked/lib/marked.esm.js', 'web/marked.js')
copyFileSync('node_modules/marked/LICENSE', 'web/marked-LICENSE.txt')
const pdf = 'node_modules/pdfjs-dist/'
copyFileSync(pdf + 'build/pdf.min.mjs', 'web/pdf-lib.js')
copyFileSync(pdf + 'build/pdf.worker.min.mjs', 'web/pdf.worker.js')
copyFileSync(pdf + 'LICENSE', 'web/pdf-LICENSE.txt')
for (const dir of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
  cpSync(pdf + dir, 'web/pdf-assets/' + dir, { recursive: true })
}
copyFileSync('examples/guide.md', 'web/guide.md')
copyFileSync('examples/art/route.png', 'web/route.png')
copyFileSync('examples/walk.txt', 'web/walk.txt')
copyFileSync('examples/traffic.csv', 'web/traffic.csv')
writeFileSync('web/report.pdf', pdfSample())
writeFileSync('web/sample.docx', sample())
writeFileSync('web/table.docx', tableSample())
writeFileSync('web/illustrated.docx', illustratedSample())
writeFileSync('web/sheet.xlsx', sheetSample())
writeFileSync('web/sample.doc', docSample())
writeFileSync('web/sheet.xls', xlsSample())
writeFileSync('web/slides.pptx', pptxSample())
writeFileSync('web/objects.pptx', pptxObjects({ demo: true }))
copyFileSync('examples/objects.xls', 'web/objects.xls')
writeFileSync('web/walk.ppt', pptSample())

// 先清理旧内核，确保缺少编译目标时浏览器使用当前版本的 JS 回退实现。
rmSync('web/layout.wasm', { force: true })
const target = 'wasm32-unknown-unknown'
const targets = spawnSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8' })
if (targets.stdout?.includes(target)) {
  const build = spawnSync('cargo', ['build', '--target', target, '--release'], { stdio: 'inherit' })
  if (build.status !== 0) {
    process.exit(1)
  }
  copyFileSync('target/' + target + '/release/odp_layout.wasm', 'web/layout.wasm')
} else {
  console.warn('Using JS layout. Run rustup target add wasm32-unknown-unknown for Rust layout.')
}
