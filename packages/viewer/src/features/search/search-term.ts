// 在原文上匹配，避免个别字符转换大小写时改变后续高亮的 UTF-16 偏移。
export function literalSearch(value: string, global = false) {
  const literal = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(literal, global ? 'giu' : 'iu')
}
