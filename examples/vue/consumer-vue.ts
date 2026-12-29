import { createViewer } from 'open-doc-preview'
import { DocPreview as VueViewer, type DocPreviewHandle as VueHandle } from 'open-doc-preview/vue'
import { h, shallowRef } from 'vue'

const viewer = createViewer('#host')
const vue = shallowRef<InstanceType<typeof VueViewer> | null>(null)
h(VueViewer, {
  ref: vue,
  src: '/sample.doc',
  continuous: true,
  showOpen: false,
  limits: { maxPages: 10 },
  openOptions: { timeout: 2000 },
  onReady: instance => instance.nextPage(),
  onLoaded: result => {
    if (result.format === 'md') {
      // @ts-expect-error Markdown 不分页
      result.pages.toFixed()
    }
  },
  onError: issue => issue.code,
})
const vueHandle: VueHandle | null = vue.value
vueHandle?.viewer?.zoom('fit')
vue.value?.$slots.toolbar?.({ viewer })

// @ts-expect-error Vue 组件只接受合法来源
h(VueViewer, { src: 123 })
// @ts-expect-error Vue 引用上的方法接收数字
vue.value?.viewer?.goToPage('2')
// @ts-expect-error 工具栏接收 viewer
vue.value?.$slots.toolbar?.({ viewer: 1 })
// @ts-expect-error 组件事件按名称确定回调参数
h(VueViewer, { onZoomChange: (value: string) => value })
// @ts-expect-error viewer 在组件挂载前可以为空
vue.value?.viewer.nextPage()
