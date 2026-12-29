import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path/posix'

// 源码按框架和用途分组，安装包继续保留原来的 api/ 和 examples/integration/ 结构。
export function assemblePackage() {
  const files = new Map([
    ['scripts/deploy.mjs', 'deploy.mjs'],
    ['package.json', 'package.json'],
    ['LICENSE', 'LICENSE'],
    ['README.md', 'README.md'],
    ['docs/deployment/configuration.md', 'examples/integration/configuration.md'],
  ])
  for (const file of readdirSync('docs/api')) {
    if (/^\d+\.\d+\.\d+\.md$/.test(file)) {
      files.set('docs/api/' + file, 'api/' + file)
    }
  }
  for (const file of [
    'package.json',
    'preview.config.json',
    'index.html',
    'build.mjs',
    'javascript/basic.html',
    'javascript/basic.js',
    'javascript/consumer.ts',
    'react/react.js',
    'react/consumer-react.ts',
    'vue/vue.js',
    'vue/consumer-vue.ts',
    'iframe/iframe.html',
    'mobile/flutter.md',
    'mobile/uni-app.md',
  ]) {
    files.set('examples/' + file, 'examples/integration/' + basename(file))
  }
  for (const file of [
    'README.md',
    'android/build.gradle',
    'android/gradle.properties',
    'android/settings.gradle',
    'android/src/main/AndroidManifest.xml',
    'android/src/main/java/example/preview/PreviewActivity.kt',
    'flutter/main.dart',
    'ios/PreviewController.swift',
    'uni-app/Preview.vue',
    'uni-app/uni.html',
  ]) {
    files.set('examples/mobile/' + file, 'examples/integration/mobile/' + file)
  }
  for (const dir of ['dist/api', 'dist/examples']) {
    rmSync(dir, { recursive: true, force: true })
  }
  for (const [source, target] of files) {
    const path = 'dist/' + target
    mkdirSync(dirname(path), { recursive: true })
    if (source.endsWith('.md') && source !== 'README.md') {
      // 文档移动后，示例、配置和 API 文档仍可在安装包内互相跳转。
      const text = readFileSync(source, 'utf8').replace(/\]\(([^#)]+)(?=[#)])/g, (link, href) => {
        const to = files.get(join(dirname(source), href))
        return to ? '](' + relative(dirname(target), to) : link
      })
      writeFileSync(path, text)
    } else {
      copyFileSync(source, path)
    }
  }
}
