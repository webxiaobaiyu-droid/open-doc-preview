import { PreviewError } from '../../shared/errors.js'
import { checkFileSize, countLabel, defaults } from '../../shared/file-limits.js'

// 只调整标记之间的空白。键顺序、重名键、长整数、指数和字符串转义都沿用文件里的写法。
function formatJson(text: string): string | undefined {
  let at = 0
  let output: string | undefined = ''
  const literal = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  const escape = /["\\/bfnrt]|u[0-9a-fA-F]{4}/y
  const whitespace = /[ \t\r\n]*/y

  function invalid(): never {
    throw new PreviewError('JSON 语法错误，请检查第 ' + (at + 1) + ' 个字符附近的内容')
  }
  function emit(token: string) {
    // 深层大数组的缩进可能比原件长几十倍。超过显示预算后继续校验，只保留原文。
    if (output !== undefined) {
      output = output.length + token.length > 1000000 ? undefined : output + token
    }
  }
  function peek() {
    whitespace.lastIndex = at
    whitespace.test(text)
    at = whitespace.lastIndex
    return text[at]
  }
  function string() {
    const start = at
    if (text[at] !== '"') {
      invalid()
    }
    at++
    while (at < text.length) {
      const ch = text[at++]!
      if (ch === '"') {
        emit(text.slice(start, at))
        return
      }
      if (ch < ' ') {
        invalid()
      }
      if (ch === '\\') {
        escape.lastIndex = at
        if (!escape.test(text)) {
          invalid()
        }
        at = escape.lastIndex
      }
    }
    invalid()
  }
  function value(depth: number) {
    const ch = peek()
    if (ch === '"') {
      string()
      return
    }
    if (ch !== '{' && ch !== '[') {
      literal.lastIndex = at
      if (!literal.test(text)) {
        invalid()
      }
      emit(text.slice(at, literal.lastIndex))
      at = literal.lastIndex
      return
    }
    if (depth >= 64) {
      throw new PreviewError('JSON 嵌套超过 64 层')
    }
    const closing = ch === '{' ? '}' : ']'
    emit(ch)
    at++
    if (peek() !== closing) {
      const indent = '\n' + '  '.repeat(depth)
      emit(indent + '  ')
      for (;;) {
        if (ch === '{') {
          string()
          if (peek() !== ':') {
            invalid()
          }
          at++
          emit(': ')
        }
        value(depth + 1)
        if (peek() === closing) {
          break
        }
        if (text[at] !== ',') {
          invalid()
        }
        at++
        peek()
        emit(',' + indent + '  ')
      }
      emit(indent)
    }
    emit(closing)
    at++
  }
  value(0)
  if (peek() !== undefined) {
    invalid()
  }
  return output
}

export function parseJson(bytes: Uint8Array, limits = defaults) {
  checkFileSize('json', bytes.byteLength, limits)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new PreviewError('JSON 文档须使用 UTF-8 编码')
  }
  if (text.length > limits.maxCharacters) {
    throw new PreviewError('JSON 原文超过 ' + countLabel(limits.maxCharacters) + ' 个字符')
  }
  const formatted = formatJson(text)
  const warnings = formatted === undefined ? ['JSON 格式化后超过 100 万个字符，已显示原文'] : []
  return { text, formatted, warnings }
}
