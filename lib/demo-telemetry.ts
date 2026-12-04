// EXPLICIT UI-ONLY FALLBACK if no simulator is running. Not used in the real injection path.
import type { Reading } from './telemetry'

export type DemoScenario = 'safe' | 'ph-low' | 'ph-high' | 'hot' | 'cold' | 'oxygen' | 'combined' | 'offline' | 'invalid' | 'learning' | 'recovery' | 'custom'
export type DemoConfig = { pondId: string; scenario: DemoScenario; ph: number; temp: number; oxygen: number }
export type DemoPreset = { id: DemoScenario; name: string; ph: number; temp: number; oxygen: number; note: string }

export const DEMO_PRESETS: DemoPreset[] = [
  { id: 'safe', name: 'Môi trường bình thường', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Các chỉ số đều trong ngưỡng. Dashboard sẽ không báo pH thấp cho ao đang thử.' },
  { id: 'ph-low', name: 'pH thấp', ph: 6.18, temp: 28.2, oxygen: 6.2, note: 'pH dưới ngưỡng nguy hiểm 7.0.' },
  { id: 'ph-high', name: 'pH cao', ph: 9.3, temp: 28, oxygen: 6.2, note: 'pH cao hơn ngưỡng nguy hiểm 9.0.' },
  { id: 'hot', name: 'Nhiệt độ cao', ph: 7.8, temp: 35, oxygen: 6.2, note: 'Nhiệt độ 35°C cao hơn ngưỡng nguy hiểm.' },
  { id: 'cold', name: 'Nhiệt độ thấp 30 phút', ph: 7.8, temp: 22, oxygen: 6.2, note: 'Mô phỏng liên tục 30 phút có nhiệt độ 22°C.' },
  { id: 'oxygen', name: 'Thiếu oxy', ph: 7.8, temp: 28, oxygen: 3.2, note: 'Oxy giảm xuống mức nguy hiểm 3.2 mg/L.' },
  { id: 'combined', name: 'Nhiều sự cố đồng thời', ph: 9.3, temp: 35, oxygen: 3.2, note: 'Cùng lúc pH cao, nóng và thiếu oxy.' },
  { id: 'offline', name: 'ESP32 mất kết nối', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Giả lập không có mẫu mới hơn 15 giây.' },
  { id: 'invalid', name: 'Cảm biến gửi giá trị lỗi', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Giả lập dữ liệu bị từ chối: không có mẫu hợp lệ để hiện số đo.' },
  { id: 'learning', name: 'Chưa đủ dữ liệu dự báo', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Chỉ có vài mẫu gần đây, không đủ để ngoại suy xu hướng.' },
  { id: 'recovery', name: 'Trở lại bình thường', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Số đo mới đã ở ngưỡng an toàn; cảnh báo hiện tại được gỡ.' },
  { id: 'custom', name: 'Tự nhập chỉ số', ph: 7.8, temp: 28, oxygen: 6.2, note: 'Tùy chỉnh pH, nhiệt độ và oxy để kiểm tra ngưỡng cảnh báo.' },
]

export function validDemoConfig(config: DemoConfig): boolean {
  return /^[A-Z]\d{2}$/.test(config.pondId) && Number.isFinite(config.ph) && config.ph >= 0 && config.ph <= 14 && Number.isFinite(config.temp) && config.temp >= -5 && config.temp <= 60 && Number.isFinite(config.oxygen) && config.oxygen >= 0 && config.oxygen <= 20
}

// Generate locally at render-time so the demo remains 'current', independent of real SSE.
// The 30-minute mode contains genuine consecutive synthetic points at 5-second intervals.
export function makeDemoReadings(config: DemoConfig, now: number): { latest?: Reading; history: Reading[] } {
  if (!validDemoConfig(config)) return { history: [] }
  if (config.scenario === 'invalid') return { history: [] }
  const elapsed = config.scenario === 'offline' ? 15_000 : 0
  const end = now - elapsed
  const span = config.scenario === 'cold' ? 30 * 60_000 : config.scenario === 'learning' ? 10_000 : 3 * 60_000
  const step = config.scenario === 'learning' ? 5_000 : 5_000
  const history: Reading[] = []
  for (let ts = end - span; ts <= end; ts += step) {
    history.push({ deviceId: 'DEMO-ESP32', pondId: config.pondId, ph: config.ph, temp: config.temp, oxygen: config.oxygen, ts })
  }
  const latest = history.at(-1)
  return { latest, history }
}
