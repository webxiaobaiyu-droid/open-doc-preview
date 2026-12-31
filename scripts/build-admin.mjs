import { copyFile } from 'node:fs/promises'
import { build } from 'esbuild'

// 控制台使用独立产物，避免将管理端资源放进公开预览站点或 SDK 包。
const root = 'apps/admin'
const outdir = root + '/dist'
await build({
  entryPoints: { main: root + '/src/main.tsx', style: root + '/src/style.css' },
  bundle: true,
  conditions: ['odp-source'],
  jsx: 'automatic',
  format: 'esm',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  legalComments: 'inline',
  outdir,
})
for (const file of ['index.html', 'mark.svg']) {
  await copyFile(root + '/' + file, outdir + '/' + file)
}
