import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'

// 模拟业务项目，将安装包中的静态资源原样部署到 /preview/。
await mkdir('dist', { recursive: true })
await cp('node_modules/open-doc-preview/web', 'dist/preview', { recursive: true })
for (const file of ['basic.html', 'iframe.html', 'index.html']) {
  await cp(file, 'dist/' + file)
}
await build({
  entryPoints: ['vue.js', 'react.js', 'basic.js'],
  format: 'esm',
  bundle: true,
  outdir: 'dist',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
})
