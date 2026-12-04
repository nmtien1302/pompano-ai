import { devOnly, parseScenario, simStore } from '@/lib/sim-control'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store' }
const denied = (message: string) => Response.json({ error: message }, { status: 403, headers })
export function GET(request: Request) {
  const problem = devOnly(request)
  if (problem) return denied(problem)
  return Response.json({ scenarios: [...simStore.values()] }, { headers })
}
export async function POST(request: Request) {
  const problem = devOnly(request)
  if (problem) return denied(problem)
  const config = parseScenario(await request.json().catch(() => null))
  if (!config) return Response.json({ error: 'Ao hoặc tình huống không hợp lệ.' }, { status: 400, headers })
  const active = { ...config, updatedAt: Date.now() }
  simStore.set(config.pondId, active)
  return Response.json({ ok: true, scenario: active }, { headers })
}
export async function DELETE(request: Request) {
  const problem = devOnly(request)
  if (problem) return denied(problem)
  const body = await request.json().catch(() => null)
  const pondId = body && typeof body.pondId === 'string' ? body.pondId : null
  if (pondId && !/^[A-Z]\d{2}$/.test(pondId)) return Response.json({ error: 'Ao không hợp lệ.' }, { status: 400, headers })
  if (pondId) simStore.delete(pondId)
  else simStore.clear()
  return Response.json({ ok: true, scenarios: [...simStore.values()] }, { headers })
}
