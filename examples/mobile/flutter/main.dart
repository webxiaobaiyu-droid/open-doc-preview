import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

void main() => runApp(const MaterialApp(home: Preview()));

class Preview extends StatefulWidget {
  const Preview({super.key});

  @override
  State<Preview> createState() => _PreviewState();
}

class _PreviewState extends State<Preview> {
  static final entry = Uri.parse(
    'https://preview.example.com/preview/index.html?native=true&blank=true',
  );
  final controller = WebViewController();
  int requestId = 0;
  bool ready = false;
  bool paginated = false;
  String status = '正在加载';

  @override
  void initState() {
    super.initState();
    configure();
  }

  Future<bool> isPreview() async {
    final url = await controller.currentUrl();
    return url?.split('?').first == entry.toString().split('?').first;
  }

  Future<void> configure() async {
    await controller.setJavaScriptMode(JavaScriptMode.unrestricted);
    await controller.setNavigationDelegate(NavigationDelegate(
      onNavigationRequest: (request) =>
          request.isMainFrame && Uri.tryParse(request.url) == entry
              ? NavigationDecision.navigate
              : NavigationDecision.prevent,
    ));
    await controller.addJavaScriptChannel('OdpHost', onMessageReceived: (msg) {
      // 通道只接收受信页面的显示状态，不执行原生指令。
      if (!mounted) return;
      try {
        final event = jsonDecode(msg.message);
        if (event is! Map || event['protocol'] != 1) return;
        const labels = {
          'ready': '就绪',
          'loaded': '已打开',
          'error': '打开失败',
          'cancel:result': '已取消',
        };
        final label = labels[event['type']];
        if (label == null) return;
        setState(() {
          if (event['type'] == 'ready') ready = true;
          status = label;
          final detail = event['detail'];
          if (event['type'] == 'loaded' && detail is Map) {
            final pages = detail['pages'];
            final format = detail['format'];
            paginated = pages is int && pages > 1;
            if (format is String) status = format.toUpperCase();
          }
        });
      } on FormatException {
        return;
      }
    });
    final platform = controller.platform;
    if (platform is AndroidWebViewController) {
      await platform.setOnShowFileSelector((params) async {
        if (!(await isPreview())) return [];
        final files = await FilePicker.platform.pickFiles(
          type: FileType.custom,
          allowedExtensions: [
            'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'pdf', 'md', 'markdown',
            'txt', 'json', 'csv', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp',
          ],
          withData: false,
        );
        final path = files?.files.single.path;
        if (!mounted || path == null) return [];
        // 使用应用缓存文件，保留原文件名和扩展名。
        return [Uri.file(path).toString()];
      });
    }
    if (mounted) await controller.loadRequest(entry);
  }

  Future<void> send(String type, {String? source}) async {
    if (!ready || !(await isPreview()) || !mounted) {
      return;
    }
    final json = jsonEncode({
      'protocol': 1,
      'requestId': ++requestId,
      'type': type,
      if (source != null) 'source': source,
    });
    await controller.runJavaScript('void window.odpDispatch($json)');
  }

  @override
  void dispose() {
    controller.removeJavaScriptChannel('OdpHost');
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(status),
      actions: [
        TextButton(
          onPressed: ready
              ? () => send('open', source: entry.resolve('sample.docx').toString())
              : null,
          child: const Text('示例'),
        ),
        TextButton(
          onPressed: ready && paginated ? () => send('nextPage') : null,
          child: const Text('下一页'),
        ),
        TextButton(
          onPressed: ready ? () => send('cancel') : null,
          child: const Text('取消'),
        ),
      ],
    ),
    body: SafeArea(child: WebViewWidget(controller: controller)),
  );
}
