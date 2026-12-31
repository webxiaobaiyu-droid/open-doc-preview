import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { basename, dirname, join } from 'node:path/posix'
import { gunzipSync } from 'node:zlib'
import { marked } from 'marked'
import ts from 'typescript'
import { packArchive } from '../../scripts/package.mjs'
import { acceptFormats, formats } from '../../dist/web/file-limits.js'
import { demos } from '../../dist/web/demos.js'

const read = name => readFileSync(name, 'utf8')
const pkg = JSON.parse(read('package.json'))
const local = JSON.parse(read('dist/package.json'))
assert.equal(pkg.private, true)
assert.equal(local.private, true)
for (const key of [
  'name',
  'version',
  'license',
  'type',
  'types',
  'bin',
  'exports',
  'files',
  'peerDependencies',
  'peerDependenciesMeta',
]) {
  assert.deepEqual(local[key], pkg[key], '安装包清单与根工程不一致 ' + key)
}
for (const key of ['workspaces', 'scripts', 'devDependencies', 'dependencies', 'publishConfig']) {
  assert.ok(!Object.hasOwn(local, key), '安装包不应携带 ' + key)
}
assert.equal(JSON.parse(read('dist/web/config.json')).diagnosticReport.enabled, false)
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
const manifest = packArchive('./dist', out)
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
// 按 tgz 清单解析链接，防止仓库同名文件、未打包文件或大小写差异掩盖错误。
const headings = new Map()
const links = []
for (const path of paths) {
  if (!path.endsWith('.md')) {
    continue
  }
  const ids = new Set()
  headings.set(path, ids)
  marked.walkTokens(marked.lexer(read('dist/' + path)), token => {
    if (token.type === 'heading') {
      const slug = token.text
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replaceAll(' ', '-')
      let id = slug
      for (let i = 1; ids.has(id); i++) {
        id = slug + '-' + i
      }
      ids.add(id)
    } else if (token.type === 'link' || token.type === 'image') {
      if (!/^https?:\/\//i.test(token.href)) {
        links.push([path, token.href])
      }
    }
  })
}
for (const [path, href] of links) {
  const [url, hash] = href.split('#')
  const name = decodeURIComponent(url.split('?')[0])
  const to = name ? join(dirname(path), name).replace(/\/$/, '') : path
  const directory = [...paths].some(file => file.startsWith(to + '/'))
  const message = path + ' 中的链接失效 ' + href
  assert.ok(!name.startsWith('/') && (paths.has(to) || directory), message)
  if (hash) {
    assert.ok(headings.get(to)?.has(decodeURIComponent(hash)), message)
  }
}
const readme = read('dist/README.md')
marked.walkTokens(marked.lexer(read('README.md')), token => {
  if (token.type === 'heading' || token.type === 'code') {
    assert.ok(readme.includes(token.text), '包内说明丢失根 README 内容 ' + token.text.slice(0, 60))
  }
})
assert.ok(readme.includes('pnpm add ./' + manifest.filename))
assert.ok(readme.includes('odp-deploy dist/preview'))
for (const name of [
  api,
  'examples/integration/configuration.md',
  'examples/integration/index.html',
  'LICENSE',
]) {
  assert.ok(
    links.some(([path, href]) => path === 'README.md' && href.split('#')[0] === name),
    '安装说明缺少 ' + name,
  )
}
for (const name of ['react.js', 'vue.js', 'iframe.html', 'mobile/README.md']) {
  assert.ok(
    reference.includes('](../examples/integration/' + name + ')'),
    api + ' 缺少示例 ' + name,
  )
}
console.log('[通过]', headings.size, '份包内 Markdown，', links.length, '处相对链接和锚点')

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
const { scripts } = JSON.parse(read('dist/preview-assets.json'))
assert.ok(scripts.length > 1)
const modules = new Set()
for (const name of scripts) {
  assert.match(name, /^odp-[A-Za-z0-9._-]+-[A-Z0-9]{8}[.]js$/)
  modules.add('web/' + name)
}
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
  'compat.js',
  'report.pdf',
  'guide.md',
  'walk.txt',
  'records.json',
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
include('web/pdf-assets/wasm', readdirSync('apps/preview/pdf-assets/wasm'))
include('web/fonts', readdirSync('apps/preview/fonts'))
include('examples/integration', [
  'package.json',
  'pnpm-workspace.yaml',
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

// 在小型副本验证直接 pnpm pack 的钩子，避免在仓库内暂存 README 或创建链接。
const fixture = mkdtempSync(join(tmpdir(), 'odp-pack-'))
try {
  const run = action =>
    execFileSync(process.execPath, [resolve('scripts/pack.mjs'), action], {
      cwd: fixture,
      stdio: 'pipe',
    })
  const root = join(fixture, 'README.md')
  const backup = join(fixture, '.odp-pack/README.md')
  for (const dir of ['web', 'sdk', 'api', 'packages', 'examples/integration']) {
    mkdirSync(join(fixture, 'dist', dir), { recursive: true })
  }
  writeFileSync(root, '未提交的仓库说明')
  writeFileSync(join(fixture, 'dist/README.md'), readme)
  writeFileSync(join(fixture, 'dist/deploy.mjs'), read('dist/deploy.mjs'))
  run('stage')
  assert.equal(read(root), readme)
  run('clean')
  assert.equal(read(root), '未提交的仓库说明')
  assert.ok(!existsSync(backup) && !existsSync(join(fixture, 'deploy.mjs')))
  copyFileSync('scripts/pack.mjs', join(fixture, 'pack.mjs'))
  writeFileSync(
    join(fixture, 'package.json'),
    JSON.stringify({
      name: 'odp-pack-fixture',
      version: '1.0.0',
      private: true,
      type: 'module',
      files: ['deploy.mjs'],
      scripts: { prepack: 'node pack.mjs stage', postpack: 'node pack.mjs clean' },
    }),
  )
  execFileSync('pnpm', ['pack', '--offline'], { cwd: fixture, stdio: 'pipe' })
  const tar = gunzipSync(readFileSync(join(fixture, 'odp-pack-fixture-1.0.0.tgz')))
  assert.ok(tar.includes('package/README.md') && tar.includes(readme))
  assert.ok(!tar.includes('未提交的仓库说明'), '不能把暂存原件装入 npm 包')
  assert.equal(read(root), '未提交的仓库说明')
  assert.ok(!existsSync(backup) && !existsSync(join(fixture, 'deploy.mjs')))
  run('stage')
  writeFileSync(root, '打包期间的新内容')
  assert.throws(() => run('clean'), /README.md 有变动/)
  assert.equal(read(root), '打包期间的新内容')
  assert.equal(read(backup), '未提交的仓库说明')
  assert.ok(!existsSync(join(fixture, 'deploy.mjs')))
} finally {
  rmSync(fixture, { recursive: true, force: true })
}
writeFileSync(out + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n')

// 候选流程也在副本里消费实际 tgz。损坏产物必须报错，准备失败保留已验证的候选。
const release = mkdtempSync(join(tmpdir(), 'odp-release-check-'))
try {
  const file = path => join(release, path)
  const run = (...args) =>
    execFileSync(process.execPath, [resolve('scripts/release.mjs'), ...args], {
      cwd: release,
      encoding: 'utf8',
      stdio: 'pipe',
    })
  // package.json 同时存在于仓库和安装包，分别保留其私有标记及仓库字段。
  copyFileSync('package.json', file('package.json'))
  copyFileSync('pnpm-lock.yaml', file('pnpm-lock.yaml'))
  copyFileSync('pnpm-workspace.yaml', file('pnpm-workspace.yaml'))
  for (const name of ['core', 'sdk', 'viewer', 'react', 'vue']) {
    mkdirSync(file('packages/' + name), { recursive: true })
    copyFileSync('packages/' + name + '/package.json', file('packages/' + name + '/package.json'))
  }
  for (const path of [...paths, 'npm/manifest.json', 'npm/' + manifest.filename]) {
    const target = file('dist/' + path)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync('dist/' + path, target)
  }
  assert.match(run(), /未发布/)
  assert.match(run('--check'), /未发布/)
  const archive = file('dist/release/' + manifest.filename)
  const bytes = readFileSync(archive)
  const candidateReadme = file('dist/release/package/README.md')
  writeFileSync(candidateReadme, '被意外替换的说明')
  assert.throws(() => run('--check'), /README.md 与构建结果不一致/)
  writeFileSync(candidateReadme, readme)
  writeFileSync(archive, bytes.subarray(0, -1))
  assert.throws(() => run('--check'))
  writeFileSync(archive, bytes)
  writeFileSync(file('dist/npm/' + manifest.filename), '损坏的本地包')
  assert.throws(() => run())
  assert.ok(readFileSync(archive).equals(bytes), '准备失败不应改写已有候选')
  assert.equal(JSON.parse(read(file('package.json'))).private, true)
} finally {
  rmSync(release, { recursive: true, force: true })
}
console.log('[通过]', out + '/' + manifest.filename, paths.size, '个文件', manifest.size, '字节')
console.log(manifest.integrity)
