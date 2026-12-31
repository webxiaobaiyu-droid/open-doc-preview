import {
  createViewer,
  displayOptionKeys,
  type OpenOptions,
  type Viewer,
  type PreviewSource,
  type ViewerOptions,
  type ViewerEvents,
  type DisplayOptions,
  type CacheOptions,
  type PreviewError,
} from './index.js'

export interface BindingProps extends DisplayOptions {
  baseUrl?: ViewerOptions['baseUrl']
  title?: ViewerOptions['title']
  readyTimeout?: ViewerOptions['readyTimeout']
  /** 下次 src 或文件名变化时使用，可提供下载请求头和单次限制。 */
  openOptions?: OpenOptions | undefined
  /** 更新时打开新文档，清空时取消正在读取的文件。 */
  src?: PreviewSource | null | undefined
  fileName?: string | undefined
}

export interface DocPreviewHandle {
  /** 组件挂载后可用。初始化失败时为 null。 */
  readonly viewer: Viewer | null
}

export type ComponentEvents = Omit<ViewerEvents, 'ready'> & { ready: Viewer }

export type Callbacks = {
  [K in keyof ComponentEvents as `on${Capitalize<K>}`]?: (value: ComponentEvents[K]) => void
}

export type Binding = ReturnType<typeof bindViewer>

// 保存上次传入的值，响应式对象原地更新后仍能识别用户切换。
function cacheSnapshot(cache: CacheOptions, previous?: CacheOptions) {
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) {
    return cache
  }
  const keys = Object.keys(cache) as (keyof CacheOptions)[]
  if (
    previous &&
    keys.length === Object.keys(previous).length &&
    keys.every(key => cache[key] === previous[key])
  ) {
    return previous
  }
  return { ...cache }
}

// 只比较接入属性。宿主重绘、替换回调或工具栏内容时，保留当前页和正在读取的文件。
export function bindViewer(
  host: HTMLElement,
  callbacks: () => Callbacks,
  setViewer: (viewer: Viewer | null) => void,
) {
  let viewer: Viewer | null = null
  let previous: BindingProps | undefined
  let ready = false

  function update(props: BindingProps, customToolbar: boolean) {
    const { baseUrl, src, title, readyTimeout, openOptions } = props
    const fileName = props.fileName ?? openOptions?.fileName
    const options: ViewerOptions = { baseUrl }
    if (title !== undefined) {
      options.title = title
    }
    if (readyTimeout !== undefined) {
      options.readyTimeout = readyTimeout
    }
    for (const key of displayOptionKeys) {
      if (props[key] !== undefined) {
        Object.assign(options, { [key]: props[key] })
      }
    }
    if (props.watermark !== undefined) {
      options.watermark = props.watermark
    }
    if (props.cache !== undefined) {
      options.cache = cacheSnapshot(props.cache, previous?.cache)
    }
    if (props.limits) {
      options.limits = props.limits
    }
    if (customToolbar) {
      options.toolbar = false
    }
    const changed = src !== previous?.src || fileName !== previous?.fileName
    const create =
      !previous ||
      props.cache?.namespace !== previous.cache?.namespace ||
      baseUrl !== previous.baseUrl ||
      title !== previous.title ||
      readyTimeout !== previous.readyTimeout ||
      (!viewer && ((!!src && changed) || options.cache !== previous.cache))
    const current = viewer
    function report(error: PreviewError) {
      // 初始化错误已通过 SDK 事件转发，卸载后的指令结果也无需再通知宿主。
      if (ready && current === viewer && error.name !== 'AbortError') {
        callbacks().onError?.(error)
      }
    }
    if (create) {
      viewer?.destroy()
      ready = false
      try {
        viewer = createViewer(host, options)
      } catch (error) {
        // 无法创建 iframe 时没有 SDK 事件。保留失败地址，等待宿主更正后再初始化。
        viewer = null
        previous = { src, fileName, ...options }
        setViewer(null)
        callbacks().onError?.(
          Object.assign(error instanceof Error ? error : Error(String(error)), {
            code: 'INVALID_ARGUMENT',
          }),
        )
        return
      }
      setViewer(viewer)
      const instance = viewer
      instance.on('ready', () => {
        if (instance !== viewer) {
          return
        }
        ready = true
        callbacks().onReady?.(instance)
      })
      instance.on('loaded', value => callbacks().onLoaded?.(value))
      instance.on('log', value => callbacks().onLog?.(value))
      instance.on('error', value => {
        if (instance !== viewer) {
          return
        }
        // 初始化超时后 SDK 会销毁 iframe。保留上次输入，等宿主显式换文件再试。
        if (!ready && (value.code === 'READY_TIMEOUT' || value.code === 'INVALID_ARGUMENT')) {
          viewer = null
          setViewer(null)
        }
        callbacks().onError?.(value)
      })
      instance.on('pageChange', value => callbacks().onPageChange?.(value))
      instance.on('sheetChange', value => callbacks().onSheetChange?.(value))
      instance.on('zoomChange', value => callbacks().onZoomChange?.(value))
    } else if (!viewer) {
      return
    } else {
      // 只提交变更项，防止切换侧栏时覆盖用户手动调整的缩放值。
      const changes: DisplayOptions = {}
      for (const key of [...displayOptionKeys, 'limits', 'watermark', 'cache'] as const) {
        if (options[key] !== previous?.[key]) {
          Object.assign(changes, { [key]: options[key] })
        }
      }
      if (Object.keys(changes).length) {
        viewer.setOptions(changes).catch(report)
      }
    }
    if (create || changed) {
      if (src != null && src !== '') {
        // SDK 已通过 error 事件报告打开失败，取消和替换文件也会使 Promise 拒绝。
        viewer.open(src, { ...openOptions, fileName }).catch(() => {})
      } else if (!create && previous?.src != null) {
        viewer.cancel().catch(report)
      }
    }
    previous = { src, fileName, ...options }
  }

  return {
    update,
    get viewer() {
      return viewer
    },
    destroy() {
      viewer?.destroy()
      viewer = null
      previous = undefined
    },
  }
}
