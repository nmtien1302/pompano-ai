import { snapshot } from '@/lib/telemetry-store'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// File-backed SSE: detects telemetry written by other Next.js workers.
export function GET(request: Request) {
  const encoder = new TextEncoder()
  let cleanup = () => {}
  const stream = new ReadableStream({
    start(controller) {
      let closed = false
      let last = ''
      let lastLatest = new Map<string, number>()
      let initialized = false
      const send = (event: string, data: unknown) => {
        if (closed) return
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) }
        catch { cleanup() }
      }
      const check = () => {
        if (closed) return
        try {
          const current = snapshot()
          const serialized = JSON.stringify(current)
          if (serialized !== last) {
            last = serialized
            send('snapshot', current)
            if (initialized) {
              for (const reading of current.latest) {
                if (lastLatest.get(reading.pondId) !== reading.ts) send('reading', reading)
              }
            }
            lastLatest = new Map(current.latest.map(r => [r.pondId, r.ts]))
            initialized = true
          }
        } catch (error) { console.error('Telemetry SSE read failed', error) }
      }
      check()
      const poll = setInterval(check, 1000)
      const ping = setInterval(() => {
        if (!closed) try { controller.enqueue(encoder.encode(': ping\n\n')) } catch { cleanup() }
      }, 15_000)
      cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(poll)
        clearInterval(ping)
        request.signal.removeEventListener('abort', cleanup)
        try { controller.close() } catch {}
      }
      request.signal.addEventListener('abort', cleanup)
    },
    cancel() { cleanup() },
  })
  return new Response(stream, { headers: {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  } })
}
