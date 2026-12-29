import { readFileSync } from 'node:fs'

// 自编虚构的两日客流表，经 LibreOffice Calc 以 Excel 97 格式导出。
// 保留原始 CFB 和 BIFF8 记录，包含隐藏表、共享公式、合并、日期与自定义调色板。
// 在项目根目录可用以下命令手动生成。构建和浏览器测试直接使用随附的 river.xls。
// soffice --headless --convert-to 'xls:MS Excel 97' --outdir fixtures/excel fixtures/excel/river.fods
export function xlsSample() {
  return readFileSync(new URL('./river.xls', import.meta.url))
}
