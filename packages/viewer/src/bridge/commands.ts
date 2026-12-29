import { failure } from '@open-doc-preview/core/errors'
import type { Command } from '@open-doc-preview/sdk/protocol'
import type { View } from '../viewer.js'
import type { Opener } from '../documents/open-document.js'
import { byId } from '../ui/dom.js'
import { check } from './bridge.js'

export function createCommands(view: View, { openDocument, cancel }: Opener, destroy: () => void) {
  return async function execute(message: Command) {
    const pages = view.pages()
    const { type } = message
    switch (type) {
      case 'open': {
        const { source, options } = message
        const result = await openDocument(source, 'text', undefined, options)
        if (!result) {
          throw failure('ABORTED', '打开任务已取消', 'AbortError')
        }
        if ('error' in result) {
          const { code, message, name } = result.error
          throw failure(code, message, name)
        }
        return result
      }
      case 'prevPage':
      case 'nextPage':
        check(pages)
        pages.step(type === 'nextPage' ? 1 : -1)
        break
      case 'goToPage': {
        const { page } = message
        check(pages && Number.isSafeInteger(page) && page > 0 && page <= pages.count)
        pages.go(page - 1)
        break
      }
      case 'selectSheet': {
        const sheets = view.sheets()
        check(sheets)
        sheets.select(message.sheet)
        break
      }
      case 'goToCell':
        view.goToCell(message.sheet, message.address)
        break
      case 'search':
        return view.search(message.query, message.occurrence ?? 1)
      case 'getPosition':
        return view.getPosition()
      case 'restorePosition':
        view.restorePosition(message.position)
        break
      case 'zoom':
        view.zoom(message.value)
        break
      case 'configure':
        view.configure(message.options)
        break
      case 'pickFile':
        byId('file').click()
        break
      case 'cancel':
        cancel()
        break
      case 'destroy':
        destroy()
        break
      default:
        check(false)
    }
  }
}
