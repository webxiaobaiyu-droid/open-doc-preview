import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

// 由同目录下的 walk.fodp 经 LibreOffice 导出。压缩保存原始 PPT 以保留备注和文档摘要图。
export function pptSample() {
  return gunzipSync(readFileSync(new URL('./walk.ppt.gz', import.meta.url)))
}
