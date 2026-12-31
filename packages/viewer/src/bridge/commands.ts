import { failure } from '@open-doc-preview/core/errors'
import type { Command } from '@open-doc-preview/sdk/protocol'
import type { View } from '../viewer.js'
import type { Opener } from '../documents/open-document.js'
import { byId } from '../ui/dom.js'
import { check } from './bridge.js'
import { clearDiagnostics, getDiagnostics } from '../features/diagnostics/diagnostics.js'

import { getDiagnosticId, resetDiagnosticId } from '../features/diagnostics/report.js'
import { clearHistory, clearCache, getCacheInfo } from '../features/storage/cache-management.js'
import { publicHistory } from '../features/storage/reading-history.js'

export function createCommands(
  view: View,
  { openDocument, openCachedFile, cancel }: Opener,
  destroy: () => void,
) {
  return async function execute(message: Command) {
    const pages = view.pages()
    const { type } = message
    switch (type) {
      case 'openCachedFile':
      case 'open': {
        const result =
          type === 'open'
            ? await openDocument(message.source, 'text', undefined, message.options)
            : await openCachedFile(message.key)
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
      case 'locate':
        return view.citations().highlightCitations([message.target])[0]
      case 'captureCitation':
        return view.citations().captureCitation()
      case 'restoreCitation':
        return view.citations().highlightCitations([message.citation])[0]
      case 'highlightCitations':
        return view.citations().highlightCitations(message.citations, message.active)
      case 'clearCitations':
        view.citations().clearCitations()
        break
      case 'getPosition':
        return view.getPosition()
      case 'getDiagnosticId':
        return getDiagnosticId()
      case 'getCacheInfo':
        view.flushHistory()
        return getCacheInfo()
      case 'getHistory':
        view.flushHistory()
        return publicHistory()
      case 'clearHistory':
        return clearHistory(message.key)
      case 'clearCache':
        return clearCache(message.target, () => view.preferences.clear())
      case 'getDiagnostics':
        return getDiagnostics()
      case 'clearDiagnostics':
        clearDiagnostics()
        break
      case 'restorePosition':
        view.restorePosition(message.position)
        break
      case 'zoom':
        view.zoom(message.value)
        break
      case 'configure':
        if (view.scopeChanges(message.options)) {
          cancel()
          resetDiagnosticId()
          clearDiagnostics()
        }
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
