export type Role = 'admin' | 'viewer'
export type LogFilters = Partial<
  Record<'level' | 'phase' | 'code' | 'format' | 'traceId' | 'from' | 'to', string>
>
export type OpenLogs = (filters: LogFilters) => void

interface Report {
  id: number
  traceId: string
  receivedAt: string
  elapsedMs: number
  durationMs: number
}
export type LogEntry = Report &
  (
    | { level: 'error'; stage: 'error'; code: string; phase: string; format?: string }
    | { level: 'warn'; stage: 'warnings'; warningCount: number; format: string }
  )
export interface LogPage {
  total: number
  page: number
  pageSize: number
  items: LogEntry[]
}
export interface Ranking {
  name: string
  count: number
}
export interface TrendDay {
  date: string
  errors: number
  warnings: number
}
export interface Summary {
  from: string
  to: string
  rangeStart: string
  rangeEnd: string
  errors: number
  warnings: number
  warningItems: number | null
  timings: Record<
    'error' | 'warn',
    {
      samples: number
      averageElapsedMs: number | null
      averageDurationMs: number | null
    }
  >
  trend: TrendDay[]
  codes: Ranking[]
  formats: Ranking[]
  phases: Ranking[]
  recent: LogEntry[]
  service: { listening: boolean; retentionDays: number; startedAt: string; temporary: boolean }
}
