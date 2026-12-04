import { devOnly } from '@/lib/sim-control'
import { clearSimulated } from '@/lib/telemetry-store'
export const runtime = 'nodejs'
export async function DELETE(request: Request) {
  const problem = devOnly(request)
  if (problem) return Response.json({ error: problem }, { status: 403 })
  const body = await request.json().catch(() => null)
  const pondId = body && typeof body.pondId === 'string' ? body.pondId : undefined
  if (pondId && !/^[A-Z]\d{2}$/.test(pondId)) return Response.json({ error: 'Ao không hợp lệ.' }, { status: 400 })
  clearSimulated(pondId)
  return Response.json({ ok: true })
}
