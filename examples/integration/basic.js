import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

export function mount(container, props) {
  const viewer = createViewer(container, props)
  viewer.on('loaded', props.onLoaded)
  viewer.on('error', props.onError)
  const open = src => viewer.open(src).catch(() => {})
  open(props.src)
  return {
    viewer,
    update({ src }) {
      open(src)
    },
    unmount: () => viewer.destroy(),
  }
}
