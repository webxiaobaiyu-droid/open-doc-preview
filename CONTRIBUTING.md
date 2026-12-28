# 参与 Open Doc Preview 开发

## 本地启动

准备 Node.js 22.18 或更高的 22.x、npm 和 Python 3。浏览器回归默认使用本机 Chrome，也可使用下方 CI 同款 Chromium。首次运行执行以下命令。

```sh
npm ci
npm run check
npm run dev
```

根项目使用 `npm`，提交依赖变更时同步更新 [package-lock.json](package-lock.json)。[接入示例](examples/integration/package.json)模拟独立消费项目，保留自己的 [npm 锁文件](examples/integration/package-lock.json)。

访问 [本地预览页](http://127.0.0.1:4173/)。`npm run dev` 在启动前构建一次。编辑 TypeScript 后，可在另一个终端执行 `npm run build` 并刷新页面。只检查类型时运行 `npm run typecheck`，无需启动服务、编译 Rust 或先生成 JS。

## 从哪里改起

| 任务 | 源码 | 构建结果 |
| --- | --- | --- |
| SDK 和公开类型 | [src/sdk/index.ts](src/sdk/index.ts)、[通信协议](src/sdk/protocol.ts) | `sdk/index.js` 和 `sdk/index.d.ts` |
| 框架组件 | [共用绑定](src/packages/binding.ts)、[React](src/packages/react/index.ts)、[Vue](src/packages/vue/index.ts) | `packages/` 中相同相对路径的 JS 和声明 |
| 启动与接入 | [app.ts](src/web/app.ts)、[交互](src/web/controls.ts)、[样例](src/web/demos.ts)、[宿主指令](src/web/commands.ts)、[通信与校验](src/web/bridge.ts)、[允许来源](src/web/hosts.ts) | `web/` 中的浏览器 ESM |
| 打开与资源 | [打开任务](src/web/open-document.ts)、[内核](src/web/engine.ts)、[格式分派](src/web/formats.ts)、[文档准备](src/web/prepare.ts) | 入口保留 `openDocument(file, demo, mark, options, publicOnly)` |
| 视图组装 | [视图切换](src/web/viewer.ts)、[分页和缩放](src/web/pagination.ts)、[缩略图](src/web/thumbnails.ts)、[切表](src/web/sheet-view.ts)、[PDF](src/web/pdf.ts)、[Markdown](src/web/markdown.ts) | `web/` 中的浏览器 ESM |
| 文档与视图 | [分页文档及资源](src/web/model.ts)、[工作表](src/web/sheet.ts)、[分页](src/web/layout.ts)、[Word 连续阅读](src/web/page-view.ts)、[绘制](src/web/paint.ts)、[网格](src/web/grid.ts)、[查找](src/web/search.ts) | `web/` 中的浏览器 ESM |
| 静态资源 | [页面](web/index.html)、[预览样式](web/style.css)、[SDK 样式](sdk/style.css)、[样例](examples/) | HTML 和 CSS 在原位置维护，样例由 [build.mjs](build.mjs) 生成或复制 |

自有浏览器模块在 `src/web/` 维护。`.ts` 内的相对模块导入保留 `.js` 后缀，类型依赖使用 `import type`。浏览器按原相对路径直接加载 ESM，无需打包器。构建会覆盖生成的 JS 和声明，修改时请编辑源文件。`fflate.js` 和许可证来自安装的 fflate 包，[类型转发](src/web/fflate.d.ts)使用同一个包的浏览器声明。

[tsconfig.json](tsconfig.json) 检查源码和 [Web 类型用例](tests/types/preview.ts)。[tsconfig.build.json](tsconfig.build.json) 继承严格选项，仅编译 `src/`。构建时先在 `target/types/` 生成声明，再把 SDK 和组件声明复制到对应导出目录。静态部署只需要构建后的 `web/`。在 [web/config.json](web/config.json) 配置部署来源、预览默认值与容量上限。构建时保留此文件，详细说明见[部署指南](examples/integration/configuration.md)。

## 解析与排版分工

| 入口 | 处理顺序和约束 |
| --- | --- |
| [DOCX](src/web/docx.ts) | [包内资源](src/web/docx-parts.ts)限制解压量，[XML](src/web/docx-xml.ts)校验命名空间并转换单位，[样式](src/web/docx-styles.ts)处理继承，[正文](src/web/docx-content.ts)按文档顺序构造段落与表格。页眉页脚独立计数。 |
| [文字排版](src/web/text.ts) | [字体与字素度量](src/web/text-metrics.ts)为[断行单元](src/web/text-units.ts)提供宽度，[行内对齐](src/web/text-lines.ts)在断行后处理图文混排与制表位。[表格度量](src/web/table-measure.ts)与[跨页放置](src/web/table.ts)共用行边界。 |
| [XLS](src/web/xls.ts) | [BIFF 记录](src/web/xls-records.ts)按子流边界读取，[单元格](src/web/xls-cells.ts)配对公式与缓存值，[工作表](src/web/xls-sheet.ts)处理冻结、合并和绘图。与 [XLSX](src/web/xlsx.ts)共用[工作簿预算](src/web/sheet.ts)和[网格索引](src/web/grid-index.ts)。 |
| [PPTX](src/web/pptx.ts) | [部件](src/web/pptx-parts.ts)按关系读取图片与图表，[主题](src/web/pptx-theme.ts)解析色彩、版式和母版占位符。幻灯片按对象顺序绘制。 |
| [Markdown](src/web/markdown.ts) | [Worker](src/web/markdown-worker.ts)解析后交回有序节点，主线程分批构建 DOM。[查找](src/web/markdown-search.ts)保留跨样式文本的 UTF-16 偏移。 |

[图片队列](src/web/picture-store.ts)按当前页、其他可见页和缩略图安排解码。[解码器](src/web/picture-decoder.ts)独立管理文档累计像素和当前位图。修改切页或释放逻辑时，同时验证打印和缩略图。

## 修改类型和行为

TypeScript 对索引访问启用 `noUncheckedIndexedAccess`，并启用 `exactOptionalPropertyTypes`：可选属性若要接受显式传入的 `undefined`，须在声明中写明 `| undefined`。读取二进制字段时先检查范围，区分必需字段截断与可选部件缺失。需要直接展示给用户的错误使用 [PreviewError](src/web/errors.ts)，将原始异常放在 `cause` 中。传给宿主的回执只包含 `name`、`code`、`message`。

每个预览实例只注册一次宿主通信和窗口交互。一次打开持有自己的取消信号，共享内核下载绑定到实例。候选文档在 `prepare` 中完成排版、首页解码和回执构造，提交前出错或失效由打开流程释放。成功后由 `viewer` 接管并在切换、销毁时释放。不要让后台任务直接修改当前视图。修改这些边界时运行 `node tests/browser.mjs 视图集成 阅读生命周期 按需解码 分批排版` 和 `node tests/sdk-browser.mjs`。

Word 的[书签定位](src/web/word-navigation.ts)、[文字选择](src/web/word-text.ts)及[打印](src/web/word-print.ts)共用未缩放页面坐标。`node tests/browser.mjs 'Word 导航与打印'` 会用 Chrome 打印到 PDF，再读回各页尺寸，另测长图文离屏位图。

- 调整 SDK 参数或事件时，同步检查 `ViewerEvents`、`Command`、`Notice` 和组件回调。iframe 与原生通道收到的是外部数据，进入命令分派前要做运行时校验。保持根入口可在无 DOM、未安装框架的环境导入，React 和 Vue 继续作为可选 peer 依赖。
- 修改解析器时，按扩展名注册对应的文档模型。Word 产出正文块，PowerPoint 产出固定页面，Excel 产出工作表。共用的行、图片、图表和边框类型由解析、排版及绘制模块共同检查。为输入上限、损坏文件及格式切换保留回归用例。
- 修改阅读区时，保持 `#workspace` 负责文档滚动，外层页头和页脚固定在视口内。Word、PDF 和 PowerPoint 的 `#paper` 始终指向当前画布，跨页后应重新查询。用 `node tests/browser.mjs 'Word 连续滚动' 分页连续滚动 预览配置 视图集成 正文查找 按需解码 DOC精度` 检查混排、窗口变化、图片回收与缩放，再运行 SDK 用例检查实例隔离和页码事件。
- 修改断行或分页时，同步核对 [Rust 导出](crates/layout/src/lib.rs) 和 [JS 回退](src/web/flow.ts) 的参数顺序、单位、标志位及边界行为。要构建 WASM，先执行 `rustup target add wasm32-unknown-unknown`。未安装 Rust 或该目标时构建会清除旧内核并使用 JS。
- 为合法调用保留推断，让错误调用用带原因的 `@ts-expect-error` 验证。声明被意外放宽时，未使用的指令会令检查失败。公开类型用例见 [SDK](examples/integration/consumer.ts)、[React](examples/integration/consumer-react.ts) 和 [Vue](examples/integration/consumer-vue.ts)。它们通过真实安装包解析导出路径，避免直接引用仓库源码掩盖漏发的声明。

## 提交前验证

`npm run check` 检查 Prettier、带类型信息的 ESLint 和 TypeScript。`npm test` 先构建，再运行 Node 单元测试和完整的浏览器回归。本机已安装 Chrome 时可直接执行以下命令。

```sh
npm run check
npm test
```

构建后可分别运行 `npm run test:unit` 和 `node tests/browser.mjs 格式切换 错误提示 跨表查找`。新增解析边界用例优先直接断言字节、模型或坐标。需要浏览器时可复用 [DOCX 样例](tests/docx-sample.mjs)和 [XLS 记录](tests/xls-sample.mjs)。像素检查用于验证实际绘制，跨浏览器测试避免依赖特定字体的绝对字宽。

### 复现 CI

[CI](.github/workflows/ci.yml) 在 PR 上运行，也可手动触发。推送到 `main` 或手动部署时，[Pages 工作流](.github/workflows/pages.yml)先调用同一套检查，通过后才构建并发布网站。只有部署任务需要 Pages 写权限。

要复测全部路径，先安装 Rust 和 rustup。以下命令使用锁文件对应的 Playwright 浏览器。在仓库根目录使用 Bash 或 zsh 执行。

```sh
npm ci
npm run check
rustup component add rustfmt clippy
rustup target add wasm32-unknown-unknown
npm run check:rust
cargo clippy --all-targets -- -D warnings
npx playwright-core install --no-shell chromium firefox webkit
npm run build
npm run test:unit
node tests/engine-parity.mjs
BROWSER_CHANNEL=chromium node tests/browser.mjs
BROWSER_CHANNEL=chromium ODP_JS_ONLY=1 node tests/browser.mjs
BROWSER_CHANNEL=chromium npm run test:sdk
BROWSER_CHANNEL=chromium npm run test:site
BROWSER_CHANNEL=webkit node tests/site.mjs
BROWSER_CHANNEL=firefox npm run test:portable
BROWSER_CHANNEL=webkit npm run test:portable
```

[内核对照](tests/engine-parity.mjs)要求存在 `web/layout.wasm`，直接比较导出函数、参数个数、断行状态和分页边界。浏览器回归还会检查逐页内容。Firefox 和 WebKit 运行预览器的可移植分组，打印到 PDF 和多点触控模拟等依赖 Chromium 的测试由完整回归覆盖。WebKit 还会复用 Chromium 官网测试构建的 `target/site/`，检查桌面和移动端交互以及窗口缩窄后的表格布局。

`npm run test:sdk` 会打包、在临时项目验证无框架的 JS 与 TS 接入，再安装示例锁文件中的框架并检查组件、子路径和移动端模拟通道。首次运行需要 npm 仓库或本地缓存。升级 Vue 时请同时核对最低支持版本生成的声明与示例使用版本，避免将较新版本的泛型参数个数带入旧版项目。移动端模拟结果和[真机验收](examples/integration/mobile/README.md)分开记录。

## 更新官网基准数据

准备好上面的 Chromium 和 WASM 环境后，关闭其他高负载任务，再依次运行以下命令。

```sh
BROWSER_CHANNEL=chromium ODP_RUNS=5 npm run bench:site
BROWSER_CHANNEL=chromium npm run test:site
```

第一条命令会更新 [官网基准快照](site/benchmark.json)。[DOCX 基准](tests/benchmark.mjs)分别运行 JS 和 WASM，在新的浏览器上下文记录默认示例启动时间、每个样本的首屏估计、全文排版、交互耗时与内存采样。[大文件基准](tests/site-benchmark.mjs)对每份合成样本逐轮预热，再计时到首页指定像素出现，并采集独立预览器打开默认 DOCX 时实际请求的资源清单。文件读取计时不含公网传输。运行轮数应为正奇数，保留所有轮次。

第二条命令重新构建官网并验证显示结果。构建脚本从快照读取计时与资源清单，按当次构建产物计算 SDK、首次预览、完整静态目录及 tgz 的大小，写入 target/site/benchmark.json。改动加载路径或性能相关代码后，重新测量并提交快照即可更新官网。
