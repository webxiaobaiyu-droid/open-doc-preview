import { createApp, h, shallowRef } from 'vue'
import { DocPreview } from 'open-doc-preview/vue'

export function mount(container, initial = {}) {
  const ref = shallowRef()
  const props = shallowRef(initial)

  function report(error) {
    if (error.name !== 'AbortError') {
      props.value.onError?.(error)
    }
  }

  function toolbar({ viewer }, paged) {
    return h('div', { class: 'preview-tools' }, [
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
    ])
  }

  const app = createApp({
    setup() {
      return () => {
        const { customToolbar, paged, ...options } = props.value
        return h(
          DocPreview,
          { ref, style: { height: '100%' }, ...options },
          customToolbar ? { toolbar: scope => toolbar(scope, paged) } : {},
        )
      }
    },
  })
  app.mount(container)
  return {
    update(patch) {
      props.value = { ...props.value, ...patch }
    },
    get viewer() {
      return ref.value?.viewer
    },
    unmount: () => app.unmount(),
  }
}
