import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

export function mount(container, props) {
  const {
    src,
    openOptions,
    onReady,
    onLoaded,
    onError,
    onLog,
    onPageChange,
    onSheetChange,
    onZoomChange,
    ...options
  } = props
  const viewer = createViewer(container, options)
  viewer.on('ready', () => onReady?.(viewer))
  viewer.on('loaded', result => onLoaded?.(result))
  viewer.on('error', error => onError?.(error))
  viewer.on('log', entry => onLog?.(entry))
  viewer.on('pageChange', page => onPageChange?.(page))
  viewer.on('sheetChange', sheet => onSheetChange?.(sheet))
  viewer.on('zoomChange', zoom => onZoomChange?.(zoom))
  // 打开失败已由 error 事件提示。新文件替换旧任务时忽略取消回执。
  const open = (src, options) => viewer.open(src, options).catch(() => {})
  if (src != null) {
    open(src, openOptions)
  }
  return {
    viewer,
    update({ src, openOptions, ...display }) {
      if (Object.keys(display).length) {
        viewer.setOptions(display).catch(error => {
          if (error.name !== 'AbortError') {
            onError?.(error)
          }
        })
      }
      if (src != null) {
        open(src, openOptions)
      }
    },
    unmount: () => viewer.destroy(),
  }
}
