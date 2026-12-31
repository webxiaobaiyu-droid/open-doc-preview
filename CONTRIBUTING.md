# 参与 Open Doc Preview 开发

## 本地启动

准备 Node.js 22.18 或更高的 22.x、pnpm 和 Python 3。浏览器回归默认使用本机 Chrome，也可使用下方 CI 同款 Chromium。首次运行执行以下命令。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run check
pnpm run dev
```

根项目通过 pnpm 工作区管理五个私有包，在根目录安装依赖。提交依赖变更时同步更新 [pnpm-lock.yaml](pnpm-lock.yaml)。[接入示例](examples/package.json)模拟独立消费项目，保留自己的 [pnpm 锁文件](examples/pnpm-lock.yaml)。

访问 [本地预览页](http://127.0.0.1:4173/)。`pnpm run dev` 在启动前构建一次。编辑 TypeScript 后，可在另一个终端执行 `pnpm run build` 并刷新页面。只检查类型时运行 `pnpm run typecheck`，无需启动服务或先生成 JS。

## 工作区与构建

所有包在 [workspaces/](packages/) 下维护，各有 `package.json`、`tsconfig.json` 和 `src/`。包名使用 `@open-doc-preview/` 前缀。依赖方向如下。

| 工作区 | 依赖的内部包 | 职责 |
| --- | --- | --- |
| [core](packages/core/package.json) | 无 | 字节解析、文档模型、容量限制、断行与分页算法。Office XML 解析单独暴露子路径。 |
| [sdk](packages/sdk/package.json) | 无 | 宿主 API、协议类型和框架共用绑定。导入时无需 DOM。 |
| [viewer](packages/viewer/package.json) | core、sdk | 按格式加载解析器，使用 SDK 协议类型，管理 DOM、Canvas、Worker、审阅与资源释放。 |
| [react](packages/react/package.json) | sdk | React 组件，框架由消费方提供。 |
| [vue](packages/vue/package.json) | sdk | Vue 组件，框架由消费方提供。 |

包内相对导入保留 `.js` 后缀。跨包使用包名和显式声明的 `exports`，类型依赖使用 `import type`。新增跨包依赖时同步更新使用方的清单、TypeScript 项目引用和[边界测试](tests/unit/workspaces.test.mjs)。根包保留 `open-doc-preview` 及现有导出。官网的 [main.ts](apps/website/main.ts) 随仓库编译，[接入示例](examples/)使用独立锁文件和实际 tgz 验证消费方行为。

```sh
pnpm --filter @open-doc-preview/core run build
pnpm --filter @open-doc-preview/viewer run build
pnpm run build:workspaces
pnpm run test:workspaces
pnpm run build
```

前两条命令分别构建指定包，`tsc -b` 自动先构建它引用的项目。`build:workspaces` 按 [tsconfig.build.json](tsconfig.build.json) 编译全部工作区和官网脚本，生成各自的 `dist/`。共享严格选项见 [tsconfig.base.json](tsconfig.base.json)。`pnpm run typecheck` 按 [tsconfig.json](tsconfig.json) 直接检查源码和[类型用例](tests/types/preview.ts)，无需预先构建。`test:workspaces` 会先编译，再检查各包的安装链接、导出与声明，并在 Node.js 中调用核心解析器。

日常单包构建复用 TypeScript 增量缓存。根目录的 `pnpm run build` 会统一重编译再组装部署文件，避免编译顺序影响 Vue 类型声明和 tgz 摘要。[构建脚本](scripts/build.mjs)将编译后的包名改写为相对 ESM 路径，保留按格式动态加载。浏览器可直接加载 `web/`，无需打包器或 import map。依赖库及许可证来自锁文件对应的 npm 包。新增浏览器依赖时检查静态路径、许可证、[打包清单](tests/integration/pack.mjs)与 [Docker 构建上下文](.dockerignore)。[Dockerfile](Dockerfile) 在安装前复制根锁文件与全部工作区清单，最终镜像只复制预览资源和 Nginx 配置。

| 源码目录 | 手写文件 | 构建生成 |
| --- | --- | --- |
| `packages/*/` | 清单、配置、`src/` | 各包 `dist/` 下的 ESM、声明和增量编译缓存 |
| `apps/preview/`、`packages/core/`、`packages/viewer/` | HTML、CSS、SVG、[config.json](apps/preview/config.json)、解析与渲染 | `dist/web/` 含生产分包、固定路径兼容模块、Worker、静态资源、许可证和内置样例 |
| `packages/sdk/` | SDK 源码与 [style.css](packages/sdk/src/style.css) | `dist/sdk/` 下的脚本、样式和声明 |
| `packages/sdk/`、`packages/react/`、`packages/vue/` | 共用绑定和框架组件 | `dist/packages/` 下的脚本和声明，供原有子路径使用 |
| `apps/website/` | 官网源码、素材和基准快照 | `pnpm run build:site` 输出完整官网到 `dist/website/` |

[生产分包脚本](scripts/build-preview.mjs)以平铺 ESM 为输入。按格式动态加载，入口、分包和固定模块同级，保持 `import.meta.url` 解析配置、Worker 和 WASM 的相对位置。带状态的模块和错误类从原路径重导出同一实例。新增启动时调用的动态导入时，同步维护 `startup`，并运行 `pnpm run test:production`。回归在根路径和子路径比较真实请求与 `dist/preview-assets.json`，检查首次打开 DOCX、切到 PDF 的增量以及 Markdown Worker、Excel 和 PowerPoint。

只部署预览器时使用完整 `dist/web/`。构建会重新复制 [config.json](apps/preview/config.json)，需要保留业务配置时请参考[部署指南](docs/deployment/configuration.md#自动部署静态资源)。完整构建另有 `dist/web-dev/`，仅供冷启动对照及依赖源码注入的排版基准。它不会进入 npm 包、官网或容器。

多人同时修改时，先协调公共接口与文件负责人。会重写 `dist/` 的构建、打包和接入测试使用独立临时副本，主工作区产物串行更新。副本中的 `node_modules/@open-doc-preview/*` 必须指向副本的 `packages/`，避免读取共享产物。保留已有未提交修改，测试使用随机本机端口和临时数据库，避免影响在用服务及业务配置。

### 在 Node.js 中使用 core

在仓库根目录执行 `pnpm install --frozen-lockfile` 和 `pnpm --filter @open-doc-preview/core run build` 后，可以在 Node.js 22 的 ESM 中使用[内部入口](packages/core/src/index.ts)。下例直接读取原始样例，无需构建预览页或启动服务器。

```js
import { readFile } from 'node:fs/promises'
import { defaults, parseCsv, parseDoc, restrictLimits } from '@open-doc-preview/core'

const limits = restrictLimits(defaults, { maxCells: 1000 })
const book = await parseCsv(await readFile('examples/traffic.csv'), undefined, limits)
console.log(book.sheets[0].cells.get('1,0')?.text)
const doc = parseDoc(await readFile('examples/patrol.doc'))
console.log(doc.blocks.length, doc.warnings)
```

- `parseDoc`、`parseXls`、`parseCsv` 和 `parseText` 接受 `Uint8Array` 或 Node 的 `Buffer`，返回文档模型或正文。CSV 第二个参数可传取消信号。工作表单元格键按从零开始的行列拼接。Word 模型尚未分页。
- `openCfb`、`readPptRecords`、`readDocxParts` 和 `inspectImage` 可分别读取复合文件、PPT 记录、DOCX 部件和图片头。完整 DOCX 和 XLSX 解析由 `@open-doc-preview/core/docx`、`@open-doc-preview/core/xlsx` 提供，读取 XML 时缺少 `DOMParser` 会报 `DOM_PARSER_REQUIRED`。PPTX 的 XML 部件有相同要求。
- `parseMarkdownTokens({ text, maxNodes, maxDepth })` 返回有序节点和告警。浏览器用 Worker 控制超时与取消。直接调用分词器时，输入大小、执行时限和隔离由调用方管理。
- Word 分页、PPT 和 PPTX 排版仍需浏览器字体度量和 Canvas，旋转使用 `DOMMatrix`。PDF 的解析在 core 内完成，Canvas 绘制、图片解码和交互在 viewer 内处理。Node 入口不渲染页面。

## 从哪里改起

用户场景、近期验收和后续版本顺序见[产品路线图](ROADMAP.md)。修改查找和恢复阅读时，运行 `node tests/browser/browser.mjs 定位与续读 正文查找 跨表查找`，并执行 SDK 和官网回归。

修改[审阅入口](packages/viewer/src/features/review/review.ts)、水印、批注或版本对比后，执行以下命令。

```sh
pnpm run build
node --test tests/unit/review.test.mjs
BROWSER_CHANNEL=chromium node tests/browser/browser.mjs 文档审阅 版本对比 'Word 导航与打印' 定位与续读
```

[审阅浏览器测试](tests/browser/review.mjs)覆盖 Word 打印水印、SDK 初始化与更新、重复句选中、批注跨版本拒绝、JSON 导出及重新导入、取消对比、窄屏和跨组跳转。文档审阅和版本对比也在 Firefox 与 WebKit 的可移植分组中。

修改附件解析时，先运行 `pnpm run build`，再运行以下命令。

```sh
pnpm run test:unit
BROWSER_CHANNEL=chromium node tests/browser/browser.mjs 纯文本附件 'CSV 大表' 独立图片 附件容量 格式切换 预览配置
BROWSER_CHANNEL=firefox pnpm run test:portable
BROWSER_CHANNEL=webkit pnpm run test:portable
```

[附件单测](tests/unit/attachments.test.mjs)检查 UTF-8、带 BOM 的 UTF-16、GB18030、双引号、空字段、字符上限、图片头与旧格式白名单。[浏览器测试](tests/browser/attachments.mjs)覆盖跨格式标签、位图释放、查找、续读、错误恢复和本地请求。三种浏览器均需通过 5 万行、15 万格的 CSV 末行滚动、扩选和复制。Chromium 的「附件容量」另测 16 MiB UTF-16 CSV、3,200 万像素 PNG、窄屏适配及超限拒绝。这里验证的是分配上限与资源释放行为，真机进程峰值需另行测量。

新增后缀时同步核对 [SDK 类型](packages/sdk/src/index.ts)、[格式分派](packages/viewer/src/documents/formats.ts)、[限制和别名](packages/core/src/shared/file-limits.ts)、[默认配置](apps/preview/config.json)、预览页、接入示例、官网及 Flutter 选择器。内置示例由 [build.mjs](scripts/build.mjs) 生成或复制。`pnpm run pack:check` 会核对三处 HTML 选择器、API 格式名、示例按钮和 tgz 中的实际文件。最后执行[接入与打包验收](#接入与打包验收)。

修改 [Word 大纲](packages/viewer/src/renderers/word/word-outline.ts)或[本地文件标签](packages/viewer/src/features/tabs/file-tabs.ts)时，先构建，再运行 `node tests/browser/browser.mjs 'Word 标题大纲' 'Word 导航与打印' 多文件标签 定位与续读 阅读生命周期`。大纲用例覆盖内置 DOC、样式继承、123 页分组和单页模式。标签用例检查按需读取、同名文件、切换失败、容量限制和关闭清理。两组均纳入 `pnpm run test:portable`。

修改[暗色阅读](apps/preview/styles/style.css)或 [Excel 区域复制](packages/viewer/src/renderers/excel/grid-copy.ts)后，运行以下用例。

```sh
pnpm run build
pnpm run test:unit
BROWSER_CHANNEL=chromium node tests/browser/browser.mjs 暗色阅读与区域复制 'Word 导航与打印' 工作表 XLS 多文件标签 跨表查找
```

[阅读工具测试](tests/browser/reading-tools.mjs)检查主题切换、屏幕与打印样式、显示值和剪贴板拒绝时的手动复制。Firefox 和 WebKit 通过 `pnpm run test:portable` 复测这组交互。Chromium 另查 [Word 打印位图](tests/browser/word/word-actions.mjs)、[触屏扩选和双指缩放](tests/browser/excel/sheet.mjs)及 [XLS 合并表头原色](tests/browser/excel/xls.mjs)。修改选区时，同时核对切表和切换文件后反向扩选的起点、终点。

| 任务 | 源码 | 构建结果 |
| --- | --- | --- |
| SDK 和公开类型 | [宿主 API](packages/sdk/src/index.ts)、[通信协议](packages/sdk/src/protocol.ts) | `sdk/index.js` 和 `sdk/index.d.ts` |
| 框架组件 | [共用绑定](packages/sdk/src/binding.ts)、[React](packages/react/src/index.ts)、[Vue](packages/vue/src/index.ts) | `packages/binding.js`、`packages/{react,vue}/index.js` 和声明 |
| 接入与打包 | [部署命令](scripts/deploy.mjs)、[配置示例](examples/index.html)、[API 0.1.0](docs/api/0.1.0.md) | `pnpm run pack:check` 生成 `dist/npm/`，验证见[接入与打包验收](#接入与打包验收) |
| 启动与接入 | [app.ts](packages/viewer/src/app.ts)、[交互](packages/viewer/src/ui/controls.ts)、[样例](packages/viewer/src/ui/demos.ts)、[宿主指令](packages/viewer/src/bridge/commands.ts)、[通信与校验](packages/viewer/src/bridge/bridge.ts)、[允许来源](packages/viewer/src/config/hosts.ts) | `web/` 中的浏览器 ESM |
| 诊断与本地阅读 | [诊断模块](packages/viewer/src/features/diagnostics/diagnostics.ts)、[本地存储](packages/viewer/src/features/storage/)、[批注](packages/viewer/src/features/review/review-notes.ts) | 构建后执行 `node tests/browser/browser.mjs 诊断日志 阅读记录 文件缓存 本地设置`。复核默认关闭、嵌入隔离、取消和清理时序、存储不可用及日志导出 |
| 打开与资源 | [打开任务](packages/viewer/src/documents/open-document.ts)、[格式分派](packages/viewer/src/documents/formats.ts)、[文档准备](packages/viewer/src/documents/prepare.ts) | 入口保留 `openDocument(file, demo, mark, options, publicOnly)` |
| 视图组装 | [视图切换](packages/viewer/src/viewer.ts)、[分页和缩放](packages/viewer/src/layout/pagination.ts)、[缩略图](packages/viewer/src/ui/thumbnails.ts)、[切表](packages/viewer/src/renderers/excel/sheet-view.ts)、[PDF](packages/viewer/src/renderers/pdf/pdf.ts)、[Markdown](packages/viewer/src/renderers/markdown/markdown.ts) | `web/` 中的浏览器 ESM |
| 文档与视图 | [分页文档及资源](packages/core/src/model/model.ts)、[工作表](packages/core/src/model/sheet.ts)、[断行与分页规则](packages/core/src/layout/flow.ts)、[分页](packages/viewer/src/layout/layout.ts)、[Word 连续阅读](packages/viewer/src/layout/page-view.ts)、[绘制](packages/viewer/src/renderers/paint.ts)、[网格](packages/viewer/src/renderers/excel/grid.ts)、[查找](packages/viewer/src/features/search/search.ts) | `web/` 中的浏览器 ESM |
| 静态资源 | [页面](apps/preview/index.html)、[预览样式](apps/preview/styles/style.css)、[SDK 样式](packages/sdk/src/style.css)、[样例](examples/) | HTML 和 CSS 在原位置维护，样例由 [build.mjs](scripts/build.mjs) 生成或复制 |

## 解析与排版分工

| 入口 | 处理顺序和约束 |
| --- | --- |
| [DOCX](packages/core/src/formats/docx/docx.ts) | [包内资源](packages/core/src/formats/docx/docx-parts.ts)限制解压量，[XML](packages/core/src/formats/docx/docx-xml.ts)校验命名空间并转换单位，[样式](packages/core/src/formats/docx/docx-styles.ts)处理继承，[正文](packages/core/src/formats/docx/docx-content.ts)按文档顺序构造段落与表格。[页眉页脚](packages/core/src/formats/docx/docx-fields.ts)独立计数，[分页后填入页码](packages/viewer/src/renderers/word/docx-headers.ts)。 |
| [文字排版](packages/viewer/src/layout/text/text.ts) | [字体与字素度量](packages/viewer/src/layout/text/text-metrics.ts)为[断行单元](packages/viewer/src/layout/text/text-units.ts)提供宽度，[行内对齐](packages/viewer/src/layout/text/text-lines.ts)在断行后处理图文混排与制表位。[表格度量](packages/viewer/src/layout/table/table-measure.ts)与[跨页放置](packages/viewer/src/layout/table/table.ts)共用行边界。 |
| [XLS](packages/core/src/formats/xls/xls.ts) | [BIFF 记录](packages/core/src/formats/xls/xls-records.ts)按子流边界读取，[单元格](packages/core/src/formats/xls/xls-cells.ts)配对公式与缓存值，[工作表](packages/core/src/formats/xls/xls-sheet.ts)处理冻结、合并和绘图。与 [XLSX](packages/core/src/formats/xlsx/xlsx.ts)共用[工作簿预算](packages/core/src/model/sheet.ts)和[网格索引](packages/viewer/src/renderers/excel/grid-index.ts)。 |
| [PPTX](packages/viewer/src/renderers/powerpoint/pptx.ts) | [部件](packages/core/src/formats/pptx/pptx-parts.ts)按关系读取图片与图表，[主题](packages/core/src/formats/pptx/pptx-theme.ts)解析色彩、版式和母版占位符。幻灯片按对象顺序绘制。 |
| [TXT](packages/viewer/src/renderers/text/plain-text.ts) | 和 CSV 共用[文本解码](packages/core/src/formats/text/text-encoding.ts)，只创建文本节点。与 Markdown 共用[长文视图](packages/viewer/src/renderers/text/extra.ts)和查找，目录只挂载在 Markdown 中。 |
| [CSV](packages/core/src/formats/csv/csv.ts) | 分批解析为单表，逐字段扣除工作簿预算。保留前导零、空字段和引用换行，绘制只度量可见行，查找和复制使用完整值。 |
| [独立图片](packages/viewer/src/renderers/image/image.ts) | 解码前[检查签名、尺寸和 PNG 数据块](packages/core/src/formats/image/image-info.ts)，解码后复核像素及方向。与 Office 内嵌图不同，独立图片无法解码时整次打开失败。 |
| [Markdown](packages/viewer/src/renderers/markdown/markdown.ts) | [Worker](packages/viewer/src/renderers/markdown/markdown-worker.ts)调用[分词器](packages/core/src/formats/markdown/markdown-parser.ts)后交回有序节点，主线程分批构建 DOM。[查找](packages/viewer/src/renderers/markdown/markdown-search.ts)保留跨样式文本的 UTF-16 偏移。 |

[图片队列](packages/viewer/src/renderers/image/picture-store.ts)按当前页、其他可见页和缩略图安排解码。[解码器](packages/viewer/src/renderers/image/picture-decoder.ts)独立管理文档累计像素和当前位图。修改切页或释放逻辑时，同时验证打印和缩略图。

## 修改类型和行为

TypeScript 对索引访问启用 `noUncheckedIndexedAccess`，并启用 `exactOptionalPropertyTypes`：可选属性若要接受显式传入的 `undefined`，须在声明中写明 `| undefined`。读取二进制字段时先检查范围，区分必需字段截断与可选部件缺失。需要直接展示给用户的错误使用 [PreviewError](packages/core/src/shared/errors.ts)，将原始异常放在 `cause` 中。传给宿主的回执只包含 `name`、`code`、`message`。

每个预览实例只注册一次宿主通信和窗口交互。每次打开使用独立的取消信号，Word 和 PowerPoint 每份文档各自创建排版状态。候选文档在 `prepare` 中完成排版、首页解码和回执构造，提交前出错或失效由打开流程释放。成功后由 `viewer` 接管并在切换、销毁时释放。不要让后台任务直接修改当前视图。修改这些边界时运行 `node tests/browser/browser.mjs 视图集成 阅读生命周期 按需解码 分批排版` 和 `node tests/integration/sdk-browser.mjs`。

Word 的[书签定位](packages/viewer/src/renderers/word/word-navigation.ts)、[文字选择](packages/viewer/src/renderers/word/word-text.ts)及[打印](packages/viewer/src/features/print/word-print.ts)共用未缩放页面坐标。`node tests/browser/browser.mjs 'Word 导航与打印'` 会用 Chrome 打印到 PDF，再读回各页尺寸，另测长图文离屏位图。

- 调整 SDK 参数或事件时，同步检查 `ViewerEvents`、`Command`、`Notice` 和组件回调。iframe 与原生通道收到的是外部数据，进入命令分派前要做运行时校验。保持根入口可在无 DOM、未安装框架的环境导入，React 和 Vue 继续作为可选 peer 依赖。
- 修改解析器时，按扩展名注册对应的文档模型。Word 产出正文块，PowerPoint 产出固定页面，Excel 产出工作表。共用的行、图片、图表和边框类型由解析、排版及绘制模块共同检查。为输入上限、损坏文件及格式切换保留回归用例。
- 修改阅读区时，保持 `#workspace` 负责文档滚动，桌面外层页头和页脚固定在视口内。窄屏用右下角「⋯」展开工具，面板不改变正文尺寸。修改触控交互后运行 `node tests/browser/browser.mjs 移动端阅读 工作表`，检查单指滚动、双指缩放、手势取消及横屏布局。Word、PDF 和 PowerPoint 的 `#paper` 始终指向当前画布，跨页后应重新查询。用 `node tests/browser/browser.mjs 'Word 连续滚动' 分页连续滚动 预览配置 视图集成 正文查找 按需解码 DOC精度` 检查混排、窗口变化、图片回收与缩放，再运行 SDK 用例检查实例隔离和页码事件。
- 修改[断行和分页规则](packages/core/src/layout/flow.ts)时，在[排版单元测试](tests/unit/flow.test.mjs)中补充边界用例，核对 Word 正文、跨页表格和幻灯片文字。
- 为合法调用保留推断，让错误调用用带原因的 `@ts-expect-error` 验证。声明被意外放宽时，未使用的指令会令检查失败。公开类型用例见 [SDK](examples/javascript/consumer.ts)、[React](examples/react/consumer-react.ts) 和 [Vue](examples/vue/consumer-vue.ts)。它们通过真实安装包解析导出路径，避免直接引用仓库源码掩盖漏发的声明。

## 版式与质量回归

以下条件保留已修复问题的验收标准。构建后按修改范围运行对应测试，诊断脚本只输出观察值，正常退出不代表这些条件已通过。

| 场景 | 验收标准与入口 |
| --- | --- |
| 窄列数值与货币 | 不能丢失负号或高位后显示成另一个有效数字；溢出时能查看完整值。货币、引号和转义不被误判为日期。见[工作表](tests/browser/excel/sheet.mjs)和[跨表查找](tests/browser/excel/sheet-search.mjs) |
| 取消、超时与恢复 | 挂起读取或模块加载期间及时结束旧任务，失败保留旧文档，后续打开不被旧结果覆盖。见[SDK 浏览器回归](tests/integration/sdk-browser.mjs) |
| 框架初始化失败 | React、Vue 握手超时后清空失效引用，显式换文件可重建，旧实例不重复报告错误。见[消费包回归](tests/integration/sdk.mjs) |
| 嵌入工作簿滚动 | 打开、切表与跨表查找不牵动宿主页面，选中标签仍可见。见[SDK 浏览器回归](tests/integration/sdk-browser.mjs) |
| 连续标题分页 | 连续的“与下段同页”约束整组计算，保留手动分页与超长组合边界。见[段落回归](tests/browser/word/paragraphs.mjs) |
| 翻页边界 | 首页向左、末页向右保持阅读位置，中间页单步翻页，显式跳页和查找仍可定位。见[连续阅读回归](tests/browser/word/word-scroll.mjs) |

需要查看数值和截图时运行 `node tests/browser/quality-review.mjs`。`--quick` 跳过 15 秒握手等待，`--screenshot` 在当前目录生成 `grid-comparison.png`。

### 两页图文对照

[图文样例](fixtures/word/illustrated.mjs)使用虚构数据与[原创插图](fixtures/art/)，由[图文回归](tests/browser/word/illustrated.mjs)独立核对坐标、两页各五行数据、828 人次合计及 15 时的 126 人次峰值。常规构建使用已有 PNG；修改插图时可在装有 PingFang SC 和 Chrome 的机器上执行 `node fixtures/art/draw-art.mjs`。

以下保留 2026-12-26 的外部对照：macOS 26.5.2 arm64、Node.js 22.23.1、Chrome 159.0.8154.113；LibreOfficeDev 26.8.0.0.alpha0 Writer 导出 PDF，使用 PingFang SC 与 Arial。纸张为 720 × 960 CSS px，以左上角为原点，PDF 点坐标乘 96/72；各项外部容差为 ±1 px。

| 检查项 | 页码 | 浏览器基准 | Writer 导出实测 |
| --- | --- | --- | --- |
| 图 1 观察路线 | 1 | (60, 148)，600 × 112 | (60, 147.93)，600 × 112 |
| 图 2 统计流程 | 1 | (60, 308)，600 × 112 | (60, 307.93)，600 × 112 |
| 表头顶端 | 1、2 | 512、56 | 512、56 |
| 表格列边界 | 两页 | 60、240、380、520、660 | 各列左边界一致，最右填充边界 659.93 |
| 表格行高 | 两页 | 60 | 相邻行起点相距 60，填充高度 59.93 |
| 图 3 每小时客流 | 2 | (60, 486)，600 × 236 | (60, 486.93)，600 × 236 |

同机、同浏览器、字体集、DPR 和缩放下可额外记录及比较截图，文件位于忽略的 `target/screenshots/phase2/`。跨环境以内容、坐标和页数断言为准。已有构建时运行：

```sh
node tests/browser/browser.mjs 图文样例
ODP_SCREENSHOTS=record node tests/browser/browser.mjs 图文样例
ODP_SCREENSHOTS=compare node tests/browser/browser.mjs 图文样例
```

## 诊断与本地阅读回归

本地文件按内容版本匹配阅读位置、原件和批注，摘要不可用仍应能预览。取消或解析失败不提交新记录；文件开始读取后若发生清理、停用缓存或切换空间，旧任务不能再次写回。原件目录与字节在同一 IndexedDB 事务中更新，目录查询不读取完整原件，取出的文件保留独立副本。批注写入需检查已读快照，跨页面冲突或空间不足时保留导出途径。

诊断只记录允许的固定字段，存储按部署目录、宿主来源和用户空间隔离。配置、默认开关与上报边界见[部署指南](docs/deployment/configuration.md#诊断日志和本地数据)。构建后运行以下分组，并按范围复测 SDK 与可移植浏览器回归。

```sh
node tests/browser/browser.mjs 诊断日志 阅读记录 文件缓存 本地设置 缓存接口 缓存并发 解析复用
```

## 诊断服务回归

[断连与日志轮转检查](tests/integration/diagnostics-compose.mjs)需要 Node.js 22、Docker 引擎和 Compose 插件，首次运行需要镜像和构建依赖。在仓库根目录执行 `pnpm run test:diagnostics:compose`。脚本使用随机项目名、系统分配的回环端口及[示例配置](examples/diagnostics.config.json)，只发送合成的 PDF 失败记录，结束后删除临时项目和对应预览镜像。常规部署与检索见[自托管诊断](docs/deployment/configuration.md#自托管诊断)。

检查包含接收端口不向宿主发布、非阻塞日志配置及 204 回执；停止接收器后诊断返回 502 或 504，静态预览仍可读取；重建接收器后恢复上报，故障期间记录不补发，预览容器不重启。轮转测试只在临时配置中把单份上限改为 128 字节，核对最终保留三条报告，不向默认配置写入大量日志。

若脚本被强制终止，将 `TEST_PROJECT` 设为终端打印的临时项目名后清理：

```sh
docker compose -p "$TEST_PROJECT" -f compose.yaml -f compose.diagnostics.yaml down --rmi local
```

没有 Docker 时，可在已有 `dist/web/` 和本机 Nginx 的环境运行 `node tests/integration/diagnostics-compose.mjs --nginx`。该模式检查断连、静态资源、恢复与 JSON 记录；Docker DNS、端口映射与实际轮转仍需完整模式验证。

## 提交前验证

`pnpm run check` 检查 Prettier、带类型信息的 ESLint 和 TypeScript。`pnpm test` 先构建，再运行 Node 单元测试和完整的浏览器回归。本机已安装 Chrome 时可直接执行以下命令。

```sh
pnpm run check
pnpm test
```

构建后可分别运行 `pnpm run test:unit` 和 `node tests/browser/browser.mjs 格式切换 错误提示 跨表查找`。新增解析边界用例优先直接断言字节、模型或坐标。需要浏览器时可复用 [DOCX 样例](tests/helpers/docx-sample.mjs)和 [XLS 记录](tests/helpers/xls-sample.mjs)。像素检查用于验证实际绘制，跨浏览器测试避免依赖特定字体的绝对字宽。

### 复现 CI

[CI](.github/workflows/ci.yml) 在 PR 上运行，也可手动触发。推送到 `main` 或手动部署时，[Pages 工作流](.github/workflows/pages.yml)先调用同一套检查，通过后才构建并发布网站。只有部署任务需要 Pages 写权限。

Linux 检查还会构建并启动 [Compose 服务](compose.yaml)。本地有 Docker 时可在仓库根目录运行下列命令，测试默认使用本机 8080 端口。如需换端口，请先执行 `export ODP_PORT=9000`，使容器和测试使用相同的值。

```sh
docker compose up --build --wait --wait-timeout 90
node tests/integration/container.mjs
docker compose down
```

以下命令使用锁文件对应的 Playwright 浏览器。在仓库根目录使用 Bash 或 zsh 执行。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run check
pnpm run test:workspaces
pnpm exec playwright-core install --no-shell chromium firefox webkit
pnpm run build
pnpm run test:unit
BROWSER_CHANNEL=chromium node tests/browser/browser.mjs
BROWSER_CHANNEL=chromium pnpm run test:sdk
BROWSER_CHANNEL=chromium pnpm run test:consumers
BROWSER_CHANNEL=chromium pnpm run test:site
BROWSER_CHANNEL=webkit node tests/integration/site.mjs
BROWSER_CHANNEL=firefox pnpm run test:portable
BROWSER_CHANNEL=webkit pnpm run test:portable
```

[排版单元测试](tests/unit/flow.test.mjs)检查断行状态和分页边界。浏览器回归检查逐页内容、禁用 WebAssembly 时的 Office 预览，以及 PDF 按需加载的 JPEG 2000 解码器。Firefox 和 WebKit 运行预览器的可移植分组，打印到 PDF 和多点触控模拟等依赖 Chromium 的测试由完整回归覆盖。WebKit 还会复用 Chromium 官网测试构建的 `dist/website/`，检查桌面和移动端交互以及窗口缩窄后的表格布局。

`pnpm run test:sdk` 会打包、在临时项目验证无框架的 JS 与 TS 接入，再安装示例锁文件中的框架并检查组件、子路径和移动端模拟通道。首次运行需要 npm 仓库或本地缓存。升级 Vue 时请同时核对最低支持版本生成的声明与示例使用版本，避免将较新版本的泛型参数个数带入旧版项目。移动端模拟结果和[真机验收](examples/mobile/README.md)分开记录。

## 接入与打包验收

`pnpm run dev:sdk` 在临时工程使用安装包里的示例、配置和构建脚本，依赖通过仓库里的示例锁文件安装。修改接入逻辑后，先在三个入口切换配置、限制格式、重置并用宿主下载示例。然后在仓库根目录执行以下命令。

```sh
pnpm run check
pnpm run build
pnpm run test:unit
BROWSER_CHANNEL=chromium pnpm run test:sdk
BROWSER_CHANNEL=chromium pnpm run test:consumers
```

- [部署单测](tests/unit/deploy.test.mjs)覆盖整目录复制、重复部署、保留或显式替换配置、无效参数和误选目录。若调整配置规则，请同时检查浏览器和 Node 共用的 `deployment` 以及 `node tests/browser/browser.mjs 预览配置`。
- `pnpm run test:consumers` 先执行 `pnpm run pack:check`。后者构建一次并用 `pnpm pack --ignore-scripts --json` 生成实际 tgz 和 `dist/npm/manifest.json`。[打包检查](tests/integration/pack.mjs)核对公开导出、可选框架依赖、声明与文档字段、静态资源、许可证及示例清单。文件列表与源码或锁定依赖不一致时检查旧产物，不要把私有配置、样本和调试文件加进安装包。
- [独立消费工程](tests/integration/consumers.mjs)在临时目录分别安装无框架 JS、仅 React 和仅 Vue 的依赖。每个工程从手工复制 `web/` 迁移到构建时自动部署，前后都进行严格类型检查，在 `/` 与 `/portal/docs/` 复测。浏览器访问本机临时服务，检查私有文件拒绝与授权、失败保留正文、跨构建恢复位置、本地 Markdown、PDF Worker、升级后 TXT、CSV 单元格定位、PNG 和卸载。所有浏览器请求都限定为部署前缀下的 GET。

**用真实旧包升级**时，先把待对照的原始 tgz 留在 `dist/npm/` 和 `dist/website/` 之外。旧包要包含相应类型用例和阅读位置接口。例如在 Bash 或 zsh 下执行以下命令，把路径替换为已留存的包。

```sh
ODP_BASELINE=target/baseline/open-doc-preview-0.1.0.tgz BROWSER_CHANNEL=chromium pnpm run test:consumers
```

设置 `ODP_BASELINE` 后，首次安装旧包，再在原工程中离线安装本次打包结果，复用原来的入口、配置和阅读位置。旧包的严格类型用例先按原样编译。若旧 JS 示例将所有剩余格式直接按页读取，测试会仅在临时工程中给这一行增加 `result.pages !== undefined` 判断，在旧包和新包上分别编译同一份迁移代码。详见 [API 升级说明](docs/api/0.1.0.md#排错和升级)。未设置时只验证当前包从手动复制迁移到自动部署。即使本地包版本号相同，也要区分两份压缩包路径并记录各自的 `integrity`。

### 发布前核对

1. 当前保持 `private: true`，版本为 `0.1.0`。正式发布另行决定。核对版本、锁文件和 `docs/api/<版本>.md`，保留历史文档，更新 README 的版本链接、变更说明与迁移步骤。
2. 在干净的构建环境运行完整 CI 命令。查看 `dist/npm/manifest.json` 的文件清单、压缩体积和 `integrity`。核对默认配置与允许来源，确认使用的是可分发样例及依赖许可证。确认 PDF 解码资源完整，包内没有旧版排版模块。
3. 对已留存的包运行升级验收，连同企业自定义配置验证部署与回退。核对官网可下载包和验证过的安装包一致。上述命令只在本地构建、打包与测试，均不推送或发布。

## 更新官网基准数据

比较同次编译下的分包效果，运行 `BROWSER_CHANNEL=chromium pnpm run bench:startup`。默认每组 5 轮，输出 `target/startup.json`，不写官网快照。测量方法与局限见[冷启动对照](docs/architecture/startup-benchmark.md)。

准备好上面的 Chromium 环境后，关闭其他高负载任务，再依次运行以下命令。

```sh
BROWSER_CHANNEL=chromium ODP_RUNS=5 pnpm run bench:site
BROWSER_CHANNEL=chromium pnpm run test:site
```

第一条命令会更新 [官网基准快照](apps/website/benchmark.json)。[DOCX 基准](tests/benchmark/benchmark.mjs)在新的浏览器上下文记录默认示例启动时间、每个样本的首屏估计、全文排版、交互耗时与内存采样。[大文件基准](tests/benchmark/site-benchmark.mjs)对每份合成样本逐轮预热，再计时到首页指定像素出现，并采集独立预览器打开默认 DOCX 时实际请求的资源清单。文件读取计时不含公网传输。运行轮数应为正奇数，保留所有轮次。

第二条命令重新构建官网并验证显示结果。构建脚本从快照读取计时，使用当次构建清单计算 SDK、首次预览、PDF 增量、完整静态目录及 tgz 的大小，写入 `dist/website/benchmark.json`。旧快照中的哈希路径仅用于追溯测量。改动加载路径或性能相关代码后，重新测量并提交快照即可更新官网。
