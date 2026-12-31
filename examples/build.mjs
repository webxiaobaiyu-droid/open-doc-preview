import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { cp, readFile, writeFile } from 'node:fs/promises'

// 安装包保留平铺的示例入口，仓库中按框架分类。
const source = path => (existsSync(path) ? path : path.split('/').at(-1))
for (const file of ['javascript/basic.html', 'iframe/iframe.html', 'index.html']) {
  await cp(source(file), 'dist/' + file.split('/').at(-1))
}
const entryPoints = {
  vue: source('vue/vue.js'),
  react: source('react/react.js'),
  basic: source('javascript/basic.js'),
}
// iframe.html 保持可单独使用。Playground 运行和复制的都是同一个协议示例。
const html = await readFile(source('iframe/iframe.html'), 'utf8')
const adapter = html.match(/<script id="adapter">([\s\S]+?)<\/script>/)?.[1]
if (!adapter) {
  throw Error('iframe.html 缺少通信示例')
}
const iframe = 'export ' + adapter.replace(/^ {4}/gm, '').trim() + '\n'
await writeFile('dist/iframe.js', iframe)
// 保留可读的接入源码，避免把打包后的框架、依赖和相对 chunk 路径复制给用户。
const snippets = { iframe }
for (const [mode, path] of Object.entries(entryPoints)) {
  snippets[mode] = await readFile(path, 'utf8')
}
await writeFile('dist/snippets.js', 'export default ' + JSON.stringify(snippets))
await build({
  entryPoints,
  format: 'esm',
  bundle: true,
  outdir: 'dist',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
