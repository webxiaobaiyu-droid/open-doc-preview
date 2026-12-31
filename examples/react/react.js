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

  function renderToolbar(viewer, paged) {
    return h(
      'div',
      { className: 'preview-tools' },
      h(
        'button',
        {
          type: 'button',
          'data-next': '',
          disabled: paged === false,
          onClick: () => viewer.nextPage().catch(report),
        },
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
    const { customToolbar, paged, ...options } = props
    root.render(
      h(DocPreview, {
        ref,
        style: { height: '100%' },
        ...options,
        renderToolbar: customToolbar ? viewer => renderToolbar(viewer, paged) : undefined,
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
