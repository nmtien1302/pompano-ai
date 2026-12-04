// Run: pnpm doctor [--mode wokwi|node|api] [--self-test]
// Non-destructive by default. --self-test writes one diagnostic simulated reading
// for Z99, verifies GET and then removes only simulated data for Z99.
import net from 'node:net'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const firmware = join(root, 'firmware', 'esp32_pompano')
const argv = process.argv.slice(2)
const option = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const mode = option('--mode') ?? 'wokwi'
const base = (option('--base') ?? process.env.SIM_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '')
const serialHost = option('--host') ?? process.env.WOKWI_SERIAL_HOST ?? '127.0.0.1'
const serialPort = Number(option('--port') ?? process.env.WOKWI_SERIAL_PORT ?? 4000)
const selfTest = argv.includes('--self-test')
const token = process.env.SIM_CONTROL_TOKEN
if (!['wokwi','node','api'].includes(mode) || !Number.isInteger(serialPort) || serialPort <= 0 || serialPort > 65535 || !/^https?:\/\//.test(base)) {
  console.error('Use --mode wokwi|node|api --base http://127.0.0.1:3001 --port 4000 [--self-test]')
  process.exit(2)
}
const headers = { ...(token ? { 'x-sim-token': token } : {}) }
const result = { failed: false }
function report(label, ok, detail, required = true) {
  console.log(`${ok ? '[OK]  ' : required ? '[FAIL]' : '[WARN]'} ${label}: ${detail}`)
  if (!ok && required) result.failed = true
}
async function portOpen(host, port) {
  return await new Promise(resolveResult => {
    const s = net.connect({ host, port })
    let settled = false
    const finish = (ok, detail) => {
      if (settled) return
      settled = true
      s.destroy()
      resolveResult({ ok, detail })
    }
    s.setTimeout(1300)
    s.once('connect', () => finish(true, 'TCP connected'))
    s.once('timeout', () => finish(false, 'TCP timeout'))
    s.once('error', (e) => finish(false, e.code ?? e.message))
  })
}
async function json(method, path, body, withDeviceKey = false) {
  const r = await fetch(base + path, {
    method, headers: { ...headers,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(withDeviceKey && process.env.DEVICE_TOKEN ? { 'x-device-key': process.env.DEVICE_TOKEN } : {}),
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(2500), cache: 'no-store',
  })
  return { status: r.status, data: await r.json() }
}

console.log(`POMPANO DIAGNOSTICS | ${new Date().toISOString()}`)
console.log(`Project: ${root}`)
console.log(`API: ${base} | Wokwi Serial: ${serialHost}:${serialPort} | mode: ${mode}`)
report('Project package.json', existsSync(join(root, 'package.json')), 'Thư mục gốc nhận từ scripts/doctor.mjs')
report('Project scripts', existsSync(join(root, 'scripts', 'wokwi-bridge.mjs')), 'Có mã Wokwi Bridge')
const apiHost = new URL(base).hostname
const apiPort = Number(new URL(base).port || (base.startsWith('https:') ? 443 : 80))
const tcp = await portOpen(apiHost, apiPort)
report(`Server TCP ${apiHost}:${apiPort}`, tcp.ok, tcp.detail)
let apiOK = false
if (tcp.ok) {
  try {
    const t = await json('GET', '/api/telemetry')
    const ok = t.status === 200 && Array.isArray(t.data.latest) && !!t.data.history
    report('GET /api/telemetry', ok, ok ? `${t.data.latest.length} ao có mẫu mới, ${Object.keys(t.data.history).length} ao có history` : `HTTP ${t.status} hoặc JSON sai`)
    apiOK = ok
  } catch (e) { report('GET /api/telemetry', false, e.cause?.code ?? e.message) }
  try {
    const s = await json('GET', '/api/sim/scenario')
    report('GET /api/sim/scenario', s.status === 200 && Array.isArray(s.data.scenarios),
      s.status === 200 ? `${s.data.scenarios?.length ?? 0} kịch bản đang kích hoạt` : `HTTP ${s.status} (NODE_ENV / SIM_CONTROL_TOKEN)`)
  } catch (e) { report('GET /api/sim/scenario', false, e.cause?.code ?? e.message) }
} else {
  console.log('  -> Chạy pnpm dev ở thư mục pompano-ai-main và GIỮ Terminal đó mở.')
  console.log('  -> Trên Windows, thử: Test-NetConnection 127.0.0.1 -Port 3001')
  console.log('  -> Nếu localhost không hoạt động nhưng 127.0.0.1 được, dùng http://127.0.0.1:3001.')
}
if (mode === 'wokwi') {
  const bin = join(firmware, '.pio', 'build', 'wokwi', 'firmware.bin')
  const elf = join(firmware, '.pio', 'build', 'wokwi', 'firmware.elf')
  const config = join(firmware, 'wokwi.toml')
  report('Wokwi config', existsSync(config) && readFileSync(config, 'utf8').includes('rfc2217ServerPort = 4000'), 'wokwi.toml / RFC2217 port 4000')
  report('Firmware .bin', existsSync(bin), existsSync(bin) ? 'Đã biên dịch' : 'Chưa có .pio/build/wokwi/firmware.bin → cd firmware/esp32_pompano; pio run -e wokwi')
  report('Firmware .elf', existsSync(elf), existsSync(elf) ? 'Đã biên dịch' : 'Cần pio run -e wokwi')
  const serial = await portOpen(serialHost, serialPort)
  report(`Wokwi Serial TCP ${serialHost}:${serialPort}`, serial.ok, serial.ok ? 'Đã mở RFC2217' : `${serial.detail} → Wokwi: Start Simulator, giữ tab mô phỏng hiển thị`)
} else if (mode === 'node') {
  report('Virtual ESP32 script', existsSync(join(root, 'scripts', 'virtual-esp32.mjs')), 'pnpm esp32:sim')
}
if (selfTest) {
  if (!apiOK) {
    report('Telemetry self-test', false, 'Chưa kết nối được API, không gửi dữ liệu')
  } else {
    const diagnosticPond = 'Z99'
    let posted = false
    try {
      const before = await json('GET', '/api/telemetry')
      if (before.data.latest.some(r => r.pondId === diagnosticPond) || before.data.history?.[diagnosticPond]?.length) {
        report('Telemetry self-test', false, 'Z99 đã có dữ liệu, KHÔNG ghi đè hay xóa dữ liệu người dùng')
      } else {
        const post = await json('POST', '/api/telemetry', { pondId: diagnosticPond, deviceId: 'SIM-Z99', ph: 7.8, temp: 28, oxygen: 6.2, simulated: true }, true)
        posted = post.status === 200
        report('POST /api/telemetry', posted, `HTTP ${post.status} ${post.data?.error ?? ''}`)
        if (posted) {
          const stored = await json('GET', '/api/telemetry')
          report('POST → lưu chung → GET', stored.data.latest.some(r => r.pondId === diagnosticPond && r.deviceId === 'SIM-Z99'),
            'Tìm mẫu SIM-Z99 trong GET /api/telemetry')
        }
      }
    } catch (e) { report('Telemetry self-test', false, e.cause?.code ?? e.message) }
    finally {
      if (posted) {
        try {
          const deleted = await json('DELETE', '/api/sim/telemetry', { pondId: diagnosticPond })
          report('Cleanup SIM-Z99', deleted.status === 200, `HTTP ${deleted.status}; chỉ xóa Z99`)
        } catch (e) { report('Cleanup SIM-Z99', false, e.cause?.code ?? e.message) }
      }
    }
  }
}
console.log(result.failed ? '\nDIAGNOSTICS: CẦN SỬA CÁC DÒNG [FAIL] TRƯỚC KHI KIỂM THỬ KỊCH BẢN.' : '\nDIAGNOSTICS: Các điều kiện đã kiểm tra đều đạt.')
if (result.failed) process.exitCode = 1
