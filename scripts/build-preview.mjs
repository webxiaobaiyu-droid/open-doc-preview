import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path/posix'
import { build } from 'esbuild'

// 所有入口与分包都留在 web 根目录，保持 import.meta.url 引用配置、Worker 和 WASM 的语义。
// 已部署页面可能通过固定路径访问这些带状态的模块，重导出同一实例，避免重复启动、错误类型失配和并发缓存队列。
const entries = [
  'app',
  'diagnostics',
  'errors',
  'file-cache',
  'local-settings',
  'reading-history',
  'report',
]
const root = 'dist/web/'
const { metafile } = await build({
  entryPoints: entries.map(name => root + name + '.js'),
  outdir: root,
  entryNames: 'odp-[name]-[hash]',
  chunkNames: 'odp-[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  metafile: true,
  // 保留旧部署的来源配置覆盖入口。
  external: ['./hosts.js'],
})
const outputs = metafile.outputs
function entry(name) {
  const path = Object.keys(outputs).find(path => outputs[path].entryPoint === root + name + '.js')
  if (!path) {
    throw Error('缺少生产入口 ' + name)
  }
  return basename(path)
}
for (const name of entries) {
  writeFileSync(root + name + '.js', "export * from './" + entry(name) + "'\n")
}
const html = readFileSync(root + 'index.html', 'utf8')
const index = html.replace('src="app.js"', 'src="' + entry('app') + '"')
if (html === index) {
  throw Error('预览页缺少 app.js 入口')
}
writeFileSync(root + 'index.html', index)

// 用当前产物的静态依赖图生成清单。动态入口仅计入实际选中的格式，避免官网复用旧哈希。
function dependencies(...names) {
  const paths = new Set()
  function visit(name) {
    if (paths.has(name)) {
      return
    }
    paths.add(name)
    for (const dependency of outputs[root + name]?.imports ?? []) {
      if (dependency.kind === 'import-statement') {
        visit(basename(dependency.path))
      }
    }
  }
  names.forEach(name => visit(entry(name)))
  return paths
}
const startup = dependencies('app', 'prepare', 'pagination', 'review', 'search', 'docx')
for (const match of index.matchAll(/(?:src|href)="(?:[.][/])?([\w.-]+[.](?:css|js))"/g)) {
  startup.add(match[1])
}
startup.add('index.html')
startup.add('config.json')
const assets = {
  scripts: Object.keys(outputs)
    .map(path => basename(path))
    .sort(),
  startup: [...startup].sort(),
  pdf: [...dependencies('pdf')].filter(path => !startup.has(path)).sort(),
}
writeFileSync('dist/preview-assets.json', JSON.stringify(assets, null, 2) + '\n')
