// Local scenario checks; no server/Wokwi needed.
// Run: node scripts/test-demo-telemetry.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pompano-demo-'))
try {
  for (const name of ['telemetry.ts', 'pond-risk.ts', 'demo-telemetry.ts']) {
    const source = fs.readFileSync(path.join(root, 'lib', name), 'utf8')
    const compiled = ts.transpileModule(source, { fileName: name, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
    fs.writeFileSync(path.join(dir, name.replace('.ts', '.js')), compiled)
  }
  const { DEMO_PRESETS, makeDemoReadings, validDemoConfig } = require(path.join(dir, 'demo-telemetry.js'))
  const { getEnvironmentRisk } = require(path.join(dir, 'pond-risk.js'))
  const { LIMITS, pondIssues } = require(path.join(dir, 'telemetry.js'))
  const now = 2_000_000_000_000
  let count = 0
  for (const preset of DEMO_PRESETS) {
    const config = { ...preset, pondId: 'A01', scenario: preset.id }
    assert.equal(validDemoConfig(config), true, `Invalid preset ${preset.id}`)
    const { latest, history } = makeDemoReadings(config, now)
    const risk = getEnvironmentRisk('A01', latest, history, now, LIMITS)
    if (['safe', 'learning', 'recovery', 'custom'].includes(preset.id)) assert.equal(risk.level, 'safe', preset.id)
    if (['ph-low', 'ph-high', 'hot', 'cold', 'oxygen', 'combined'].includes(preset.id)) assert.equal(risk.level, 'high', preset.id)
    if (['offline', 'invalid'].includes(preset.id)) assert.equal(risk.level, 'unknown', preset.id)
    if (preset.id === 'cold') assert.equal(risk.durationMinutes, 30)
    if (preset.id === 'combined') assert.equal(pondIssues('A01', latest, now, LIMITS).length, 3)
    if (preset.id === 'invalid') assert.equal(latest, undefined)
    if (preset.id === 'offline') assert.equal(now - latest.ts, 15_000)
    console.log('PASS', preset.id, risk.level)
    count++
  }
  const input = { pondId: 'A01', scenario: 'custom', ph: 15, temp: 28, oxygen: 5 }
  assert.equal(validDemoConfig(input), false)
  console.log(`PASS invalid custom; ${count + 1} tests completed`)
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
