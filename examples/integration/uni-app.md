# uni-app App 示例

面向使用 Vue 页面的 App-Plus 工程。原生页面使用 `<web-view>`，包装页通过同源 iframe 调用预览协议，向 App 转发 ready、loaded 和 error 三种状态。该实现依赖 App 子 WebView 的 `evalJS`，不覆盖小程序及 H5。

1. 按[部署说明](mobile/README.md)部署 `web/`。将 [uni.html](mobile/uni-app/uni.html) 和与项目版本匹配的 DCloud `uni.webview.js` 本地副本放在部署后的 `index.html` 旁边。包装页和内层预览页需同源。第三方 SDK 由应用提供。
2. 在 HBuilderX 工程中将 [Preview.vue](mobile/uni-app/Preview.vue) 复制到 `pages/preview/Preview.vue`，修改 `entry` 域名。在 `pages.json` 的 `pages` 中注册该页面。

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

Chrome 模拟通道仅覆盖包装页和 iframe。App 容器编译、原生按钮、文件选择和生命周期仍待验证，详见[真机验收表](mobile/README.md#验证记录)。

仓库根目录完成 `npm run build` 后，可用 [check.mjs](mobile/uni-app/check.mjs) 复测包装页。2026-12-26 两条路径均在 Chrome 159 验证了 DOCX 的实际内核标识与第二页页码，以及切换为 PDF 和 Markdown 后的格式和翻页状态。

```sh
node examples/integration/mobile/uni-app/check.mjs
ODP_JS_ONLY=1 node examples/integration/mobile/uni-app/check.mjs
```
