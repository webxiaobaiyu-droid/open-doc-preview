import {
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs'
import { dirname, join, sep } from 'node:path'

// pnpm 从打包目录读取 README。仅在根目录 pnpm pack 的两个钩子之间暂存原件，
// 不改其内容，独占备份目录。中断时原件保留在构建目录之外，可执行 clean 恢复。
const backup = '.odp-pack'
const original = join(backup, 'README.md')
const snapshot = join(backup, 'sdk.md')
function stageReadme() {
  mkdirSync(backup)
  try {
    copyFileSync('dist/README.md', snapshot, constants.COPYFILE_EXCL)
    renameSync('README.md', original)
    copyFileSync(snapshot, 'README.md', constants.COPYFILE_EXCL)
  } catch (error) {
    restoreReadme()
    throw error
  }
}

function restoreReadme() {
  if (!lstatSync(backup, { throwIfNoEntry: false })?.isDirectory()) {
    return
  }
  if (lstatSync(original, { throwIfNoEntry: false })) {
    const current = lstatSync('README.md', { throwIfNoEntry: false })
    if (
      current &&
      (!current.isFile() || !readFileSync('README.md').equals(readFileSync(snapshot)))
    ) {
      throw Error('打包期间 README.md 有变动，请手动核对并恢复 ' + original)
    }
    renameSync(original, 'README.md')
  }
  if (lstatSync(snapshot, { throwIfNoEntry: false })) {
    unlinkSync(snapshot)
  }
  rmdirSync(backup)
}

const action = process.argv[2]

// 根目录直接执行 pnpm pack 时，pnpm 只能按仓库相对路径收集文件。
// 临时映射 dist 的发布文件，不覆盖现有文件，结束后只移除本次构建的硬链接。
// 常规打包、官网和 CI 可以直接 pnpm --dir dist pack --ignore-scripts。
function packageFiles() {
  const files = ['deploy.mjs']
  for (const dir of ['web', 'sdk', 'api', 'packages', 'examples/integration']) {
    for (const entry of readdirSync('dist/' + dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) {
        files.push(join(entry.parentPath, entry.name).slice('dist/'.length))
      }
    }
  }
  return files
}

function clean(paths) {
  const dirs = new Set()
  for (const path of paths) {
    const link = lstatSync(path, { throwIfNoEntry: false })
    const file = lstatSync(join('dist', path))
    if (link && link.ino === file.ino && link.dev === file.dev) {
      unlinkSync(path)
      if (!path.startsWith('packages' + sep)) {
        for (let dir = dirname(path); dir !== '.' && dir !== 'examples'; dir = dirname(dir)) {
          dirs.add(dir)
        }
      }
    }
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    if (!readdirSync(dir).length) {
      rmdirSync(dir)
    }
  }
}

if (action === 'stage') {
  const staged = []
  try {
    for (const path of packageFiles()) {
      mkdirSync(dirname(path), { recursive: true })
      linkSync(join('dist', path), path)
      staged.push(path)
    }
    stageReadme()
  } catch (error) {
    clean(staged)
    throw error
  }
} else if (action === 'clean') {
  try {
    clean(packageFiles())
  } finally {
    restoreReadme()
  }
}
