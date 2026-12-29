import defaultViewer, { createViewer, type Viewer, type PreviewResult } from 'open-doc-preview'

// 在独立安装目录中编译。保留调用点的上下文推断，避免手写回调参数类型遮蔽声明退化。
const viewer = createViewer('#host', {
  zoom: 'fit',
  continuous: true,
  pageGap: 16,
  preloadPx: 160,
  limits: { fileLimitsMiB: { docx: 20 } },
})
void viewer.setOptions({
  continuous: false,
  limits: { maxPages: 10, allowedFormats: ['pdf', 'docx'] },
})
// @ts-expect-error 文件大小按数字 MiB 传入
void viewer.setOptions({ limits: { fileLimitsMiB: { pdf: '10' } } })
// @ts-expect-error 仅支持已注册的格式
void viewer.open('/a.pdf', { limits: { allowedFormats: ['html'] } })
// @ts-expect-error 即使是分页文档也不应出现 sheets 字段
const resultWithSheets: PreviewResult = {
  format: 'pdf',
  engine: 'js',
  pages: 2,
  sheets: undefined,
  warnings: [],
}
void resultWithSheets
const other: Viewer = defaultViewer(document.body)
const unsubscribe: () => void = viewer.on('loaded', result => {
  if (result.format === 'xlsx' || result.format === 'xls') {
    result.sheets.map(name => name.trim())
    // @ts-expect-error 工作簿没有页数
    result.pages.toFixed()
  } else if (result.format === 'md') {
    const engine: 'js' = result.engine
    console.log(engine, result.warnings.join(' '))
    // @ts-expect-error Markdown 连续阅读，没有页数
    result.pages.toFixed()
    // @ts-expect-error Markdown 没有工作表
    result.sheets.join(' ')
  } else if (result.format === 'pdf') {
    const engine: 'js' = result.engine
    console.log(engine, result.pages.toFixed())
  } else if (result.pages !== undefined) {
    // 新格式也可能是工作表或连续阅读，先检查页数。
    result.pages.toFixed()
  }
})
viewer.on('ready', () => console.log(viewer.element.src))
viewer.on('error', error => console.error(error.code))
viewer.on('pageChange', detail => {
  viewer.goToPage(detail.total)
  // @ts-expect-error 页码事件没有表名
  console.log(detail.name)
})
viewer.on('sheetChange', ({ name }) => viewer.selectSheet(name))
viewer.on('zoomChange', ({ zoom }) => console.log(zoom.toFixed()))
const opened: Promise<PreviewResult> = viewer.open(new ArrayBuffer(0), {
  fileName: 'file.doc',
  credentials: 'omit',
})
for (const source of [
  new URL('https://example.org/a.doc'),
  new Blob(),
  new File([], 'a.doc'),
  new Uint8Array(),
  new DataView(new ArrayBuffer(2)),
  new File([], '手记.markdown'),
  '/report.pdf',
  '/a.doc',
]) {
  viewer.open(source, { headers: { Accept: '*/*' }, timeout: 5000 }).then(result => {
    result.warnings.join(' ')
    // @ts-expect-error 成功结果不含错误码
    console.log(result.code)
  })
}
const done: Promise<void> = viewer.setOptions({ sidebar: true, zoom: 125 })
void viewer.open('/report.docx', { documentId: 'report-v3' })
void viewer.search('年报', 2).then(hit => hit.page?.toFixed())
void viewer.goToCell('预算', 'C3')
void viewer.getPosition().then(position => viewer.restorePosition(position))
// @ts-expect-error 序号从 1 开始，不能传入字符串
void viewer.search('年报', '2')
// @ts-expect-error 仅有页码无法验证文档版本
void viewer.restorePosition({ page: 1 })
void [done, opened, other, unsubscribe]
// @ts-expect-error 非法文件输入
viewer.open(42)
// @ts-expect-error 凭据必须使用 RequestCredentials
viewer.open('/a.doc', { credentials: 'yes' })
// @ts-expect-error 非法事件名
viewer.on('load', () => {})
// @ts-expect-error 回调参数与事件不匹配
viewer.on('sheetChange', (value: number) => console.log(value))
// @ts-expect-error 页码必须为数字
viewer.goToPage('1')
// @ts-expect-error 翻页没有文档返回值
const mismatch: Promise<PreviewResult> = viewer.nextPage()
// @ts-expect-error 请求头的值必须是字符串
viewer.open('/a.doc', { headers: { Accept: 1 } })
// @ts-expect-error 控制栏配置不接受字符串
createViewer('#host', { toolbar: 'false' })
// @ts-expect-error 文件打开参数不能当作显示选项
viewer.setOptions({ fileName: 'x.doc' })
// @ts-expect-error 不接受文档外的任意缩放模式
viewer.zoom('page')
