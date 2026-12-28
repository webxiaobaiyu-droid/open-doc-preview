import { build } from 'esbuild'
import { cp } from 'node:fs/promises'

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
