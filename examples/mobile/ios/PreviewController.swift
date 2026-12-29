import UIKit
import WebKit

// WKUserContentController 强持有消息处理器。通过弱引用让退出后的控制器及时释放。
private final class PreviewHandler: NSObject, WKScriptMessageHandler {
  weak var owner: PreviewController?

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    owner?.receive(message)
  }
}

final class PreviewController: UIViewController, WKNavigationDelegate {
  private let entry = URL(string: "https://preview.example.com/preview/index.html?native=true&blank=true")!
  private let page = WKWebView()
  private let nextButton = UIButton(type: .system)
  private let status = UILabel()
  private var isPreview: Bool {
    guard let url = page.url else { return false }
    return url.scheme == entry.scheme && url.host == entry.host && url.port == entry.port
      && url.path == entry.path
  }
  private var ready = false
  private var nextID = 0

  override func viewDidLoad() {
    super.viewDidLoad()
    let handler = PreviewHandler()
    handler.owner = self
    page.configuration.userContentController.add(handler, name: "OdpHost")
    page.navigationDelegate = self
    // 页面内的「打开文件」使用系统文件面板，保留点击手势和原生授权。
    let sample = UIButton(type: .system)
    sample.setTitle("示例", for: .normal)
    sample.addAction(UIAction { [weak self] _ in
      guard let self else { return }
      let url = URL(string: "sample.docx", relativeTo: self.entry)!
      self.send("open", ["source": url.absoluteString])
    }, for: .touchUpInside)
    nextButton.isEnabled = false
    nextButton.setTitle("下一页", for: .normal)
    nextButton.addAction(UIAction { [weak self] _ in self?.send("nextPage") }, for: .touchUpInside)
    let cancel = UIButton(type: .system)
    cancel.setTitle("取消", for: .normal)
    cancel.addAction(UIAction { [weak self] _ in self?.send("cancel") }, for: .touchUpInside)
    status.text = "正在加载"
    let bar = UIStackView(arrangedSubviews: [sample, nextButton, cancel, status])
    bar.distribution = .fillEqually
    let stack = UIStackView(arrangedSubviews: [bar, page])
    stack.axis = .vertical
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.backgroundColor = .systemBackground
    view.addSubview(stack)
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      bar.heightAnchor.constraint(equalToConstant: 44),
      stack.topAnchor.constraint(equalTo: safe.topAnchor),
      stack.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
    ])
    page.load(URLRequest(url: entry))
  }

  fileprivate func receive(_ message: WKScriptMessage) {
    guard message.webView === page, message.frameInfo.isMainFrame,
          message.frameInfo.securityOrigin.protocol == "https",
          message.frameInfo.securityOrigin.host == entry.host,
          isPreview, let text = message.body as? String,
          let event = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
          event["protocol"] as? Int == 1 else { return }
    switch event["type"] as? String {
    case "ready":
      ready = true
      status.text = "就绪"
    case "loaded":
      guard let detail = event["detail"] as? [String: Any] else { return }
      status.text = (detail["format"] as? String)?.uppercased()
      nextButton.isEnabled = (detail["pages"] as? Int ?? 0) > 1
    case "error": status.text = "打开失败"
    case "cancel:result": status.text = "已取消"
    default: break
    }
  }

  private func send(_ type: String, _ payload: [String: Any] = [:]) {
    guard ready, isPreview else { return }
    nextID += 1
    var command = payload
    command["protocol"] = 1
    command["requestId"] = nextID
    command["type"] = type
    // 通过参数传递，文件名和 URL 不参与拼接脚本。
    page.callAsyncJavaScript("window.odpDispatch(command)", arguments: ["command": command],
                             in: nil, in: .page, completionHandler: nil)
  }

  func webView(_ webView: WKWebView,
               decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
    navigationAction.targetFrame?.isMainFrame == true && navigationAction.request.url == entry
      ? .allow : .cancel
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    ready = false
    nextButton.isEnabled = false
    status.text = "请重选"
    page.load(URLRequest(url: entry))
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    // 系统文件面板也会覆盖页面，只有真正退出时才撤销桥接。
    if isMovingFromParent || isBeingDismissed || navigationController?.isBeingDismissed == true {
      send("cancel")
      page.configuration.userContentController.removeScriptMessageHandler(forName: "OdpHost")
      page.stopLoading()
    }
  }
}
