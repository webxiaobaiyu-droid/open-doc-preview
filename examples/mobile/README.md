# WebView 接入与真机验收

在仓库根目录运行 `pnpm run build`，将整个 `web/` 放到设备能访问的受信 HTTPS 站点的 `/preview/` 目录。下列示例统一用 `preview.example.com` 占位。请在源码中换成自己的域名，并保持该专用来源只提供受信内容。页面可用入口如下。

```text
https://preview.example.com/preview/index.html?native=true&blank=true
```

## Android

1. 用 Android Studio 打开 [android](android)，选择 JDK 17、Android SDK 36 和本机 Gradle 8.14.3。示例未附 Gradle Wrapper。把 [PreviewActivity.kt](android/src/main/java/example/preview/PreviewActivity.kt) 的 `origin` 改为自己的 HTTPS 来源。
2. 在该工程根目录运行 `gradle assembleDebug`，或由 Android Studio 启动。最低 API 26。WebView 需支持 AndroidX `WEB_MESSAGE_LISTENER`，原生监听器限定来源和顶层窗口。
3. 点击原生「示例」加载同站的 `sample.docx`，再点「下一页」。点击网页「打开文件」时，`WebChromeClient` 通过系统文档选择器只授权一个文件，返回 `content:` URI。取消选择返回空结果。预览器仍检查文件大小、扩展名及内容。
4. 页面旋转保留 WebView。暂停和恢复分别调用 `onPause`、`onResume`。Activity 销毁时终止待选文件回调，移除消息监听，释放视图。进程被回收后需要重新选择本地文件。

## iOS

在 UIKit 工程中加入 [PreviewController.swift](ios/PreviewController.swift)，替换 `entry` 的域名。在已有导航控制器中打开它。

```swift
navigationController?.pushViewController(PreviewController(), animated: true)
```

示例通过 `WKScriptMessageHandler` 接收顶层页面的状态，使用 `callAsyncJavaScript` 参数字典发指令。网页「打开文件」保留系统 WKWebView 原生文件面板，由用户授权访问，取消选择保留旧文档。弹出面板期间保留消息处理器，退出时解除监听。Web 内容进程结束后重载空白页，用户需重新选取本地文件。

另见 [Flutter 示例](flutter.md) 和 [uni-app 示例](uni-app.md)。

## 文件及协议

- 原生通道需在加载入口前注册。Android 和 Flutter 使用 `window.OdpHost.postMessage`，iOS 使用 `window.webkit.messageHandlers.OdpHost.postMessage`。参数为 JSON 字符串。仅加载自己的预览站点，阻止跳转到外部内容，不在通道上开放文件系统或通用脚本执行权限。
- 收到 `{"protocol":1,"type":"ready"}` 后，向顶层页面的 `window.odpDispatch` 传入命令对象。每个命令使用不同的正整数 `requestId`。接收 `open:result` 等回执时按 ID 匹配，检查 `error`。独立的 `loaded` 和 `error` 事件也覆盖网页按钮打开的文件。命令定义见[通信协议](../../docs/api/0.1.0.md#iframe-与原生协议-1)。
- 选取本地文档优先通过页面上的用户手势触发。原生端调用 `pickFile` 时，部分系统会限制无用户手势的选择行为。
- 私有资料可在用户选择后通过系统面板交给 WebView。也可使用受控 HTTPS 文件地址，用下面的结构传递短期鉴权头。只允许受信预览页获取该文档的访问权限，别记录头部、令牌或整条消息。跨域服务需允许预览来源和所用请求头。用原生字典或 JSON 序列化构造命令，避免把文件名直接拼进脚本。
- 成功打开后，示例按 `detail.format` 显示当前格式，只有 `detail.pages > 1` 才发送翻页命令。Word、PDF 和 PowerPoint 支持连续滚动和翻页，Markdown、TXT 和 JSON 使用连续滚动，CSV 打开为一张工作表，独立图片只有一页。`.md` 和 `.markdown` 都返回 `md`，`.jpg` 和 `.jpeg` 都返回 `jpg`。部署时保留构建生成的模块、Worker、字体与 WASM 等资源。
- 大文件沿用页面的流式下载限制，详见[部署与配置](../../docs/deployment/configuration.md)。默认情况下，PowerPoint（PPT、PPTX）和 PDF 单文件最大 100 MiB（104,857,600 字节），Word 为 50 MiB，Excel、CSV 和图片为 16 MiB，Markdown、TXT 和 JSON 为 2 MiB。页面仍会在内存中解析整份文档。移动设备的实际可用内存需要分别测量。不要把完整文件转为 Base64 或放进页面参数。

```js
window.odpDispatch({
  protocol: 1,
  requestId: 1,
  type: 'open',
  source: 'https://preview.example.com/files/42',
  options: {
    fileName: '巡查记录.doc',
    headers: { Authorization: 'Bearer ' + shortLivedToken },
    timeout: 30000,
  },
})
window.odpDispatch({ protocol: 1, requestId: 2, type: 'cancel' })
```

上面第二条命令展示如何中止第一条。正常打开请单独发送第一条。

## 验证记录

2026-12-26 仅完成以下构建及浏览器检查。各行仍需记录真实设备型号、系统版本、WebView 版本、实际排版内核及结果。

| 端 | 已检查 | 设备与系统 | WebView 与内核 | 真机结果 |
| --- | --- | --- | --- | --- |
| Android | Gradle 8.14.3、SDK 36、Kotlin 2.0.21 的 `assembleDebug` 通过 | 待记录 | 待记录 | 待验证 |
| iOS | Xcode 26.6、iOS 26.5 SDK、Swift 6、arm64 iOS 16 目标类型检查通过 | 待记录 | 待记录 | 待验证 |
| Flutter Android / iOS | 本机缺少 Flutter SDK，未编译 | 待记录 | 待记录 | 待验证 |
| uni-app App | Chrome 159.0.8154.113 模拟 uni 通道，390 × 844 触屏窗口，收到 ready、loaded 并翻至第 2 页。两种部署均核对了 DOCX、PDF、Markdown 的格式和翻页状态。未运行 App 容器 | 待记录 | 待记录 | 待验证 |

2026-12-28 在 Chromium 中补测 Android、iOS 和 uni-app 模拟通道，核对 TXT、CSV、PNG 的格式回执和单页状态。尚未在原生容器或真机中测量内存。

复测 Swift 时在 [ios](ios) 中执行以下命令。

```sh
xcrun --sdk iphoneos swiftc -typecheck -swift-version 6 -target arm64-apple-ios16.0 \
  -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" PreviewController.swift
```

### 每台设备待验证

- [ ] 从系统文件选择器逐一打开 sample.docx、sample.doc、sheet.xlsx、sheet.xls、slides.pptx、walk.ppt、report.pdf、guide.md 和一份 UTF-8 编码的 .markdown 文档。核对正文、页数或工作表、PDF 图表与 Markdown 目录，取消文件选择后旧文档仍在。
- [ ] 打开 walk.txt、records.json、traffic.csv、route.png 以及相册导出的 JPEG。检查中文编码、CSV 长表滚动、图片旋转和缩放、JSON 视图切换、切换失败保留原文。
- [ ] 私有文件凭证有效、失效和网络中断后恢复。下载中取消，快速换文档，旧任务不覆盖新结果。
- [ ] 双指缩放，横竖屏切换，翻页、切表和滚动。前后台往返以及 Web 内容进程重建后能继续使用或明确提示重选。
- [ ] 退出并重新进入，核对没有残留监听和重复事件。临近上限时测峰值、退出后的内存回收及超限后打开小文件。
