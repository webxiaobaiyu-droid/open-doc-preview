# Flutter WebView 示例

示例面向 Flutter 的 Android 和 iOS 应用。先按[移动端部署说明](mobile/README.md)部署整份预览资源，然后在本机创建项目。

```sh
flutter create --platforms=android,ios doc_preview
cd doc_preview
flutter pub add 'webview_flutter:^4.10.0' 'webview_flutter_android:^4.2.0' 'file_picker:^8.3.7'
```

用 [main.dart](mobile/flutter/main.dart) 替换 `lib/main.dart`，修改 `entry` 的站点域名。在 `android/app/src/main/AndroidManifest.xml` 的 `manifest` 下加入网络权限。

```xml
<uses-permission android:name="android.permission.INTERNET" />
```

执行 `flutter analyze` 和 `flutter run`。页面加载前注册 `OdpHost`，收到 ready 后可使用原生示例、下一页和取消按钮。在网页点「打开文件」，Android 使用 `setOnShowFileSelector` 将用户选取的文件缓存路径转成 URI，iOS 使用系统文件面板。Android 需要预留临时副本的存储空间。离开页面后解除消息通道。应用管理缓存文件时，请等预览释放文件后再清理。

只在专用受信页面开启通道。示例只从通道读取界面状态。私有文件与设备测试项目见[真机验收表](mobile/README.md#验证记录)。本机未安装 Flutter SDK，依赖组合、文件选择和两端运行均待验证。
