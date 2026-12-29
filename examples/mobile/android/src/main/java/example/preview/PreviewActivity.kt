package example.preview

import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

private const val origin = "https://preview.example.com"
private const val entry = "$origin/preview/index.html?native=true&blank=true"

// 切换内置示例会改写 demo 参数，但不应改变预览页地址。
private fun isPreview(url: String?) = url?.substringBefore('?') == entry.substringBefore('?')

class PreviewActivity : ComponentActivity() {
  private lateinit var page: WebView
  private var requestId = 0
  private var ready = false
  private var pending: ValueCallback<Array<Uri>>? = null
  private val choose = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
    val callback = pending
    pending = null
    // 只交给发起选择的受信页面，不把 content 地址放到页面参数中。
    val selected = uri?.takeIf { it.scheme == "content" && isPreview(page.url) }
    callback?.onReceiveValue(selected?.let { arrayOf(it) })
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    page = WebView(this)
    val panel = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setOnApplyWindowInsetsListener { view, insets ->
        @Suppress("DEPRECATION")
        view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                        insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
        insets
      }
    }
    val controls = LinearLayout(this)
    val status = TextView(this).apply { text = "正在加载" }
    fun button(label: String, action: () -> Unit) = Button(this).apply {
      text = label
      setOnClickListener { action() }
      controls.addView(this)
    }
    button("示例") { send("open", "$origin/preview/sample.docx") }
    val next = button("下一页") { send("nextPage") }
    next.isEnabled = false
    button("取消") { send("cancel") }
    controls.addView(status)
    panel.addView(controls)
    panel.addView(page, LinearLayout.LayoutParams(-1, 0, 1f))
    setContentView(panel)

    page.settings.apply {
      javaScriptEnabled = true
      allowFileAccess = false
      builtInZoomControls = true
      displayZoomControls = false
    }
    page.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
        !request.isForMainFrame || request.url.toString() != entry
    }
    page.webChromeClient = object : WebChromeClient() {
      override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>,
                                     params: FileChooserParams): Boolean {
        if (!isPreview(view.url) || pending != null) return false
        pending = callback
        try {
          // 系统选择器只授权用户选中的单个文件。格式和大小仍由页面校验。
          choose.launch(arrayOf("*/*"))
        } catch (_: android.content.ActivityNotFoundException) {
          pending = null
          callback.onReceiveValue(null)
        }
        return true
      }
    }
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      status.text = "请更新 WebView"
      return
    }
    WebViewCompat.addWebMessageListener(page, "OdpHost", setOf(origin)) { _, message, source, main, _ ->
      if (!main || source.toString().trimEnd('/') != origin || !isPreview(page.url)) return@addWebMessageListener
      val data = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
      if (data.optInt("protocol") != 1) return@addWebMessageListener
      when (data.optString("type")) {
        "ready" -> {
          ready = true
          status.text = "就绪"
        }
        "loaded" -> {
          val detail = data.optJSONObject("detail") ?: return@addWebMessageListener
          next.isEnabled = detail.optInt("pages") > 1
          status.text = detail.optString("format").uppercase()
        }
        "error" -> status.text = "打开失败"
        "cancel:result" -> status.text = "已取消"
      }
    }
    page.loadUrl(entry)
  }

  private fun send(type: String, source: String? = null) {
    if (!ready || !isPreview(page.url)) return
    val command = JSONObject().put("protocol", 1).put("requestId", ++requestId)
      .put("type", type).put("source", source)
    page.evaluateJavascript("window.odpDispatch($command)", null)
  }

  override fun onPause() {
    page.onPause()
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    page.onResume()
  }

  override fun onDestroy() {
    pending?.onReceiveValue(null)
    pending = null
    send("cancel")
    if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      WebViewCompat.removeWebMessageListener(page, "OdpHost")
    }
    page.stopLoading()
    (page.parent as? ViewGroup)?.removeView(page)
    page.destroy()
    super.onDestroy()
  }
}
