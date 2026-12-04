// Regression tests: Doctor against an HTTP fixture; bridge diagnoses missing services.
// No Next.js or Wokwi license required. Does NOT claim physical Wokwi verification.
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
const root = new URL('../', import.meta.url)
const listen = s => new Promise(resolve => s.listen(0, '127.0.0.1', () => resolve(s.address().port)))
const close = s => new Promise(resolve => s.close(resolve))
async function run(file, args = [], maxMs = 1200) {
  const child = spawn(process.execPath, [file, ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', b => { log += b.toString() })
  child.stderr.on('data', b => { log += b.toString() })
  const exit = new Promise(resolve => child.on('exit', code => resolve(code)))
  const timer = setTimeout(() => child.kill(), maxMs)
  const code = await exit
  clearTimeout(timer)
  return { code, log }
}
const stored = new Map()
const server = http.createServer(async (req, res) => {
  const chunks = []
  for await (const ch of req) chunks.push(ch)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
  res.setHeader('Content-Type', 'application/json')
  if (req.url === '/api/telemetry' && req.method === 'GET') {
    res.end(JSON.stringify({ latest: [...stored.values()], history: Object.fromEntries([...stored].map(([k,v]) => [k,[v]])) }))
  } else if (req.url === '/api/telemetry' && req.method === 'POST') {
    stored.set(body.pondId, body); res.end(JSON.stringify({ ok: true }))
  } else if (req.url === '/api/sim/scenario' && req.method === 'GET') {
    res.end(JSON.stringify({ scenarios: [] }))
  } else if (req.url === '/api/sim/telemetry' && req.method === 'DELETE') {
    stored.delete(body.pondId); res.end(JSON.stringify({ ok: true }))
  } else { res.statusCode = 404; res.end('{}') }
})
const mockPort = await listen(server)
try {
  const success = await run('scripts/doctor.mjs', ['--mode','api','--self-test','--base',`http://127.0.0.1:${mockPort}`], 6000)
  assert.equal(success.code, 0, success.log)
  assert.match(success.log, /POST → lưu chung → GET: Tìm mẫu SIM-Z99/)
  assert.match(success.log, /Cleanup SIM-Z99/)
  assert.equal(stored.size, 0, 'diagnostic sample should be removed')
  const offlinePortServer = net.createServer()
  const downPort = await listen(offlinePortServer)
  await close(offlinePortServer)
  const failure = await run('scripts/doctor.mjs', ['--mode','api','--base',`http://127.0.0.1:${downPort}`], 5000)
  assert.equal(failure.code, 1)
  assert.match(failure.log, /Server TCP.*ECONNREFUSED/)
  const bridge = await run('scripts/wokwi-bridge.mjs', ['--base',`http://127.0.0.1:${downPort}`,'--port',String(downPort),'--interval','250'], 1400)
  assert.match(bridge.log, /\[API OFFLINE\]/)
  assert.match(bridge.log, /\[WOKWI OFFLINE\]/)
  assert.ok((bridge.log.match(/\[API OFFLINE\]/g) ?? []).length <= 2, 'retry logs should not spam')
  console.log('PASS Connectivity: API doctor, self-test cleanup, API unreachable, Wokwi disconnected and deduplicated diagnostics')
} finally { await close(server) }
