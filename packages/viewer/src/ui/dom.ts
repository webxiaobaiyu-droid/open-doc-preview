// 固定控件由 index.html 提供。需要特有 DOM 属性时一并校验标签。
export function byId(id: string): HTMLElement

export function byId<K extends keyof HTMLElementTagNameMap>(
  id: string,
  tag: K,
): HTMLElementTagNameMap[K]

export function byId(id: string, tag?: string) {
  const element = document.getElementById(id)
  if (!element || (tag && element.localName !== tag)) {
    throw Error('预览页缺少控件 ' + id)
  }
  return element
}
