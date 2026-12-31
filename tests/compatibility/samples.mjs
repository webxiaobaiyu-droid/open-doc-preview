import { lstat, readdir, realpath } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'

// 复用构建复制或解压的原始导出文件。生成的 OOXML 和附件另列，避免混淆来源。
const fixtures = [
  ['export', 'sample.doc', 2],
  ['export', 'sheet.xls', 2, 1],
  ['export', 'objects.xls', 3, 2],
  ['export', 'walk.ppt', 3, 1],
  ['export', 'mixed.pdf', 3, 1],
  ['generated', 'sample.docx', 3],
  ['generated', 'table.docx', 3],
  ['generated', 'illustrated.docx', 2],
  ['generated', 'sheet.xlsx', 3],
  ['generated', 'slides.pptx', 3],
  ['generated', 'objects.pptx', 3],
  ['generated', 'report.pdf', 3],
  ['attachment', 'guide.md'],
  ['attachment', 'walk.txt'],
  ['attachment', 'records.json'],
  ['attachment', 'traffic.csv', 1],
  ['attachment', 'route.png', 1],
  ['negative', 'password.pdf'],
]

export function builtInSamples() {
  const samples = fixtures.map(([source, name, count, maxWarnings = 0]) => {
    const root = ['mixed.pdf', 'password.pdf'].includes(name) ? 'fixtures/pdf' : 'dist/web'
    const format = extname(name).slice(1)
    return { source, path: resolve(root, name), format, extension: format, count, maxWarnings }
  })
  return { samples, skipped: 0 }
}

export async function localSamples(directory, { formats, aliases }) {
  if (!directory || !(await lstat(directory)).isDirectory()) {
    throw Error('目录无效')
  }
  const samples = []
  let skipped = 0
  const output = resolve('target/compatibility')
  async function visit(root) {
    const entries = await readdir(root, { withFileTypes: true })
    // 固定逐层遍历顺序。报告仅分配序号，不计算原件或路径指纹。
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const path = join(root, entry.name)
      if (entry.name.startsWith('.') || entry.name.startsWith('~$') || path === output) {
        skipped++
        continue
      }
      if (entry.isDirectory()) {
        await visit(path)
        continue
      }
      const extension = extname(entry.name).slice(1).toLowerCase()
      const format = aliases.get(extension) ?? extension
      if (entry.isFile() && formats.includes(format)) {
        samples.push({ source: 'local', path, format, extension })
      } else {
        skipped++
      }
    }
  }
  const root = await realpath(directory)
  if (root === output) {
    throw Error('样本目录不能是报告目录')
  }
  await visit(root)
  return { samples, skipped }
}
