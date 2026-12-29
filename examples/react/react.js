import { createElement as h, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DocPreview } from 'open-doc-preview/react'

export function mount(container, initial) {
  const root = createRoot(container)
  const ref = createRef()
  let props = {}

  function report(error) {
    if (error.name !== 'AbortError') {
      props.onError?.(error)
    }
  }

  function renderToolbar(viewer) {
    return h(
      'div',
      null,
      h(
        'button',
        { type: 'button', 'data-next': '', onClick: () => viewer.nextPage().catch(report) },
        '下一页',
      ),
      h(
        'button',
        { type: 'button', 'data-fit': '', onClick: () => viewer.zoom('fit').catch(report) },
        '适宽',
      ),
    )
  }

  function update(patch) {
    props = { ...props, ...patch }
    const { customToolbar, ...options } = props
    root.render(
      h(DocPreview, {
        ref,
        style: { height: '100%' },
        ...options,
        renderToolbar: customToolbar ? renderToolbar : undefined,
      }),
    )
  }

  update(initial)
  return {
    update,
    get viewer() {
      return ref.current?.viewer
    },
    unmount: () => root.unmount(),
  }
}
