# 回归样本与已有覆盖

编号与 `tests/compatibility/samples.mjs` 中的固定顺序一致。以下文件均来自现有仓库或现有构建生成器。软件导出样本使用原创、虚构内容，保留真实容器结构，支持重复读取。它们的覆盖范围由具体文件决定。

| 编号 | 来源与文件 | 预期 | 最多警告 | 本轮作用 |
| ---: | --- | --- | ---: | --- |
| 1 | `fixtures/word/patrol.doc`，构建为 `sample.doc` | 2 页 | 0 | LibreOffice 导出的 Word 97，分页与中文正文 |
| 2 | `fixtures/excel/river.xls`，构建为 `sheet.xls` | 2 张可见表 | 1 | Calc 导出的 BIFF8，隐藏表、公式、合并、日期 |
| 3 | `fixtures/excel/objects.xls` | 3 张可见表 | 2 | Calc 导出的工作簿，图片、对象与图表降级 |
| 4 | `fixtures/powerpoint/walk.ppt.gz`，构建解压为 `walk.ppt` | 3 页 | 1 | LibreOffice 导出的 PPT，备注与文档摘要图 |
| 5 | `fixtures/pdf/mixed.pdf` | 3 页 | 1 | 固定 Chromium 导出的中文、旋转文本、扫描图像混排 PDF |
| 6 | `fixtures/word/sample.mjs` → `sample.docx` | 3 页 | 0 | 现有生成器中的正文、分页与图表 |
| 7 | `fixtures/word/table.mjs` → `table.docx` | 3 页 | 0 | 横向纸张与跨页表格 |
| 8 | `fixtures/word/illustrated.mjs` → `illustrated.docx` | 2 页 | 0 | 图片、表格和中文排版 |
| 9 | `fixtures/excel/sheet.mjs` → `sheet.xlsx` | 3 张可见表 | 0 | 生成的 OOXML 工作簿 |
| 10 | `fixtures/powerpoint/pptx.mjs` → `slides.pptx` | 3 页 | 0 | 生成的 OOXML 幻灯片 |
| 11 | `fixtures/powerpoint/pptx-objects.mjs` → `objects.pptx` | 3 页 | 0 | 形状、表格与图表对象 |
| 12 | `fixtures/pdf/pdf.mjs` → `report.pdf` | 3 页 | 0 | 标准字体、矢量与文档导航 |
| 13 | `fixtures/attachments/guide.md` | 连续阅读 | 0 | Markdown 正文与 Worker 依赖 |
| 14 | `fixtures/attachments/walk.txt` | 连续阅读 | 0 | 纯文本附件 |
| 15 | `fixtures/attachments/records.json` | 连续阅读 | 0 | JSON 附件 |
| 16 | `fixtures/attachments/traffic.csv` | 1 张表 | 0 | CSV 附件 |
| 17 | `fixtures/art/route.png` | 1 页 | 0 | 独立图片 |
| 18 | `fixtures/pdf/password.pdf` | 拒绝，`PASSWORD_REQUIRED` | 不适用 | 固定加密 PDF 负向用例 |

警告数量来自当前 SDK 的返回结果。新增警告会导致仓库样本回归失败，已有警告仍显示在报告中。这个基线限制无意间扩大降级范围，不保证警告涉及的内容已经实现。

本轮检查复用了以下已有能力。原浏览器专项用例继续由主验收流程运行。

| 现有入口 | 已有覆盖 | 本轮新增 |
| --- | --- | --- |
| `tests/browser/browser.mjs` 与 `formats.mjs` | Chrome、Firefox、WebKit 分组，格式切换、非法文件、读盘前容量检查、拖放与错误保留旧视图 | 独立批量样本报告、真实导出文件清单、自选目录、匿名化和固定退出码 |
| `tests/browser/pdf/` | 中文混排、旋转页、扫描图、密码拒绝、文字选择与导航 | 在多浏览器样本清单中持续回归已有 PDF |
| `tests/browser/word/`、`excel/`、`powerpoint/` | 各格式布局、对象、查找、容量及降级专项检查 | 使用构建 SDK 走真实本地 File 打开与导航 |
| `examples/mobile/device-check/` | 320 像素窗口、六项续读与缓存检查、命名空间隔离、存储配额降级、下载 JSON | 设备信息、八项人工检查、峰值、真机确认、模拟来源标记和记录汇总 |
| `examples/mobile/README.md` | Android、iOS、Flutter、uni-app 接入说明和已有待验表 | 在本目录报告中明确保留各端真机待验证状态 |

仓库目前没有与这些内容逐项对应的 Microsoft Office 导出 DOCX、XLSX、PPTX 原件和参考渲染。本轮没有补造这一类通过结论。JPG、JPEG、GIF、WebP、BMP 和 `.markdown` 别名继续由已有浏览器专项覆盖，自选目录也支持这些扩展名。本轮固定清单中的独立图片只有 PNG。
