import {
  createSettings,
  loadDeployment,
  urlOptions,
  type Deployment,
  type Settings,
} from './config/config.js'
import { byId } from './ui/dom.js'
import { createHost } from './bridge/bridge.js'
import { createCommands } from './bridge/commands.js'
import { bindControls } from './ui/controls.js'
import { demos, demoAllowed } from './ui/demos.js'
import { createOpener, type Opener } from './documents/open-document.js'
import { hideBootLoading } from './documents/loading.js'
import { createView } from './viewer.js'
import { initStorage } from './features/storage/local-settings.js'
import { initReporting } from './features/diagnostics/report.js'
import { bindLocalPanel } from './features/storage/local-panel.js'

const initialParams = new URLSearchParams(location.search)
const lifetime = new AbortController()
const { signal } = lifetime
async function startup(): Promise<Opener['openDocument']> {
  let deployment: Deployment
  let settings: Settings
  try {
    deployment = await loadDeployment()
    settings = createSettings(deployment, urlOptions(initialParams))
  } catch {
    hideBootLoading()
    const error = byId('error')
    byId('errorTitle').textContent = '无法启动预览'
    const retry = byId('dismiss')
    retry.textContent = '重新加载'
    retry.title = '重新加载'
    retry.setAttribute('aria-label', '重新加载')
    retry.onclick = () => location.reload()
    error.textContent = '预览配置加载失败，请检查 config.json 和启动参数'
    error.hidden = false
    return () =>
      Promise.resolve({
        error: { name: 'Error', code: 'INVALID_CONFIG', message: '预览配置无效' },
      })
  }

  const host = createHost(initialParams, deployment.parents)
  initStorage(host.standalone, host.origin, deployment.display.cache)
  initReporting(deployment.diagnosticReport)
  const view = createView(host.notify, signal, settings, host.standalone)
  const opener = createOpener(view, signal, settings, host.standalone)
  const { openDocument } = opener
  bindControls(view, opener, signal, settings)
  view.configure(settings.display)
  bindLocalPanel(settings, opener, signal, host.standalone)
  host.connect(createCommands(view, opener, destroy), signal)

  function destroy() {
    if (signal.aborted) {
      return
    }
    lifetime.abort()
    view.destroy()
    document.body.replaceChildren()
  }
  window.addEventListener(
    'pagehide',
    event => {
      if (!event.persisted) {
        destroy()
      }
    },
    { signal },
  )

  const requested = initialParams.get('demo')
  const demo = requested ?? deployment.demo
  const remoteUrl = initialParams.get('url')
  const blank = initialParams.has('blank')
    ? initialParams.get('blank') === 'true'
    : deployment.blank && requested === null && remoteUrl === null
  if (!blank) {
    if (remoteUrl !== null) {
      void openDocument(
        remoteUrl,
        'text',
        undefined,
        { fileName: initialParams.get('fileName') || undefined },
        true,
      )
    } else {
      const name = Object.hasOwn(demos, demo) ? demo : 'text'
      if (requested !== null || demoAllowed(name, settings.limits().allowedFormats)) {
        void openDocument(null, name)
      }
    }
  }
  opener.ready()
  return openDocument
}
export const openDocument = await startup()
