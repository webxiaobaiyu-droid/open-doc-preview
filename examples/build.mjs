import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { cp } from 'node:fs/promises'

// 安装包保留平铺的示例入口，仓库中按框架分类。
const source = path => (existsSync(path) ? path : path.split('/').at(-1))
for (const file of ['javascript/basic.html', 'iframe/iframe.html', 'index.html']) {
  await cp(source(file), 'dist/' + file.split('/').at(-1))
}
await build({
  entryPoints: {
    vue: source('vue/vue.js'),
    react: source('react/react.js'),
    basic: source('javascript/basic.js'),
  },
  format: 'esm',
  bundle: true,
  outdir: 'dist',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
