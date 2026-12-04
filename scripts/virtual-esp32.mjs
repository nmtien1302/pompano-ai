// Deterministic node device; only explicit /api/sim/scenario enables faults.
// Defaults to safe 7.8/28/6.2; no random walk, random fault, or random dropout.
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) =>
  (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []))
const BASE = (args.base ?? process.env.SIM_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '')
const INTERVAL = Number(args.interval ?? 2000)
if (!(INTERVAL >= 200 && Number.isFinite(INTERVAL))) throw new Error('Interval must be >=200 ms')
const ponds = (args.ponds ?? 'A02,A03,A04').split(',').map(x => x.trim().toUpperCase())
if (!ponds.length || ponds.some(x => !/^[A-Z]\d{2}$/.test(x))) throw new Error('Invalid pond IDs')
const headers = { ...(process.env.SIM_CONTROL_TOKEN ? { 'x-sim-token': process.env.SIM_CONTROL_TOKEN } : {}) }
const safe = { scenario: 'safe', ph: 7.8, temp: 28, oxygen: 6.2 }
let busy = false
async function tick() {
  if (busy) return
  busy = true
  try {
    const result = await fetch(`${BASE}/api/sim/scenario`, { headers, signal: AbortSignal.timeout(2500), cache: 'no-store' })
    if (!result.ok) throw new Error(`scenario API ${result.status}`)
    const data = await result.json()
    const scenarios = new Map((Array.isArray(data.scenarios) ? data.scenarios : []).map(s => [s.pondId, s]))
    for (const pondId of ponds) {
      const state = scenarios.get(pondId) ?? safe
      if (state.scenario === 'offline') { console.log(`${pondId}: OFFLINE (no POST)`); continue }
      const invalid = state.scenario === 'invalid'
      const payload = invalid ? { pondId, deviceId: `SIM-${pondId}`, simulated: true, ts: Date.now(), ph: 99, temp: -999, oxygen: 'NaN' }
        : { pondId, deviceId: `SIM-${pondId}`, simulated: true, ts: Date.now(), ph: state.ph, temp: state.temp, oxygen: state.oxygen }
      try {
        const response = await fetch(`${BASE}/api/telemetry`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers,
          ...(process.env.DEVICE_TOKEN ? { 'x-device-key': process.env.DEVICE_TOKEN } : {}) }, body: JSON.stringify(payload), signal: AbortSignal.timeout(2500) })
        if (response.status !== (invalid ? 400 : 200)) console.error(`${pondId}: unexpected HTTP ${response.status} (${state.scenario})`)
        else console.log(`${pondId}: ${state.scenario} HTTP ${response.status} pH=${payload.ph} T=${payload.temp} DO=${payload.oxygen}`)
      } catch (error) { console.error(`${pondId}: cannot POST telemetry: ${error.message}`) }
    }
  } catch (error) { console.error(`Scenario poll failed (no data emitted) at ${BASE}: ${error.cause?.code ?? error.message}. Kiem tra pnpm dev va pnpm doctor.`) }
  finally { busy = false }
}
console.log(`Pompano SIM -> ${BASE}, ponds=${ponds.join(',')}; normal unless manually triggered`)
await tick()
setInterval(tick, INTERVAL)
