import { linkSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'

// 根目录直接执行 npm pack 时，npm 只能按仓库相对路径收集文件。
// 临时映射 dist 的发布文件，不覆盖现有文件，结束后只移除本次构建的硬链接。
// 常规打包、官网和 CI 可以直接 npm pack ./dist --ignore-scripts。
const files = ['deploy.mjs']
for (const dir of ['web', 'sdk', 'api', 'packages', 'examples/integration']) {
  for (const entry of readdirSync('dist/' + dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      files.push(join(entry.parentPath, entry.name).slice('dist/'.length))
    }
  }
}

function clean(paths) {
  const dirs = new Set()
  for (const path of paths) {
    const link = lstatSync(path, { throwIfNoEntry: false })
    const file = lstatSync(join('dist', path))
    if (link && link.ino === file.ino && link.dev === file.dev) {
      unlinkSync(path)
      if (!path.startsWith('packages/')) {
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

if (process.argv[2] === 'stage') {
  const staged = []
  try {
    for (const path of files) {
      mkdirSync(dirname(path), { recursive: true })
      linkSync(join('dist', path), path)
      staged.push(path)
    }
  } catch (error) {
    clean(staged)
    throw error
  }
} else if (process.argv[2] === 'clean') {
  clean(files)
}
