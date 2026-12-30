import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path/posix'
import ts from 'typescript'
import { acceptFormats, formats } from '../../dist/web/file-limits.js'
import { demos } from '../../dist/web/demos.js'

const read = name => readFileSync(name, 'utf8')
const pkg = JSON.parse(read('package.json'))
const api = 'api/' + pkg.version + '.md'
const reference = read('dist/' + api)
assert.ok(reference.startsWith('# Open Doc Preview ' + pkg.version + ' API'))
assert.ok(read('README.md').includes('(docs/' + api + ')'))
// 选择器可能顺序不同，但要与运行时白名单包含同一批扩展名和别名。
const accepted = acceptFormats(formats).split(',').sort()
for (const file of ['dist/web/index.html', 'apps/website/index.html', 'examples/index.html']) {
  assert.deepEqual(/accept="([^"]+)"/.exec(read(file))?.[1].split(',').sort(), accepted, file)
}
for (const format of formats) {
  assert.ok(reference.includes('`' + format + '`'), api + ' 缺少格式 ' + format)
}
// 按构建后的公开声明核对文档。新方法、事件和配置字段需要一起补充说明。
const types = ts.createSourceFile('index.d.ts', read('dist/sdk/index.d.ts'), ts.ScriptTarget.Latest)
for (const item of types.statements) {
  if (
    ts.isInterfaceDeclaration(item) &&
    ['Viewer', 'ViewerEvents', 'ViewerOptions', 'OpenOptions', 'DisplayOptions'].includes(
      item.name.text,
    )
  ) {
    for (const member of item.members) {
      const name = member.name.getText(types)
      assert.match(reference, new RegExp('\\b' + name + '\\b'), api + ' 缺少 ' + name)
    }
  }
}

const out = 'dist/npm'
mkdirSync(out, { recursive: true })
const report = JSON.parse(
  execFileSync('npm', ['pack', './dist', '--ignore-scripts', '--pack-destination', out, '--json'], {
    encoding: 'utf8',
  }),
)
// npm 10 返回数组，npm 12 按包名返回对象。
const manifest = Array.isArray(report) ? report[0] : report[pkg.name]
assert.equal(manifest.id, pkg.name + '@' + pkg.version)
assert.equal(manifest.filename, pkg.name + '-' + pkg.version + '.tgz')
const archive = readFileSync(out + '/' + manifest.filename)
assert.equal(manifest.size, archive.length)
assert.equal(manifest.integrity, 'sha512-' + createHash('sha512').update(archive).digest('base64'))
assert.equal(pkg.bin['odp-deploy'], 'deploy.mjs')
assert.equal(pkg.types, pkg.exports['.'].types)
for (const peer of ['react', 'vue']) {
  assert.ok(pkg.peerDependencies[peer] && pkg.peerDependenciesMeta[peer].optional)
}
for (const key of ['preinstall', 'install', 'postinstall']) {
  assert.ok(!pkg.scripts[key], '安装时不应修改消费工程')
}

// 对照源码和锁定的 PDF 依赖，拒绝缺失的静态资源、残留模块和意外夹带的本地文件。
const paths = new Set(manifest.files.map(file => file.path))
for (const entry of Object.values(pkg.exports)) {
  for (const path of typeof entry === 'string' ? [entry] : Object.values(entry)) {
    if (!path.includes('*')) {
      assert.ok(paths.has(path.slice(2)), '导出入口缺失 ' + path)
    }
  }
}
for (const [name, demo] of Object.entries(demos)) {
  assert.ok(paths.has('web/' + demo.path.slice(2)), '缺少内置样例 ' + name)
  assert.ok(read('dist/web/index.html').includes('id="' + name + 'Demo"'), '缺少示例按钮 ' + name)
}
const expected = new Set([
  'LICENSE',
  'README.md',
  'package.json',
  'deploy.mjs',
  'sdk/style.css',
  api,
])
function include(dir, names) {
  for (const name of names) {
    expected.add(dir + '/' + name)
  }
}
const modules = new Set()
for (const workspace of ['core', 'viewer']) {
  for (const file of readdirSync('packages/' + workspace + '/src', { recursive: true })) {
    if (
      file.endsWith('.ts') &&
      !file.endsWith('.d.ts') &&
      !(workspace === 'core' && file === 'index.ts')
    ) {
      modules.add('web/' + basename(file, '.ts') + '.js')
    }
  }
}
for (const name of [
  'sdk/index',
  'sdk/protocol',
  'packages/binding',
  'packages/react/index',
  'packages/vue/index',
]) {
  modules.add(name + '.js')
  modules.add(name + '.d.ts')
}

// 直接部署时没有 npm 解析器。类型和运行时代码都只能指向包内文件及各自的可选框架。
for (const path of modules) {
  expected.add(path)
  for (const { fileName } of ts.preProcessFile(read('dist/' + path)).importedFiles) {
    if (fileName === 'react' || fileName === 'vue') {
      assert.equal(dirname(path), 'packages/' + fileName)
      continue
    }
    const target = join(dirname(path), fileName)
    assert.ok(fileName.startsWith('.') && paths.has(target), path + ' 引用了包外模块 ' + fileName)
    if (path.startsWith('web/')) {
      assert.ok(target.startsWith('web/'), path + ' 依赖了静态目录以外的模块')
    }
  }
}
include('web', [
  'index.html',
  'config.json',
  'mark.svg',
  'style.css',
  'markdown.css',
  'review.css',
  'mobile.css',
  'LICENSE.txt',
  'marked.js',
  'marked-LICENSE.txt',
  'fflate.js',
  'fflate-LICENSE.txt',
  'pdf-LICENSE.txt',
  'pdf-lib.js',
  'pdf.worker.js',
  'report.pdf',
  'guide.md',
  'walk.txt',
  'traffic.csv',
  'route.png',
  'sample.docx',
  'illustrated.docx',
  'table.docx',
  'sample.doc',
  'sheet.xls',
  'sheet.xlsx',
  'objects.xls',
  'slides.pptx',
  'objects.pptx',
  'walk.ppt',
])
assert.ok(!paths.has('web/layout.wasm') && !paths.has('web/engine.js'))
assert.ok(paths.has('web/pdf-assets/wasm/openjpeg.wasm'))
for (const dir of ['cmaps', 'iccs', 'standard_fonts', 'wasm']) {
  include('web/pdf-assets/' + dir, readdirSync('node_modules/pdfjs-dist/' + dir))
}
include('examples/integration', [
  'package.json',
  'preview.config.json',
  'configuration.md',
  'build.mjs',
  'basic.html',
  'index.html',
  'iframe.html',
  'basic.js',
  'react.js',
  'vue.js',
  'consumer.ts',
  'consumer-react.ts',
  'consumer-vue.ts',
  'flutter.md',
  'uni-app.md',
  'mobile/README.md',
  'mobile/android/build.gradle',
  'mobile/android/gradle.properties',
  'mobile/android/settings.gradle',
  'mobile/android/src/main/AndroidManifest.xml',
  'mobile/android/src/main/java/example/preview/PreviewActivity.kt',
  'mobile/flutter/main.dart',
  'mobile/ios/PreviewController.swift',
  'mobile/uni-app/Preview.vue',
  'mobile/uni-app/uni.html',
])
assert.deepEqual(
  [...expected].filter(path => !paths.has(path)),
  [],
  '安装包缺少文件',
)
assert.deepEqual(
  [...paths].filter(path => !expected.has(path) && !/^api\/\d+\.\d+\.\d+\.md$/.test(path)),
  [],
  '安装包多出文件',
)
assert.deepEqual(
  manifest.files.filter(file => !file.size),
  [],
  '安装包内有空文件',
)
writeFileSync(out + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log('[通过]', out + '/' + manifest.filename, paths.size, '个文件', manifest.size, '字节')
console.log(manifest.integrity)
