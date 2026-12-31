# 给网页加上文档预览

让读者在当前页面打开一份文档，先读正文，碰到感兴趣的段落再放大。下面用 **Open Doc Preview** 搭一个本地阅读区，再给它加上[文件选择](#打开本地文件)和[阅读进度](#显示阅读进度)。

> 本例只用浏览器读取文件。打开本地文档时，内容不会上传到服务器。

## 准备阅读区

先在仓库根目录执行 `pnpm pack`，在业务项目中安装生成的本地安装包。把包内的 `web/` 整个目录复制到网站的 `/preview/` 路径，通过 HTTP 服务访问页面。

```html
<label>挑选文档 <input id="file" type="file" /></label>
<output id="progress"></output>
<div id="reader" style="height: 75vh"></div>
```

给容器留出明确的高度。示例中的 `75vh` 表示阅读区占可见窗口高度的四分之三。

## 打开本地文件

在页面加载完成后，用项目的前端构建工具引入 SDK。选择文件就能预览，选错文件可以直接换一份。

```js
import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

const reader = createViewer('#reader', {
  baseUrl: '/preview/index.html',
  zoom: 'fit',
})
const progress = document.querySelector('#progress')
document.querySelector('#file').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  try {
    const result = await reader.open(file)
    progress.value = result.pages ? '共 ' + result.pages + ' 页' : file.name
  } catch (error) {
    if (error.name !== 'AbortError') progress.value = error.message
  }
}
```

### 试一试

- [x] 选取一份本地文档，观察它在阅读区里的位置。
- [ ] 缩小窗口，看看正文如何适应新的宽度。
- [ ] 试着搜索一段跨过**加粗文字**的短语。

## 显示阅读进度

每种文件都有适合自己的阅读方式。翻页时可以显示当前位置，切换工作表时可以显示表名。

| 阅读方式 | 适用文档 | 显示内容 |
| :--- | :--- | ---: |
| 分页 | Word、PowerPoint、PDF | 页码 / 总页数 |
| 工作表 | Excel | 表名 |
| 连续滚动 | Markdown | 文件名 |

```js
reader.on('pageChange', ({ page, total }) => {
  progress.value = page + ' / ' + total
})
reader.on('sheetChange', ({ name }) => {
  progress.value = name
})
```

### 试一试

1. 打开一份多页文档，跳到最后一页。
2. 再选一份工作簿，切换工作表，核对表名。
3. 关闭阅读区时调用 `reader.destroy()`，释放占用的资源。

---

[回到开头](#给网页加上文档预览) · [回到操作清单](#试一试-1)
