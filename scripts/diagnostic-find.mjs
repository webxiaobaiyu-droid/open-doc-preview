import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { parseReport, validTraceId } from './diagnostic-receiver.mjs'

const traceId = process.argv[2]
if (process.argv.length !== 3 || !validTraceId(traceId)) {
  console.error(
    '请提供 24 位小写十六进制排障编号。用法为 node scripts/diagnostic-find.mjs <编号> < diagnostics.jsonl',
  )
  process.exitCode = 2
} else {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    // 在输出前再次校验，跳过启动提示、格式错误的行和混入的其他日志。
    const entry = parseReport(line, true)
    if (entry?.traceId === traceId && !process.stdout.write(JSON.stringify(entry) + '\n')) {
      await once(process.stdout, 'drain')
    }
  }
}
