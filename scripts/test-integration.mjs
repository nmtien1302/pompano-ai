// Independent integration contract test: TS server routes + real Node device against mocked HTTP layer.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pompano-integration-'))
const names = ['lib/telemetry.ts', 'lib/demo-telemetry.ts', 'lib/sim-control.ts', 'lib/telemetry-store.ts',
  'app/api/sim/scenario/route.ts', 'app/api/sim/backfill/route.ts', 'app/api/sim/telemetry/route.ts',
  'app/api/telemetry/route.ts', 'app/api/telemetry/stream/route.ts']
function compile(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const code = ts.transpileModule(source, { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
    .replaceAll('require("@/lib/', `require("${path.join(dir, 'lib').replaceAll('\\', '/')}/`)
  const dest = path.join(dir, file.replace(/\.ts$/, '.js'))
  fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, code)
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
let server, child
try {
  for (const file of names) compile(file)
  process.env.NODE_ENV = 'development'
  const scenario = require(path.join(dir, 'app/api/sim/scenario/route.js'))
  const backfill = require(path.join(dir, 'app/api/sim/backfill/route.js'))
  const clear = require(path.join(dir, 'app/api/sim/telemetry/route.js'))
  const telemetryRoute = require(path.join(dir, 'app/api/telemetry/route.js'))
  const { pondIssues, LIMITS } = require(path.join(dir, 'lib/telemetry.js'))
  const { snapshot } = require(path.join(dir, 'lib/telemetry-store.js'))
  const streamRoute = require(path.join(dir, 'app/api/telemetry/stream/route.js'))
  const abort = new AbortController()
  const sse = streamRoute.GET(new Request('http://localhost:3001/api/telemetry/stream', { signal: abort.signal }))
  assert.match(sse.headers.get('content-type'), /text\/event-stream/)
  const reader = sse.body.getReader()
  const first = new TextDecoder().decode((await reader.read()).value)
  assert.match(first, /event: snapshot/)
  const send = async (method, pathName, payload) => {
    const req = new Request('http://localhost:3001' + pathName, { method,
      ...(payload !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}) })
    return pathName === '/api/sim/scenario' ? (method === 'GET' ? scenario.GET(req) : method === 'DELETE' ? scenario.DELETE(req) : scenario.POST(req))
      : pathName === '/api/sim/backfill' ? backfill.POST(req)
      : pathName === '/api/sim/telemetry' ? clear.DELETE(req) : telemetryRoute.POST(req)
  }
  assert.equal((await send('POST','/api/sim/scenario',{ pondId:'A02',scenario:'not-real' })).status, 400)
  assert.equal((await send('POST','/api/sim/backfill',{ pondId:'A02' })).status, 409)
  assert.equal((await send('POST','/api/sim/scenario',{ pondId:'A02',scenario:'cold' })).status, 200)
  const filled = await (await send('POST','/api/sim/backfill',{ pondId:'A02' })).json()
  assert.equal(filled.samples, 360)
  assert.equal(snapshot().history.A02.length, 360)
  assert.equal((await send('POST','/api/telemetry',{deviceId:'SIM-A02',pondId:'A02',ph:99,temp:-999,oxygen:'NaN',simulated:true})).status,400)
  assert.equal((await send('POST','/api/telemetry',{deviceId:'SIM-A02',pondId:'A02',ph:7.8,temp:22,oxygen:6.2,simulated:true})).status,200)
  let readingEvent = ''
  for (let i = 0; i < 5 && !readingEvent.includes('event: reading'); i++) {
    readingEvent = new TextDecoder().decode((await reader.read()).value)
  }
  assert.ok(readingEvent.includes('event: reading') && readingEvent.includes('SIM-A02'), 'SSE must publish device sample')
  abort.abort()
  const snap = snapshot()
  assert.equal(snap.latest[0].deviceId, 'SIM-A02'); assert.equal(snap.latest[0].simulated, true)
  assert.equal(snap.history.A02.length, 361)
  const issues = pondIssues('A02', snap.latest[0], Date.now(), LIMITS)
  assert.equal(issues[0].simulated,true)
  assert.equal(issues[0].metric,'temp')
  const { getEnvironmentRisk } = (() => {
    const input = fs.readFileSync(path.join(root, 'lib/pond-risk.ts'), 'utf8')
    const code = ts.transpileModule(input, { fileName: 'pond-risk.ts', compilerOptions: { target: 9, module: ts.ModuleKind.CommonJS } }).outputText
    fs.writeFileSync(path.join(dir,'lib/pond-risk.js'),code)
    return require(path.join(dir,'lib/pond-risk.js'))
  })()
  assert.ok(getEnvironmentRisk('A02', snap.latest[0], snap.history.A02, Date.now(), LIMITS).durationMinutes >= 29)
  assert.equal((await send('DELETE','/api/sim/telemetry',{pondId:'A02'})).status,200)
  assert.equal(snapshot().latest.length,0)
  assert.equal((await send('DELETE','/api/sim/scenario',{pondId:'A02'})).status,200)
  assert.equal((await (await send('GET','/api/sim/scenario')).json()).scenarios.length,0)
  console.log('PASS API: controls, strict validator (400), cold backfill 360, Issue.simulated, cleanup')

  // Now drive actual virtual-esp32 process through an HTTP server: safe/hot/invalid/offline/recovery.
  const state = new Map()
  const arrivals = []
  server = http.createServer(async (req,res) => {
    const chunks=[]; for await(const chunk of req)chunks.push(chunk)
    if (req.url==='/api/sim/scenario') { res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({scenarios:[...state.values()]}));return }
    if(req.url==='/api/telemetry') {
      const obj=JSON.parse(Buffer.concat(chunks).toString()); arrivals.push(obj)
      res.writeHead(typeof obj.oxygen==='number'?200:400,{'Content-Type':'application/json'});res.end('{}');return
    }
    res.writeHead(404);res.end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  child=spawn(process.execPath,['scripts/virtual-esp32.mjs','--ponds','A02','--base',base,'--interval','200'],{cwd:root, stdio:'ignore'})
  const wait=async(pred,what)=>{for(let i=0;i<35;i++){if(pred())return; await sleep(75)}throw Error('Missing '+what)}
  await wait(()=>arrivals.length>=2,'normal readings')
  assert.ok(arrivals.slice(0,2).every(r=>r.ph===7.8&&r.temp===28&&r.oxygen===6.2&&r.simulated&&r.deviceId==='SIM-A02'))
  state.set('A02',{pondId:'A02',scenario:'hot',ph:7.8,temp:35,oxygen:6.2})
  await wait(()=>arrivals.some(r=>r.temp===35),'hot injection')
  state.set('A02',{pondId:'A02',scenario:'invalid'})
  await wait(()=>arrivals.some(r=>r.oxygen==='NaN'),'invalid injection')
  state.set('A02',{pondId:'A02',scenario:'offline'})
  await sleep(350); const count=arrivals.length
  await sleep(500); assert.equal(arrivals.length,count,'offline must stop POST')
  state.delete('A02')
  await wait(()=>arrivals.length>count && arrivals.at(-1).temp===28,'recovery')
  console.log('PASS Node device: normal -> hot -> 400 invalid -> offline stop -> recovery')
} finally {
  child?.kill(); if (server) await new Promise(resolve=>server.close(resolve))
  fs.rmSync(dir,{recursive:true,force:true})
}
