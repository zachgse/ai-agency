import { subscribe } from '@/lib/bus';

export const dynamic = 'force-dynamic';

// GET /api/stream — Server-Sent Events feed the studio page listens to.
export async function GET(req: Request) {
  const enc = new TextEncoder();
  let unsub = () => {};
  let ping: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const stop = () => {
        unsub();
        clearInterval(ping);
        try { ctrl.close(); } catch {}
      };
      const write = (chunk: string) => {
        try { ctrl.enqueue(enc.encode(chunk)); } catch { stop(); }
      };
      write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);
      unsub = subscribe((ev) => write(`data: ${JSON.stringify(ev)}\n\n`));
      ping = setInterval(() => write(': ping\n\n'), 15000);
      req.signal.addEventListener('abort', stop);
    },
    cancel() {
      unsub();
      clearInterval(ping);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
