'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { LIMITS, MAX_HISTORY, pondIssues, type Issue, type Limits, type Reading, type Snapshot } from './telemetry'
import { makeDemoReadings, type DemoConfig } from './demo-telemetry'

type Telemetry = {
  latest: Record<string, Reading>
  history: Record<string, Reading[]>
  issues: Issue[]
  connected: boolean
  now: number
  reload: () => Promise<void>
  scenarios: DemoConfig[]
  demo: DemoConfig | null
  setDemo: (config: DemoConfig | null) => void
  demoAcks: string[]
  acknowledgeDemo: (keys: string[]) => void
  unacknowledgeDemo: (key: string) => void
}

const TelemetryContext = createContext<Telemetry>({
  latest: {}, history: {}, issues: [], connected: false, now: 0,
  reload: async () => {}, scenarios: [], demo: null, setDemo: () => {}, demoAcks: [], acknowledgeDemo: () => {}, unacknowledgeDemo: () => {},
})

export function TelemetryProvider({ children, limits = LIMITS }: { children: React.ReactNode; limits?: Limits }) {
  const [realLatest, setRealLatest] = useState<Record<string, Reading>>({})
  const [realHistory, setRealHistory] = useState<Record<string, Reading[]>>({})
  const [connected, setConnected] = useState(false)
  const [now, setNow] = useState(0)
  const [scenarios, setScenarios] = useState<DemoConfig[]>([])
  const [demo, setDemoState] = useState<DemoConfig | null>(null)
  const [demoAcks, setDemoAcks] = useState<string[]>([])

  const setDemo = useCallback((config: DemoConfig | null) => {
    setDemoState(config)
    setDemoAcks([])
  }, [])
  const acknowledgeDemo = useCallback((keys: string[]) => setDemoAcks((prev) => [...new Set([...prev, ...keys])]), [])
  const unacknowledgeDemo = useCallback((key: string) => setDemoAcks((prev) => prev.filter((item) => item !== key)), [])

  const applySnapshot = useCallback((data: Snapshot) => {
    setRealLatest(Object.fromEntries(data.latest.map((reading) => [reading.pondId, reading])))
    setRealHistory(data.history)
  }, [])

  useEffect(() => {
    const source = new EventSource('/api/telemetry/stream')
    source.onopen = () => setConnected(true)
    source.onerror = () => setConnected(false)
    source.addEventListener('snapshot', (event) => applySnapshot(JSON.parse((event as MessageEvent).data) as Snapshot))
    source.addEventListener('reading', (event) => {
      const reading = JSON.parse((event as MessageEvent).data) as Reading
      setRealLatest((prev) => ({ ...prev, [reading.pondId]: reading }))
      setRealHistory((prev) => ({ ...prev, [reading.pondId]: [...(prev[reading.pondId] ?? []), reading].slice(-MAX_HISTORY) }))
    })
    setNow(Date.now())
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { source.close(); window.clearInterval(tick) }
  }, [applySnapshot])

  useEffect(() => {
    let alive = true
    const refresh = async () => {
      try {
        const res = await fetch('/api/sim/scenario', { cache: 'no-store' })
        if (res.ok) { const data = await res.json(); if (alive) setScenarios(Array.isArray(data.scenarios) ? data.scenarios : []) }
      } catch { /* Simulator not installed/offline: no implicit fallback. */ }
    }
    void refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  const reload = useCallback(async () => {
    const response = await fetch('/api/telemetry', { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    applySnapshot(await response.json())
    setNow(Date.now())
  }, [applySnapshot])

  const { latest, history } = useMemo(() => {
    if (!demo) return { latest: realLatest, history: realHistory }
    const sample = makeDemoReadings(demo, now)
    const viewLatest = { ...realLatest }
    if (sample.latest) viewLatest[demo.pondId] = sample.latest
    else delete viewLatest[demo.pondId]
    return { latest: viewLatest, history: { ...realHistory, [demo.pondId]: sample.history } }
  }, [demo, realLatest, realHistory, now])

  const issues = useMemo(() => Object.values(latest).flatMap((reading) => pondIssues(reading.pondId, reading, now, limits)), [latest, now, limits])
  const value = useMemo(() => ({ latest, history, issues, connected, now, reload, scenarios, demo, setDemo, demoAcks, acknowledgeDemo, unacknowledgeDemo }), [latest, history, issues, connected, now, reload, scenarios, demo, setDemo, demoAcks, acknowledgeDemo, unacknowledgeDemo])

  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>
}

export function useTelemetry() {
  return useContext(TelemetryContext)
}
