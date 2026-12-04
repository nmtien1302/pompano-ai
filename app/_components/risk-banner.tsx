'use client'

import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Clock3, Radio, ShieldCheck, TestTube2, X } from 'lucide-react'
import { getEnvironmentRisk } from '@/lib/pond-risk'
import { useFarm } from '@/lib/farm-store'
import { forecastPond, riskiestForecast } from '@/lib/predictive-ai'
import { DEMO_PRESETS, validDemoConfig, type DemoConfig, type DemoScenario } from '@/lib/demo-telemetry'
import { OFFLINE_AFTER_MS } from '@/lib/telemetry'
import { useTelemetry } from '@/lib/use-telemetry'
import { useFarmIssues } from './shared'
import { Modal, useAppUI } from './ui'

export function DemoStatusBar() {
  const { demo, setDemo, latest, scenarios, reload } = useTelemetry()
  const { clearSimulatedNotices } = useFarm()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const simulatedPonds = Object.values(latest).filter(r => r.simulated || r.deviceId.startsWith('SIM-')).map(r => r.pondId)
  if (!simulatedPonds.length && !scenarios.length && !demo) return null
  const clear = async (erase: boolean) => {
    setWorking(true); setError('')
    try {
      const stop = await fetch('/api/sim/scenario', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
      if (!stop.ok) throw Error((await stop.json()).error ?? `HTTP ${stop.status}`)
      setDemo(null)
      if (erase) {
        const resp = await fetch('/api/sim/telemetry', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) })
        if (!resp.ok) throw Error((await resp.json()).error ?? `HTTP ${resp.status}`)
        clearSimulatedNotices()
        await reload()
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không thể xóa kịch bản') }
    finally { setWorking(false) }
  }
  return <div className="demo-active-banner no-print" role="status">
    <div><strong>ĐANG KIỂM THỬ · {scenarios.length ? scenarios.map(s => `Ao ${s.pondId} (${s.scenario})`).join(', ') : `Nguồn mô phỏng: ${simulatedPonds.join(', ')}`}</strong>
      <span>Dữ liệu từ thiết bị ảo qua API telemetry và SSE; cảnh báo mô phỏng được đánh dấu riêng. Dừng simulator nếu muốn loại bỏ hoàn toàn dòng dữ liệu SIM.</span>
      {error && <span role="alert">{error}</span>}</div>
    <button disabled={working} type="button" className="outline-button" onClick={() => void clear(false)}>Đặt lại bình thường <X /></button>
    <button disabled={working} type="button" className="outline-button" onClick={() => void clear(true)}>Xóa dữ liệu & thông báo mô phỏng</button>
  </div>
}

export function ScenarioLab() {
  const { farmPonds } = useFarm()
  const { demo, setDemo, scenarios, latest, reload } = useTelemetry()
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState(false)
  const [draft, setDraft] = useState<DemoConfig>({ pondId: 'A01', scenario: 'safe', ph: 7.8, temp: 28, oxygen: 6.2 })
  const [error, setError] = useState('')
  const [canFallback, setCanFallback] = useState(false)
  const [applied, setApplied] = useState<DemoConfig | null>(null)
  const current = DEMO_PRESETS.find(item => item.id === draft.scenario)
  const choosePreset = (scenario: DemoScenario) => {
    const preset = DEMO_PRESETS.find(item => item.id === scenario)!
    setDraft(before => ({ pondId: before.pondId, scenario: preset.id, ph: preset.ph, temp: preset.temp, oxygen: preset.oxygen }))
    setError(''); setCanFallback(false)
  }
  const updateMetric = (field: 'ph' | 'temp' | 'oxygen', input: string) => {
    setDraft(before => ({ ...before, scenario: 'custom', [field]: input.trim() === '' ? NaN : Number(input) }))
    setError(''); setCanFallback(false)
  }
  const apply = async () => {
    if (!validDemoConfig(draft)) { setError('pH phải từ 0–14, nhiệt độ -5–60°C, oxy 0–20 mg/L.'); return }
    if (!farmPonds.some(pond => pond.id === draft.pondId)) { setError('Hãy chọn ao thuộc trang trại hiện tại.'); return }
    setWorking(true); setError(''); setDemo(null); setCanFallback(false)
    try {
      const response = await fetch('/api/sim/scenario', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      if (!response.ok) throw Error((await response.json()).error ?? `HTTP ${response.status}`)
      if (draft.scenario === 'cold') {
        const fill = await fetch('/api/sim/backfill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pondId: draft.pondId }) })
        if (!fill.ok) throw Error(`Đã bật kịch bản nhưng không thể nạp 30 phút lịch sử: HTTP ${fill.status}`)
      }
      setApplied({ ...draft })
      setOpen(false)
      void reload()
      // Surface missing device explicitly; do not quietly generate fake browser readings.
      const old = latest[draft.pondId]?.ts ?? 0
      if (draft.scenario === 'offline' || draft.scenario === 'invalid') return
      window.setTimeout(async () => {
        try {
          const response = await fetch('/api/telemetry', { cache: 'no-store' })
          const snapshot = await response.json()
          const reading = snapshot.latest?.find((r: { pondId: string }) => r.pondId === draft.pondId)
          if (!reading || reading.ts <= old || !(reading.simulated || reading.deviceId?.startsWith('SIM-'))) {
            setError(`Chưa thấy gói tin mới từ thiết bị ảo của ao ${draft.pondId}. Chạy pnpm esp32:sim (A02–A04) hoặc pnpm wokwi:bridge (A01).`)
            setCanFallback(true); setOpen(true)
          }
        } catch { setCanFallback(true); setError('Không thể xác minh dữ liệu mới từ thiết bị mô phỏng.'); setOpen(true) }
      }, 5500)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Không gửi được yêu cầu'); setCanFallback(true) }
    finally { setWorking(false) }
  }
  return <>
    <button type="button" className="outline-button scenario-launch no-print" onClick={() => {
      setDraft(scenarios[0] ?? demo ?? { pondId: farmPonds[0]?.id ?? 'A01', scenario: 'safe', ph: 7.8, temp: 28, oxygen: 6.2 })
      setError(''); setCanFallback(false); setOpen(true)
    }}><TestTube2 /> {scenarios.length || demo ? 'Đổi tình huống thử' : 'Kiểm thử tình huống'}</button>
    {open && <Modal title="Điều khiển kiểm thử môi trường" description="Điều khiển tình huống tại thiết bị ảo. Mẫu đo mới đi qua /api/telemetry, validate, lưu dữ liệu, SSE và cảnh báo." size="lg" onClose={() => setOpen(false)}>
      <div className="scenario-mode-note">FAULT INJECTION · THIẾT BỊ ẢO → API TELEMETRY → CẢNH BÁO THẬT (GẮN NHÃN MÔ PHỎNG)</div>
      <label className="demo-pond-select">Thử trên ao nào?
        <select className="select-field" value={draft.pondId} onChange={event => setDraft(before => ({ ...before, pondId: event.target.value }))}>
          {farmPonds.map(pond => <option key={pond.id} value={pond.id}>{pond.name} ({pond.id})</option>)}
        </select>
      </label>
      <div className="scenario-layout">
        <div className="scenario-list" aria-label="Chọn tình huống kiểm thử">{DEMO_PRESETS.filter(item => item.id !== 'custom').map(item => <button type="button" aria-pressed={draft.scenario === item.id} key={item.id} className={draft.scenario === item.id ? 'selected' : ''} onClick={() => choosePreset(item.id)}>{item.name}<ArrowRight /></button>)}</div>
        <div className="scenario-preview">
          <span className="scenario-watermark">THIẾT BỊ ẢO SẼ PHÁT CHỈ SỐ NÀY</span>
          <h3>{current?.name ?? 'Tự nhập chỉ số'}</h3><p>{current?.note ?? 'Chỉ số được kiểm tra theo ngưỡng Cài đặt.'}</p>
          <div className="demo-metric-form">
            <label>pH <input type="number" min="0" max="14" step="0.1" value={Number.isFinite(draft.ph) ? draft.ph : ''} onChange={event => updateMetric('ph', event.target.value)} /></label>
            <label>Nhiệt độ (°C) <input type="number" min="-5" max="60" step="0.1" value={Number.isFinite(draft.temp) ? draft.temp : ''} onChange={event => updateMetric('temp', event.target.value)} /></label>
            <label>Oxy (mg/L) <input type="number" min="0" max="20" step="0.1" value={Number.isFinite(draft.oxygen) ? draft.oxygen : ''} onChange={event => updateMetric('oxygen', event.target.value)} /></label>
          </div>
          {error && <p role="alert" className="demo-error">{error}</p>}
          <p className="muted-note">Offline: dừng POST và chờ 15 giây; Invalid: gửi payload sai để server trả 400. Nhiệt độ thấp 30 phút: nạp lịch sử qua backfill dev-only. Không phát sinh lỗi ngẫu nhiên.</p>
          <div className="demo-modal-actions">
            <button disabled={working} type="button" className="primary-button" onClick={() => void apply()}>{working ? 'Đang gửi...' : 'Kích hoạt trên thiết bị ảo'} <ArrowRight /></button>
            {canFallback && <button type="button" className="outline-button" onClick={() => { setDemo(applied ?? draft); setError('Đang dùng chế độ xem trước trong trình duyệt: KHÔNG đi qua API, KHÔNG tạo thông báo thật.'); setOpen(false) }}>Xem trước giao diện (fallback thủ công)</button>}
          </div>
        </div>
      </div>
    </Modal>}
  </>
}

export function RiskBanner() {
  const { farmPonds, settings } = useFarm()
  const { latest, history, now, connected, demo } = useTelemetry()
  const { all } = useFarmIssues()
  const { navigate } = useAppUI()
  const entries = useMemo(() => farmPonds.map((pond) => ({ pond, risk: getEnvironmentRisk(pond.id, latest[pond.id], history[pond.id] ?? [], now, settings.limits) })), [farmPonds, latest, history, now, settings.limits])
  const priority = [...entries].sort((a, b) => ({ high: 0, watch: 1, unknown: 2, safe: 3 })[a.risk.level] - ({ high: 0, watch: 1, unknown: 2, safe: 3 })[b.risk.level])
  const high = entries.filter((entry) => entry.risk.level === 'high')
  const watch = entries.filter((entry) => entry.risk.level === 'watch')
  const unknown = entries.filter((entry) => entry.risk.level === 'unknown')
  const active = priority[0]
  const demoRisk = demo ? entries.find((entry) => entry.pond.id === demo.pondId)?.risk : null
  const future = riskiestForecast(farmPonds.map((pond) => forecastPond(pond.id, latest[pond.id] && now - latest[pond.id].ts <= OFFLINE_AFTER_MS ? history[pond.id] ?? [] : [], settings.limits)))
  const forecastRisk = !high.length && !watch.length && future?.ready && future.risk !== 'safe'
  const label = high.length ? 'CẦN CAN THIỆP NGAY' : watch.length ? 'CẦN THEO DÕI' : forecastRisk ? 'NGUY CƠ DỰ BÁO · CHƯA XẢY RA' : demo ? (demoRisk?.level === 'unknown' ? 'MÔ PHỎNG · CHƯA XÁC ĐỊNH' : 'KẾT QUẢ KIỂM THỬ TRÊN DASHBOARD') : unknown.length || !connected ? 'DỮ LIỆU CHƯA ĐỦ' : 'MÔI TRƯỜNG ĐANG ỔN ĐỊNH'
  const tone = high.length ? 'danger' : watch.length ? 'warning' : forecastRisk ? 'warning' : demo ? (demoRisk?.level === 'unknown' ? 'unknown' : 'safe') : unknown.length || !connected ? 'unknown' : 'safe'
  const summary = high.length ? `${high.length} ao nguy hiểm · ${watch.length} ao cảnh báo mức vừa` : watch.length ? `${watch.length} ao cần theo dõi sát` : forecastRisk ? `Ao ${future.pondId} có xu hướng đáng chú ý trong 4 giờ tới` : demo ? `Ao ${demo.pondId}: ${demoRisk?.label ?? 'Chưa xác định'} (mô phỏng) · ${unknown.length} ao chưa đủ dữ liệu` : unknown.length ? `${unknown.length} ao chưa có số đo trực tiếp` : 'Chưa phát hiện chỉ số môi trường vượt ngưỡng'
  return <>
    <section className={`risk-banner ${tone}`} aria-live="polite" aria-label="Tình trạng ao nuôi cần chú ý">
      <div className="risk-banner-icon">{tone === 'safe' ? <ShieldCheck /> : tone === 'unknown' ? <Radio /> : <AlertTriangle />}</div>
      <div className="risk-banner-content"><div className="risk-banner-kicker">{label}</div><h2>{summary}</h2><p>{forecastRisk ? `${future.title}. ${future.detail} Đây là ước tính xu hướng, không phải tỷ lệ sống dự báo.` : demo && !high.length && !watch.length ? `Ao ${demo.pondId}: ${demoRisk?.message ?? 'Chưa có dữ liệu hợp lệ'}. Những ao khác vẫn hiển thị theo cảm biến thật.` : active && active.risk.level !== 'safe' ? `Ao ${active.pond.id}: ${active.risk.message}` : 'Tỷ lệ sống thực tế được ghi từ nhật ký cá chết; cảnh báo môi trường được đánh giá riêng.'}</p>
      <span className="risk-banner-meta">{demo ? `Đang dùng mẫu mô phỏng cho Ao ${demo.pondId} · ` : ''}{all.length ? `${all.length} sự cố môi trường hiện còn tồn tại (kể cả đã xác nhận)` : 'Không có sự cố cảm biến hiện tại'} · {now ? `Cập nhật ${new Date(now).toLocaleTimeString('vi-VN')}` : 'Đang tải'}</span></div>
      <button className="risk-banner-action" onClick={() => navigate(forecastRisk ? 'AI phân tích' : tone === 'safe' ? 'Ao nuôi' : 'Cảnh báo')}>{forecastRisk ? 'Xem xu hướng' : tone === 'safe' ? 'Xem các ao' : 'Xem cảnh báo'} <ArrowRight /></button>
    </section>
    <section className="risk-pond-overview" aria-label="Trạng thái môi trường từng ao">
      <div className="risk-overview-head"><div><h2>Tình trạng từng ao</h2><p>{demo ? `Ao ${demo.pondId} sử dụng dữ liệu kiểm thử; các ao khác vẫn dùng dữ liệu thực.` : 'Đánh giá từ dữ liệu mới nhất. Ao nguy hiểm được đưa lên trước.'}</p></div><ScenarioLab /></div>
      <div className="risk-mini-grid">{priority.map(({ pond, risk }) => {const reading = latest[pond.id];return <button key={pond.id} type="button" className={`risk-mini-card ${risk.level}`} onClick={() => navigate(`pond:${pond.id}`)}><div className="risk-mini-title"><strong>{pond.name}</strong><span className={`risk-pill ${risk.level}`}>{risk.label}</span></div><div className="risk-mini-values"><span>pH <b>{risk.isCurrent ? reading?.ph.toFixed(2) : '—'}</b></span><span>Nhiệt độ <b>{risk.isCurrent ? `${reading?.temp.toFixed(1)}°C` : '—'}</b></span><span>Oxy <b>{risk.isCurrent ? reading?.oxygen.toFixed(2) : '—'}</b></span></div><p>{risk.message}</p><div className="risk-mini-footer"><span><Clock3 /> {reading ? `Mẫu cuối: ${new Date(reading.ts).toLocaleTimeString('vi-VN')}` : 'Chưa có dữ liệu'}</span><span>Xem chi tiết <ArrowRight /></span></div></button>})}</div>
    </section>
  </>
}
