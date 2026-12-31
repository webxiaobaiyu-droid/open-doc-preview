#!/usr/bin/env node
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { deployment } from './web/config.js'

const usage = 'odp-deploy <预览目录> [--config <配置文件>] [--manage-chunks]'
const source = join(import.meta.dirname, 'web')
const chunkName = /^odp-[\w.-]+-[A-Z0-9]{8}\.js$/

function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function readHistory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) {
    return { current: {}, previous: {} }
  }
  if (!stat.isFile() || stat.nlink > 1) {
    throw Error('分包部署记录必须是独立文件，请检查 ' + path)
  }
  const valid = files =>
    files &&
    typeof files === 'object' &&
    !Array.isArray(files) &&
    Object.entries(files).every(
      ([name, hash]) =>
        chunkName.test(name) && typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash),
    )
  try {
    const history = JSON.parse(readFileSync(path, 'utf8'))
    if (history.format === 'odp-deploy/v1' && valid(history.current) && valid(history.previous)) {
      return history
    }
  } catch {
    // 同名文件可能属于宿主，不能覆盖它或据此删除资源。
  }
  throw Error('分包部署记录无效，请检查 ' + path)
}

function planChunks(target) {
  const path = join(target, '.odp-deploy.json')
  const history = readHistory(path)
  const current = {}
  // npm 包只带 web/。从安装包登记分包，绝不按名称批量清理目标目录。
  for (const name of readdirSync(source).filter(name => chunkName.test(name))) {
    current[name] = digest(join(source, name))
    const file = join(target, name)
    if (existsSync(file) && (!lstatSync(file).isFile() || digest(file) !== current[name])) {
      throw Error('分包与已有文件冲突，请检查 ' + file)
    }
  }
  // 重跑同一份构建不能让上一版已打开的页面丢失按需加载的脚本。
  if (isDeepStrictEqual(current, history.current)) {
    return
  }
  return () => {
    const previous = history.current
    for (const [name, hash] of Object.entries(history.previous)) {
      if (current[name] || previous[name]) {
        continue
      }
      const file = join(target, name)
      if (lstatSync(file, { throwIfNoEntry: false })?.isFile() && digest(file) === hash) {
        rmSync(file)
      }
    }
    writeFileSync(path, JSON.stringify({ format: 'odp-deploy/v1', current, previous }) + '\n')
  }
}

function deploy(destination, config, manageChunks) {
  const output = resolve(destination)
  if (dirname(output) === output || (output + sep).startsWith(source + sep)) {
    throw Error('请使用独立的预览目录')
  }
  if (lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw Error('目标目录不能是符号链接')
  }
  mkdirSync(output, { recursive: true })
  const target = realpathSync(output)
  if ((target + sep).startsWith(source + sep) || (source + sep).startsWith(target + sep)) {
    throw Error('目标目录不能与安装包的 web 目录重叠')
  }
  // 兼容以前手动复制的 web/，避免把宿主的 index.html 当作预览页覆盖。
  const index = join(target, 'index.html')
  if (
    readdirSync(target).some(name => name !== 'config.json') &&
    !(
      lstatSync(index, { throwIfNoEntry: false })?.isFile() &&
      readFileSync(index, 'utf8').includes('<title>Open Doc Preview</title>') &&
      lstatSync(join(target, 'app.js'), { throwIfNoEntry: false })?.isFile()
    )
  ) {
    throw Error('请选择空目录或已有的 Open Doc Preview 目录')
  }
  const entries = readdirSync(target, { withFileTypes: true, recursive: true })
  if (entries.some(entry => entry.isSymbolicLink())) {
    throw Error('预览目录中不能包含符号链接')
  }
  const settings = join(target, 'config.json')
  const keep = !config && existsSync(settings)
  const path = config || (keep ? settings : join(source, 'config.json'))
  const data = readFileSync(path, 'utf8')
  try {
    deployment(JSON.parse(data))
  } catch {
    throw Error('预览配置无效，请检查 ' + path)
  }
  const updateChunks = manageChunks ? planChunks(target) : undefined
  const html = join(source, 'index.html')
  cpSync(source, target, {
    recursive: true,
    filter: file => file !== join(source, 'config.json') && file !== html,
  })
  if (!keep) {
    writeFileSync(settings, data)
  }
  // 新分包就位后再切换页面入口。
  cpSync(html, index)
  updateChunks?.()
  // 升级旧版预览目录时清理已停用的排版与 PDF.js 资源。
  for (const name of [
    'layout.wasm',
    'engine.js',
    'pdf-lib.js',
    'pdf.worker.js',
    'pdf-LICENSE.txt',
  ]) {
    rmSync(join(target, name), { force: true })
  }
  for (const name of ['cmaps', 'iccs', 'standard_fonts']) {
    rmSync(join(target, 'pdf-assets', name), { recursive: true, force: true })
  }
  console.log('预览页已部署到', index, keep ? '（保留 config.json）' : '（写入 config.json）')
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      'manage-chunks': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(usage)
    console.log(
      '每次部署带上 --manage-chunks，在 .odp-deploy.json 中登记分包，仅清理两版前未改动的已登记脚本。',
    )
  } else if (positionals.length !== 1 || !positionals[0] || values.config === '') {
    throw Error(usage)
  } else {
    deploy(positionals[0], values.config, values['manage-chunks'])
  }
} catch (error) {
  console.error('odp-deploy:', error.message)
  process.exitCode = 1
}
