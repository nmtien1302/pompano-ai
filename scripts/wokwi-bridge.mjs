// Wokwi RFC2217 TCP serial -> telemetry API; scenario API -> Wokwi serial.
// Wokwi firmware is the source of measurement values: NO browser-generated readings.
import net from 'node:net'

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) =>
  (arg.startsWith('--') ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []))
const PORT = Number(args.port ?? process.env.WOKWI_SERIAL_PORT ?? 4000)
const SERIAL_HOST = args.host ?? process.env.WOKWI_SERIAL_HOST ?? '127.0.0.1'
// Windows may resolve 'localhost' as IPv6 ::1 even when Next listens on IPv4 only.
const BASE = (args.base ?? process.env.SIM_BASE_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '')
const POND_ID = args.pond ?? 'A01'
const POLL_MS = Number(args.interval ?? 1000)
if (!/^[A-Z]\d{2}$/.test(POND_ID) || !Number.isInteger(PORT) || PORT < 1 || PORT > 65535 ||
    !Number.isFinite(POLL_MS) || POLL_MS < 200 || !/^https?:\/\//.test(BASE)) {
  throw new Error('Invalid bridge options. Example: --pond A01 --port 4000 --base http://127.0.0.1:3001')
}
const headers = { ...(process.env.SIM_CONTROL_TOKEN ? { 'x-sim-token': process.env.SIM_CONTROL_TOKEN } : {}) }
let socket = null
let buffer = ''
let lastCommand = null
let received = 0
let failed = 0
let apiStatus = ''
let serialStatus = ''
let nextSerialWarning = 0
let forwardingError = ''
let polling = false
const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240, COM_PORT = 44

function status(error) {
  const cause = error?.cause?.code ?? error?.code
  if (cause === 'ECONNREFUSED' || cause === 'ENETUNREACH' || cause === 'EHOSTUNREACH') return `khong ket noi duoc (${cause})`
  if (error?.name === 'TimeoutError' || cause === 'ETIMEDOUT') return 'qua thoi gian ket noi'
  return `${cause ? `${cause}: ` : ''}${error?.message ?? String(error)}`
}
function commandFor(state) {
  if (!state) return 'simoff\n'
  if (state.scenario === 'offline') return 'simdown\n'
  if (state.scenario === 'invalid') return 'sim invalid\n'
  return `sim ${state.ph} ${state.temp} ${state.oxygen}\n`
}

// Process RFC2217/Telnet control bytes, including split IAC sequences.
// The serial text is UTF-8/ASCII. COM_PORT (44) is accepted; other options rejected.
function createSerialDecoder(conn, onText) {
  let mode = 'text', command = 0
  return (bytes) => {
    const data = []
    for (const byte of bytes) {
      if (mode === 'text') {
        if (byte === IAC) mode = 'iac'
        else data.push(byte)
      } else if (mode === 'iac') {
        if (byte === IAC) { data.push(IAC); mode = 'text' }
        else if (byte === SB) mode = 'subneg'
        else if ([WILL, WONT, DO, DONT].includes(byte)) { command = byte; mode = 'option' }
        else mode = 'text'
      } else if (mode === 'option') {
        if (command === WILL) conn.write(Buffer.from([IAC, byte === COM_PORT ? DO : DONT, byte]))
        else if (command === DO) conn.write(Buffer.from([IAC, byte === COM_PORT ? WILL : WONT, byte]))
        mode = 'text'
      } else if (mode === 'subneg') {
        if (byte === IAC) mode = 'subneg-iac'
      } else if (mode === 'subneg-iac') {
        mode = byte === SE ? 'text' : 'subneg'
      }
    }
    if (data.length) onText(Buffer.from(data).toString('utf8'))
  }
}

async function poll() {
  if (polling) return
  polling = true
  try {
    const response = await fetch(`${BASE}/api/sim/scenario`, {
      headers, cache: 'no-store', signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) throw Error(`HTTP ${response.status} (${response.status === 403 ? 'sim token / NODE_ENV' : 'API'})`)
    const body = await response.json()
    if (!Array.isArray(body.scenarios)) throw Error('API returned invalid scenarios')
    if (apiStatus !== 'online') {
      console.log(`[API OK] ${BASE}/api/sim/scenario. Bridge dang nhan kich ban.`)
      apiStatus = 'online'
    }
    const state = body.scenarios.find(s => s.pondId === POND_ID)
    const command = commandFor(state)
    if (socket?.writable && lastCommand !== command) {
      socket.write(command)
      lastCommand = command
      console.log(`[Scenario -> Wokwi ${POND_ID}] ${command.trim()}`)
    }
  } catch (error) {
    const message = status(error)
    if (apiStatus !== message) {
      console.error(`[API OFFLINE] ${BASE}: ${message}. Kiem tra pnpm dev (port 3001), thu pnpm doctor; Wokwi KHONG nhan kich ban moi.`)
      apiStatus = message
    }
  } finally { polling = false }
}

async function forward(raw) {
  try {
    const input = JSON.parse(raw)
    if (input.pondId !== POND_ID) return
    // A single sender path: Wokwi firmware -> Serial -> Bridge -> telemetry API.
    const payload = { ...input, pondId: POND_ID, deviceId: `SIM-${POND_ID}`, simulated: true, ts: Date.now() }
    const response = await fetch(`${BASE}/api/telemetry`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.DEVICE_TOKEN ? { 'x-device-key': process.env.DEVICE_TOKEN } : {}) },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(3000),
    })
    if (response.ok) received++; else failed++
    console.log(`[Wokwi -> Telemetry] ${POND_ID}: HTTP ${response.status} (OK ${received}, rejected ${failed})`)
    if (!response.ok && forwardingError !== `${response.status}`) {
      console.error(`[TELEMETRY REJECTED] HTTP ${response.status}; kiem tra DEVICE_TOKEN hoac schema. Chi HTTP 200 moi duoc ghi.`)
      forwardingError = `${response.status}`
    } else if (response.ok) forwardingError = ''
  } catch (error) {
    failed++
    const message = status(error)
    if (message !== forwardingError) console.error(`[TELEMETRY OFFLINE] ${BASE}/api/telemetry: ${message}`)
    forwardingError = message
  }
}
function processSerialText(text) {
  buffer += text
  if (buffer.length > 65536) buffer = buffer.slice(-8192)
  let end
  while ((end = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1)
    if (line.includes('[SIM]')) console.log(line.slice(line.indexOf('[SIM]')))
    const start = line.indexOf('TLM {')
    if (start >= 0) void forward(line.slice(start + 4))
  }
}
function connect() {
  const conn = net.connect({ port: PORT, host: SERIAL_HOST })
  socket = conn
  buffer = ''
  const decode = createSerialDecoder(conn, processSerialText)
  conn.on('connect', () => {
    console.log(`[WOKWI CONNECTED] ${SERIAL_HOST}:${PORT} (RFC2217). Wokwi -> ${BASE}`)
    serialStatus = 'online'
    lastCommand = null
    void poll()
  })
  conn.on('data', decode)
  conn.on('error', (error) => {
    const message = status(error)
    const now = Date.now()
    if (serialStatus !== message || now >= nextSerialWarning) {
      console.error(`[WOKWI OFFLINE] ${SERIAL_HOST}:${PORT}: ${message}. Build pio run -e wokwi, Start Simulator va giu tab Wokwi hien thi.`)
      nextSerialWarning = now + 15_000
      serialStatus = message
    }
  })
  conn.on('close', () => {
    if (socket === conn) socket = null
    lastCommand = null
    if (serialStatus === 'online') {
      console.error('[WOKWI DISCONNECTED] Mat ket noi Serial; se thu lai sau 2 giay.')
      serialStatus = 'disconnected'
    }
    setTimeout(connect, 2000)
  })
}
console.log(`Pompano Wokwi Bridge: pond ${POND_ID}, API ${BASE}, serial ${SERIAL_HOST}:${PORT}`)
console.log('Chay Wokwi Simulator trong VS Code; neu chua mo thi Bridge se tu ket noi lai.')
connect()
void poll()
setInterval(poll, POLL_MS)
