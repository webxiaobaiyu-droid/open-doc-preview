# SDK 发布准备

0.9.3 表示本次产品化工作阶段。当前安装包版本仍为 `0.1.0`，以根目录 `package.json` 和锁文件为准。以下流程只生成本地候选包、清单和验证结果，不执行发布，也不调整版本。

根工程、工作区和常规 `dist/package.json` 保持 `private: true`。候选包单独放在 `dist/release/`，只有它的清单移除 `private`。候选包的内容来自经过打包检查、实际安装后的本地 tgz，不会直接复制整个 `dist/`。

## 生成和检查

使用 Node.js 22，在已安装锁定依赖的工程副本中执行以下命令。开发依赖已就绪后，打包和自检均可离线完成。

```sh
pnpm run pack:check
node scripts/release.mjs
node scripts/release.mjs --check
```

`pnpm run pack:check` 会完整构建，并生成 `dist/npm/open-doc-preview-<版本>.tgz` 和 `dist/npm/manifest.json`。打包检查保留生产哈希分包校验，同时检查导出、声明、资源、许可证、示例和文档链接。检查还会在仓库外的副本中验证候选生成、离线复检、损坏产物报错和准备失败后保留已有候选。包内 README 补充 SDK 接入入口，保留根 README 的项目说明、启动实测和升级内容。API 和示例继续使用 `api/` 和 `examples/integration/` 路径，未分发的源码链接指向根清单 `repository` 所配置仓库的 `main` 分支。

`node scripts/release.mjs` 校验根工程与锁文件的一致性，离线安装本地 tgz，再从安装结果组装以下产物。已有候选目录只在新候选验证通过后替换。

| 路径 | 内容 |
| --- | --- |
| `dist/release/package/` | 独立的候选包目录，去除私有标记，保留公开导出、可选框架依赖和部署命令 |
| `dist/release/open-doc-preview-<版本>.tgz` | 从候选目录离线打包的实际压缩包 |
| `dist/release/manifest.json` | pnpm 文件清单、压缩包体积和 SHA-512 `integrity` |

`--check` 复核现有候选目录和 tgz，不重建候选，也不修复被修改的产物。自检逐字节对照构建结果，校验版本、清单和 tgz 摘要，在仓库外用空 pnpm store 安装，验证无 DOM 的 ESM 导入、严格 TypeScript 用例和完整静态资源部署。安装使用 `--offline --ignore-scripts --store-dir ./store`，不会安装 React 或 Vue。

本地 tgz 与候选 tgz 的 `package.json` 不同，`integrity` 也不同。验收和留存时使用相应目录的清单，避免混用同名包。

## 消费方和升级验收

`pack:check` 通过后，可直接验证本地 tgz。生成候选后，使用 `--release` 验证候选 tgz。

```sh
node tests/integration/consumers.mjs
node tests/integration/consumers.mjs --release
```

测试从实际安装包复制 JavaScript、React 和 Vue 入口及类型用例，分别在 `/` 和 `/portal/docs/` 检查鉴权失败后重试、旧文档保留、阅读位置恢复、本地文件、自动部署和自定义配置保留。部署时会核对当前构建的全部哈希分包。测试默认使用 Chrome，可通过 `BROWSER_CHANNEL=chromium` 指定已安装的 Chromium。

若要验证升级，先将原始旧 tgz 留在 `dist/npm/` 和 `dist/release/` 之外，然后指定它的路径。

```sh
ODP_BASELINE=/绝对路径/旧安装包.tgz \
  node tests/integration/consumers.mjs --release
```

未指定旧包时，测试覆盖从手动复制资源迁移到自动部署。指定旧包时，测试在原工程中离线替换 SDK，复用旧入口、类型用例、配置和阅读位置。示例所需的 TypeScript、esbuild、React 和 Vue 需要对应 pnpm store 或联网安装，这与空 store 的 SDK 离线自检是两项独立验证。

## 根目录打包兼容

原有 `pnpm pack` 入口继续可用。pnpm 从打包目录读取 README，打包钩子会在 `.odp-pack/` 临时保留仓库 README，打包期间使用 SDK README，结束后恢复原文件。暂存目录已存在时拒绝覆盖，遇到打包期间的 README 编辑时保留两份内容并报错。中断后可在核对 README 后运行 `node scripts/pack.mjs clean` 恢复。

常规验收、官网和候选准备使用 `pnpm --dir dist pack --ignore-scripts` 或上述脚本。根目录直接打包仍携带仓库清单，候选清单来自独立目录。

## 并行开发和整合

并行开发时，构建和测试应在各自的临时工程副本中运行。复制时排除 `.git`、`node_modules`、`dist`、`target` 和 `outputs`。若复用依赖，注意 `node_modules/@open-doc-preview/*` 的工作区软链接必须解析到副本中的 `packages/`，避免编译或测试读取共享工程产物。

主会话可按现有约定接入以下 pnpm 脚本，并在 CI 完成常规打包检查后执行候选验证。

```json
{
  "release:prepare": "pnpm run pack:check && node scripts/release.mjs",
  "release:check": "node scripts/release.mjs --check",
  "test:release:consumers": "node tests/integration/consumers.mjs --release"
}
```

上述条目尚未写入根目录 `package.json` 或 CI。实际发布、注册表权限、跨已发布版本的升级、业务系统真实鉴权、移动端容器和真机验证仍需另行安排。
