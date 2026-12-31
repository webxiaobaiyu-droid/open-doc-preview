import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path/posix'

// 本地包与官网只带消费方需要的字段。仓库脚本、工作区和开发依赖都不随包分发。
export function sdkManifest(root) {
  if (root.private !== true) {
    throw Error('根工程必须保持 private: true')
  }
  const fields = [
    'name',
    'version',
    'private',
    'description',
    'keywords',
    'homepage',
    'repository',
    'bugs',
    'license',
    'type',
    'types',
    'exports',
    'bin',
    'files',
    'peerDependencies',
    'peerDependenciesMeta',
  ]
  return Object.fromEntries(
    fields.filter(key => Object.hasOwn(root, key)).map(key => [key, root[key]]),
  )
}

function sdkReadme(pkg, files) {
  const { name, version } = pkg
  const archive = `${name}-${version}.tgz`
  const introduction = `
## 包内 SDK 接入

将 \`${archive}\` 放到业务项目根目录。下面的命令假定静态站点以 \`dist/\` 为根目录。

\`\`\`sh
pnpm add ./${archive}
pnpm exec odp-deploy dist/preview
\`\`\`

也可完整复制包内的 [web 目录](web/) 到预览目录。重复部署会保留已有的配置。修改 [config.json](web/config.json) 或使用子路径时见[部署说明](examples/integration/configuration.md#自动部署静态资源)。

- [API ${version}](api/${version}.md) · [类型声明](sdk/index.d.ts) · [私有文件](examples/integration/configuration.md#私有文件) · [排错和升级](api/${version}.md#排错和升级)
- [JavaScript](examples/integration/basic.js) · [TypeScript](examples/integration/consumer.ts) · [React](examples/integration/react.js) · [Vue](examples/integration/vue.js) · [iframe](examples/integration/iframe.html)
- [Android 和 iOS](examples/integration/mobile/README.md) · [Flutter](examples/integration/flutter.md) · [uni-app](examples/integration/uni-app.md)

React 和 Vue 是可选依赖。按需使用 \`${name}/react\` 或 \`${name}/vue\`。要运行[完整示例](examples/integration/index.html)，将包内 \`examples/integration/\` 复制到独立目录，在该目录执行 \`pnpm add /绝对路径/${archive}\` 和 \`pnpm start\`。示例依赖需要 pnpm store 或联网安装，静态服务需要 Python 3。

下文保留项目说明、启动实测和升级信息，其中仓库命令用于源码工程。包内文档使用相对链接，源码文件链接指向仓库。
`
  return relocateMarkdown('README.md', 'README.md', files, pkg).replace('\n', '\n' + introduction)
}

function relocateMarkdown(source, target, files, pkg) {
  const repository = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
  const text = readFileSync(source, 'utf8')
    .replace(
      '在仓库根目录执行 `pnpm run dev:sdk`',
      '按[包内 SDK 接入](../../README.md#包内-sdk-接入)启动服务',
    )
    .replace('在仓库根目录运行 `pnpm run build`，将整个 `web/`', '将安装包内的整个 `web/`')
  return text.replace(/\]\(([^#?)]+)(?=[#?)])/g, (link, href) => {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) {
      return link
    }
    const path = join(dirname(source), decodeURIComponent(href))
    // README 中的根清单描述工作区和开发脚本，保留其仓库语义。
    const to = path === 'package.json' ? undefined : files.get(path)
    if (to) {
      return '](' + relative(dirname(target), to)
    }
    const kind = statSync(path).isDirectory() ? 'tree' : 'blob'
    return (
      '](' + repository + '/' + kind + '/main/' + path.split('/').map(encodeURIComponent).join('/')
    )
  })
}

export function packArchive(source, out) {
  const { name, version } = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
  mkdirSync(out, { recursive: true })
  const report = JSON.parse(
    execFileSync(
      'pnpm',
      [
        '--dir',
        resolve(source),
        'pack',
        '--ignore-scripts',
        '--pack-destination',
        resolve(out),
        '--json',
      ],
      {
        encoding: 'utf8',
      },
    ),
  )
  const filename = basename(report.filename)
  const bytes = readFileSync(join(out, filename))
  const files = report.files.map(file => ({
    ...file,
    size: statSync(join(source, file.path)).size,
  }))
  return {
    ...report,
    filename,
    id: name + '@' + version,
    size: bytes.length,
    unpackedSize: files.reduce((total, file) => total + file.size, 0),
    shasum: createHash('sha1').update(bytes).digest('hex'),
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    files,
  }
}

// 源码按框架和用途分组，安装包继续保留原来的 api/ 和 examples/integration/ 结构。
export function assemblePackage() {
  const pkg = sdkManifest(JSON.parse(readFileSync('package.json', 'utf8')))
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
    'pnpm-workspace.yaml',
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
    if (source === 'package.json') {
      writeFileSync(path, JSON.stringify(pkg, null, 2) + '\n')
    } else if (source === 'README.md') {
      writeFileSync(path, sdkReadme(pkg, files))
    } else if (source.endsWith('.md')) {
      writeFileSync(path, relocateMarkdown(source, target, files, pkg))
    } else {
      copyFileSync(source, path)
    }
  }
}
