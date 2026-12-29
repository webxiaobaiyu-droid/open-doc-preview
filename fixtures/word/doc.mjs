import { readFileSync } from 'node:fs'

// 原创两页巡查记录，保留真实的段前分页属性和换行符。需要重新导出时在项目根目录运行
// soffice --headless --convert-to 'doc:MS Word 97' --outdir fixtures/word fixtures/word/patrol.html
export function docSample() {
  return readFileSync(new URL('./patrol.doc', import.meta.url))
}
