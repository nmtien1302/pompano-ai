import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEMO_PRESETS, validDemoConfig, type DemoConfig, type DemoScenario } from './demo-telemetry'
export type ActiveScenario = DemoConfig & { updatedAt: number }
// Shared local-dev scenario cache, visible to the UI route and separate bridge poll worker.
const SCENARIO_FILE = process.env.SIM_SCENARIO_STORE_FILE || join(process.cwd(), '.pompano-runtime', 'scenarios.json')
let serial = 0
function readScenarios(): Map<string, ActiveScenario> {
  try {
    const values: ActiveScenario[] = JSON.parse(readFileSync(SCENARIO_FILE, 'utf8'))
    if (!Array.isArray(values)) throw new Error('Invalid scenario cache')
    return new Map(values.map(v => [v.pondId, v]))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map()
    throw error
  }
}
function saveScenarios(values: Map<string, ActiveScenario>) {
  mkdirSync(dirname(SCENARIO_FILE), { recursive: true })
  const tmp = `${SCENARIO_FILE}.${process.pid}.${++serial}.tmp`
  writeFileSync(tmp, JSON.stringify([...values.values()]), { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, SCENARIO_FILE)
}
// Same API as Map, but every operation reads/writes a shared local cache.
export const simStore = {
  get(id: string) { return readScenarios().get(id) },
  values() { return readScenarios().values() },
  set(id: string, value: ActiveScenario) { const values = readScenarios(); values.set(id, value); saveScenarios(values); return this },
  delete(id: string) { const values = readScenarios(); const result = values.delete(id); saveScenarios(values); return result },
  clear() { saveScenarios(new Map()) },
}
const ids = new Set<DemoScenario>(DEMO_PRESETS.map(p => p.id))
export function parseScenario(input: unknown): DemoConfig | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const body = input as Record<string, unknown>
  if (typeof body.pondId !== 'string' || typeof body.scenario !== 'string' || !ids.has(body.scenario as DemoScenario)) return null
  const preset = DEMO_PRESETS.find(p => p.id === body.scenario)!
  const config: DemoConfig = { pondId: body.pondId, scenario: preset.id,
    ph: preset.id === 'custom' ? body.ph as number : preset.ph,
    temp: preset.id === 'custom' ? body.temp as number : preset.temp,
    oxygen: preset.id === 'custom' ? body.oxygen as number : preset.oxygen }
  if (preset.id === 'custom' && ['ph','temp','oxygen'].some(k => typeof body[k] !== 'number')) return null
  return validDemoConfig(config) ? config : null
}
export function devOnly(request: Request) {
  if (process.env.NODE_ENV !== 'development') return 'Chỉ cho phép điều khiển mô phỏng ở chế độ development.'
  const origin = request.headers.get('origin')
  const host = request.headers.get('host')
  if (origin) {
    try { if (!host || new URL(origin).host !== host) return 'Yêu cầu cross-origin không được phép.' }
    catch { return 'Origin không hợp lệ.' }
  }
  const token = process.env.SIM_CONTROL_TOKEN
  if (token && request.headers.get('x-sim-token') !== token) return 'Thiếu mã điều khiển mô phỏng.'
  return null
}
