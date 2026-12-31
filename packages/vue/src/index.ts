import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  shallowRef,
  toRaw,
  watch,
  type PropType,
  type SlotsType,
  type VNode,
} from 'vue'
import type { Viewer } from '@open-doc-preview/sdk'
import {
  bindViewer,
  type Binding,
  type BindingProps,
  type Callbacks,
  type DocPreviewHandle,
  type ComponentEvents,
} from '@open-doc-preview/sdk/binding'

export type { DocPreviewHandle }
export type {
  Citation,
  CitationTarget,
  CacheOptions,
  CacheInfo,
  CacheTarget,
  HistoryEntry,
  DiagnosticEntry,
  DiagnosticLevel,
} from '@open-doc-preview/sdk'

export type DocPreviewProps = BindingProps & Callbacks

export const DocPreview = defineComponent({
  expose: ['viewer'],
  name: 'DocPreview',
  props: {
    src: [String, Object] as PropType<BindingProps['src']>,
    fileName: String,
    baseUrl: String,
    title: String,
    readyTimeout: Number,
    logLevel: String as PropType<BindingProps['logLevel']>,
    openOptions: Object as PropType<BindingProps['openOptions']>,
    limits: Object as PropType<BindingProps['limits']>,
    continuous: { type: Boolean, default: undefined },
    pageGap: Number,
    preloadPx: Number,
    timeout: Number,
    engineWaitMs: Number,
    layoutSliceMs: Number,
    cache: Object as PropType<BindingProps['cache']>,
    showSettings: { type: Boolean, default: undefined },
    showHistory: { type: Boolean, default: undefined },
    showDemos: { type: Boolean, default: undefined },
    watermark: {
      type: [Boolean, Object] as PropType<BindingProps['watermark']>,
      default: undefined,
    },
    showReview: { type: Boolean, default: undefined },
    showOpen: { type: Boolean, default: undefined },
    allowDrop: { type: Boolean, default: undefined },
    showSearch: { type: Boolean, default: undefined },
    showPrint: { type: Boolean, default: undefined },
    showFullscreen: { type: Boolean, default: undefined },
    toolbar: { type: Boolean, default: undefined },
    sidebar: { type: Boolean, default: undefined },
    zoom: [Number, String] as PropType<BindingProps['zoom']>,
  },
  slots: Object as SlotsType<{ toolbar?: (scope: { viewer: Viewer }) => VNode[] }>,
  emits: {
    ready: (value: ComponentEvents['ready']) => value != null,
    loaded: (value: ComponentEvents['loaded']) => value != null,
    log: (value: ComponentEvents['log']) => value != null,
    error: (value: ComponentEvents['error']) => value != null,
    pageChange: (value: ComponentEvents['pageChange']) => value != null,
    sheetChange: (value: ComponentEvents['sheetChange']) => value != null,
    zoomChange: (value: ComponentEvents['zoomChange']) => value != null,
  },
  setup(props, { slots, emit }) {
    const host = shallowRef<HTMLDivElement | null>(null)
    const viewer = shallowRef<Viewer | null>(null)
    let binding: Binding | undefined

    // postMessage 不能克隆 Vue 的响应式代理。
    const update = () =>
      binding?.update(
        {
          ...props,
          watermark: toRaw(props.watermark),
          limits: toRaw(props.limits),
          cache: toRaw(props.cache),
          openOptions: toRaw(props.openOptions),
        },
        !!slots.toolbar,
      )
    onMounted(() => {
      if (!host.value) {
        return
      }
      binding = bindViewer(
        host.value,
        () => ({
          onReady: value => emit('ready', value),
          onLoaded: value => emit('loaded', value),
          onLog: value => emit('log', value),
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
    // 原地更改响应式 cache 的字段时，组件本身未必发生重绘。
    watch(
      () => props.cache,
      (cache, previous) => {
        if (cache === previous) {
          update()
        }
      },
      { deep: true, flush: 'post' },
    )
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
