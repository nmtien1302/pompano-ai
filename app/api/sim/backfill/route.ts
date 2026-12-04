import { devOnly, simStore } from '@/lib/sim-control'
import { parseReading, type Reading } from '@/lib/telemetry'
import { ingestBackfill } from '@/lib/telemetry-store'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export async function POST(request: Request) {
  const problem = devOnly(request)
  if (problem) return Response.json({ error: problem }, { status: 403 })
  const body = await request.json().catch(() => null)
  const pondId = body && typeof body.pondId === 'string' ? body.pondId : ''
  const active = simStore.get(pondId)
  if (!active || active.scenario !== 'cold') return Response.json({ error: 'Chỉ backfill khi đã kích hoạt cold cho ao.' }, { status: 409 })
  const now = Date.now()
  const history: Reading[] = []
  // 30 minutes @ 5 seconds; validated against the same telemetry schema.
  for (let index = 360; index >= 1; index--) {
    const parsed = parseReading({ deviceId: `SIM-${pondId}`, pondId, ph: active.ph, temp: active.temp,
      oxygen: active.oxygen, simulated: true })
    if (!parsed) return Response.json({ error: 'Dữ liệu mẫu không hợp lệ.' }, { status: 400 })
    history.push({ ...parsed, ts: now - index * 5000 })
  }
  const count = ingestBackfill(pondId, history)
  return Response.json({ ok: true, pondId, samples: count, durationMinutes: 30 })
}
