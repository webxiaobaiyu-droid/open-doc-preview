# Open Doc Preview · 开源文档预览

Open Doc Preview 在浏览器中只读预览 **Word（DOCX、DOC）、Excel（XLSX、XLS）、PowerPoint（PPTX、PPT）、PDF 和 Markdown（MD、MARKDOWN）**。本地文件不会上传，无需安装 Office 或 WPS。默认情况下，PowerPoint 和 PDF 单文件最大 **100 MiB**，Word 为 **50 MiB**，Excel 为 **16 MiB**，Markdown 为 **2 MiB**。

[官方网站](https://webxiaobaiyu-droid.github.io/open-doc-preview/) · [在线预览](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/)

## 本地运行

建议使用 Node.js 22.18 或更新的 22.x 版本。项目使用 npm，版本见 [package.json](package.json) 的 `packageManager`，依赖由 [package-lock.json](package-lock.json) 锁定。准备好 Python 3 后，在仓库根目录执行以下命令。

```sh
npm ci
npm run dev
```

访问 [http://127.0.0.1:4173](http://127.0.0.1:4173)，点击「打开文件」或直接把文件拖入页面。阅读区随窗口高度调整。打开下一份文件时可按 Esc 取消。读取失败会保留上次成功打开的文档。

Word（DOC、DOCX）可用滚轮、触控板或触屏连续跨页阅读。工具栏页码和选中的缩略图会跟随阅读位置。点击缩略图、输入页码、按左右方向键或使用翻页按钮都能跳页。适宽时横竖页分别缩放。PowerPoint 保持单张幻灯片翻页，Excel 可切换工作表、拖动网格并缩放。

Word 正文可跨行、跨页拖选和复制。点击带下划线的目录项或内部链接，也可以用 Tab 选中后按 Enter，跳到文内书签。用「返回原位置」回到跳转前的阅读位置。桌面端点击打印按钮或在预览区按 Ctrl / ⌘ + P，等待图片就绪后按原页序和方向打印。打印页使用独立位图，长文档会降低分辨率。浏览器菜单直接打印只能使用已经解码的图片。

[PDF 示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=pdf)支持连续滚动、单页阅读、缩略图和文字查找。[Markdown 示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=md)可通过标题目录和文内链接跳转，支持同段跨样式查找。工作表中的数字会在窄列内适度压缩，过窄时显示 `###`，选中单元格可查看完整显示值。

按 Ctrl / ⌘ + F 查找，Enter 跳到下一处，Shift + Enter 回到上一处，Esc 关闭。Word 和演示可跨行、跨页匹配正文。Excel 按可见工作表的行列顺序查找显示值，自动切表、定位并高亮当前单元格。查找栏会显示表名、地址和序号。合并区域和同一格内的多次命中均只计一次，隐藏行列、隐藏表和公式源码不参与查找。

首次打开时，页面会加载由 [示例源码](examples/sample.mjs) 生成的三页中文文档。它与本地选择的 DOCX 使用相同的解析、排版和绘制流程。使用左右方向键可以翻页，点击缩放百分比恢复至 100%。

选择[图文示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=illustrated)可查看两页的《滨河步道客流观察》。三个插图均为内嵌 PNG，表格自然跨页并重复表头。另有 [Word 表格](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=table)和 [Excel 工作表](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=sheet)可供切换。

点击「演示」打开[滨河步道观察报告](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=pptx)。展开「更多」可查看[表格、折线图、旋转和渐变示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=objects)，还可查看[含图片、折线图和条件格式的 XLS](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=curve)，或切换到 [Word 巡查记录](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=doc)、[Excel 客流表](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=xls)或 [PowerPoint 慢行指南](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=ppt)。

### JavaScript、TypeScript 和框架接入

运行 `npm run dev:sdk`，打开[跨端接入示例](http://127.0.0.1:4174/)。命令会将本地 `npm pack` 生成的安装包放进临时消费项目，运行 JavaScript、Vue、React 和 iframe 示例。初次安装示例依赖需要网络或 npm 缓存。

在仓库中执行 `npm pack`，在业务项目安装生成的 `open-doc-preview-0.1.0.tgz`，将 `node_modules/open-doc-preview/web/` 整目录部署到 `/preview/`。包仅供本地安装，未对外发布。宿主提供有高度的 `#preview` 容器。

```js
import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

const viewer = createViewer('#preview', { baseUrl: '/preview/index.html' })
await viewer.open('/preview/sample.docx')
await viewer.nextPage()
// 页面卸载时调用 viewer.destroy()
```

TypeScript 项目沿用相同的导入方式。安装包自带类型声明，`viewer.on` 会根据事件名推断回调参数。判断 `result.format` 后，Excel 可直接读取 `result.sheets`，Word、PowerPoint 和 PDF 可读取 `result.pages`。Markdown 统一返回 `format: 'md'`，无页数或表名。参见 [SDK 类型定义](src/sdk/index.ts)。

每个实例使用独立 iframe。支持 File、Blob、ArrayBuffer、字节视图、HTTP(S) URL、请求头、超时、取消、翻页、切表、缩放和界面配置。框架组件从 `open-doc-preview/vue` 或 `open-doc-preview/react` 按需导入。[移动端示例与真机验收表](examples/integration/mobile/README.md)覆盖 Android、iOS、Flutter 和 uni-app，四端真机均待验证。

### 部署静态网页

运行 `npm run build`，将构建后的整个 `web/` 目录部署到静态 HTTP 服务。目录内包含内置样例、依赖及许可证。可将预览页作为 iframe 嵌入其他网站。基础 iframe 可用 `?demo=sheet` 选择示例，也可用 `?url=%2Ffiles%2Freport.docx&toolbar=false` 打开公开文件。默认只允许同源父窗口控制预览和同源公开 URL 自动打开。跨域部署需分别配置[允许来源](examples/integration/configuration.md)和文件服务的 CORS。私有文件可由业务页下载后传入字节，请勿把令牌放入地址栏。

Flutter 和 uni-app 的 WebView 接入说明在 `examples/integration/`。Android 与 iOS 真机文件选择、后台恢复、横竖屏及内存表现尚未验收。

PDF 与 Markdown 的 Worker、字体、字符映射和模块须与预览页一同部署。运行 `npm run dev:site` 可在[本地官网](http://127.0.0.1:4175/)试用五类文档和下载本地 SDK 压缩包。`npm run build:site` 生成 `target/site/`，支持整目录部署至静态子路径。

### 连续阅读与服务器配置

Word、PDF 和 PowerPoint 默认支持向下滚动阅读后续页面，按视口绘制并回收离屏画布。Excel 保留工作表内滚动，Markdown 使用连续长文视图。当前版本仍会读取完整文件。

在部署目录修改 [config.json](web/config.json)，刷新预览页即可调整文件大小、允许格式、页数、文字量、图片预算、界面和超时。SDK、React、Vue、iframe 及原生通道可传入同名选项，内容上限只能在部署范围内进一步收紧。完整字段、配置优先级和示例见[部署与配置指南](examples/integration/configuration.md)。

```js
const viewer = createViewer('#preview', { continuous: true, pageGap: 16, preloadPx: 160 })
await viewer.open('/files/report.pdf', { limits: { fileLimitsMiB: { pdf: 40 } } })
await viewer.setOptions({ continuous: false }) // 切换到单页模式
```

### 可选的 Rust 排版内核

未安装 Rust 或 WebAssembly 编译目标时，项目使用 JavaScript 排版。若已通过 rustup 安装 Rust，可执行以下命令启用 Rust 内核。

```sh
rustup target add wasm32-unknown-unknown
npm run dev
```

Word 与 PowerPoint 打开时按需加载 `layout.wasm`。每次打开默认最多等待 500 ms，之后使用 JS 排版。迟到的内核可供后续文档使用。Excel、PDF 和 Markdown 跳过该请求。

启动时会自动构建项目。修改 Rust 代码后，重新执行 `npm run build` 并刷新页面。

## 工作原理

1. [文件入口](src/web/formats.ts)在读取前按扩展名检查大小，按需加载解析器。DOCX、XLSX、PPTX 由 fflate 解压指定部件，DOC、XLS、PPT 由[复合文档读取器](src/web/cfb.ts)提取根目录下的二进制流。解析器复查大小和内容结构。
2. [文字度量](src/web/text-metrics.ts)使用浏览器字体，Word 正文和幻灯片文字共用 [Rust/WASM 内核](crates/layout/src/lib.rs)或 [JS 回退](src/web/flow.ts)断行。Word 按纸张和段落分页，幻灯片保留固定画布，工作表使用独立的 [JS 网格](src/web/grid.ts)。
3. [分页阅读区](src/web/page-view.ts)按各页尺寸计算完整滚动范围，仅为可见页和附近页面分配 Canvas 2D 画布，离屏后回收。全文分页结果保留用于跳页和查找。缩略图按侧栏可见范围绘制。多页文件有四张以上图片或单张图片数据达到 8 MiB 时，优先解码首页，随后按可见区域加载并释放离屏位图。切换文档会中止读取、废弃旧任务并释放旧图。

## 当前能力与限制

| 格式 | 可预览内容 | 兼容边界 |
| --- | --- | --- |
| [DOCX](src/web/docx.ts) | 中英文样式、编号、表格、分节、页眉页脚、书签与内部链接、行内和上下环绕 PNG/JPEG、基础折线图 | 字体替代和复杂环绕、分节、表格或图表可能改变版式和页数 |
| [DOC](src/web/doc.ts) | Word 97–2003 的正文与段落样式、列表、分节分页、页眉页脚、页码、目录缓存和文内书签跳转、跨页合并表格、内嵌 PNG/JPEG 与部分 WMF 公式预览 | 只绘制嵌入对象保存的静态预览，复杂浮动对象、公式字形、字体替换与分页仍可能有差异 |
| [XLSX](src/web/xlsx.ts) | 可见工作表、日期和数值、合并、冻结、跨表查找、图片、部分条件格式及折线图 | 公式只显示保存的缓存结果，复杂格式可能简化 |
| [XLS](src/web/xls.ts) | Excel 97–2003（BIFF8）的可见普通工作表、中文、数值、日期、合并、冻结、跨表查找、PNG/JPEG、缓存普通折线图、常量比较条件格式 | 只读已保存值。图表可回退到同表单行或单列的绝对引用。更早的 BIFF、独立图表页、堆积图、复杂条件与格内富文本样式不支持 |
| [PPTX](src/web/pptx.ts) | 原页序、文字框、基本形状、组内坐标与旋转、线性渐变、PNG/JPEG、合并表格及缓存普通折线图 | 表格主题、复杂母版和其他渐变会简化，其他图表、媒体与动画不播放。单元格可查找，图表标签不参与查找 |
| [PPT](src/web/ppt.ts) | PowerPoint 97–2003 的当前保存版本、正文、大纲引用、内嵌 PNG/JPEG、纯图片页、基础图形、组内定位、旋转和叠放 | 按文本框近似排字，省略备注、母版装饰与动画。WMF/EMF 图片和复杂图形可能缺失 |
| [PDF](src/web/pdf.ts) | 分页、缩略图、缩放、中文和旋转文字查找、扫描图像 | 无 OCR，文字定位依赖字体和字符映射。密码保护文件仅提示，禁用批注、表单、附件及外部链接交互 |
| [Markdown](src/web/markdown.ts) | UTF-8、标题目录、强调、引用、列表、任务框、表格、代码、文内跳转 | 原始 HTML 显示为文本，图片仅展示替代文字，外链不访问。按正文宽度重排，无固定页码 |

不执行宏、脚本和公式，不访问文档里的外部地址。Office 不支持加密文件、改后缀的 HTML 或旧式 XML。预览用于阅读，复杂文件请用原编辑器核对。

### 默认容量保护

- PPT、PPTX、PDF 单文件最大 104,857,600 字节，DOCX、DOC 为 52,428,800 字节，XLSX、XLS 为 16,777,216 字节，Markdown 为 2,097,152 字节。等于上限可打开，超过 1 字节即返回 `FILE_TOO_LARGE`。界面沿用 MB 标签，按二进制 MiB 计量。通过大小检查后还会分别检查解压量、内容和绘制规模。
- Word 和 PowerPoint 上限为 15 万个排版字素、300 页。DOCX 正文与样式 XML 解压后分别限 4、2 MiB，PNG/JPEG 合计限 50 MiB。PPTX 单个 XML 限 2 MiB，XML 合计 12 MiB，PNG/JPEG 解压合计 100 MiB，超出时跳过后续图片并提示。PPT 和 PPTX 各限 1,000 张图片。
- PDF 最多 300 页、15 万个 UTF-16 码元，按 96 dpi 换算每边不超过 32,768 CSS 像素，单张图像限 3,200 万像素。Markdown 最多 5 万节点，嵌套深度上限 64，Worker 解析限时 15 秒。
- 每份 Office 文档累计解码图片预算为 3,200 万像素，超出时提示部分图片未显示。工作簿最多预览 50 张可见普通工作表、15 万个单元格，另有限制行列、合并区域和文字量的检查。大文件仍需整份读入内存，内存占用可能超过文件大小。

## 参与开发

SDK、框架组件和预览器的自有代码放在 [src/](src/)。安装依赖后执行 `npm run typecheck` 快速检查类型。`npm run check` 会依次执行格式、ESLint 和严格类型检查。`npm run build` 将源码编译成可直接部署的 ESM，生成 SDK 和组件声明，并准备示例及可选的 WASM。`npm run dev` 启动前会构建一次，修改 TS 后重新构建并刷新页面。

[贡献指南](CONTRIBUTING.md)列出了源码位置、生成文件、如何添加格式及类型测试，以及如何复测安装包和双内核。示例和测试仍可直接使用 JavaScript。

## 代码规范

[EditorConfig](.editorconfig) 统一使用 UTF-8、LF 和空格缩进。TypeScript、JavaScript、HTML、CSS 和 JSON 使用 2 个空格，Rust 和 Cargo.toml 使用 4 个空格。

- [Prettier](.prettierrc.json) 以 100 列为换行目标。TypeScript 和 JavaScript 优先使用单引号，省略可选的行尾分号。样例中的 XML 字符串可以超过 100 列，避免插入空白改变文档内容。
- [ESLint](eslint.config.js) 对 TypeScript 启用 `recommendedTypeChecked`，编译器同时开启 `strict` 和 `noUncheckedIndexedAccess`。变量分开声明，优先用 `const`，分支和循环加花括号。通常用严格相等，允许用 `value == null` 同时判断 `null` 和 `undefined`。
- Rust 遵循 rustfmt 默认风格。修改断行和分页逻辑时，同步核对 [Rust 内核](crates/layout/src/lib.rs) 和 [JS 回退实现](src/web/flow.ts) 的参数顺序、标志位与边界判断。
- 关键注释用中文，写在对应逻辑附近，解释单位、约束和特殊处理的原因。例如，[图片解码器](src/web/picture-decoder.ts)需要区分整份文档累计的解码像素与当前驻留的位图。

| 范围 | 自动整理 | 检查 |
| --- | --- | --- |
| TypeScript、JavaScript、HTML、CSS、JSON | `npm run format` 只排版，`npm run fix` 同时修复可自动处理的 ESLint 问题 | `npm run check` |
| Rust 内核和独立的批量断行基准 | `npm run format:rust` | `npm run check:rust`，含 Rust 单元测试 |

格式工具跳过第三方代码、构建产物和包管理器锁文件。只有 Rust 相关命令需要安装 Rust 和 rustfmt。

## 测试

`npm test` 先构建样例和预览器，再运行 [Node 单元测试](tests/parsers.test.mjs)与[浏览器测试](tests/browser.mjs)。Playwright 默认启动本机 Google Chrome。单组失败后继续执行其余组，最终返回非零退出码。若已编译 WebAssembly，还会对比两种内核的分页结果。可用 `ODP_JS_ONLY=1 npm test` 单独验证 JS 回退路径。测试会自行启动临时服务器。

[CI](.github/workflows/ci.yml) 在 PR 和 [Pages 部署](.github/workflows/pages.yml)前运行静态检查、Rust 测试、双内核对照、Chromium 完整回归、SDK 和官网测试。Firefox 与 WebKit 运行跨浏览器用例。安装测试浏览器与本地复测步骤见[贡献指南](CONTRIBUTING.md#提交前验证)。

`cargo test` 运行 Rust 单元测试，覆盖行宽边界、跨页缩进、混排行高、孤行控制和超高行。

构建后可单独运行新增格式组和大文件性能对照。测试使用自制样例，[DOC](examples/patrol.html)、[XLS](examples/river.fods)和 [PPT](examples/walk.fodp) 均已导出为真实二进制文件，构建和回归无需 LibreOffice。近上限文档在临时目录生成并自动清理。

```sh
node tests/browser.mjs '大图文演示与 PDF'
node tests/browser.mjs 'PDF 专项' 阅读生命周期 阅读容量 'PDF 与 Markdown'
node tests/reading-bench.mjs
node tests/reading-bench.mjs --large
ODP_JS_ONLY=1 node tests/reading-bench.mjs --large
npm run test:site
node tests/browser.mjs 'Word 导航与打印' 'Word 连续滚动' 分节 按需解码 分批排版
node tests/browser.mjs 视图集成 DOC精度 跨表查找 PPTX对象 PPT对象 XLS对象 正文查找
node tests/browser.mjs PPTX PPT DOC XLS 格式切换 容量边界 '大图文 Word'
node tests/word-bench.mjs
ODP_JS_ONLY=1 node tests/word-bench.mjs
```

## SDK 测试

运行 `npm run test:sdk` 可检查本地安装包和跨端浏览器回归。

## 许可证

[Apache-2.0](LICENSE)
