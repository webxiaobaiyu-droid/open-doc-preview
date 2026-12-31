import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { packArchive, sdkManifest } from './package.mjs'

const { values } = parseArgs({ options: { check: { type: 'boolean' } } })
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
const pkg = sdkManifest(json('package.json'))
assert.equal(pkg.name, 'open-doc-preview')
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
execFileSync(
  'pnpm',
  ['install', '--lockfile-only', '--frozen-lockfile', '--offline', '--ignore-scripts'],
  { stdio: 'pipe' },
)
assert.deepEqual(json('dist/package.json'), pkg, '请先运行 pnpm run pack:check')
const local = 'dist/npm'
const output = 'dist/release'
const filename = pkg.name + '-' + pkg.version + '.tgz'
const paths = json(local + '/manifest.json')
  .files.map(file => file.path)
  .sort()
assert.ok(paths.includes('api/' + pkg.version + '.md'), '缺少对应版本 API')
const candidate = { ...pkg }
delete candidate.private

// 在仓库外、空 store 中消费实际 tgz，安装和打包均跳过生命周期脚本。
function install(dir, project, expected) {
  const report = json(join(dir, 'manifest.json'))
  assert.equal(report.id, pkg.name + '@' + pkg.version)
  assert.equal(report.filename, filename)
  const archive = resolve(dir, filename)
  const bytes = readFileSync(archive)
  assert.equal(report.size, bytes.length)
  assert.equal(report.integrity, 'sha512-' + createHash('sha512').update(bytes).digest('base64'))
  assert.deepEqual(report.files.map(file => file.path).sort(), paths)
  mkdirSync(project)
  write(join(project, 'package.json'), { private: true, type: 'module' })
  writeFileSync(join(project, 'pnpm-workspace.yaml'), 'packages: []\nautoInstallPeers: false\n')
  execFileSync(
    'pnpm',
    ['add', archive, '--offline', '--ignore-scripts', '--store-dir', './store'],
    { cwd: project },
  )
  const modules = join(project, 'node_modules')
  assert.deepEqual(
    readdirSync(modules).filter(name => !name.startsWith('.')),
    [pkg.name],
  )
  const installed = realpathSync(join(modules, pkg.name))
  checkFiles(installed, expected)
  return installed
}

function checkFiles(dir, expected) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      entry =>
        !entry.isDirectory() &&
        !join(entry.parentPath, entry.name)
          .slice(dir.length + 1)
          .startsWith('node_modules/'),
    )
    .map(entry => {
      assert.ok(entry.isFile(), '出现非普通文件 ' + entry.name)
      return join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replaceAll('\\', '/')
    })
  assert.deepEqual(files.sort(), paths, dir + ' 文件清单不一致')
  assert.deepEqual(json(join(dir, 'package.json')), expected)
  for (const file of files) {
    if (file !== 'package.json') {
      assert.ok(
        readFileSync(join(dir, file)).equals(readFileSync(join('dist', file))),
        file + ' 与构建结果不一致',
      )
    }
  }
}

function smokeTest(project) {
  const run = (...args) => execFileSync(process.execPath, args, { cwd: project, stdio: 'inherit' })
  run(
    '--input-type=module',
    '-e',
    "import sdk, { createViewer } from 'open-doc-preview'; if (sdk !== createViewer || typeof sdk !== 'function') throw Error('SDK 入口无效')",
  )
  run(
    fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '--noEmit',
    '--strict',
    '--exactOptionalPropertyTypes',
    '--module',
    'nodenext',
    '--target',
    'es2022',
    'node_modules/open-doc-preview/examples/integration/consumer.ts',
  )
  run('node_modules/open-doc-preview/' + pkg.bin['odp-deploy'], 'preview')
  assert.equal(json(join(project, 'preview/config.json')).diagnosticReport.enabled, false)
  for (const file of paths.filter(path => path.startsWith('web/'))) {
    assert.ok(
      readFileSync(join(project, 'preview', file.slice(4))).equals(
        readFileSync(join('dist', file)),
      ),
      '部署资源不一致 ' + file,
    )
  }
}

const temp = mkdtempSync(join(tmpdir(), 'odp-release-'))
const dir = values.check ? output : mkdtempSync('dist/.release-')
try {
  const source = install(local, join(temp, 'local'), pkg)
  // 从已验收的安装包复制，避免带入 dist 中的官网、调试资源和其他本地文件。
  const stage = join(dir, 'package')
  if (!values.check) {
    for (const file of paths) {
      const target = join(stage, file)
      mkdirSync(dirname(target), { recursive: true })
      copyFileSync(join(source, file), target)
    }
    write(join(stage, 'package.json'), candidate)
    write(join(dir, 'manifest.json'), packArchive('./' + stage, dir))
  }
  checkFiles(stage, candidate)
  const project = join(temp, 'consumer')
  install(dir, project, candidate)
  smokeTest(project)
  if (!values.check) {
    rmSync(output, { recursive: true, force: true })
    renameSync(dir, output)
  }
  console.log('[通过] 离线验证完成，未发布', join(output, filename))
  console.log(json(join(output, 'manifest.json')).integrity)
} finally {
  rmSync(temp, { recursive: true, force: true })
  if (!values.check) {
    rmSync(dir, { recursive: true, force: true })
  }
}
