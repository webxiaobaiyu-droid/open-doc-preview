import { failure, PreviewError } from '@open-doc-preview/core/errors'
import type { CellHit } from '@open-doc-preview/core/sheet'
import type { Citation, CitationTarget, ReadingPosition } from '@open-doc-preview/sdk'
import type { createSheetView } from '../../renderers/excel/sheet-view.js'
import type { ArticleDocument } from '../../renderers/text/extra.js'
import { check } from '../../bridge/bridge.js'
import { literalSearch } from './search-term.js'

interface Source {
  position: ReadingPosition
  pageCount: number
  index(this: void): { text: string; starts: number[] }
  book: ReturnType<typeof createSheetView> | undefined
  article: ArticleDocument | undefined
}

type TextTarget = Extract<CitationTarget, { kind: 'text' }>
type TextCitation = Extract<Citation, { kind: 'text' }>

function verify(condition: unknown): asserts condition {
  if (!condition) {
    throw failure('CITATION_MISMATCH', '引用与当前文档版本或原文不符')
  }
}

// 没有序号时只需看到第二个候选即可判断歧义。避免为高频单字保留整个命中列表。
function choose<T>(matches: Iterable<T>, occurrence: number | undefined): T {
  let count = 0
  let first: T | undefined
  for (const match of matches) {
    count++
    if (count === occurrence) {
      return match
    }
    if (!occurrence && count > 1) {
      throw failure('CITATION_AMBIGUOUS', '原文有多处匹配，请指定上下文、页码或匹配序号')
    }
    first = match
  }
  if (!count || first === undefined) {
    throw failure('CITATION_NOT_FOUND', '未找到匹配的原文')
  }
  if (occurrence) {
    throw failure('MATCH_OUT_OF_RANGE', '指定的匹配序号超出范围')
  }
  return first
}

function* offsets(text: string, target: TextTarget, starts: number[]) {
  const { query, prefix = '', suffix = '', page } = target
  const start = page === undefined ? 0 : starts[page - 1]
  const end = page === undefined ? text.length : (starts[page] ?? text.length)
  check(start !== undefined)
  for (const match of text.matchAll(literalSearch(query, true))) {
    const offset = match.index
    if (offset >= end) {
      break
    }
    if (
      offset >= start &&
      text.endsWith(prefix, offset) &&
      text.startsWith(suffix, offset + query.length)
    ) {
      yield offset
    }
  }
}

// 只在截取上下文和过长的单元格时修正边界，避免把半个代理对传给宿主。
function excerpt(text: string, from: number, to: number) {
  const start = Math.max(0, from)
  const end = Math.min(text.length, to)
  const left = text.charCodeAt(start)
  const right = text.charCodeAt(end - 1)
  return text.slice(
    left >= 0xdc00 && left <= 0xdfff ? start + 1 : start,
    right >= 0xd800 && right <= 0xdbff ? end - 1 : end,
  )
}

// 解析阶段只读索引，直到整批都能重现才允许切换 JSON 视图、清除查找或滚动。
export function citationResolver({ position, pageCount, index, book, article }: Source) {
  const { documentId, format } = position
  const base = { version: 1 as const, documentId, format }
  const json = article?.json
  const cells: CellHit[] = []
  let formatted: boolean | undefined

  function textCitation(offset: number, size: number, pretty = json?.formatted): TextCitation {
    if (json) {
      check(formatted === undefined || formatted === pretty)
      formatted = pretty
    }
    const { text, starts } = json ? { text: json.text(formatted), starts: [] } : index()
    const end = offset + size
    const quote = text.slice(offset, end)
    verify(quote.length === size && !!quote.trim())
    const pageAt = (pos: number) => starts.findLastIndex(start => start <= pos) + 1
    return {
      ...base,
      kind: 'text',
      offset,
      quote,
      prefix: excerpt(text, offset - 32, offset),
      suffix: excerpt(text, end, end + 32),
      ...(starts.length && { page: pageAt(offset), endPage: pageAt(end - 1) }),
      ...(formatted !== undefined && { formatted }),
    }
  }

  function cellCitation(hit: CellHit): Citation {
    check(book)
    cells.push(hit)
    const value = book.cellText(hit)
    const quote = excerpt(value, 0, 4096)
    return {
      ...base,
      kind: 'cell',
      sheet: hit.name,
      address: hit.address,
      quote,
      truncated: quote.length < value.length,
    }
  }

  function resolve(input: CitationTarget | Citation): Citation {
    const saved = 'version' in input
    verify(input.documentId === undefined || input.documentId === documentId)
    if (saved) {
      verify(input.format === format)
    }
    if (input.kind === 'page') {
      if (saved) {
        verify(input.page <= pageCount)
      }
      check(input.page <= pageCount)
      return { ...base, kind: 'page', page: input.page }
    }
    if (input.kind === 'cell') {
      check(book)
      let cell: Citation
      try {
        cell = cellCitation(book.locate(input.sheet, input.address))
      } catch (error) {
        if (saved && error instanceof PreviewError && error.code === 'INVALID_ARGUMENT') {
          verify(false)
        }
        throw error
      }
      if (saved) {
        verify(
          cell.kind === 'cell' &&
            input.address === cell.address &&
            input.quote === cell.quote &&
            input.truncated === cell.truncated,
        )
      }
      return cell
    }
    if (saved) {
      verify(!book && !!json === (input.formatted !== undefined))
      const anchor = textCitation(input.offset, input.quote.length, input.formatted)
      verify(
        anchor.quote === input.quote &&
          anchor.prefix === input.prefix &&
          anchor.suffix === input.suffix &&
          anchor.page === input.page &&
          anchor.endPage === input.endPage &&
          anchor.formatted === input.formatted,
      )
      return anchor
    }
    if (book) {
      check(input.page === undefined)
      return cellCitation(choose(book.matchingCells(input), input.occurrence))
    }
    check(article || index().starts.length)
    const { text, starts } = index()
    const offset = choose(offsets(text, input, starts), input.occurrence)
    return textCitation(offset, input.query.length)
  }

  return { resolve, textCitation, cells }
}
