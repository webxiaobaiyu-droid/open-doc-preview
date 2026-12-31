# 原文引用接入

原文溯源用于从知识库结论跳回文档、核对一组证据，并在重新打开原件后恢复引用。浏览器本地解析，适用于静态部署。API 和引用结构的全部字段、错误码、上限及协议见 [API 参考](0.1.0.md#原文引用)。包版本沿用 0.1.0，通信协议沿用 1，引用结构的 version 固定为 1。

## 定位和保存

先由业务系统取得有权限读取的文件，再为每个内容版本分配稳定的 documentId。下面假定 file 是宿主已经取得的 File、Blob 或字节。

~~~js
import { createViewer } from 'open-doc-preview'

const viewer = createViewer('#preview', {
  baseUrl: '/preview/index.html',
  toolbar: false,
  sidebar: false,
})
const documentId = 'inspection-2026-v3'
await viewer.open(file, { documentId, fileName: '巡查报告.docx' })
const citation = await viewer.locate({
  kind: 'text',
  query: '126 人次',
  documentId,
})
const record = JSON.stringify(citation)
// 宿主将 record 与文档权限、版本和业务记录关联保存。
~~~

locate 返回的 quote 是原文中的实际写法。query 忽略大小写并按字面量匹配，加号、括号等字符不会作为正则表达式执行。prefix 和 suffix 区分大小写且必须紧邻命中内容。请保留空白和标点，使用与当前阅读器一致的正文提取方式。

重复内容需主动消歧。occurrence 在 page、prefix 和 suffix 筛选后的结果中从 1 开始计数。省略序号时多处匹配返回 CITATION_AMBIGUOUS。查无内容返回 CITATION_NOT_FOUND，给定序号超出已有匹配范围时返回 MATCH_OUT_OF_RANGE。错误不会清掉当前高亮或移动阅读位置。

~~~js
const second = await viewer.locate({
  kind: 'text', query: '126 人次', occurrence: 2, documentId,
})
const contextual = await viewer.locate({
  kind: 'text', query: '126 人次', page: 2,
  prefix: '轮渡站记录为 ', suffix: '，', documentId,
})
~~~

工作簿可直接按表名和地址定位，也可通过 text 查询显示值。后者每个可见单元格计为一处，返回 cell 引用。保存的表名和合并格左上角地址可避免以后把表序号解释为另一张工作表。

~~~js
await viewer.open(workbook, { documentId: 'traffic-v2', fileName: '客流.xlsx' })
const cell = await viewer.locate({
  kind: 'cell', sheet: '客流记录', address: '$E$11', documentId: 'traffic-v2',
})
// 图片和扫描 PDF 可按页核对，页码从 1 开始。
await viewer.open(scannedPdf, { documentId: 'scan-v1', fileName: '扫描件.pdf' })
const page = await viewer.locate({ kind: 'page', page: 2, documentId: 'scan-v1' })
~~~

单个实例同一时间只显示一份文件，使用各段示例前需打开对应的内容版本。

## 引用恢复和版本变化

~~~js
await viewer.open(originalFile, {
  documentId: 'inspection-2026-v3',
  fileName: '巡查报告.docx',
})
try {
  const restored = await viewer.restoreCitation(JSON.parse(record))
  console.log(restored.kind)
} catch (error) {
  if (error.code === 'CITATION_MISMATCH') {
    // 保留待核对记录，让用户打开正确版本或明确选择新的出处。
  } else {
    throw error
  }
}
~~~

恢复会检查 documentId、格式、偏移、原文和保存的紧邻上下文。文字分页变化也会使旧引用失效。恢复不会自动搜索相似片段。没有稳定版本号的引用通常仅在当前这次打开中有效，本地文件已有内容摘要时可沿用现有版本能力。即使文件名、大小一致，也不要跨版本复用 documentId。

整页引用只核对版本、格式和页码。单元格 quote 最多保留 4096 个 UTF-16 码元，truncated 为 true 时未保存的剩余内容不在恢复核对范围内。两者都依赖业务系统准确更换内容版本号。文本引用的 offset 是阅读器正文索引的 UTF-16 偏移，不能直接替换为文件字节偏移或知识库切片偏移。

JSON 引用记录 formatted，恢复时切换到保存时的原文或格式化视图。手动切换视图会清除现有引用。单批引用必须属于同一 JSON 视图。Word、PDF、PowerPoint 跨行和跨页的文字不插入分隔符，Markdown 则以渲染文字为准，在段落、列表项和表格单元格之间插入换行。图片和扫描页不提供 OCR。

## 核对多处证据

~~~js
const citations = await viewer.highlightCitations([
  { kind: 'text', query: '126 人次', occurrence: 1, documentId },
  { kind: 'text', query: '72 人次', occurrence: 1, documentId },
], 2)
// 两条长度可以不同，当前核对第二条。
await viewer.highlightCitations(citations, 1)
await viewer.clearCitations()
~~~

一批最多 32 项，active 默认 1，数组顺序就是 active 的计数顺序。所有目标先完成校验，再一次性替换原高亮并移动到当前引用。允许文字与整页引用混用，允许交叠文字，工作簿可包含多张表。存在错误时整个操作失败，保留原查找、引用和阅读位置。空数组与 clearCitations 一样只清除引用，不会清除独立进行的普通查找。

当前引用使用较深颜色，其余引用使用浅色，整页引用使用边框。分页文档在可见页面上绘制，滚动后会继续绘制相应引用。工作簿切表后仍显示该表的标记。Markdown、TXT 和 JSON 使用 CSS Custom Highlight 同时显示整批文字，缺少该能力的浏览器用浏览器选区显示当前引用。

## 从用户选区生成引用

~~~js
const selected = await viewer.captureCitation()
if (selected) {
  // 用户选中的原文、当前命中、选中单元格或当前页，可按业务需要保存。
  const record = JSON.stringify(selected)
}
~~~

正文选区优先于当前引用和普通查找命中，超过 4096 个码元返回 INVALID_ARGUMENT。工作簿采用选区起点，分页文档没有文字选区或当前命中时采用当前页。Markdown、TXT 和 JSON 没有选区或命中时返回 null。captureCitation 不移动视图。

成功切换文档后引用被清除，即使重新打开同一版本也需主动恢复。读取失败、取消保留原文档和标记。手动翻页、切表和缩放保留引用，新的普通查找、goToCell 和 restorePosition 清除引用。阅读位置用于恢复滚动与缩放，原文引用用于重新核对出处，两种对象分别回传各自的恢复接口。

## React、Vue 和原生宿主

React 和 Vue 的组件引用均通过 viewer 调用上述方法，Citation 和 CitationTarget 类型同时从 SDK 根入口及两个框架入口导出。组件挂载前 viewer 可能为 null，定位前需等待文件打开成功，可以在 onLoaded 或 loaded 回调中调用。卸载组件时自动销毁实例。

iframe 和原生 WebView 发送协议 1 消息。locate 的目标放在顶层 target，restoreCitation 放在顶层 citation，highlightCitations 使用顶层 citations 和 active。captureCitation 与 clearCitations 无额外字段。requestId 采用正安全整数并与回执匹配。

~~~json
{
  "protocol": 1,
  "requestId": 4,
  "type": "locate",
  "target": {
    "kind": "text",
    "query": "126 人次",
    "documentId": "inspection-2026-v3"
  }
}
~~~

引用包含正文片段、版本和位置，只通过已授权宿主的消息通道传递。宿主保存时应沿用原文档的权限，账号切换时更换 cache.namespace 或销毁 Viewer。不同 Viewer 实例的引用状态互相独立，引用可显式交给已打开同版本的另一实例恢复。SDK 不会把 query、documentId 或 quote 写入预览 URL、诊断日志或服务端报告，新接口也不会自动保存持久数据。

旧版 search 的默认第一处行为和无匹配计数保持兼容。新 SDK 需与新静态预览资源一起部署，旧页面不认识新指令时返回 INVALID_ARGUMENT。
