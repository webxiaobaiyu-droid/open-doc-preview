import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

function project(t, { copyPackage = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'odp-deploy-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pkg = copyPackage ? join(root, 'package') : resolve('dist')
  if (copyPackage) {
    // 模拟 npm 安装包，只有 web/ 中的实际分包，没有仓库构建时的 preview-assets.json。
    for (const name of ['deploy.mjs', 'package.json', 'web']) {
      cpSync(join('dist', name), join(pkg, name), { recursive: true })
    }
  }
  const run = (...args) =>
    spawnSync(process.execPath, [join(pkg, 'deploy.mjs'), ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  return { root, run, web: join(pkg, 'web') }
}

test('部署完整静态目录，更新模块并保留自定义配置与其他文件', t => {
  const { root, run } = project(t)
  const path = 'dist/二级 目录/preview'
  const out = join(root, path)
  const first = run(path)
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(
    readdirSync(out, { recursive: true }).sort(),
    readdirSync('dist/web', { recursive: true }).sort(),
  )
  const config = join(out, 'config.json')
  assert.deepEqual(readFileSync(config), readFileSync('dist/web/config.json'))
  const custom = '{ "parentOrigins": ["self"], "limits": { "maxPages": 10 } }\n'
  writeFileSync(config, custom)
  writeFileSync(join(out, 'app.js'), 'old')
  writeFileSync(join(out, 'custom.txt'), 'keep')
  const next = run(path)
  assert.equal(next.status, 0, next.stderr)
  assert.equal(readFileSync(config, 'utf8'), custom)
  assert.equal(readFileSync(join(out, 'custom.txt'), 'utf8'), 'keep')
  assert.deepEqual(readFileSync(join(out, 'app.js')), readFileSync('dist/web/app.js'))
  const replacement = resolve('examples/preview.config.json')
  assert.equal(run(path, '--config', replacement).status, 0)
  assert.deepEqual(readFileSync(config), readFileSync(replacement))
})

test('管理分包时保留上一版，重复部署不推进版本，跨版只清理未修改的已登记分包', t => {
  const { root, run, web } = project(t, { copyPackage: true })
  const preview = join(root, 'preview')
  const deploy = () => {
    const result = run('preview', '--manage-chunks')
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(readFileSync(join(preview, '.odp-deploy.json')))
  }
  const old = 'odp-chunk-AAAAAAAA.js'
  const modified = 'odp-chunk-BBBBBBBB.js'
  const shared = 'odp-chunk-CCCCCCCC.js'
  const custom = 'odp-chunk-DDDDDDDD.js'
  for (const name of [old, modified, shared]) {
    writeFileSync(join(web, name), 'original')
  }
  const first = deploy()
  const { scripts } = JSON.parse(readFileSync('dist/preview-assets.json'))
  assert.deepEqual(Object.keys(first.current).sort(), [...scripts, old, modified, shared].sort())
  const config = '{"toolbar": false}\n'
  writeFileSync(join(preview, 'config.json'), config)
  writeFileSync(join(preview, custom), 'custom')
  writeFileSync(join(preview, modified), 'modified')
  rmSync(join(web, old))
  rmSync(join(web, modified))
  const second = deploy()
  assert.deepEqual(second.previous, first.current)
  assert.deepEqual(deploy(), second)
  assert.equal(readFileSync(join(preview, old), 'utf8'), 'original')
  rmSync(join(web, shared))
  const third = deploy()
  assert.deepEqual(third.previous, second.current)
  assert.ok(!existsSync(join(preview, old)))
  assert.equal(readFileSync(join(preview, shared), 'utf8'), 'original')
  assert.equal(readFileSync(join(preview, modified), 'utf8'), 'modified')
  assert.equal(readFileSync(join(preview, custom), 'utf8'), 'custom')
  assert.equal(readFileSync(join(preview, 'config.json'), 'utf8'), config)
})

test('管理分包时先检查同名冲突和部署记录，拒绝覆盖宿主文件或按越界记录清理', t => {
  const { root, run } = project(t)
  const preview = join(root, 'preview')
  const record = join(preview, '.odp-deploy.json')
  const deploy = () => run('preview', '--manage-chunks')
  assert.equal(deploy().status, 0)
  const history = JSON.parse(readFileSync(record))
  const [name] = Object.keys(history.current)
  const original = readFileSync(join(preview, name))
  writeFileSync(join(root, name), original)
  writeFileSync(join(preview, 'app.js'), 'old')
  for (const bad of [
    '{',
    JSON.stringify({
      ...history,
      current: {},
      previous: { ['../' + name]: history.current[name] },
    }),
  ]) {
    writeFileSync(record, bad)
    assert.match(deploy().stderr, /分包部署记录无效/)
    assert.equal(readFileSync(record, 'utf8'), bad)
    assert.deepEqual(readFileSync(join(root, name)), original)
  }
  writeFileSync(record, JSON.stringify(history))
  const backup = join(root, 'backup.json')
  linkSync(record, backup)
  assert.match(deploy().stderr, /分包部署记录必须是独立文件/)
  rmSync(backup)
  writeFileSync(join(preview, name), 'custom')
  assert.match(deploy().stderr, /分包与已有文件冲突/)
  assert.equal(readFileSync(join(preview, name), 'utf8'), 'custom')
  assert.equal(readFileSync(join(preview, 'app.js'), 'utf8'), 'old')
})

test('部署前检查目标目录、参数、JSON 及预览页配置，失败时保留上一份资源', t => {
  const { root, run } = project(t)
  assert.notEqual(run().status, 0)
  assert.notEqual(run(resolve('dist/web')).status, 0)
  assert.notEqual(run('preview', '--config').status, 0)
  writeFileSync(join(root, 'index.html'), 'host')
  assert.notEqual(run('.').status, 0)
  assert.equal(readFileSync(join(root, 'index.html'), 'utf8'), 'host')
  assert.equal(run('preview').status, 0)
  const config = join(root, 'preview/config.json')
  const script = join(root, 'preview/app.js')
  writeFileSync(script, 'old')
  for (const bad of [
    '{',
    '{"parentOrigins":["*"]}',
    '{"headers":{}}',
    '{"limits":{"maxPages":0}}',
  ]) {
    writeFileSync(join(root, 'custom.json'), bad)
    const result = run('preview', '--config', 'custom.json')
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /预览配置无效/)
    assert.deepEqual(readFileSync(config), readFileSync('dist/web/config.json'))
  }
  writeFileSync(config, 'false')
  assert.notEqual(run('preview').status, 0)
  assert.equal(readFileSync(script, 'utf8'), 'old')
  rmSync(config)
  symlinkSync(join(root, 'other'), config)
  assert.notEqual(run('preview').status, 0)
  assert.ok(!existsSync(join(root, 'other')))
})

test('升级旧部署时保留原有配置和 PDF 解码资源，清理旧排版模块', t => {
  const { root, run } = project(t)
  assert.equal(run('preview').status, 0)
  const preview = join(root, 'preview')
  const retired = [
    'layout.wasm',
    'engine.js',
    'pdf-lib.js',
    'pdf.worker.js',
    'pdf-LICENSE.txt',
  ].map(name => join(preview, name))
  for (const path of retired) {
    writeFileSync(path, 'old')
  }
  for (const name of ['cmaps', 'iccs', 'standard_fonts']) {
    mkdirSync(join(preview, 'pdf-assets', name), { recursive: true })
    writeFileSync(join(preview, 'pdf-assets', name, 'old'), 'old')
  }
  const config = join(preview, 'config.json')
  const legacy = '{"engineWaitMs":500,"toolbar":false}'
  writeFileSync(config, legacy)
  const result = run('preview')
  assert.equal(result.status, 0, result.stderr)
  for (const path of retired) {
    assert.ok(!existsSync(path))
  }
  for (const name of ['cmaps', 'iccs', 'standard_fonts']) {
    assert.ok(!existsSync(join(preview, 'pdf-assets', name)))
  }
  assert.equal(readFileSync(config, 'utf8'), legacy)
  const dir = 'pdf-assets/wasm'
  const modules = readdirSync(join('dist/web', dir)).filter(name => name.endsWith('.wasm'))
  assert.ok(modules.length > 0)
  for (const name of modules) {
    assert.deepEqual(
      readFileSync(join(preview, dir, name)),
      readFileSync(join('dist/web', dir, name)),
    )
  }
})
