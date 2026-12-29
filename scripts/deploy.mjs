#!/usr/bin/env node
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
import { parseArgs } from 'node:util'
import { deployment } from './web/config.js'

const usage = 'odp-deploy <预览目录> [--config <配置文件>]'
const source = join(import.meta.dirname, 'web')

function deploy(destination, config) {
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
  cpSync(source, target, { recursive: true, filter: file => file !== join(source, 'config.json') })
  if (!keep) {
    writeFileSync(settings, data)
  }
  // 升级旧版预览目录时只清理已停用的排版资源。
  for (const name of ['layout.wasm', 'engine.js']) {
    rmSync(join(target, name), { force: true })
  }
  console.log('预览页已部署到', index, keep ? '（保留 config.json）' : '（写入 config.json）')
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { config: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) {
    console.log(usage)
  } else if (positionals.length !== 1 || !positionals[0] || values.config === '') {
    throw Error(usage)
  } else {
    deploy(positionals[0], values.config)
  }
} catch (error) {
  console.error('odp-deploy:', error.message)
  process.exitCode = 1
}
