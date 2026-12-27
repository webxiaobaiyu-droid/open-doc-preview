# 参与 Open Doc Preview 开发

## 本地启动

准备 Node.js 22.18 或更高的 22.x、npm 和 Python 3。浏览器回归使用本机 Chrome。首次运行执行以下命令。

```sh
npm ci
npm run check
npm run dev
```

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

[tsconfig.json](tsconfig.json) 检查源码和 [Web 类型用例](tests/types/preview.ts)。[tsconfig.build.json](tsconfig.build.json) 继承严格选项，仅编译 `src/`。构建时先在 `target/types/` 生成声明，再把 SDK 和组件声明复制到对应导出目录。静态部署只需要构建后的 `web/`。来源配置可在构建前改 `src/web/hosts.ts`，或在构建后按部署环境配置 `web/hosts.js`。

## 修改类型和行为

每个预览实例只注册一次宿主通信和窗口交互。一次打开持有自己的取消信号，共享内核下载绑定到实例。候选文档在 `prepare` 中完成排版、首页解码和回执构造，提交前出错或失效由打开流程释放。成功后由 `viewer` 接管并在切换、销毁时释放。不要让后台任务直接修改当前视图。修改这些边界时运行 `node tests/browser.mjs 视图集成 阅读生命周期 按需解码 分批排版` 和 `node tests/sdk-browser.mjs`。

Word 的[书签定位](src/web/word-navigation.ts)、[文字选择](src/web/word-text.ts)及[打印](src/web/word-print.ts)共用未缩放页面坐标。`node tests/browser.mjs 'Word 导航与打印'` 会用 Chrome 打印到 PDF，再读回各页尺寸，另测长图文离屏位图。

- 调整 SDK 参数或事件时，同步检查 `ViewerEvents`、`Command`、`Notice` 和组件回调。iframe 与原生通道收到的是外部数据，进入命令分派前要做运行时校验。保持根入口可在无 DOM、未安装框架的环境导入，React 和 Vue 继续作为可选 peer 依赖。
- 修改解析器时，按扩展名注册对应的文档模型。Word 产出正文块，PowerPoint 产出固定页面，Excel 产出工作表。共用的行、图片、图表和边框类型由解析、排版及绘制模块共同检查。为输入上限、损坏文件及格式切换保留回归用例。
- 修改阅读区时，保持 `#workspace` 负责文档滚动，外层页头和页脚固定在视口内。Word 的 `#paper` 始终指向当前画布，跨页后应重新查询。用 `node tests/browser.mjs 'Word 连续滚动' 视图集成 正文查找 按需解码 DOC精度` 检查混排、窗口变化、图片回收与缩放，再运行 SDK 用例检查实例隔离和页码事件。
- 修改断行或分页时，同步核对 [Rust 导出](crates/layout/src/lib.rs) 和 [JS 回退](src/web/flow.ts) 的参数顺序、单位、标志位及边界行为。要构建 WASM，先执行 `rustup target add wasm32-unknown-unknown`。未安装 Rust 或该目标时构建会清除旧内核并使用 JS。
- 为合法调用保留推断，让错误调用用带原因的 `@ts-expect-error` 验证。声明被意外放宽时，未使用的指令会令检查失败。公开类型用例见 [SDK](examples/integration/consumer.ts)、[React](examples/integration/consumer-react.ts) 和 [Vue](examples/integration/consumer-vue.ts)。它们通过真实安装包解析导出路径，避免直接引用仓库源码掩盖漏发的声明。

## 提交前验证

```sh
npm run check
npm test
ODP_JS_ONLY=1 node tests/browser.mjs
npm run test:sdk
npm run test:site
```

`npm run check` 包含 Prettier、ESLint 和严格类型检查。`npm test` 会先构建，再运行 [Chrome 回归](tests/browser.mjs)。已构建后可按组复测，例如 `node tests/browser.mjs 格式切换 跨表查找`。双内核验收需确认第一次构建产生 `web/layout.wasm`，再运行强制 JS 的命令。安装 Rust 后还可执行 `npm run check:rust`。

`npm run test:sdk` 会打包、在临时项目验证无框架的 JS 与 TS 接入，再安装示例锁文件中的框架并检查组件、子路径和移动端模拟通道。首次运行需要 npm 仓库或本地缓存。升级 Vue 时请同时核对最低支持版本生成的声明与示例使用版本，避免将较新版本的泛型参数个数带入旧版项目。移动端模拟结果和[真机验收](examples/integration/mobile/README.md)分开记录。
