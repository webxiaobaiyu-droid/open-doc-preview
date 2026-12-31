import { lstat, readFile } from 'node:fs/promises'
import { deviceReport, renderDevices } from './device-report.mjs'
import { saveReport } from './report.mjs'

const paths = process.argv.slice(2)
if (!paths.length || paths.includes('--help')) {
  console.log('node tests/compatibility/devices.mjs <验收记录.json> [更多记录.json ...]')
  process.exitCode = paths.length ? 0 : 2
} else {
  try {
    const records = []
    for (const path of paths) {
      const info = await lstat(path)
      if (!info.isFile() || info.size > 16384) {
        throw Error()
      }
      records.push(JSON.parse(await readFile(path, 'utf8')))
    }
    const report = deviceReport(records)
    await saveReport('devices', report, renderDevices(report))
    console.log(report.summary)
    const { passed, failed, pending } = report.summary
    if (!passed || failed || pending) {
      process.exitCode = 1
    }
  } catch {
    console.error('无法生成真机报告。请检查输出权限，并使用「导出验收记录」生成的完整 JSON。')
    process.exitCode = 2
  }
}
