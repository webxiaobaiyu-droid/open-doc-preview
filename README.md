# Open Doc Preview · 开源文档预览

Open Doc Preview 在浏览器中只读预览 **Word（DOCX、DOC）、Excel（XLSX、XLS）、PowerPoint（PPTX、PPT）、PDF、Markdown（MD、MARKDOWN）、TXT、JSON、CSV 和常用图片**。本地文件不会上传，无需安装 Office 或 WPS。默认情况下，PowerPoint 和 PDF 单文件最大 **100 MiB**，Word 为 **50 MiB**，Excel、CSV 和图片为 **16 MiB**，Markdown、TXT 和 JSON 为 **2 MiB**。

[官方网站](https://webxiaobaiyu-droid.github.io/open-doc-preview/) · [在线预览](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/) · [API 0.1.0](docs/api/0.1.0.md) · [产品路线图](ROADMAP.md)

## 本地运行

建议使用 Node.js 22.18 或更新的 22.x 版本。项目使用 pnpm，版本见 [package.json](package.json) 的 `packageManager`，依赖由 [pnpm-lock.yaml](pnpm-lock.yaml) 锁定。准备好 Python 3 后，在仓库根目录执行以下命令。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run dev
```

访问 [http://127.0.0.1:4173](http://127.0.0.1:4173)，点击「打开文件」或直接把文件拖入页面。阅读区随窗口高度调整。打开下一份文件时可按 Esc 取消。读取失败会保留上次成功打开的文档。

Word（DOC、DOCX）可用滚轮、触控板或触屏连续跨页阅读。工具栏页码和选中的缩略图会跟随阅读位置。点击缩略图、输入页码、按左右方向键或使用翻页按钮都能跳页。适宽时横竖页分别缩放。PowerPoint 和 PDF 也可连续滚动或切换到单页模式，Excel 可切换工作表、拖动网格并缩放。

手机上打开文档即可上下滑动阅读。双指张开放大，捏合缩小，放大后可单指拖动查看细节。点右下角「⋯」打开阅读工具，可查找、跳页、切换工作表或打开其他文件。点正文收起工具，阅读位置保持不变。

### 阅读设置与记录

独立预览页顶部，点月亮图标左侧的「阅读设置与记录」。手机上先点右下角「⋯」。五个保存选项默认关闭，可在部署方允许的范围内按需开启。

| 选项 | 开启后的效果 |
| --- | --- |
| 记住阅读位置 | 保存格式、内容摘要、阅读位置和缩放。默认最近 20 份可跨刷新续读，重新选择同一内容、同一格式的文件即可恢复 |
| 保存阅读记录 | 在「最近阅读」中保留文件名等记录。默认跟随阅读位置，可单独关闭以仅保存进度 |
| 记住阅读偏好 | 下次打开时沿用深浅主题和桌面侧栏状态 |
| 保存本地批注 | 在「审阅」中添加、导入或删除批注时更新浏览器副本，包含批注和原文引用。重新打开同一版本后进入「审阅」查看 |
| 缓存本地原件 | 从下次打开起，将成功预览的本地文件存入 IndexedDB。可在「最近阅读」点「打开」，无需再次选择原件。默认最多 20 份，合计 200 MiB，7 天后过期，下次访问缓存时清理 |

阅读记录、进度和原件可独立保存。只记位置时不会保存原件，只缓存原件时不会跨刷新恢复进度。关闭开关会停止保存，已有数据可在面板中分项清除。清除缓存不影响磁盘上的源文件。

启用原件缓存后，同一预览实例可复用最近两份无图 Office 文档或 CSV 的解析结果。每次仍读取原件，核对内容摘要、格式和限制。切换账号、清除原件、页面刷新或浏览器回收内存后重新解析。远程 URL 响应不参与复用。详见[重开性能实测](docs/architecture/reopen-benchmark.md)。

文件版本匹配依赖 HTTPS 或本机回环地址下的 Web Crypto。浏览器存储被禁用、空间不足或无法核对版本时，预览仍可使用。独立页按站点和部署目录区分数据，共用设备请谨慎开启，重要批注请另外导出。独立页的内置示例与远程地址不写入本地文档记录。嵌入预览由宿主指定[独立的用户空间](docs/deployment/configuration.md#存储策略与空间隔离)，可在隐藏工具栏时通过 [SDK 管理记录和原件](docs/api/0.1.0.md#本地数据管理)。

### 诊断日志

在「阅读设置与记录」中选择「常规」或「详细」，重新打开问题文档，再点「导出日志」。日志默认关闭，仅在本页内存中保留最近 200 条。导出的 JSON 记录格式、加载阶段、耗时和错误码等固定字段，不含文件名、地址、请求头、原文、搜索词和批注。关闭日志或刷新页面会清空记录。开发者可通过 [SDK 订阅日志](docs/deployment/configuration.md#诊断日志和本地数据)。

默认不向服务端上报。部署方可另行启用[自托管诊断](docs/deployment/configuration.md#自托管诊断)。启用后，打开失败时点「复制排障编号」，运维人员可用这个编号查找对应的错误码、阶段和耗时。每次打开都会更换编号。只需提供编号，无需发送原件。

### 管理控制台

自托管站点可选配[管理控制台](docs/deployment/admin.md)。运维人员登录后，可按排障编号查询日志，按日期、格式、级别、阶段和错误码筛选，查看单条详情或导出本页 JSON。运行概览和异常分析汇总近 7 天或 30 天收到的错误与警告记录。控制台无法读取用户的本地日志、原件、阅读记录或批注。

管理端默认关闭。按[部署指南](docs/deployment/admin.md#使用-compose)选择独立的管理服务，设置管理员口令并在预览端启用上报。管理页面默认只在[本机 8091 端口](http://127.0.0.1:8091/)提供，SQLite 日志默认滚动保留 30 天。默认静态部署、SDK 和 npm 安装包均无需运行管理服务。

本机试用可运行 `pnpm run dev:admin`，按提示设置临时口令。在[本机预览页触发一次读取失败](http://127.0.0.1:4176/?url=%2Fodp-admin-missing.pdf)，再到[管理控制台](http://127.0.0.1:8091/)查询排障编号。此模式使用内存数据库，停止后清空日志。详见[本机联调](docs/deployment/admin.md#本机联调)。

### 文档审阅

在独立预览页点工具栏上的「审阅」。手机上点右下角「⋯」，再点放大镜旁的批注图标。

- **添加批注**时，在 Word、Markdown 或 TXT 中选中文字，再打开「审阅」并填写批注。面板已打开时可点「更新位置」。点击批注可回到原文，按 Esc 清除高亮。Excel 和 CSV 记录选区起点，PDF、演示文稿和图片记录页内位置。
- 使用**版本对比**时，点「选择对比文件」，用另一份 Word、PDF、演示文稿、Markdown 或 TXT 对照正文。双栏同步滚动，左侧红色标出原文，右侧绿色标出改动。点「上一处」「下一处」跳转。Excel 和 CSV 只与表格文件比较，按工作表名和单元格地址核对可见显示值。每组最多显示 150 行。
- 展开**动态水印**，输入文字和可选用户名，设置时间、角度和不透明度，点「应用水印」。水印随当前预览实例生效，覆盖对比视图及 Word 打印，不写回原文件。接入时可用 [SDK 设置水印](docs/deployment/configuration.md#审阅与动态水印)。

**默认仅在当前页面内存中保留批注，请在刷新或关闭前导出**。独立页可在「阅读设置与记录」中开启「保存本地批注」。每份文件最多 100 条，每个实例最多 500 条。每条批注最多 1,000 个 UTF-16 码元，引用保留前 512 个码元。导出的 JSON 含原文片段和版本信息，请妥善保管。重新打开同版本文件后可导入，重复条目只保留一份。导入文件最大 2 MiB。

在 HTTPS 或本机回环地址下，独立页可用内容摘要识别同一文件，改名后仍可导入。文件打开时计算的摘要可供续读和审阅复用。缺少 Web Crypto 或无法核对文件时，批注仅适用于本次打开。SDK 接入请提供随版本变化的 `documentId`。多人实时同步需由业务系统另行实现。

对比只处理可提取的正文和表格显示值，忽略图形、样式、页眉页脚和扫描图像。分页文档按排版行对齐，换行和大段移动可能产生多处差异。纯图片或无可提取文字的文件会提示无法对比。

### Docker 部署

安装 Docker 和 Compose 后，在仓库根目录执行以下命令。

```sh
docker compose up --build -d
```

访问 [本地预览页](http://127.0.0.1:8080/)。默认只绑定本机，使用只读的 [web/config.json](apps/preview/config.json)。可设置 `ODP_PORT`、`ODP_BIND` 和 `ODP_CONFIG` 来更改端口、监听地址和配置文件路径。例如 `ODP_PORT=9000 ODP_CONFIG=./examples/preview.config.json docker compose up --build -d`。配置文件公开可读。默认容器只提供静态预览资源，文件授权和 HTTPS 由部署方负责。停止时执行 `docker compose down`。如需服务端接收诊断，请同时配置[可选的 Compose 服务与诊断开关](docs/deployment/configuration.md#使用-compose)。

### 附件预览

在「更多」里打开[巡查手记](http://127.0.0.1:4173/?demo=txt)、[观测点数据](http://127.0.0.1:4173/?demo=json)、[客流记录](http://127.0.0.1:4173/?demo=csv)或[路线图](http://127.0.0.1:4173/?demo=image)。也可以一次拖入多份文件，分标签切换。

- **TXT** 保留缩进、空行和制表符，长行随窗口折行。可选取文字、查找、缩放和续读。HTML 标签、链接和 Markdown 标记按原文显示。
- **JSON** 可在「格式化」和「原文」之间切换。查找、续读和引用批注会跟随所选视图。原文保留重复键、长数字、指数和转义，版本对比默认忽略结构之间的空白差异。
- **CSV** 在名为 `CSV` 的单张工作表中打开。查找「轮渡站」可定位到 B4。双引号内允许逗号和换行，两个连续的双引号表示一个引号。编号、日期和形似公式的值都按文本显示。选中被裁切的格子可看完整值，复制规则与 [Excel 区域复制](#excel-区域复制)相同。
- **图片** 支持 PNG、JPG/JPEG、GIF、静态 WebP 和常见 BMP。按单页显示，可适宽、缩放和查看缩略图。点旋转按钮可顺时针转动 90°，缩略图同步更新，重新打开时恢复原图方向。动画 GIF 显示首帧，动画 PNG 显示静态图，图片不提供文字查找。

TXT 和 CSV 优先使用 UTF-8，也支持带 BOM 的 UTF-16LE/BE。无 BOM 且 UTF-8 解码失败时尝试 GB18030 并提示。编码无法唯一判断时建议将原件另存为 UTF-8。CRLF 和 CR 统一按 LF 处理。文件为空、编码标记与内容不符或含非法控制字符时，保留上一份文档。

### 暗色阅读

点「打开文件」旁的月亮图标切换到暗色，点太阳图标恢复浅色。切换时保留阅读位置和缩放，同一预览页中换文件也会沿用当前主题。默认刷新后恢复浅色，开启「记住阅读偏好」后沿用上次的选择。

TXT、纯文字页和不含绘图的工作表使用深色底，Markdown 的正文、表格和代码块也会换色。PDF、含图片或图形的页面以及带绘图的工作表会整体降低亮度，避免照片反色。暗色效果只用于屏幕，Word 打印仍使用原色。

### Word 标题大纲

打开默认的《城市漫步手记》，在左侧从「缩略图」切到「大纲」，选择「旧书店的地图」即可跳到第二页的对应段落。按上下方向键移动焦点，按 Enter 跳转，点「返回原位置」回到刚才读的地方。手机上点右下角「⋯」，再点页码左侧的侧栏按钮，选中标题后侧栏会自动收起。

大纲按正文的 1 至 9 级标题和实际排版页码生成，每组最多 60 条。支持段落大纲级别和标题样式继承，同名标题可分别定位。仅加粗或放大字号的文字、表格内部段落和页眉页脚不会加入大纲。没有标题时只显示缩略图。

Word 正文可跨行、跨页拖选和复制。点击带下划线的目录项或内部链接，也可以用 Tab 选中后按 Enter，跳到文内书签。用「返回原位置」回到跳转前的阅读位置。桌面端点击打印按钮或在预览区按 Ctrl / ⌘ + P，等待图片就绪后按原页序和方向打印。打印页使用独立位图，长文档会降低分辨率。浏览器菜单直接打印只能使用已经解码的图片。

### Excel 区域复制

打开 XLS 或 XLSX，选中一个单元格即可复制。要复制矩形区域，先选起点，再按住 Shift 点击终点，或用 Shift + 方向键调整范围。触屏上先点起点，点「扩选」，再点终点。网格左下角显示选区地址，按 Esc 可收回到终点单元格。

点「复制」，或在网格中按 Ctrl / ⌘ + C。粘贴到电子表格时，列以制表符分隔，行以换行分隔。浏览器无法写入剪贴板时，可从弹窗中手动复制。

- 日期、百分比和数值按显示格式复制。列宽不足而显示 `###` 时，选中该格即可查看并复制完整显示值。公式只复制上次保存的结果，形似公式的文本会加前导单引号，带正负号的普通数字除外。
- 复制时跳过隐藏行列。合并格的值只写一次，其余位置留空。单次可复制的选区最多 10,000 格（含隐藏行列），复制文本最多 100 万个 UTF-16 码元，含分隔符和转义字符。

### 查找与定位

[PDF 示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=pdf)支持连续滚动、单页阅读、缩略图、查找与跨页复制。带内部书签的 PDF 可在侧栏切换到「书签」，按章节跳到目标页，保留当前缩放。纯扫描页没有可选文字，复杂版面按文件中的文字顺序复制。[Markdown 示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=md)可通过标题目录和文内链接跳转，支持同段跨样式查找。

按 Ctrl / ⌘ + F 查找，点击查找栏的列表图标可查看命中处的上下文，点击任一结果定位。列表每组显示 30 条。Enter 跳到下一处，Shift + Enter 回到上一处，Esc 关闭。Word 和演示可跨行、跨页匹配正文。Excel 按可见工作表的行列顺序查找显示值，自动切表、定位并高亮当前单元格。合并区域和同一格内的多次命中均只计一次，隐藏行列、隐藏表和公式源码不参与查找。

### 多文件标签与续读

在独立预览页一次选择或拖入多份本地文件，即可分标签阅读。先打开第一份，其他文件在选中时读取。标签栏出现后可以继续添加文件，最多 8 个，文件合计不超过 200 MiB。点标签切换，或按左右方向键移动焦点后按 Enter 打开。点 × 或按 Delete 关闭标签。切换失败会保留当前正文。iframe、SDK 和原生通道沿用单文档打开流程。

切回标签时重新读取文件，恢复页码和页内位置、工作表和选区或 Markdown、TXT 阅读进度，以及缩放。后台标签保留浏览器提供的文件引用。启用原件缓存后，解析结果通过弱引用复用，浏览器仍可回收它们。单独打开的文件也可以重新选择后续读。页面内存中保留最近 20 份阅读位置。重新选择本地文件时核对内容摘要，无法核对时仅允许同一个文件对象恢复临时位置。刷新会清除标签和临时记录。跨刷新续读请开启[记住阅读位置](#阅读设置与记录)。

### 内置示例

首次打开时，页面会加载由 [示例源码](fixtures/word/sample.mjs) 生成的三页中文文档。它与本地选择的 DOCX 使用相同的解析、排版和绘制流程。使用左右方向键可以翻页，点击缩放百分比恢复至 100%。

选择[图文示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=illustrated)可查看两页的《滨河步道客流观察》。三个插图均为内嵌 PNG，表格自然跨页并重复表头。另有 [Word 表格](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=table)和 [Excel 工作表](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=sheet)可供切换。

点击「演示」打开[滨河步道观察报告](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=pptx)。展开「更多」可查看[表格、折线图、旋转和渐变示例](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=objects)，还可查看[含图片、折线图和条件格式的 XLS](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=curve)，或切换到 [Word 巡查记录](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=doc)、[Excel 客流表](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=xls)或 [PowerPoint 慢行指南](https://webxiaobaiyu-droid.github.io/open-doc-preview/preview/?demo=ppt)。

### JavaScript、TypeScript 和框架接入

在仓库执行 `pnpm run dev:sdk`，打开[可运行的接入示例](http://127.0.0.1:4174/)。在 JavaScript、React 或 Vue 下调整缩放、工具栏和允许格式，展开“查看当前实例配置”即可取得选项。也可试用宿主下载、本地文件和 iframe。首次运行需联网安装示例依赖或有对应的 pnpm store。

接入自己的项目时，在仓库执行 `pnpm run pack:check`，把 `dist/npm/open-doc-preview-0.1.0.tgz` 复制到业务项目根目录，再执行以下命令。也可继续用 `pnpm pack` 生成本地包。目前没有发布到 npm。

```sh
pnpm add ./open-doc-preview-0.1.0.tgz
pnpm exec odp-deploy dist/preview
```

假定静态服务以 `dist/` 为根目录。要随业务构建自动部署，在 `package.json` 的 `scripts` 里加入 `"postbuild": "odp-deploy dist/preview"`。重复部署保留现有 `config.json`。若构建会清空输出目录，请用 [`--config` 指定源码中的配置文件](docs/deployment/configuration.md#自动部署静态资源)。按原方式完整复制包内 `web/` 也可以。

为宿主容器设置高度，例如 `<div id="preview" style="height:80vh"></div>`。以下写法适用于站点首页及带末尾斜杠的子目录首页。使用前端路由时请[指定部署前缀](docs/deployment/configuration.md#自动部署静态资源)。

```js
import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

const viewer = createViewer('#preview', { baseUrl: './preview/index.html' })
await viewer.open('./preview/sample.docx')
await viewer.nextPage()
// 页面卸载时调用 viewer.destroy()
```

TypeScript 项目沿用相同的导入方式。安装包自带类型声明，`viewer.on` 会根据事件名推断回调参数。Excel 和 CSV 返回 `result.sheets`，Word、PowerPoint、PDF 和图片返回 `result.pages`，Markdown、TXT 和 JSON 均无页数或表名。旧接入若在兜底分支直接读取页码，请先判断 `result.pages !== undefined`。接口、错误码与升级步骤见 [API 0.1.0](docs/api/0.1.0.md)，私有文件见[鉴权示例](docs/deployment/configuration.md#私有文件)。

每个实例使用独立 iframe。支持 File、Blob、ArrayBuffer、字节视图、HTTP(S) URL、请求头、超时、取消、翻页、切表、缩放和界面配置。框架组件从 `open-doc-preview/vue` 或 `open-doc-preview/react` 按需导入。[移动端示例与真机验收表](examples/mobile/README.md)覆盖 Android、iOS、Flutter 和 uni-app，四端真机均待验证。

### 从引用跳到原文

文档打开后，用 `viewer.search(词语, 序号)` 跳到指定命中并高亮。序号从 1 开始，缺省为第一处。有重复命中时，可根据返回的 `total` 判断是否需要让用户确认。没有命中时，默认调用返回 `{ current: 0, total: 0 }`。序号越界时返回 `MATCH_OUT_OF_RANGE`，空字符串清除搜索。

```js
const options = { documentId: 'report-2026-v3' }
await viewer.open('./preview/illustrated.docx', options)
const match = await viewer.search('126 人次')
const saved = await viewer.getPosition()

await viewer.open('./preview/sheet.xls')
await viewer.goToCell('客流记录', 'E11')

await viewer.open('./preview/illustrated.docx', options)
await viewer.restorePosition(saved)
```

阅读位置可序列化为 JSON。跨次打开需提供相同的 `documentId`，且应在文件修订后更新标识。启用本地续读后，未传版本的 `File` 可通过内容摘要匹配。没有稳定标识或摘要时，位置仅适用于本次打开。文档版本不一致时返回 `POSITION_MISMATCH`。预览器不会把搜索词或版本标识写进 URL。可以在本地官网「核对原文」体验 Word、PowerPoint 与 Excel 的定位效果。接口边界见[接入指南](docs/deployment/configuration.md#查找定位与恢复阅读)。

### 部署静态网页

运行 `pnpm run build`，将构建后的整个 `dist/web/` 目录部署到静态 HTTP 服务。目录内包含内置样例、依赖及许可证。可将预览页作为 iframe 嵌入其他网站。基础 iframe 可用 `?demo=sheet` 选择示例，也可用 `?url=%2Ffiles%2Freport.docx&toolbar=false` 打开公开文件。默认只允许同源父窗口控制预览和同源公开 URL 自动打开。跨域部署需分别配置[允许来源](docs/deployment/configuration.md)和文件服务的 CORS。私有文件可由业务页下载后传入字节，请勿把令牌放入地址栏。

生产页按格式加载压缩后的 JavaScript。更新时先上传新分包，再切换 HTML。只给文件名带内容哈希的脚本设置长期缓存，HTML 和配置需要重新验证。在已有目录反复部署可使用 `odp-deploy dist/preview --manage-chunks`，详见[升级和缓存](docs/deployment/configuration.md#升级和缓存)与[启动实测](docs/architecture/startup-benchmark.md)。

Flutter 和 uni-app 的 WebView 接入说明在 `examples/`。Android 与 iOS 真机文件选择、后台恢复、横竖屏及内存表现尚未验收。

Markdown 的 Worker 以及 PDF 的 WASM 解码资源、字体和模块须与预览页一同部署。运行 `pnpm run dev:site` 可在[本地官网](http://127.0.0.1:4175/)试用文档和附件和下载本地 SDK 压缩包。`pnpm run build:site` 生成 `dist/website/`，支持整目录部署至静态子路径。

### 连续阅读与服务器配置

Word、PDF 和 PowerPoint 默认支持向下滚动阅读后续页面，按视口绘制并回收离屏画布。Excel 和 CSV 在表内滚动，Markdown、TXT 和 JSON 使用连续长文视图。当前版本仍会读取完整文件。

在部署目录修改 [config.json](apps/preview/config.json)，刷新预览页即可调整文件大小、允许格式、页数、文字量、图片预算、界面和超时。SDK、React、Vue、iframe 及原生通道可传入同名选项，内容上限只能在部署范围内进一步收紧。重复部署会保留旧配置，若 `limits.allowedFormats` 已明确列出旧格式，请按需要加入 `txt`、`csv`、`png`、`jpg`、`gif`、`webp`、`bmp`。完整字段、配置优先级和示例见[部署与配置指南](docs/deployment/configuration.md)。

```js
const viewer = createViewer('#preview', { continuous: true, pageGap: 16, preloadPx: 160 })
await viewer.open('/files/report.pdf', { limits: { fileLimitsMiB: { pdf: 40 } } })
await viewer.setOptions({ continuous: false }) // 切换到单页模式
```

### 排版和 PDF 资源

Word、PowerPoint 和 PDF 的解析与渲染代码随预览器一起构建，浏览器直接运行编译后的 JavaScript，不依赖外部 PDF 引擎。旧配置中的 `engineWaitMs` 仍可保留，打开文档时会忽略这个选项。

PDF 的 JPEG 2000 图像按需加载 OpenJPEG WebAssembly 模块。请完整部署 `web/pdf-assets/`，确保服务器以 `application/wasm` 返回 `.wasm` 文件。

## 工作原理

1. [文件入口](packages/viewer/src/documents/formats.ts)在读取前按扩展名检查大小，按需加载解析器。DOCX、XLSX、PPTX 由 fflate 解压指定部件，DOC、XLS、PPT 由[复合文档读取器](packages/core/src/shared/cfb.ts)提取根目录下的二进制流。解析器复查大小和内容结构。
2. [文字度量](packages/viewer/src/layout/text/text-metrics.ts)使用浏览器字体，Word 正文和幻灯片文字共用 [TypeScript 排版模块](packages/core/src/layout/flow.ts)断行。Word 按纸张和段落分页，幻灯片保留固定画布，工作表使用独立的 [JS 网格](packages/viewer/src/renderers/excel/grid.ts)。
3. [分页阅读区](packages/viewer/src/layout/page-view.ts)按各页尺寸计算完整滚动范围，仅为可见页和附近页面分配 Canvas 2D 画布，离屏后回收。全文分页结果保留用于跳页和查找。缩略图按侧栏可见范围绘制。多页文件有四张以上图片或单张图片数据达到 8 MiB 时，优先解码首页，随后按可见区域加载并释放离屏位图。切换文档会中止读取、废弃旧任务并释放旧图。

## 当前能力与限制

| 格式 | 可预览内容 | 兼容边界 |
| --- | --- | --- |
| [DOCX](packages/core/src/formats/docx/docx.ts) | 中英文样式、编号、表格、分节、页眉页脚、书签与内部链接、行内和上下环绕 PNG/JPEG、基础折线图 | 字体替代和复杂环绕、分节、表格或图表可能改变版式和页数 |
| [DOC](packages/core/src/formats/doc/doc.ts) | Word 97–2003 的正文与段落样式、列表、分节分页、页眉页脚、页码、目录缓存和文内书签跳转、跨页合并表格、内嵌 PNG/JPEG 与部分 WMF 公式预览 | 只绘制嵌入对象保存的静态预览，复杂浮动对象、公式字形、字体替换与分页仍可能有差异 |
| [XLSX](packages/core/src/formats/xlsx/xlsx.ts) | 可见工作表、日期和数值、合并、冻结、跨表查找、图片、部分条件格式及折线图 | 公式只显示保存的缓存结果，复杂格式可能简化 |
| [XLS](packages/core/src/formats/xls/xls.ts) | Excel 97–2003（BIFF8）的可见普通工作表、中文、数值、日期、合并、冻结、跨表查找、PNG/JPEG、缓存普通折线图、常量比较条件格式 | 只读已保存值。图表可回退到同表单行或单列的绝对引用。更早的 BIFF、独立图表页、堆积图、复杂条件与格内富文本样式不支持 |
| [PPTX](packages/viewer/src/renderers/powerpoint/pptx.ts) | 原页序、文字框、基本形状、组内坐标与旋转、线性渐变、PNG/JPEG、合并表格及缓存普通折线图 | 表格主题、复杂母版和其他渐变会简化，其他图表、媒体与动画不播放。单元格可查找，图表标签不参与查找 |
| [PPT](packages/viewer/src/renderers/powerpoint/ppt.ts) | PowerPoint 97–2003 的当前保存版本、正文、大纲引用、内嵌 PNG/JPEG、纯图片页、基础图形、组内定位、旋转和叠放 | 按文本框近似排字，省略备注、母版装饰与动画。WMF/EMF 图片和复杂图形可能缺失 |
| [PDF](packages/viewer/src/renderers/pdf/pdf.ts) | 分页、缩略图、缩放、书签跳页、中文和旋转文字查找与复制、扫描图像 | 无 OCR，文字定位依赖字体和字符映射。密码保护文件仅提示，禁用批注、表单、附件及外部链接交互 |
| [Markdown](packages/viewer/src/renderers/markdown/markdown.ts) | UTF-8、标题目录、强调、引用、列表、任务框、表格、代码、文内跳转 | 原始 HTML 显示为文本，图片仅展示替代文字，外链不访问。按正文宽度重排，无固定页码 |
| [TXT](packages/viewer/src/renderers/text/plain-text.ts) | 原文、自动折行、选取、查找和续读 | 无标题目录，无固定页码 |
| [JSON](packages/core/src/formats/json/json.ts) | UTF-8 原文与格式化、查找、复制及续读 | 最多 64 层，格式化超过 100 万个 UTF-16 码元时只显示原文 |
| [CSV](packages/core/src/formats/csv/csv.ts) | 逗号分隔、引号转义、跨行字段、不等长记录、虚拟滚动、查找与复制 | 不推断类型或分隔符，不计算公式。分号和制表符视为字段内容 |
| [图片](packages/viewer/src/renderers/image/image.ts) | PNG、JPEG、GIF、静态 WebP、BMP | 依赖浏览器解码。BMP 支持常见 Windows RGB 和位域格式。不支持 SVG、动画播放或 OCR |

不执行宏、脚本和公式，不访问文档里的外部地址。Office 不支持加密文件、改后缀的 HTML 或旧式 XML。预览用于阅读，复杂文件请用原编辑器核对。

### 默认容量保护

以下为省略相应部署字段时的内置上限。当前仓库的 [config.json](apps/preview/config.json) 将 `limits.maxCharacters` 设为 25 万，覆盖 Word、PowerPoint、PDF、TXT 和 JSON 的 15 万内置限制。

- PPT、PPTX、PDF 单文件最大 104,857,600 字节，DOCX、DOC 为 52,428,800 字节，XLSX、XLS、CSV 和独立图片为 16,777,216 字节，Markdown、TXT 和 JSON 为 2,097,152 字节。等于上限可读入，超过 1 字节即返回 `FILE_TOO_LARGE`。界面沿用 MB 标签，按二进制 MiB 计量。通过大小检查后还会分别检查解压量、内容和绘制规模。
- Word 和 PowerPoint 上限为 15 万个排版字素、300 页。DOCX 正文与样式 XML 解压后分别限 4、2 MiB，PNG/JPEG 合计限 50 MiB。PPTX 单个 XML 限 2 MiB，XML 合计 12 MiB，PNG/JPEG 解压合计 100 MiB，超出时跳过后续图片并提示。PPT 和 PPTX 各限 1,000 张图片。
- PDF 最多 300 页、15 万个 UTF-16 码元，按 96 dpi 换算每边不超过 32,768 CSS 像素，单张图像限 3,200 万像素。Markdown 最多 5 万节点，嵌套深度上限 64，Worker 解析限时 15 秒。
- TXT 和 JSON 原文最多 15 万个 UTF-16 码元。CSV 最多 15 万个字段（含空字段），单条记录最多 16,384 列，单格最多 32,767 个 UTF-16 码元，字段内容合计最多 800 万个码元。独立图片最多 3,200 万像素，单边不超过 16,384 像素。
- 每份 Office 文档累计解码图片预算为 3,200 万像素，超出时提示部分图片未显示。工作簿最多预览 50 张可见普通工作表、15 万个单元格，另有限制行列、合并区域和文字量的检查。大文件仍需整份读入内存，内存占用可能超过文件大小。

## 参与开发

仓库使用 pnpm 工作区。[core](packages/core/src/index.ts) 负责文档模型和可复用解析，[viewer](packages/viewer/src/app.ts) 负责浏览器预览与审阅，[sdk](packages/sdk/src/index.ts) 负责宿主通信，[react](packages/react/src/index.ts) 和 [vue](packages/vue/src/index.ts) 提供框架组件。五个包均供仓库内部使用。接入方继续安装一个 `open-doc-preview` 包，沿用根入口、`/react`、`/vue`、`/style.css` 和 `/web/*` 子路径及 `odp-deploy` 命令。

在根目录运行 `pnpm run check` 检查格式、ESLint 和类型，`pnpm run test:workspaces` 只编译工作区与官网脚本并检查包边界。`pnpm run build` 还会生成可部署的 `dist/web/`、SDK、组件声明、内置示例和 PDF 解码资源。`pnpm run dev` 启动前会构建一次，修改 TypeScript 后重新构建并刷新页面。

[贡献指南](CONTRIBUTING.md#工作区与构建)列出了源码与产物的对应关系、[Node.js 调用示例](CONTRIBUTING.md#在-nodejs-中使用-core)和浏览器依赖，以及如何复测安装包和文档排版。

## 代码规范

[EditorConfig](.editorconfig) 统一使用 UTF-8、LF 和空格缩进。TypeScript、JavaScript、HTML、CSS 和 JSON 使用 2 个空格。

- [Prettier](.prettierrc.json) 以 100 列为换行目标。TypeScript 和 JavaScript 优先使用单引号，省略可选的行尾分号。样例中的 XML 字符串可以超过 100 列，避免插入空白改变文档内容。
- [ESLint](eslint.config.js) 对 TypeScript 启用 `recommendedTypeChecked`，编译器同时开启 `strict` 和 `noUncheckedIndexedAccess`。变量分开声明，优先用 `const`，分支和循环加花括号。通常用严格相等，允许用 `value == null` 同时判断 `null` 和 `undefined`。
- 关键注释用中文，写在对应逻辑附近，解释单位、约束和特殊处理的原因。例如，[图片解码器](packages/viewer/src/renderers/image/picture-decoder.ts)需要区分整份文档累计的解码像素与当前驻留的位图。

| 范围 | 自动整理 | 检查 |
| --- | --- | --- |
| TypeScript、JavaScript、HTML、CSS、JSON | `pnpm run format` 只排版，`pnpm run fix` 同时修复可自动处理的 ESLint 问题 | `pnpm run check` |

格式工具跳过第三方代码、构建产物和包管理器锁文件。

## 测试

`pnpm test` 先构建样例和预览器，再运行 [Node 单元测试](tests/unit/parsers.test.mjs)与[浏览器测试](tests/browser/browser.mjs)。Playwright 默认启动本机 Google Chrome。单组失败后继续执行其余组，最终返回非零退出码。测试会自行启动临时服务器。

[CI](.github/workflows/ci.yml) 在 PR 和 [Pages 部署](.github/workflows/pages.yml)前运行静态检查、工作区边界检查、排版单元测试、Chromium 完整回归、SDK 和官网测试。Firefox 与 WebKit 运行跨浏览器用例。安装测试浏览器与本地复测步骤见[贡献指南](CONTRIBUTING.md#提交前验证)。

[排版单元测试](tests/unit/flow.test.mjs)覆盖行宽边界、跨页缩进、混排行高、孤行控制、超高行和文档间的状态隔离。[PDF 专项](tests/browser/pdf/pdf.mjs)用 JPEG 2000 样例检查 WASM 解码资源的加载和绘制结果。

构建后可单独运行新增格式组和大文件性能对照。测试使用自制样例，[DOC](fixtures/word/patrol.html)、[XLS](fixtures/excel/river.fods)和 [PPT](fixtures/powerpoint/walk.fodp) 均已导出为真实二进制文件，构建和回归无需 LibreOffice。近上限文档在临时目录生成并自动清理。

```sh
node tests/browser/browser.mjs 诊断日志 阅读记录 文件缓存 本地设置 缓存接口
pnpm run test:diagnostics
pnpm run test:admin
node tests/browser/browser.mjs 附件容量 纯文本附件 'JSON 附件' 'CSV 大表' 独立图片 图片旋转
node tests/browser/browser.mjs 'PDF 书签' 'PDF 文字选择' 解析复用
node tests/browser/browser.mjs '大图文演示与 PDF'
node tests/browser/browser.mjs 'PDF 专项' 阅读生命周期 阅读容量 'PDF 与 Markdown'
node tests/benchmark/reading-bench.mjs
node tests/benchmark/reading-bench.mjs --large
pnpm run test:site
node tests/browser/browser.mjs 'Word 标题大纲' 多文件标签 暗色阅读与区域复制 工作表 XLS
node tests/browser/browser.mjs 'Word 导航与打印' 'Word 连续滚动' 分节 按需解码 分批排版
node tests/browser/browser.mjs 视图集成 DOC精度 跨表查找 PPTX对象 PPT对象 XLS对象 正文查找
node tests/browser/browser.mjs PPTX PPT DOC XLS 格式切换 容量边界 '大图文 Word'
node tests/benchmark/word-bench.mjs
```

## SDK 测试

运行 `pnpm run test:sdk` 检查本地安装包和跨端接入。`pnpm run test:consumers` 在三个独立工程检查根路径、子路径、私有文件与自动部署。与上一份安装包对照的方法见[接入与打包验收](CONTRIBUTING.md#接入与打包验收)。

## 许可证

[Apache-2.0](LICENSE)
