// Test rule-based risk assessment independently from React or Wokwi.
// Run after pnpm install: node scripts/test-ui-risk.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const projectRoot = path.resolve(import.meta.dirname, '..')
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pompano-ui-tests-'))
try {
  for (const file of ['telemetry.ts', 'pond-risk.ts']) {
    const input = fs.readFileSync(path.join(projectRoot, 'lib', file), 'utf8')
    const code = ts.transpileModule(input, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
    fs.writeFileSync(path.join(folder, file.replace('.ts', '.js')), code)
  }
  const { getEnvironmentRisk } = require(path.join(folder, 'pond-risk.js'))
  const { LIMITS, pondIssues, parseReading } = require(path.join(folder, 'telemetry.js'))
  const now = 2_000_000_000_000
  const r = (ts, temp = 28, ph = 7.8, oxygen = 6.2) => ({ deviceId: 'TEST', pondId: 'A01', ts, temp, ph, oxygen })
  const check = (testName, testFn) => { testFn(); process.stdout.write(`PASS  ${testName}\n`) }
  check('Bình thường', () => assert.equal(getEnvironmentRisk('A01', r(now), [r(now)], now, LIMITS).level, 'safe'))
  check('Nhiệt độ 35°C -> nguy cơ cao, không phải % sống dự báo', () => assert.equal(getEnvironmentRisk('A01', r(now, 35), [r(now, 35)], now, LIMITS).level, 'high'))
  check('Nhiệt độ 22°C -> nguy cơ cao', () => assert.equal(getEnvironmentRisk('A01', r(now, 22), [r(now, 22)], now, LIMITS).level, 'high'))
  check('pH 9.3 -> nguy cơ cao', () => assert.equal(getEnvironmentRisk('A01', r(now, 28, 9.3), [r(now, 28, 9.3)], now, LIMITS).level, 'high'))
  check('Oxy 3.2 -> nguy cơ cao', () => assert.equal(getEnvironmentRisk('A01', r(now, 28, 7.8, 3.2), [r(now, 28, 7.8, 3.2)], now, LIMITS).level, 'high'))
  check('Ba bất thường -> ghi nhận đủ ba', () => {
    const reading = r(now, 35, 9.3, 3.2)
    assert.equal(pondIssues('A01', reading, now, LIMITS).length, 3)
    assert.match(getEnvironmentRisk('A01', reading, [reading], now, LIMITS).message, /3 chỉ số/)
  })
  check('Kéo dài 30 phút có chuỗi liên tục', () => {
    const data = Array.from({ length: 901 }, (_, i) => r(now - 1_800_000 + i * 2000, 35))
    const risk = getEnvironmentRisk('A01', data.at(-1), data, now, LIMITS)
    assert.equal(risk.level, 'high')
    assert.equal(risk.durationMinutes, 30)
  })
  check('Mất mẫu giữa chừng không khẳng định kéo dài', () => {
    const data = [r(now - 1_800_000, 35), r(now - 2000, 35), r(now, 35)]
    assert.equal(getEnvironmentRisk('A01', data.at(-1), data, now, LIMITS).durationMinutes, null)
  })
  check('ESP32 Offline -> chưa xác định', () => assert.equal(getEnvironmentRisk('A01', r(now - 16_000, 35), [], now, LIMITS).level, 'unknown'))
  check('Chưa có dữ liệu -> chưa xác định', () => assert.equal(getEnvironmentRisk('A01', undefined, [], now, LIMITS).level, 'unknown'))
  check('Nhiệt độ 125°C bị từ chối', () => assert.equal(parseReading({ deviceId: 'TEST', pondId: 'A01', ph: 7.8, temp: 125, oxygen: 6 }), null))
  check('Hồi phục 28°C -> bình thường', () => assert.equal(getEnvironmentRisk('A01', r(now), [r(now - 2000, 35), r(now)], now, LIMITS).level, 'safe'))
  process.stdout.write('12/12 kịch bản PASS\n')
} finally {
  fs.rmSync(folder, { recursive: true, force: true })
}
