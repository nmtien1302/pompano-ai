// Integration contract for Wokwi bridge: HTTP polling -> serial commands, TLM -> HTTP.
// Uses a loopback TCP serial fixture instead of real Wokwi hardware.
import assert from 'node:assert/strict'
import net from 'node:net'
import http from 'node:http'
import { spawn } from 'node:child_process'
const sleep = ms => new Promise(r=>setTimeout(r,ms))
const listen = srv => new Promise(resolve=>srv.listen(0,'127.0.0.1',()=>resolve(srv.address().port)))
const serial = net.createServer()
let incoming='',socket
serial.on('connection',conn=>{socket=conn;conn.on('data',chunk=>{incoming+=chunk.toString('latin1')}); /* RFC2217 negotiation may arrive split across packets */ conn.write(Buffer.from([255,251])); setTimeout(()=>conn.write(Buffer.from([44])),10)})
const serialPort = await listen(serial)
let active=null
const received=[]
const api=http.createServer(async (req,res)=>{
  if(req.url==='/api/sim/scenario') {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({scenarios:active?[active]:[]}));return}
  if(req.url==='/api/telemetry') {
    let chunks=[];for await(const chunk of req)chunks.push(chunk)
    const payload=JSON.parse(Buffer.concat(chunks).toString()); received.push(payload)
    res.writeHead(typeof payload.oxygen==='number'?200:400);res.end('{}');return
  }
  res.writeHead(404);res.end()
})
const apiPort=await listen(api)
const base=`http://127.0.0.1:${apiPort}`
const child=spawn(process.execPath,['scripts/wokwi-bridge.mjs','--port',String(serialPort),'--base',base,'--interval','200'],{cwd:new URL('..',import.meta.url),stdio:['ignore','pipe','pipe']})
let logs='';child.stdout.on('data',b=>logs+=b.toString());child.stderr.on('data',b=>logs+=b.toString())
async function wait(predicate,description) {for(let i=0;i<45;i++){if(predicate())return;await sleep(80)}throw Error(`Timed out ${description}: ${logs}`)}
try {
  await wait(()=>incoming.includes('simoff\n'),'default safe command')
  await wait(()=>incoming.includes(String.fromCharCode(255,253,44)), 'RFC2217 COM_PORT response')
  active={pondId:'A01',scenario:'hot',ph:7.8,temp:35,oxygen:6.2}
  await wait(()=>incoming.includes('sim 7.8 35 6.2\n'),'manual hot command')
  socket.write('TLM {"deviceId":"ESP32-A01","pondId":"A01","ph":7.8,"temp":35,"oxygen":6.2}\n')
  await wait(()=>received.length>0,'forward to telemetry endpoint')
  assert.equal(received[0].simulated,true)
  assert.equal(received[0].deviceId,'SIM-A01')
  assert.ok(received[0].ts>1000000000000)
  active={pondId:'A01',scenario:'invalid'}
  await wait(()=>incoming.includes('sim invalid\n'),'invalid command')
  socket.write('TLM {"deviceId":"ESP32-A01","pondId":"A01","ph":99,"temp":-999,"oxygen":"NaN"}\n')
  await wait(()=>received.length>1,'invalid data to validation endpoint')
  assert.equal(received[1].oxygen,'NaN')
  active={pondId:'A01',scenario:'offline'}
  await wait(()=>incoming.includes('simdown\n'),'offline serial command')
  active=null
  await wait(()=>incoming.lastIndexOf('simoff\n')>incoming.indexOf('simdown\n'),'safe restored on DELETE')
  console.log('PASS Wokwi Bridge: default safe, hot, telemetry forwarded, invalid, simdown, simoff')
} finally {
  child.kill(); await new Promise(r=>serial.close(r)); await new Promise(r=>api.close(r))
}
