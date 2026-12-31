# SDK Playground 与宿主主题

[Playground 源码](../../examples/index.html)沿用 JavaScript、React、Vue 和 iframe 示例的接入逻辑。它提供配置试用、文件切换、接入诊断和可复制的完整入口代码，文件在浏览器中解析。

在仓库根目录运行 `pnpm run dev:sdk`，打开 `http://127.0.0.1:4174/`。顶部可切换四种接入方式。原有的 `basic.html` 和 `iframe.html` 独立入口继续可用。首次运行需要安装示例依赖或使用已有 pnpm store。

使用本地安装包时，将包内 `examples/integration/` 整目录复制到独立工程，安装示例 `package.json` 中的依赖和同一份 `open-doc-preview` 本地包，再运行 `pnpm run build`。通过 HTTP(S) 静态服务打开构建后的 `dist/`。静态资源、来源授权和服务器配置详见[部署与配置](configuration.md)。

- `?mode=basic` 使用 `createViewer`、`setOptions` 和实例事件。
- `?mode=react` 使用 `open-doc-preview/react` 组件，宿主工具栏通过 `renderToolbar` 提供。
- `?mode=vue` 使用 `open-doc-preview/vue` 组件，宿主工具栏通过 `toolbar` 插槽提供。
- `?mode=iframe` 使用协议 1 的 `postMessage`。独立的 `iframe.html` 同样演示校验 `origin`、`source`、请求编号和配置回执。

打开 DOCX 的第二页，然后调整缩放、侧栏和工具栏，可以观察到页码保留。开启“用宿主工具栏替换内置工具栏”后，宿主的“下一页”和“适宽”按钮调用现有接口。工作簿与连续文本没有文档页码，示例会禁用“下一页”。页间距仅在连续阅读时提供调整。

勾选“下次起仅允许 DOCX”，选择 Markdown 或切换到 DOC，会得到真实的 `UNSUPPORTED_FORMAT`。上一份成功文档仍可阅读。取消限制后点击“重试”，会重新打开当前选择。选择“损坏的 DOCX”会把一份内容无效的本地 File 交给阅读器，用于观察 `INVALID_DOCUMENT`。重试这份损坏文件仍会失败，选择有效示例即可恢复。

“宿主下载示例”从同一部署目录请求公开的 `illustrated.docx`，再用 Blob 和 `openOptions.fileName` 传入。这一操作演示宿主下载的数据流，接入私有文件时仍需宿主自行鉴权。选择本地文件会传入 File，不会自动上传。Playground 不启用文件持久化，也不提供上传接口。

点击“接入代码”会生成当前模式的完整 ES 模块入口，其中包括选项、文件来源、错误处理、宿主 CSS 和示例接入函数。将页面容器命名为 `preview`，按说明部署 `./preview/` 即可使用。JavaScript、React 和 Vue 代码使用项目的打包工具处理包导入，iframe 代码可直接作为原生 ES 模块运行。

复制内容会区分公开 URL、宿主下载 Blob、本地 File 和故意损坏的测试文件。本地 File 会生成一个重新选择文件的控件，文件名与内容不会被写进代码、实例配置或诊断列表。浏览器拒绝访问剪贴板时，代码会被选中供手动复制。生成内容只引用当前部署目录内的公开样例，不包含鉴权令牌或额外文件服务。

宿主配色与圆角控制 `#preview` 外框、状态栏和宿主按钮。JavaScript 与 iframe 模式由宿主 HTML 提供按钮，React 和 Vue 模式使用各自的工具栏扩展点。代码窗口生成同一份 CSS，因此能在业务页面复用。

阅读器内部有自己的深浅色按钮。当前公开 API 没有 `theme`、`accentColor` 或注入内部 CSS 的选项，示例不会把宿主主题转换成这些配置，也不会访问 iframe 内部 DOM 来修改样式。正文排版和内部配色继续由阅读器管理，跨源嵌入也沿用这一边界。

诊断区域展示真实的 `ready`、`loaded`、`error`、页码、工作表、缩放事件，以及 `log` 事件中的任务编号、阶段、错误码和累计毫秒数。默认 `logLevel` 为 `info`，可切到 `debug` 查看更多节点，也可关闭阶段日志。列表只保留最近 50 条记录，“清空列表”仅清理宿主页上的列表。阅读器日志仍按公开 API 的规则保留在内存中，关闭日志会清除其诊断记录。

初始化超过 15 秒没有收到 `ready` 时显示 `READY_TIMEOUT`，可检查 HTML、ES 模块、`config.json` 和 `parentOrigins`，修正部署后点击“重试”重建实例。诊断日志只在本页展示。服务端诊断上报由部署端决定，Playground 不启用或更改它。

[示例构建脚本](../../examples/build.mjs)同时兼容仓库中的分类目录与安装包中的平铺目录。它从 `iframe.html` 提取同一份通信示例，生成 `iframe.js`，并从三种示例入口生成 `snippets.js`。这些都是示例构建产物，部署时保留完整 `dist/`。`baseUrl` 和样例地址均使用相对路径，同一份产物可部署在 `/` 或 `/portal/docs/`。在嵌套路由中接入时，按业务站点基址设置地址。

[SDK 集成测试](../../tests/integration/sdk.mjs)从本地安装包安装依赖，构建独立示例，运行四种 Playground 模式，并把生成的 URL、Blob、File 和损坏文件代码逐一打包、从子路径打开。测试还检查配置、页码保留、水印开关、宿主配色、文件信息隔离、剪贴板回退、真实失败及恢复。原有框架、协议和原生模拟通道回归继续保留。
