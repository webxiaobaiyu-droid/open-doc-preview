// 固定 4bb8c35 已有的宿主调用。只做类型检查，补充会随版本更新的 examples/*/consumer*.ts。
import preview, {
  createViewer,
  displayOptionKeys,
  type DisplayOptions,
  type OpenOptions,
  type PreviewError,
  type PreviewFormat,
  type PreviewLimits,
  type PreviewResult,
  type PreviewSource,
  type ReadingPosition,
  type SearchResult,
  type Viewer,
  type ViewerEvents,
  type ViewerOptions,
  type WatermarkOptions,
} from 'open-doc-preview'
import type {
  DocPreviewHandle as ReactHandle,
  DocPreviewProps as ReactProps,
} from 'open-doc-preview/react'
import type {
  DocPreviewHandle as VueHandle,
  DocPreviewProps as VueProps,
} from 'open-doc-preview/vue'

const formats: readonly PreviewFormat[] = [
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'pdf',
  'md',
  'txt',
  'csv',
  'png',
  'jpg',
  'gif',
  'webp',
  'bmp',
]
const limits: PreviewLimits = { allowedFormats: formats, maxPages: 5, maxCells: 20 }
const watermark: WatermarkOptions = { text: '内部', opacity: 0.2 }
const display: DisplayOptions = { toolbar: false, sidebar: undefined, showReview: true, watermark }
const options: ViewerOptions = {
  ...display,
  limits,
  baseUrl: './preview/index.html',
  readyTimeout: 5000,
  engineWaitMs: 0,
}
const openOptions: OpenOptions = { fileName: 'a.docx', documentId: 'a-v1', credentials: 'omit' }
const key: (typeof displayOptionKeys)[number] = 'toolbar'
const viewer: Viewer = preview('#host', options)
const ready: Promise<void> = createViewer(document.body).ready
const frame: HTMLIFrameElement = viewer.element

declare const source: PreviewSource
const opened: Promise<PreviewResult> = viewer.open(source, openOptions)
const again: Promise<PreviewResult> = viewer.open(new Uint8Array(10).subarray(2, 5), openOptions)
const off: () => void = viewer.on('loaded', result => {
  const loaded: ViewerEvents['loaded'] = result
  if (loaded.pages !== undefined) {
    loaded.pages.toFixed()
  } else if (loaded.sheets !== undefined) {
    loaded.sheets.map(name => name.trim())
  } else {
    loaded.warnings.join(' ')
  }
})
viewer.on('error', issue => {
  const error: PreviewError = issue
  error.code.toLowerCase()
})
viewer.on('pageChange', ({ page }) => viewer.goToPage(page))
viewer.on('sheetChange', ({ sheet }) => viewer.selectSheet(sheet))
viewer.on('zoomChange', ({ zoom }) => viewer.zoom(zoom))
const hit: Promise<SearchResult> = viewer.search('年报')
const saved: Promise<ReadingPosition> = viewer.getPosition()
const commands: Promise<void>[] = [
  viewer.prevPage(),
  viewer.nextPage(),
  viewer.goToPage(1),
  viewer.selectSheet('预算'),
  viewer.goToCell(1, 'A1'),
  viewer.zoom('fit'),
  viewer.setOptions({ [key]: true, watermark: false }),
  saved.then(position => viewer.restorePosition(position)),
  viewer.cancel(),
]
// @ts-expect-error 页码与表名的类型不同
viewer.goToPage('预算')
// @ts-expect-error readyTimeout 只在创建实例时生效
viewer.setOptions({ readyTimeout: 100 })
// @ts-expect-error 工作簿的返回值没有页数
const invalid: PreviewResult = { format: 'xlsx', engine: 'js', sheets: [], pages: 1, warnings: [] }

const props: ReactProps & VueProps = {
  src: source,
  openOptions,
  onReady: instance => instance.zoom('fit'),
  onError: issue => issue.code,
  onLoaded: result => result.format,
}
declare const handle: ReactHandle | VueHandle
const mounted: Viewer | null = handle.viewer
void [ready, frame, opened, again, hit, commands, invalid, props, mounted]
off()
const destroyed: void = viewer.destroy()
void destroyed
