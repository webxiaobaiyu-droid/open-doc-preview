import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

export function mount(container, props) {
  const viewer = createViewer(container, props)
  viewer.on('loaded', props.onLoaded)
  viewer.on('error', props.onError)
  // 打开失败已由 error 事件提示。新文件替换旧任务时忽略取消回执。
  const open = (src, options) => viewer.open(src, options).catch(() => {})
  open(props.src, props.openOptions)
  return {
    viewer,
    update({ src, openOptions, ...display }) {
      if (Object.keys(display).length) {
        viewer.setOptions(display).catch(props.onError)
      }
      if (src != null) {
        open(src, openOptions)
      }
    },
    unmount: () => viewer.destroy(),
  }
}
