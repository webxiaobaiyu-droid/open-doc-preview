import {
  createElement as h,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Viewer } from '@open-doc-preview/sdk'
import {
  bindViewer,
  type Binding,
  type BindingProps,
  type Callbacks,
  type DocPreviewHandle,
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

export interface DocPreviewProps extends BindingProps, Callbacks {
  className?: string
  style?: CSSProperties
  renderToolbar?: (viewer: Viewer) => ReactNode
}

export const DocPreview = forwardRef<DocPreviewHandle, DocPreviewProps>(
  function DocPreview(props, ref) {
    const { className, style, renderToolbar } = props
    const host = useRef<HTMLDivElement>(null)
    const binding = useRef<Binding | null>(null)
    const callbacks = useRef(props)
    const [viewer, setViewer] = useState<Viewer | null>(null)

    useImperativeHandle(
      ref,
      () => ({
        get viewer() {
          return binding.current?.viewer ?? null
        },
      }),
      [],
    )

    useEffect(() => {
      if (!host.current) {
        return
      }
      const active = bindViewer(host.current, () => callbacks.current, setViewer)
      binding.current = active
      return () => {
        active.destroy()
        binding.current = null
      }
    }, [])

    useEffect(() => {
      callbacks.current = props
      binding.current?.update(props, !!renderToolbar)
    })

    return h(
      'div',
      {
        className,
        style: { display: 'flex', flexDirection: 'column', height: '100%', ...style },
      },
      viewer && renderToolbar ? renderToolbar(viewer) : null,
      h('div', { ref: host, style: { flex: 1, minHeight: 0 } }),
    )
  },
)
