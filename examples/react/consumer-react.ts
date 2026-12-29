import {
  DocPreview as ReactViewer,
  type DocPreviewHandle as ReactHandle,
} from 'open-doc-preview/react'
import { createElement, createRef, type ComponentRef } from 'react'

const react = createRef<ComponentRef<typeof ReactViewer>>()
createElement(ReactViewer, {
  ref: react,
  src: '/sample.doc',
  continuous: true,
  showOpen: false,
  limits: { maxPages: 10 },
  openOptions: { timeout: 2000 },
  onReady: instance => instance.nextPage(),
  renderToolbar: v => v.element.title,
  onLoaded: result => {
    if (result.format === 'pdf') {
      result.pages.toFixed()
    }
  },
})
const handle: ReactHandle | null = react.current
handle?.viewer?.cancel()
// @ts-expect-error React 不支持任意字符串缩放
createElement(ReactViewer, { zoom: 'large' })
// @ts-expect-error 组件引用不是 DOM 元素
createElement(ReactViewer, { ref: createRef<HTMLDivElement>() })
// @ts-expect-error React 引用可空
react.current.viewer.nextPage()
// @ts-expect-error React 实例的翻页参数是数字
react.current?.viewer?.goToPage('2')
// @ts-expect-error 组件加载事件需要文档信息
createElement(ReactViewer, { onLoaded: (page: number) => page })
