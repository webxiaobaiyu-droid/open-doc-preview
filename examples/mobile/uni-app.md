# uni-app App 示例

面向使用 Vue 页面的 App-Plus 工程。原生页面使用 `<web-view>`，包装页通过同源 iframe 调用预览协议，向 App 转发 ready、loaded、error 三种状态和 App 主动请求的管理回执。该实现依赖 App 子 WebView 的 `evalJS`，不覆盖小程序及 H5。

1. 按[部署说明](README.md)部署 `web/`。将 [uni.html](uni-app/uni.html) 和与项目版本匹配的 DCloud `uni.webview.js` 本地副本放在部署后的 `index.html` 旁边。包装页和内层预览页需同源。第三方 SDK 由应用提供。
2. 在 HBuilderX 工程中将 [Preview.vue](uni-app/Preview.vue) 复制到 `pages/preview/Preview.vue`，修改 `entry` 域名。在 `pages.json` 的 `pages` 中注册该页面。

```json
{
  "path": "pages/preview/Preview",
  "style": {
    "navigationBarTitleText": "文档预览",
    "app-plus": { "titleNView": { "buttons": [{ "text": "下一页", "fontSize": "15px" }] } }
  }
}
```

3. 通过 `uni.navigateTo({ url: '/pages/preview/Preview' })` 进入页面。App 收到 ready 后打开同站 sample.docx。包装页随 loaded 转发格式和是否有多页，App 在标题栏显示格式。点击「下一页」只对多页文档发送命令。网页「打开文件」使用宿主 WebView 的文件选择能力。退出时请求取消。
4. 仅部署到受信专用来源。文件经内层预览页直接打开，避免通过 App 消息复制文档。不同 App 容器的消息时机和文件选择行为需验证。若消息延迟到离开页面才送达，不能依赖 ready 自动打开，静态预览可改用 `index.html?demo=text`。

## 配置和管理本地缓存

需要缓存时，在 `receive` 的 ready 分支中先调用 `this.send('configure', { options: { toolbar: false, cache: { namespace, history: true, files: true } } })`。用每个应用和账号独有、无敏感信息的空间标识替换 `namespace`。收到同一 `requestId` 的 `configure:result` 且没有 `error` 后，再发送 open。切换账号也要等待配置成功。分块传入的 Blob 需要在打开时传入随版本变化的 `options.documentId` 才能缓存原件，URL 下载的文件不会自动缓存原件。

包装页只在顶层 App 通道就绪后接受管理请求，校验同源预览窗口、协议、回执类型和请求编号。支持 `configure`、`getCacheInfo`、`getHistory`、`clearHistory`、`clearCache`、`openCachedFile`、`getDiagnosticId`、`getDiagnostics` 和 `clearDiagnostics`。调用 `this.send('getHistory')` 后，在 `receive` 中处理 `getHistory:result` 的 `result` 或 `error`。详情见[通信协议](../../docs/api/0.1.0.md#iframe-与原生协议-1)。历史和缓存元数据可能包含文件名、版本标识及阅读位置，不要把回执写入日志。

Chrome 模拟通道仅覆盖包装页和 iframe。App 容器编译、原生按钮、文件选择和生命周期仍待验证，详见[真机验收表](README.md#验证记录)。

仓库根目录完成 `pnpm run build` 后，可用 [check.mjs](uni-app/check.mjs) 复测包装页。脚本验证 DOCX 的 JavaScript 排版标识与第二页页码，以及切换为 PDF 和 Markdown 后的格式和翻页状态。

```sh
node examples/mobile/uni-app/check.mjs
```
