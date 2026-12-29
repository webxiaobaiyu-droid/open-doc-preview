import { PreviewError } from './errors.js'

export function xmlRoot(source: string) {
  if (typeof DOMParser === 'undefined') {
    throw new PreviewError('解析 Office XML 需要 DOMParser', { code: 'DOM_PARSER_REQUIRED' })
  }
  return new DOMParser().parseFromString(source, 'application/xml').documentElement
}
