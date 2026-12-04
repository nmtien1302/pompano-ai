// Shared local-development telemetry state. Persist to a common file so that
// Next.js route handlers can read the same telemetry even across worker isolates.
// For multi-host production deployments, replace with a transactional database.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MAX_HISTORY, type Reading, type Snapshot } from './telemetry'

type Store = {
  latest: Map<string, Reading>
  history: Map<string, Reading[]>
  listeners: Set<(reading: Reading) => void>
  snapshotListeners: Set<(snapshot: Snapshot) => void>
}
const globalStore = globalThis as unknown as { __pompanoTelemetry?: Store }
const store = globalStore.__pompanoTelemetry ?? (globalStore.__pompanoTelemetry = {
  latest: new Map<string, Reading>(), history: new Map<string, Reading[]>(),
  listeners: new Set<(reading: Reading) => void>(), snapshotListeners: new Set<(snapshot: Snapshot) => void>(),
})
store.snapshotListeners ??= new Set()

const DATA_FILE = process.env.TELEMETRY_STORE_FILE || join(process.cwd(), '.pompano-runtime', 'telemetry.json')
let tempSeq = 0
const isSim = (r: Reading) => r.simulated === true || r.deviceId.startsWith('SIM-')
function fromDisk(): Snapshot {
  try {
    const raw = JSON.parse(readFileSync(DATA_FILE, 'utf8')) as Snapshot
    if (!raw || !Array.isArray(raw.latest) || !raw.history || typeof raw.history !== 'object') throw new Error('Invalid snapshot')
    return raw
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { latest: [], history: {} }
    // Never silently replace corrupted telemetry with an empty store.
    throw error
  }
}
function reload() {
  const data = fromDisk()
  store.latest = new Map(data.latest.map(r => [r.pondId, r]))
  store.history = new Map(Object.entries(data.history))
}
function save() {
  mkdirSync(dirname(DATA_FILE), { recursive: true })
  const tmp = `${DATA_FILE}.${process.pid}.${++tempSeq}.tmp`
  const data: Snapshot = { latest: [...store.latest.values()], history: Object.fromEntries(store.history) }
  writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, DATA_FILE)
}

export function ingest(reading: Reading) {
  reload()
  const previous = store.latest.get(reading.pondId)
  const oldHistory = store.history.get(reading.pondId) ?? []
  const history = previous && isSim(previous) !== isSim(reading) ? oldHistory.filter(r => isSim(r) === isSim(reading)) : oldHistory
  store.latest.set(reading.pondId, reading)
  history.push(reading)
  if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY)
  store.history.set(reading.pondId, history)
  save()
  store.listeners.forEach(listener => listener(reading))
}
export function ingestBackfill(pondId: string, readings: Reading[]) {
  if (!readings.length || !readings.every(r => r.pondId === pondId && isSim(r))) throw new Error('Invalid backfill')
  reload()
  const result = [...readings].sort((a, b) => a.ts - b.ts).slice(-MAX_HISTORY)
  store.history.set(pondId, result)
  save()
  publishSnapshot()
  return result.length
}
export function clearSimulated(pondId?: string) {
  reload()
  for (const id of new Set([...store.latest.keys(), ...store.history.keys()])) {
    if (pondId && id !== pondId) continue
    const latest = store.latest.get(id)
    if (latest && isSim(latest)) store.latest.delete(id)
    const keep = (store.history.get(id) ?? []).filter(r => !isSim(r))
    if (keep.length) store.history.set(id, keep)
    else store.history.delete(id)
  }
  save()
  publishSnapshot()
}
export function snapshot(): Snapshot {
  reload()
  return { latest: [...store.latest.values()], history: Object.fromEntries(store.history) }
}
function publishSnapshot() { const snap = snapshot(); store.snapshotListeners.forEach(fn => fn(snap)) }
export function subscribe(listener: (reading: Reading) => void) {
  store.listeners.add(listener)
  return () => { store.listeners.delete(listener) }
}
export function subscribeSnapshot(listener: (snapshot: Snapshot) => void) {
  store.snapshotListeners.add(listener)
  return () => { store.snapshotListeners.delete(listener) }
}
