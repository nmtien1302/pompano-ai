// Clear, rule-based environmental risk for the UI.
// This is NOT a prediction of actual fish mortality or survival probability.
import { OFFLINE_AFTER_MS, pondIssues, type Limits, type Reading } from './telemetry'

export type EnvironmentRisk = {
  level: 'high' | 'watch' | 'safe' | 'unknown'
  label: string
  message: string
  durationMinutes: number | null
  durationLabel: string | null
  isCurrent: boolean
}

const GAP_TOLERANCE_MS = 20_000 // sustained exposure must be based on consecutive readings

export function getEnvironmentRisk(pondId: string, latest: Reading | undefined, history: Reading[], now: number, limits: Limits): EnvironmentRisk {
  const unknown = (message: string): EnvironmentRisk => ({ level: 'unknown', label: 'Chưa xác định', message, durationMinutes: null, durationLabel: null, isCurrent: false })
  if (!latest) return unknown('Chưa có dữ liệu cảm biến để đánh giá môi trường ao.')
  if (now - latest.ts >= OFFLINE_AFTER_MS) return unknown(`Mất kết nối cảm biến. Mẫu cuối cách đây ${Math.ceil((now - latest.ts) / 1000)} giây; không thể khẳng định ao đang an toàn.`)
  const active = pondIssues(pondId, latest, now, limits).filter((issue) => issue.metric !== 'offline')
  if (!active.length) return { level: 'safe', label: 'Bình thường', message: 'Các chỉ số hiện tại đang trong ngưỡng cài đặt. Cần tiếp tục theo dõi.', durationMinutes: null, durationLabel: null, isCurrent: true }
  const danger = active.filter((issue) => issue.level === 'danger')
  const focus = (danger.length ? danger : active)[0]
  const ordered = history.filter((reading) => reading.ts <= latest.ts && reading.ts >= latest.ts - 3_600_000).sort((a, b) => a.ts - b.ts)
  if (!ordered.some((r) => r.ts === latest.ts)) ordered.push(latest)
  let beginning = latest.ts
  let nextTs = latest.ts
  for (let i = ordered.length - 1; i >= 0; i--) {
    const current = ordered[i]
    if (nextTs - current.ts > GAP_TOLERANCE_MS) break
    const sameProblem = pondIssues(pondId, current, current.ts, limits).some((issue) => issue.metric === focus.metric && issue.title === focus.title)
    if (!sameProblem) break
    beginning = current.ts
    nextTs = current.ts
  }
  const elapsedMs = latest.ts - beginning
  const minutes = elapsedMs >= 60_000 ? Math.floor(elapsedMs / 60_000) : null
  const durationLabel = minutes !== null ? `ít nhất ${minutes} phút` : 'mới ghi nhận'
  const multiple = active.length > 1 ? ` Có ${active.length} chỉ số bất thường cùng lúc.` : ''
  return {
    level: danger.length ? 'high' : 'watch',
    label: danger.length ? 'Nguy cơ cao' : 'Cần chú ý',
    message: `${focus.title}: ${focus.value}.${multiple} Thời gian bất thường: ${durationLabel} (trong dữ liệu đang lưu).`,
    durationMinutes: minutes,
    durationLabel,
    isCurrent: true,
  }
}
