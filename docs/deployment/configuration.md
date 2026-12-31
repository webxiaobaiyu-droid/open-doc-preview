# 预览器部署与配置

## 运行配置示例

在仓库根目录执行 `pnpm run dev:sdk`，访问 [JavaScript](http://127.0.0.1:4174/?mode=basic)、[React](http://127.0.0.1:4174/?mode=react)、[Vue](http://127.0.0.1:4174/?mode=vue) 或 [iframe](http://127.0.0.1:4174/iframe.html)。示例使用本地安装包，构建时将[部署配置](../../examples/preview.config.json)写入 `dist/preview/config.json`。这份配置隐藏内置示例按钮，限制最多 100 页、DOCX 25 MiB、PDF 40 MiB。

前三个入口可直接调整阅读设置。打开第二页，试着切到 125% 并隐藏工具栏，页码会保留。勾选“下次起仅允许 DOCX”后点“切换示例”，下一份 DOC 会返回 `UNSUPPORTED_FORMAT`，原文仍可阅读。重置配置，再点“宿主下载示例”可打开另一份 DOCX。展开“查看当前实例配置”可以复制选项，文件和请求参数不在其中。

## 自动部署静态资源

本地安装包自带 `odp-deploy`。安装时不会写入业务目录。以下命令在已安装该包的业务项目根目录运行，二选一即可。

```sh
# 使用已有配置或包内默认值
pnpm exec odp-deploy dist/preview
# 从指定文件完整写入配置，适合每次构建都会清空 dist 的项目
pnpm exec odp-deploy dist/preview --config preview.config.json
```

业务项目可以在现有 `package.json` 的 `scripts` 里加上 `"postbuild": "odp-deploy dist/preview --config preview.config.json"`。把 `preview.config.json` 放在项目根目录。若使用自动复制 `public/` 的构建工具，也可用 `"prebuild": "odp-deploy public/preview"`。已有同名脚本时用 `&&` 衔接。示例项目把部署命令直接放在 [build 脚本](../../examples/package.json)里。

- 目标是**磁盘上的预览专用目录**，可不存在、为空、仅含 `config.json` 或包含已部署的预览器。预览目录和其中的文件不能是符号链接。升级会更新预览页、脚本、字体、Worker、许可证和样例，保留其他文件。升级会清理旧版排版文件 `layout.wasm`、`engine.js` 及已停用的 PDF.js 脚本与字体、色彩映射目录，保留 `pdf-assets/wasm/` 下的 PDF 图像解码资源。直接改过 `hosts.js` 的站点请先把自定义来源迁到 `config.json`。
- 目标已有的 `config.json` 默认原样保留。显式 `--config` 使用给定文件替换整份配置。命令在复制前按预览页规则验证 JSON 和字段。配置错误会返回非零退出码，原有资源保持不变。建议在本地构建目录完成部署后再整体发布，避免新旧资源混用。
- `baseUrl` 指向**浏览器可访问的 HTML**。同一份 `dist/` 可部署在 `/` 或 `/portal/docs/`。首页中用 `./preview/index.html` 和 `./preview/sample.docx`。有嵌套路由时显式使用 `/portal/docs/preview/index.html` 和 `/portal/docs/preview/sample.docx`，或按项目的站点基址构造绝对 URL。原生 iframe 指令中的相对文件地址则以预览页为基准。
- 静态服务器应直接返回预览目录的文件，避免回退到宿主 HTML。脚本使用 `text/javascript`，PDF 的 WASM 解码资源使用 `application/wasm`，配置使用 `application/json`。检查 `index.html`、`config.json`、`app.js`、`pdf-openjpeg.js` 与 Markdown Worker 能否从同一部署前缀访问。

### 升级和缓存

从源码构建时部署完整的 `dist/web/`，从安装包部署时使用包内 `web/`。`index.html` 直接引用带内容哈希的入口，切换格式时会继续请求同目录的分包。保留固定路径 `app.js` 供旧接入使用。手工升级请先上传完整资源，再切换入口，并为仍打开旧页面的用户保留上一版分包。

在同一个预览目录重复升级时，可以每次运行以下命令。

```sh
pnpm exec odp-deploy dist/preview --manage-chunks
```

保留目标目录的 `.odp-deploy.json`。它只登记安装包里的哈希脚本名与内容摘要，记录当前和上一份不同构建。重复部署同一份分包不会淘汰上一版。只有已登记、两版都不再引用且内容未改的过期脚本才会被移除。首次接管前遗留的文件不会被追溯清理。与新分包同名却内容不同、记录格式无效时，命令会在复制前终止。省略该选项不会记录或清理哈希脚本。需要跨越多次升级保留旧页面时，请使用独立版本目录。

[容器配置](../../docker/nginx.conf)对静态文本、脚本和 WASM 启用 gzip。成功返回的 `odp-名称-八位哈希.js` 使用一年 `immutable` 缓存，HTML、配置和固定文件名的资源使用 `no-cache` 重新验证，错误响应使用 `no-store`。自建反代挂载在子路径时，请让缓存规则匹配实际部署前缀，并保留 `Vary: Accept-Encoding`。不要给全部 JavaScript 或返回 404 的分包设置长期缓存。

## 私有文件

仅把文件交给受信任的预览页。若业务页负责鉴权，可先下载再传入 Blob。宿主下载的内容会按本地二进制输入处理。私有文件禁止留存时，请在打开前关闭该实例的持久化存储，或在部署端统一设置 `cache.enabled: false`。示例中的“宿主下载示例”用公开样本演示相同的数据流，不需要后端。真实项目中使用自己的文件服务，并在服务端校验文件权限和响应大小。

```js
async function openPrivate(viewer, token) {
  await viewer.setOptions({ cache: { enabled: false } })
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

将构建后的整个 `dist/web/` 放在静态 HTTP(S) 目录，例如 `/preview/`。部署包内的 `config.json` 与 `index.html` 同级。官网示例使用 `dist/website/preview/config.json`。预览器每次启动都会读取这份 JSON，修改后刷新预览页即可生效。发布新版本时请保留服务器的自定义文件。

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

- 显示项可通过 `createViewer` 初始化，或用 `setOptions` 局部更新，传入 `undefined` 恢复该字段的部署默认值。`setOptions({ limits: ... })` 替换实例的整组限制。`setOptions({ cache: ... })` 按子字段合并，详见[存储策略与空间隔离](#存储策略与空间隔离)。加载项与限制从下次打开开始生效，已打开的文件不会被重新解析。
- `open(source, options)` 支持 `fileName`、`documentId`、`headers`、`credentials`、`timeout` 和 `limits`。单次超时优先于实例超时。单次打开参数不会写入预览页地址。仅 `createViewer` 使用 `baseUrl`、`title`、`readyTimeout`，默认等待 iframe 就绪 15000 ms。
- React 与 Vue 组件使用同名属性，单次打开参数通过 `openOptions` 传递，加载新 `src` 或文件名变化时应用。顶层 `fileName` 优先。
- iframe 可使用 `/preview/index.html?demo=pdf&continuous=true&pageGap=16&zoom=fit`。传入 `limits` 时用 `url.searchParams.set('limits', JSON.stringify(limits))`。原生桥接使用 `configure` 和 `open` 指令中的 `options` 字段。来源白名单与诊断上报只能在部署端设置。`cache` 和水印通过消息传递，地址栏不能设置这两项。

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
| `toolbar`、`sidebar` | 显示工具栏，侧栏按屏宽决定 | 设置工具栏与侧栏的默认可见性。工作簿使用标签页，TXT 和 JSON 不显示侧栏。 |
| `zoom` | 按格式和视口自动缩放 | 正数百分比或 `"fit"`。 |
| `showDemos`、`showOpen`、`allowDrop` | true | 依次控制示例按钮、文件选择按钮、拖放打开。 |
| `showSearch`、`showPrint`、`showFullscreen` | true | 控制查找、Word 打印、全屏功能。隐藏按钮不能限制浏览器本身的功能。 |
| `showReview` | 独立页开启，嵌入关闭 | 显示批注及对比面板。`showOpen: false` 时隐藏对比文件入口。 |
| `showSettings` | 独立页开启，嵌入关闭 | 显示工具栏中的「阅读设置与记录」入口。 |
| `showHistory` | true | 显示设置面板内的「最近阅读」，包含可用原件。隐藏列表仍可通过 SDK 管理数据。 |
| `cache` | 各保存项关闭 | [存储开关、容量和过期时间](#存储策略与空间隔离)。`namespace` 仅由宿主传入。 |
| `watermark` | 关闭 | 动态水印，可由 `config.json`、SDK、组件或 `configure` 传入。水印内容不写入 URL。 |
| `logLevel` | `off` | 当前实例诊断级别，支持 `off`、`error`、`warn`、`info`、`debug`。可通过配置、URL、SDK 或组件属性指定。 |
| `diagnosticReport` | `{ "enabled": false, "level": "error" }` | 仅限部署文件。启用时向[自托管接收服务](#自托管诊断)发送打开失败事件，可选增加汇总警告。 |
| `timeout` | 0 | 读取超时，单位 ms，0 表示不设置。 |
| `engineWaitMs` | 已弃用 | 兼容旧版设置（0 到 15000 ms）。Word 和 PowerPoint 使用内置排版，忽略该等待时间。 |
| `layoutSliceMs` | 8 | Word 分批排版每批的目标时间，1 到 1000 ms。 |
| `blank`、`demo` | false、text | 仅配置文件及 URL 使用。可选示例包括 text、doc、ppt、pptx、pdf、sheet、xls、md、txt、json、csv、image（PNG）。SDK 始终空白启动，等待宿主打开文档。 |

连续滚动按视口创建和回收画布，缩略图独立加载。文件仍需完整读取，预览器会提前准备页数、排版和查找所需的文字。Excel 和 CSV 使用表内虚拟滚动，Markdown、TXT 和 JSON 按长文连续滚动，图片只显示一页。

预览窗口宽度不超过 780 CSS px，或使用粗指针且高度不超过 540 CSS px 时，顶部工具栏收进右下角「⋯」。普通页脚提示隐藏，解析警告仍会显示。设置 `toolbar: false` 也会隐藏「⋯」，不影响单指滑动和双指缩放。Word、PDF、演示文稿和图片按双指中心缩放，Markdown、TXT 和 JSON 随字号重排。手势结束后，预览器按最终比例更新阅读位置。

保留工具栏时，用户可在预览页切换暗色阅读，或在 Excel、CSV 中用「扩选」和「复制」提取显示值。主题默认仅在当前预览实例内生效，开启阅读偏好后可在相同存储空间内记住主题。主题不影响 Word 打印。若嵌入环境不允许写入剪贴板，预览器会显示可手动复制的文本。设置 `toolbar: false` 会隐藏这些按钮，网格获得焦点时仍可用 Shift + 方向键扩选，再按 Ctrl / ⌘ + C 复制。

## 诊断日志和本地数据

需要定位加载问题时，在打开前设置 `logLevel`。下面的例子将诊断事件打印到宿主控制台，在失败时也可获取快照。默认不向服务器发送日志。部署方启用上报后，关闭本地日志不影响上报。

```js
const viewer = createViewer('#preview', { baseUrl: './preview/index.html', logLevel: 'info' })
const stop = viewer.on('log', entry => console.log(entry))
try {
  await viewer.open('./preview/report.pdf')
} finally {
  stop()
  console.table(await viewer.getDiagnostics())
  await viewer.clearDiagnostics()
  await viewer.setOptions({ logLevel: 'off' })
}
```

每个实例在内存中保留最近 200 条记录，关闭日志时清空。React 通过 `onLog`、Vue 通过 `@log` 订阅。原生和 iframe 的协议 1 增加同名 `log` 事件及 `getDiagnostics`、`clearDiagnostics` 和 `getDiagnosticId` 指令。字段及计时含义见 [API](../api/0.1.0.md#实例方法和事件)。

### 存储策略与空间隔离

在部署目录的 `config.json` 中按需合并以下字段。示例允许阅读进度和最近阅读，禁用原件和批注保存，最多保留 10 条记录。省略 `cache` 时，各保存项初始关闭，独立页用户可以自行开启。

```json
{
  "cache": {
    "readingPosition": true,
    "history": true,
    "files": false,
    "annotations": false,
    "maxCount": 10
  }
}
```

1. **部署方限定范围。** `cache.enabled: false` 禁用所有保存项。单项 `false` 禁止该项，`true` 提供默认值。`showSettings: false`、`showHistory: false` 禁止重新显示对应界面。隐藏按钮或整个工具栏不影响实际保存策略及管理 API。`config.json` 不接受 `cache.namespace`。
2. **独立页保留用户选择。** 用户在「阅读设置与记录」中的选择覆盖允许范围内的默认值。`history` 默认跟随 `readingPosition`，也可单独设置。`preferences` 记住主题与桌面侧栏，`annotations` 保存批注，`files` 保存可重新打开的完整原件。关闭选项后如需删除已有数据，请在面板中另行清除。
3. **嵌入页由宿主选择。** 宿主需在 `createViewer`、组件属性或 `configure` 中提供 `cache.namespace`，才能在允许范围内使用持久化存储。管理接口在 `toolbar: false` 时也可用。设置面板中的保存开关由宿主控制。详见 [SDK 管理示例和协议](../api/0.1.0.md#本地数据管理)。

浏览器按预览站点和部署目录区分空间。嵌入页另按授权的直接父窗口来源和宿主提供的 `namespace` 分开存储，无法通过预览协议读取独立页的数据。原生通道使用 `native` 来源，若多个应用共享同一 WebView 存储，请在空间名中包含应用代号。为各租户、账号使用不同的稳定代号，限定为 1 至 128 个英文字母、数字、点、下划线和连字符。不要使用个人信息或令牌。同源脚本和能选择同一空间的受信宿主仍可能访问数据，请限制 `parentOrigins` 并由业务系统执行访问控制。共用终端建议禁用保存。

```js
const viewer = createViewer('#preview', {
  baseUrl: '/preview/index.html',
  toolbar: false,
  cache: { namespace: 'portal.t7.u42', readingPosition: true, files: false },
})
await viewer.open('/files/report.pdf', { documentId: 'report-v3' })
const { options, historyCount, fileBytes } = await viewer.getCacheInfo()
// 只需进度时隐藏历史，下一次打开起不保存新的记录名称。
await viewer.setOptions({ cache: { history: false } })
```

`(await viewer.getCacheInfo()).options` 可核对实际开关与上限。`setOptions({ cache: undefined })` 恢复整组部署默认值并退出当前空间。更换空间会清空视图并取消未完成的打开，旧数据保留在原空间。若退出时需要删除旧账号的数据，请先导出重要批注，再在切换前等待 `viewer.clearCache()` 完成，最后销毁实例。仅移除原件用 `clearCache('files')`，仅清进度用 `clearCache('readingPosition')`，清记录及进度用 `clearHistory()`。清除操作不会删除磁盘上的源文件。

**容量和期限。** 阅读记录与偏好、批注保存在 localStorage，原件在 IndexedDB。`maxCount` 默认 20，限制记录与位置共用的条数，原件目录另计同样的条数。`maxSizeMB` 默认 200 MiB，`maxAgeDays` 默认 7 天，两者仅针对原件。三项依次为 1 至 500、1 至 2048、1 至 365 的整数。宿主只能收紧部署上限，部署未指定时使用上述默认上限。访问原件缓存时移除过期项，超限时优先保留最近写入的原件。浏览器可能提前回收数据，存储不可用时仍可阅读。

**二次打开。** 允许保存原件并开启 `files` 时，每个实例最多保留两份无图 Office 文档或 CSV 的内存弱引用。重开仍读取原件，按内容摘要、格式、限制与字体状态决定是否复用，宿主传入的 `documentId` 不能替代内容核对。没有 Web Crypto、内存已回收或原件被清理时重新解析。不会向 IndexedDB 写入解析模型。

**文件身份和隐私。** `File` 可在 HTTPS 或本机回环地址下按内容摘要识别。宿主也可提供随内容修订而变化的 `documentId`，普通 Blob、字节和 URL 需提供该标识才能跨次续读。预览页直接发起的 URL 请求不缓存响应原件，即使指定版本也一样。启用记录或批注后，位置、文件名、工作表名、版本、批注和引用片段可能保存在本机。宿主自行下载再传给预览器的文件可能被保存，参见[私有文件](#私有文件)。

### 自托管诊断

可以按需选择下文的 JSON 行日志接收器，或部署带登录、查询、趋势和 SQLite 存储的[管理控制台](admin.md)。两种模式使用相同的上报配置和字段限制，部署时只选一种。管理模式由独立端口提供查询，预览站点仍然只转发诊断 POST。

静态部署默认零上报，无需运行接收服务。若希望排查线上打开失败，请先部署接收服务和反向代理，再将以下字段合入预览目录的 `config.json`，刷新页面。只有部署方能启用这项功能。地址栏、SDK、组件和协议指令不能开启上报或指定目的地。

```json
{ "diagnosticReport": { "enabled": true, "level": "error" } }
```

`enabled` 为必填布尔值，`level` 缺省为 `error`，只发送文档打开失败。设为 `warn` 时额外发送成功预览的警告总数。取消、进度和普通加载节点均不上报。原件缓存未启用、缺失等尚未开始预览的访问失败也不上报，此时没有排障编号。上报与本地 `logLevel` 相互独立。清空本地诊断不会删除服务端记录。恢复静态模式时先将 `enabled` 改回 `false`，刷新预览页，再移除接收服务和代理路由。

#### 使用 Compose

在源码仓库根目录运行。接收器、反代和检索脚本随源码提供，`odp-deploy` 只复制静态预览资源。以下命令适合首次在本机用合成文件试验。`ODP_CONFIG` 会挂载整份配置，已有站点请换成已合并诊断选项的配置文件，以免丢失原有来源和容量限制。

```sh
ODP_CONFIG=./examples/diagnostics.config.json \
  docker compose -f compose.yaml -f compose.diagnostics.yaml up -d --build
```

默认通过 `http://127.0.0.1:8080/` 访问，`diagnostics` 服务仅在 Compose 网络内监听，未向宿主发布端口。默认静态模式继续使用 `docker compose up --build -d`，无需额外的 Compose 文件。停止带诊断的示例使用 `docker compose -f compose.yaml -f compose.diagnostics.yaml down`。删除容器会丢失它的本地日志，请按需先留存经批准的记录。

#### 使用已有 Nginx

1. 在源代码根目录用 Node.js 22 运行 `node scripts/diagnostic-receiver.mjs`，默认监听 `127.0.0.1:8090`。可用 `ODP_LOG_BIND`、`ODP_LOG_PORT` 调整，仅允许反代访问该端口。标准输出每行一条 JSON，启动提示输出到标准错误。
2. 在 Nginx 的 `http` 块加入 `docker/nginx.conf` 中的 `limit_req_zone`，在预览站点的 `server` 块引入 `docker/odp-diagnostics.inc` 的副本。与接收器同机时把其中的 `http://diagnostics:8090` 改为 `http://127.0.0.1:8090`，可移除 Docker 专用的 `resolver` 与 `resolver_timeout`。在该精确匹配的 `location` 内关闭访问日志，仓库示例已在全局关闭。保留其他静态路径的只读限制。运行 `nginx -t`，确认通过后重载。
3. 浏览器只向预览资源同目录的 `./_odp/diagnostics` 发送同源 POST。若部署在 `/preview/`，需同时将反代的 `location` 和 `$request_uri` 检查改为 `/preview/_odp/diagnostics`，转发给接收器的路径仍为 `/_odp/diagnostics`。确认上层网关允许该精确路径且未把 POST 改写为静态首页。线上请使用 HTTPS。

#### 按排障编号查找

文档打开失败后，请用户点「复制排障编号」，或由宿主在下一次打开前调用 `await viewer.getDiagnosticId()`。每次预览生成独立随机编号。将以下合成编号替换为收到的 24 位小写十六进制编号。检索在本机读取标准输入，仅输出通过校验且编号匹配的 JSON 行，无需开放日志查询接口。

```sh
trace=01abcdef23456789abcdef12
docker compose -f compose.yaml -f compose.diagnostics.yaml logs --no-log-prefix --no-color diagnostics \
  | node scripts/diagnostic-find.mjs "$trace"
# 若已将接收器的标准输出保存为 JSON Lines，可改用文件作为输入
node scripts/diagnostic-find.mjs "$trace" < diagnostics.jsonl
```

例如，以下合成记录表示一次 PDF 打开在解析阶段失败。先按 `phase`、`code` 确定排查方向，再按 `elapsedMs` 观察等待时间。服务端的 `durationMs` 从上一个计时节点算起，不受本地日志级别影响。本地 `durationMs` 则从同一任务上一条保留的记录算起。`id` 是当前预览页内的任务序号，跨页面检索请用 `traceId`。

```json
{
  "receivedAt": "2026-01-01T00:00:00.000Z",
  "id": 1,
  "traceId": "01abcdef23456789abcdef12",
  "level": "error",
  "stage": "error",
  "format": "pdf",
  "elapsedMs": 46,
  "durationMs": 29,
  "phase": "parse",
  "code": "INVALID_DOCUMENT"
}
```

- **字段与隐私。** 发送内容限定为 [DiagnosticEntry](../api/0.1.0.md#实例方法和事件) 的固定字段。错误可缺少 `format`，警告以 `warningCount` 代替 `phase` 和 `code`。服务端复核字段并补上 UTC 接收时间。不上报文件、文件名、URL、正文、文档请求头、令牌、搜索词、批注、版本标识、阅读位置、异常或警告原文。诊断 POST 不带凭据和来源页地址，不跟随重定向。网络层仍可见客户端 IP 等元数据，请检查其他网关与日志平台的采集策略，限制日志读取权限。
- **接收与保留。** 路由不接受查询参数。仅接收未压缩的 UTF-8 `application/json`，可带 `charset=utf-8`，正文最多 1 KiB。合法记录返回 204，错误字段或任意文本返回 400，过大返回 413，不支持的内容类型或编码返回 415。Nginx 按 IP 每秒 1 次、突发 10 次，Node 每进程令牌桶每分钟 600 次、最多 64 个连接。超限可返回 429，输出阻塞可返回 503。Compose 使用非阻塞的 `json-file` 日志，缓冲区 `1m`，达到 `10m` 时轮转，含当前文件最多 3 份。裸机部署请自行配置轮转和到期清理。
- **缺失记录。** 页面每分钟最多发起 12 次、并发最多 2 次，超时 3 秒，不重试。服务不可用、页面关闭、限流、日志缓冲区满或轮转都可能导致查不到编号，阅读流程不等待接收结果。此通道用于故障定位，无法保证完整性或验证消息来源。

#### 在本机验证

仓库根目录运行 `pnpm run test:diagnostics`，用合成样本检查默认静默、编号关联、脱敏、警告和服务不可用时继续阅读。若已安装 Nginx，构建完成后再执行 `node tests/integration/diagnostic-report.mjs --nginx`，验证回环地址上的反代链路。两种测试均无需向外部服务发送日志。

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

嵌入页的批注默认保存在当前实例内存中。配置用户空间及 `cache.annotations: true` 后，有稳定版本的批注可在本机保存。用户可以通过「审阅」导出和导入 JSON，文件包含批注、引用片段、文档版本标识和位置。请使用不含机密信息的 `documentId`，每次修订更换标识，防止误用旧版批注。无法取得稳定版本或本地文件摘要时，批注只在本次打开有效。跨域 iframe 若使用 `sandbox`，需根据业务需求允许下载才能导出。

## 查找、定位与恢复阅读

等 `open()` 成功完成后再定位。React 和 Vue 可通过组件引用获取同一个 `viewer`。已授权的 iframe 和原生宿主可使用下列同名协议指令，协议版本仍为 1。

| SDK 方法 | 指令字段 | 行为 |
| --- | --- | --- |
| `search(query, occurrence?)` | `query`、可选的 `occurrence` | 大小写忽略的字面量匹配，最多 4096 个 UTF-16 码元，不接受换行。返回 `current`、`total`，分页格式附 `page`，工作簿附 `sheet`、`address`。`showSearch: false` 禁用查找。隐藏工具栏时仍可定位和高亮 |
| `goToCell(sheet, address)` | `sheet`、`address` | 表名或从 1 开始的可见表序号，支持 A1 或绝对地址。命中合并格时选中整块。隐藏及越界目标返回 `INVALID_ARGUMENT` |
| `getPosition()` | 无 | 获取当前已打开文档的阅读位置。分页保留页码及页内偏移，工作簿保留工作表、选区起点地址和网格偏移，Markdown、TXT 和 JSON 保留滚动比例。各视图同时记录缩放 |
| `restorePosition(position)` | `position` | 传回完整的位置对象。恢复页码和滚动会受当前视口尺寸限制。位置不含搜索条件 |

在工作簿内切换工作表，或在独立预览页切换本地文件标签，会保留矩形选区的起点和终点。SDK 的 `getPosition()` 只返回起点 `address`，调用 `restorePosition()` 时选中该单元格。

若要跨次打开或跨实例恢复，在 `open(source, { documentId })` 中传入相同的文件版本标识，长度为 1 至 512 个 UTF-16 码元，且不能全为空白。预览器依据标识判断版本，由宿主在文件内容变化时更换标识。未传入标识时，已启用续读的本地 `File` 可根据内容摘要恢复。无法核对版本时仅使用本次打开的临时标识。不要将令牌或私有文件地址用作标识。宿主可自行存储位置，预览器不会发起保存请求。

## 内容限制 `limits`

部署方可以提高或降低默认限制。实例和单次打开取各层数值的最小值，允许格式取交集。下表列出省略字段时的内置默认值。当前仓库的 `apps/preview/config.json` 将 `maxCharacters` 显式设为 250000。文件大小使用 MiB，1 MiB 等于 1,048,576 字节。其他计数和时间上限使用正整数。

| 字段 | 默认值 | 适用范围 |
| --- | --- | --- |
| `allowedFormats` | 全部 15 种格式 | 格式名用下面的小写键，`.markdown` 归入 `md`，`.jpeg` 归入 `jpg`。 |
| `fileLimitsMiB` | doc、docx 各 50，xls、xlsx、csv、png、jpg、gif、webp、bmp 各 16，ppt、pptx、pdf 各 100，md、txt、json 各 2 | 各格式分别配置，可用小数，折合 1 至 2,147,483,647 字节。等于上限可读入，超出返回 `FILE_TOO_LARGE`。 |
| `maxPages`、`maxCharacters` | 300、150000 | Word 和演示文稿按排版字素计，PDF、TXT 和 JSON 原文按 UTF-16 码元计，TXT 先统一换行。 |
| `maxSheets`、`maxCells` | 50、150000 | Excel 可见普通工作表数与累计单元格数。CSV 占一张表，每个字段（含空字段）占一格。 |
| `maxImagePixels` | 32000000 | Office 的累计解码预算，PDF 和独立图片的单图上限。独立图片单边另限 16,384 像素。 |
| `docxMediaMiB`、`pptxMediaMiB` | 50、100 | DOCX 和 PPTX 解压后的 PNG、JPEG 总量，超出时跳过后续图片并提示。 |
| `maxMarkdownNodes`、`maxMarkdownDepth`、`markdownTimeoutMs` | 50000、64、15000 | Markdown 节点数、嵌套深度和 Worker 解析时限。 |

**启用附件**时，先检查部署配置。旧版预览目录中显式配置的 `allowedFormats` 会继续生效。按需追加 `txt`、`json`、`csv`、`png`、`jpg`、`gif`、`webp`、`bmp`，然后刷新预览页。`image` 是示例名，格式限制按每种图片单独设置。下面的实例仅允许三种附件，并把 CSV 限制到 5 MiB。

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

JSON 仅接受 UTF-8，可含 BOM，嵌套最多 64 层。长数字、转义和重复键按原文保留。格式化后的文本超过 100 万个码元时退回原文。

TXT 和 CSV 的中文旧编码回退会在 `warnings` 中提示，建议使用 UTF-8。CSV 仅按逗号拆列，支持引号内换行，单格上限 32,767 个 UTF-16 码元，合计 800 万个码元，最多 16,384 列。单张图片不提供查找。详细兼容范围见[附件预览](../../README.md#附件预览)。

调高文件大小不会自动提高其他容量限制。压缩包 XML 大小、二进制记录边界、画布尺寸、工作表行列范围等内部保护继续生效。提高大文件或图片预算前，应在目标设备上测量内存占用。
