# 预览器部署与配置

## 运行配置示例

在仓库根目录执行 `npm run dev:sdk`，访问 [JavaScript](http://127.0.0.1:4174/?mode=basic)、[React](http://127.0.0.1:4174/?mode=react)、[Vue](http://127.0.0.1:4174/?mode=vue) 或 [iframe](http://127.0.0.1:4174/iframe.html)。示例使用本地安装包，构建时将[部署配置](../../examples/preview.config.json)写入 `dist/preview/config.json`。这份配置隐藏内置示例按钮，限制最多 100 页、DOCX 25 MiB、PDF 40 MiB。

前三个入口可直接调整阅读设置。打开第二页，试着切到 125% 并隐藏工具栏，页码会保留。勾选“下次起仅允许 DOCX”后点“切换示例”，下一份 DOC 会返回 `UNSUPPORTED_FORMAT`，原文仍可阅读。重置配置，再点“宿主下载示例”可打开另一份 DOCX。展开“查看当前实例配置”可以复制选项，文件和请求参数不在其中。

## 自动部署静态资源

本地安装包自带 `odp-deploy`。安装时不会写入业务目录。以下命令在已安装该包的业务项目根目录运行，二选一即可。

```sh
# 使用已有配置或包内默认值
npm exec --offline -- odp-deploy dist/preview
# 从指定文件完整写入配置，适合每次构建都会清空 dist 的项目
npm exec --offline -- odp-deploy dist/preview --config preview.config.json
```

业务项目可以在现有 `package.json` 的 `scripts` 里加上 `"postbuild": "odp-deploy dist/preview --config preview.config.json"`。把 `preview.config.json` 放在项目根目录。若使用自动复制 `public/` 的构建工具，也可用 `"prebuild": "odp-deploy public/preview"`。已有同名脚本时用 `&&` 衔接。示例项目把部署命令直接放在 [build 脚本](../../examples/package.json)里。

- 目标是**磁盘上的预览专用目录**，可不存在、为空、仅含 `config.json` 或包含已部署的预览器。预览目录和其中的文件不能是符号链接。升级会更新预览页、脚本、字体、Worker、许可证和样例，保留其他文件。升级会清理旧版排版文件 `layout.wasm` 和 `engine.js`，保留 `pdf-assets/wasm/` 下的 PDF.js 解码资源。直接改过 `hosts.js` 的站点请先把自定义来源迁到 `config.json`。
- 目标已有的 `config.json` 默认原样保留。显式 `--config` 使用给定文件替换整份配置。命令在复制前按预览页规则验证 JSON 和字段。配置错误会返回非零退出码，原有资源保持不变。建议在本地构建目录完成部署后再整体发布，避免新旧资源混用。
- `baseUrl` 指向**浏览器可访问的 HTML**。同一份 `dist/` 可部署在 `/` 或 `/portal/docs/`。首页中用 `./preview/index.html` 和 `./preview/sample.docx`。有嵌套路由时显式使用 `/portal/docs/preview/index.html` 和 `/portal/docs/preview/sample.docx`，或按项目的站点基址构造绝对 URL。原生 iframe 指令中的相对文件地址则以预览页为基准。
- 静态服务器应直接返回预览目录的文件，避免回退到宿主 HTML。脚本使用 `text/javascript`，PDF.js 的 WASM 资源使用 `application/wasm`，配置使用 `application/json`。检查 `index.html`、`config.json`、`app.js`、PDF 与 Markdown Worker 能否从同一部署前缀访问。

## 私有文件

仅把文件交给受信任的预览页。若业务页负责鉴权，可先下载再传入 Blob。示例中的“宿主下载示例”用公开样本演示相同的数据流，不需要后端。真实项目中使用自己的文件服务，并在服务端校验文件权限和响应大小。

```js
async function openPrivate(viewer, token) {
  const response = await fetch('/api/files/42', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
  })
  if (!response.ok) throw Error('文件下载失败 ' + response.status)
  return viewer.open(await response.blob(), { fileName: '报告.docx', documentId: 'report-v3' })
}
```

也可让受信任的预览页直接请求文件。此时鉴权头会传给预览页，跨域时文件服务须允许预览页的来源与所需请求头。401/403 会返回 `AUTH_FAILED`。采用 Cookie 时按部署方式选择 `credentials`，默认 `omit`。

```js
await viewer.open('/api/files/42', {
  fileName: '报告.docx',
  headers: { Authorization: 'Bearer ' + token },
  timeout: 10000,
})
```

React 和 Vue 使用 `src` 传入文件或地址，通过 `openOptions` 传递上述参数。仅更新凭据不会触发重新打开，重试同一地址可通过组件引用调用 `viewer.open`。不要把令牌放进地址、示例源码或配置文件。接口和升级注意事项见 [API 0.1.0](../api/0.1.0.md)。

## 在服务器调整文件大小

将构建后的整个 `web/` 放在静态 HTTP(S) 目录，例如 `/preview/`。部署包内的 `config.json` 与 `index.html` 同级。官网示例使用 `dist/website/preview/config.json`。预览器每次启动都会读取这份 JSON，修改后刷新预览页即可生效。发布新版本时请保留服务器的自定义文件。

例如，服务器允许 PDF 最大 150 MiB、DOCX 最大 25 MiB，默认连续阅读并隐藏示例按钮时，可以使用下面的完整配置。省略的字段使用内置默认值。

```json
{
  "blank": true,
  "continuous": true,
  "pageGap": 18,
  "preloadPx": 160,
  "showDemos": false,
  "parentOrigins": ["self", "https://app.example.com"],
  "publicFileOrigins": ["self", "https://files.example.com"],
  "limits": {
    "fileLimitsMiB": { "pdf": 150, "docx": 25 },
    "maxPages": 500,
    "maxCharacters": 250000
  }
}
```

- 将示例域名替换为实际允许的来源，或省略两个来源字段，沿用 `hosts.js` 的设置，默认仅限同源。来源写协议、主机和非默认端口，不带末尾斜杠、路径或通配符。`self` 表示预览页自身来源。
- `parentOrigins` 控制哪些嵌入页面可以发送指令。`publicFileOrigins` 控制通过地址栏 `?url=` 自动打开的文件来源。跨域取文件仍须由文件服务配置 CORS。受信任宿主通过 SDK 主动打开地址时使用原有请求策略。
- 配置文件公开可读，不要放入请求令牌、密码或私有请求头。它控制浏览器预览行为。文件服务仍需自行执行身份验证与容量限制。
- JSON 不支持注释。文件缺失、未知字段、数值无效或启动参数错误时，预览页会提示配置错误并停止打开。确认该路径返回实际 JSON，避免被网站路由重写成 HTML。若站点使用 CDN，更新后请同步刷新资源缓存。

## 通过代码传入配置

```js
import { createViewer } from 'open-doc-preview'

const viewer = createViewer('#preview', {
  baseUrl: '/preview/index.html',
  continuous: true,
  sidebar: true,
  zoom: 'fit',
  pageGap: 16,
  preloadPx: 120,
  timeout: 30000,
  limits: { allowedFormats: ['pdf', 'docx'], fileLimitsMiB: { pdf: 80 } },
})
viewer.on('pageChange', ({ page, total }) => console.log(page, total))
await viewer.open('/files/report.pdf', {
  timeout: 10000,
  limits: { maxPages: 100, fileLimitsMiB: { pdf: 40 } },
})
await viewer.setOptions({ continuous: false })
await viewer.setOptions({ continuous: true, pageGap: undefined })
```

上例中本次 PDF 文件最多 40 MiB，下次打开时仍按实例上限 80 MiB 处理。如果服务器设置 20 MiB，两次都只允许 20 MiB。

- 显示项可通过 `createViewer` 初始化，或用 `setOptions` 局部更新，传入 `undefined` 恢复该字段的部署默认值。`setOptions({ limits: ... })` 替换实例的整组限制。加载项与限制从下次打开开始生效，已打开的文件不会被重新解析。
- `open(source, options)` 支持 `fileName`、`documentId`、`headers`、`credentials`、`timeout` 和 `limits`。单次超时优先于实例超时。单次打开参数不会写入预览页地址。仅 `createViewer` 使用 `baseUrl`、`title`、`readyTimeout`，默认等待 iframe 就绪 15000 ms。
- React 与 Vue 组件使用同名属性，单次打开参数通过 `openOptions` 传递，加载新 `src` 或文件名变化时应用。顶层 `fileName` 优先。
- iframe 可使用 `/preview/index.html?demo=pdf&continuous=true&pageGap=16&zoom=fit`。传入 `limits` 时用 `url.searchParams.set('limits', JSON.stringify(limits))`。原生桥接使用 `configure` 和 `open` 指令中的 `options` 字段。来源白名单只能在部署端设置。

```jsx
<DocPreview src="/files/report.pdf" continuous={true} pageGap={16}
  limits={{ maxPages: 100 }} openOptions={{ timeout: 10000 }} />
```

```vue
<DocPreview src="/files/report.pdf" :continuous="true" :page-gap="16"
  :limits="{ maxPages: 100 }" :open-options="{ timeout: 10000 }" />
```

## 界面和加载选项

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `continuous` | true | Word、PowerPoint、PDF 连续阅读。关闭后使用单页翻页。 |
| `pageGap` | 跟随工作区内边距 | 页间距，0 到 512 CSS px。 |
| `preloadPx` | 96 | 上下视口外预绘制距离，0 到 2048 CSS px。大图按需解码时只绘制可见页面。 |
| `toolbar`、`sidebar` | 显示工具栏，侧栏按屏宽决定 | 设置工具栏与侧栏的默认可见性。工作簿使用标签页，TXT 不显示侧栏。 |
| `zoom` | 按格式和视口自动缩放 | 正数百分比或 `"fit"`。 |
| `showDemos`、`showOpen`、`allowDrop` | true | 依次控制示例按钮、文件选择按钮、拖放打开。 |
| `showSearch`、`showPrint`、`showFullscreen` | true | 控制查找、Word 打印、全屏功能。隐藏按钮不能限制浏览器本身的功能。 |
| `showReview` | 独立页开启，嵌入关闭 | 显示批注及对比面板。`showOpen: false` 时隐藏对比文件入口。 |
| `watermark` | 关闭 | 动态水印，可由 `config.json`、SDK、组件或 `configure` 传入。水印内容不写入 URL。 |
| `timeout` | 0 | 读取超时，单位 ms，0 表示不设置。 |
| `engineWaitMs` | 已弃用 | 兼容旧版设置（0 到 15000 ms）。Word 和 PowerPoint 使用内置排版，忽略该等待时间。 |
| `layoutSliceMs` | 8 | Word 分批排版每批的目标时间，1 到 1000 ms。 |
| `blank`、`demo` | false、text | 仅配置文件及 URL 使用。可选示例包括 text、doc、ppt、pptx、pdf、sheet、xls、md、txt、csv、image（PNG）。SDK 始终空白启动，等待宿主打开文档。 |

连续滚动按视口创建和回收画布，缩略图独立加载。文件仍需完整读取，预览器会提前准备页数、排版和查找所需的文字。Excel 和 CSV 使用表内虚拟滚动，Markdown 和 TXT 按长文连续滚动，图片只显示一页。

预览窗口宽度不超过 780 CSS px，或使用粗指针且高度不超过 540 CSS px 时，顶部工具栏收进右下角「⋯」。普通页脚提示隐藏，解析警告仍会显示。设置 `toolbar: false` 也会隐藏「⋯」，不影响单指滑动和双指缩放。Word、PDF、演示文稿和图片按双指中心缩放，Markdown 和 TXT 随字号重排。手势结束后，预览器按最终比例更新阅读位置。

保留工具栏时，用户可在预览页切换暗色阅读，或在 Excel、CSV 中用「扩选」和「复制」提取显示值。主题仅在当前预览实例内生效，不影响 Word 打印。若嵌入环境不允许写入剪贴板，预览器会显示可手动复制的文本。设置 `toolbar: false` 会隐藏这些按钮，网格获得焦点时仍可用 Shift + 方向键扩选，再按 Ctrl / ⌘ + C 复制。

## 审阅与动态水印

```js
const viewer = createViewer('#preview', {
  baseUrl: './preview/index.html',
  showReview: true,
  watermark: { text: '内部评审', user: '审阅员 07', time: true, angle: -25, opacity: 0.22 },
})
await viewer.open('./preview/illustrated.docx', { documentId: 'report-v3' })
// 切换评审阶段时可替换水印，不会再次读取文件。
await viewer.setOptions({ watermark: { text: '复核稿', time: true } })
```

React 和 Vue 使用同名属性。更新时替换整个水印对象。`watermark: false` 关闭水印，`watermark: undefined` 恢复部署默认值。时间采用浏览器本地时间，每分钟更新。嵌入页由业务系统配置水印，独立页只有在部署未指定水印时才显示编辑表单。不要在公开的配置文件中填入个人信息。水印用于标识预览画面和 Word 打印页，文件访问仍由业务系统授权。

批注保存在当前预览实例的内存中。用户可以通过「审阅」导出和导入 JSON，文件包含批注、引用片段、文档版本标识和位置。请使用不含机密信息的 `documentId`，每次修订更换标识，防止误用旧版批注。通过 SDK 打开时未传标识的批注只在本次打开有效。跨域 iframe 若使用 `sandbox`，需根据业务需求允许下载才能导出。

## 查找、定位与恢复阅读

等 `open()` 成功完成后再定位。React 和 Vue 可通过组件引用获取同一个 `viewer`。已授权的 iframe 和原生宿主可使用下列同名协议指令，协议版本仍为 1。

| SDK 方法 | 指令字段 | 行为 |
| --- | --- | --- |
| `search(query, occurrence?)` | `query`、可选的 `occurrence` | 大小写忽略的字面量匹配，最多 4096 个 UTF-16 码元，不接受换行。返回 `current`、`total`，分页格式附 `page`，工作簿附 `sheet`、`address`。`showSearch: false` 禁用查找。隐藏工具栏时仍可定位和高亮 |
| `goToCell(sheet, address)` | `sheet`、`address` | 表名或从 1 开始的可见表序号，支持 A1 或绝对地址。命中合并格时选中整块。隐藏及越界目标返回 `INVALID_ARGUMENT` |
| `getPosition()` | 无 | 获取当前已打开文档的阅读位置。分页保留页码及页内偏移，工作簿保留工作表、选区起点地址和网格偏移，Markdown 和 TXT 保留滚动比例。各视图同时记录缩放 |
| `restorePosition(position)` | `position` | 传回完整的位置对象。恢复页码和滚动会受当前视口尺寸限制。位置不含搜索条件 |

在工作簿内切换工作表，或在独立预览页切换本地文件标签，会保留矩形选区的起点和终点。SDK 的 `getPosition()` 只返回起点 `address`，调用 `restorePosition()` 时选中该单元格。

若要跨次打开或跨实例恢复，在 `open(source, { documentId })` 中传入相同的文件版本标识，长度为 1 至 512 个 UTF-16 码元，且不能全为空白。预览器依据标识判断版本，由宿主在文件内容变化时更换标识。未经宿主标识的打开各自生成会话内标识。不要将令牌或私有文件地址用作标识。宿主可自行存储位置，预览器不会发起保存请求。

## 内容限制 `limits`

部署方可以提高或降低默认限制。实例和单次打开取各层数值的最小值，允许格式取交集。文件大小使用 MiB，1 MiB 等于 1,048,576 字节。其他计数和时间上限使用正整数。

| 字段 | 默认值 | 适用范围 |
| --- | --- | --- |
| `allowedFormats` | 全部 15 种格式 | 格式名用下面的小写键，`.markdown` 归入 `md`，`.jpeg` 归入 `jpg`。 |
| `fileLimitsMiB` | doc、docx 各 50，xls、xlsx、csv、png、jpg、gif、webp、bmp 各 16，ppt、pptx、pdf 各 100，md、txt 各 2 | 各格式分别配置，可用小数，折合 1 至 2,147,483,647 字节。等于上限可读入，超出返回 `FILE_TOO_LARGE`。 |
| `maxPages`、`maxCharacters` | 300、150000 | Word 和演示文稿按排版字素计，PDF 和 TXT 按 UTF-16 码元计，TXT 先统一换行。 |
| `maxSheets`、`maxCells` | 50、150000 | Excel 可见普通工作表数与累计单元格数。CSV 占一张表，每个字段（含空字段）占一格。 |
| `maxImagePixels` | 32000000 | Office 的累计解码预算，PDF 和独立图片的单图上限。独立图片单边另限 16,384 像素。 |
| `docxMediaMiB`、`pptxMediaMiB` | 50、100 | DOCX 和 PPTX 解压后的 PNG、JPEG 总量，超出时跳过后续图片并提示。 |
| `maxMarkdownNodes`、`maxMarkdownDepth`、`markdownTimeoutMs` | 50000、64、15000 | Markdown 节点数、嵌套深度和 Worker 解析时限。 |

**启用附件**时，先检查部署配置。旧版预览目录中显式配置的 `allowedFormats` 会继续生效。按需追加 `txt`、`csv`、`png`、`jpg`、`gif`、`webp`、`bmp`，然后刷新预览页。`image` 是示例名，格式限制按每种图片单独设置。下面的实例仅允许三种附件，并把 CSV 限制到 5 MiB。

```js
const reader = createViewer('#preview', {
  baseUrl: './preview/index.html',
  limits: { allowedFormats: ['txt', 'csv', 'png'], fileLimitsMiB: { csv: 5 } },
})
const result = await reader.open('./preview/traffic.csv')
if (result.format === 'csv') {
  await reader.goToCell('CSV', 'B4')
}
```

TXT 和 CSV 的中文旧编码回退会在 `warnings` 中提示，建议使用 UTF-8。CSV 仅按逗号拆列，支持引号内换行，单格上限 32,767 个 UTF-16 码元，合计 800 万个码元，最多 16,384 列。单张图片不提供查找。详细兼容范围见[附件预览](../../README.md#附件预览)。

调高文件大小不会自动提高其他容量限制。压缩包 XML 大小、二进制记录边界、画布尺寸、工作表行列范围等内部保护继续生效。提高大文件或图片预算前，应在目标设备上测量内存占用。
