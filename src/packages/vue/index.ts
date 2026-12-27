import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  shallowRef,
  type PropType,
  type SlotsType,
  type VNode,
} from 'vue'
import type { Viewer } from '../../sdk/index.js'
import {
  bindViewer,
  type Binding,
  type BindingProps,
  type Callbacks,
  type DocPreviewHandle,
  type ComponentEvents,
} from '../binding.js'

export type { DocPreviewHandle }

export type DocPreviewProps = BindingProps & Callbacks

export const DocPreview = defineComponent({
  expose: ['viewer'],
  name: 'DocPreview',
  props: {
    src: [String, Object] as PropType<BindingProps['src']>,
    fileName: String,
    baseUrl: String,
    toolbar: { type: Boolean, default: true },
    sidebar: { type: Boolean, default: undefined },
    zoom: [Number, String] as PropType<BindingProps['zoom']>,
  },
  slots: Object as SlotsType<{ toolbar?: (scope: { viewer: Viewer }) => VNode[] }>,
  emits: {
    ready: (value: ComponentEvents['ready']) => value != null,
    loaded: (value: ComponentEvents['loaded']) => value != null,
    error: (value: ComponentEvents['error']) => value != null,
    pageChange: (value: ComponentEvents['pageChange']) => value != null,
    sheetChange: (value: ComponentEvents['sheetChange']) => value != null,
    zoomChange: (value: ComponentEvents['zoomChange']) => value != null,
  },
  setup(props, { slots, emit }) {
    const host = shallowRef<HTMLDivElement | null>(null)
    const viewer = shallowRef<Viewer | null>(null)
    let binding: Binding | undefined

    const update = () => binding?.update(props, !!slots.toolbar)
    onMounted(() => {
      if (!host.value) {
        return
      }
      binding = bindViewer(
        host.value,
        () => ({
          onReady: value => emit('ready', value),
          onLoaded: value => emit('loaded', value),
          onError: value => emit('error', value),
          onPageChange: value => emit('pageChange', value),
          onSheetChange: value => emit('sheetChange', value),
          onZoomChange: value => emit('zoomChange', value),
        }),
        value => {
          viewer.value = value
        },
      )
      update()
    })
    onUpdated(update)
    onBeforeUnmount(() => binding?.destroy())

    return { viewer, host }
  },
  render() {
    return h('div', { style: { display: 'flex', flexDirection: 'column', height: '100%' } }, [
      this.viewer && this.$slots.toolbar ? this.$slots.toolbar({ viewer: this.viewer }) : null,
      h('div', { ref: 'host', style: { flex: 1, minHeight: 0 } }),
    ])
  },
})
