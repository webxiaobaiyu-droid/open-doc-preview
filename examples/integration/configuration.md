# 预览器部署与配置

## 在服务器调整文件大小

将构建后的整个 `web/` 放在静态 HTTP(S) 目录，例如 `/preview/`。部署包内的 `config.json` 与 `index.html` 同级。官网示例使用 `target/site/preview/config.json`。预览器每次启动都会读取这份 JSON，修改后刷新预览页即可生效。发布新版本时请保留服务器的自定义文件。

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
- `open(source, options)` 支持 `fileName`、`headers`、`credentials`、`timeout` 和 `limits`。单次超时优先于实例超时。除文件大小、格式和内容限制以外，请求选项不会写入预览页地址。仅 `createViewer` 使用 `baseUrl`、`title`、`readyTimeout`，默认等待 iframe 就绪 15000 ms。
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
| `toolbar`、`sidebar` | 显示工具栏，侧栏按屏宽决定 | 设置工具栏与侧栏的默认可见性。工作簿使用标签页。 |
| `zoom` | 按格式和视口自动缩放 | 正数百分比或 `"fit"`。 |
| `showDemos`、`showOpen`、`allowDrop` | true | 依次控制示例按钮、文件选择按钮、拖放打开。 |
| `showSearch`、`showPrint`、`showFullscreen` | true | 控制查找、Word 打印、全屏功能。隐藏按钮不能限制浏览器本身的功能。 |
| `timeout` | 0 | 读取超时，单位 ms，0 表示不设置。 |
| `engineWaitMs` | 500 | 打开 Word、PowerPoint 时等待 WASM 的时间，0 到 15000 ms。超时回退 JS。 |
| `layoutSliceMs` | 8 | Word 分批排版每批的目标时间，1 到 1000 ms。 |
| `blank`、`demo` | false、text | 仅配置文件及 URL 使用。可选示例包括 text、doc、ppt、pptx、pdf、sheet、xls、md。SDK 始终空白启动，等待宿主打开文档。 |

连续滚动按视口创建和回收画布，缩略图独立加载。文件仍需完整读取，预览器会提前准备页数、排版和查找所需的文字。Excel 保留表内虚拟滚动与工作表切换，Markdown 按长文连续滚动。

## 内容限制 `limits`

部署方可以提高或降低默认限制。实例和单次打开取各层数值的最小值，允许格式取交集。文件大小使用 MiB，1 MiB 等于 1,048,576 字节。其他计数和时间上限使用正整数。

| 字段 | 默认值 | 适用范围 |
| --- | --- | --- |
| `allowedFormats` | 全部八种格式 | 格式名用下面的小写键，`.markdown` 归入 `md`。 |
| `fileLimitsMiB` | doc、docx 各 50，xls、xlsx 各 16，ppt、pptx、pdf 各 100，md 为 2 | 各格式分别配置，可用小数，折合 1 至 2,147,483,647 字节。等于上限可读入，超出返回 `FILE_TOO_LARGE`。 |
| `maxPages`、`maxCharacters` | 300、150000 | Word 和演示文稿按排版字素计，PDF 按 UTF-16 码元计。 |
| `maxSheets`、`maxCells` | 50、150000 | Excel 可见普通工作表数与累计单元格数。 |
| `maxImagePixels` | 32000000 | Office 的累计解码预算，PDF 的单张图片上限。 |
| `docxMediaMiB`、`pptxMediaMiB` | 50、100 | DOCX 和 PPTX 解压后的 PNG、JPEG 总量，超出时跳过后续图片并提示。 |
| `maxMarkdownNodes`、`maxMarkdownDepth`、`markdownTimeoutMs` | 50000、64、15000 | Markdown 节点数、嵌套深度和 Worker 解析时限。 |

调高文件大小不会自动提高其他容量限制。压缩包 XML 大小、二进制记录边界、画布尺寸、工作表行列范围等内部保护继续生效。提高大文件或图片预算前，应在目标设备上测量内存占用。
