import { createHost } from './bridge.js'
import { createCommands } from './commands.js'
import { bindControls } from './controls.js'
import { demos } from './demos.js'
import { createOpener } from './open-document.js'
import { createView } from './viewer.js'

const initialParams = new URLSearchParams(location.search)
const lifetime = new AbortController()
const { signal } = lifetime
const host = createHost(initialParams)
const view = createView(host.notify, signal)
const opener = createOpener(view, signal)
export const { openDocument } = opener
host.connect(createCommands(view, opener, destroy), signal)
bindControls(view, opener, signal)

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

const demo = initialParams.get('demo')
const remoteUrl = initialParams.get('url')
const initialScale = initialParams.get('zoom')
view.configure({
  toolbar: initialParams.get('toolbar') !== 'false',
  sidebar: initialParams.has('sidebar') ? initialParams.get('sidebar') === 'true' : undefined,
  zoom:
    initialScale === 'fit'
      ? 'fit'
      : initialScale && Number.isFinite(+initialScale) && +initialScale > 0
        ? +initialScale
        : undefined,
})
if (initialParams.get('blank') !== 'true') {
  if (remoteUrl !== null) {
    void openDocument(
      remoteUrl,
      'text',
      undefined,
      { fileName: initialParams.get('fileName') || undefined },
      true,
    )
  } else {
    void openDocument(null, demo && Object.hasOwn(demos, demo) ? demo : 'text')
  }
}
