import { cleanBrief } from '@/lib/brief';
import { guard } from '@/lib/guard';
import { BUDGET, currentMission, listTargets, startMission, stopMission } from '@/lib/mission';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET  /api/mission   -> { running, budget, targets }
export async function GET() {
  return Response.json({ running: currentMission(), budget: BUDGET, targets: await listTargets() });
}

// POST /api/mission   { text, target?, name?, brief? }   -> start a real Claude mission
//                     target: "new" (default) or an id from GET's targets
//                     brief (new projects only): { requirements?, system?, architecture?, database?, design?, implementation? }:
//                     a short gist per doc, which the team expands into docs/<key>.md
// POST /api/mission   { action: "stop" }  -> stop the running mission
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  if (body?.action === 'stop') return Response.json({ ok: stopMission() });

  const text = String(body?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return Response.json({ ok: false, error: 'text is required' }, { status: 400 });
  const name = typeof body?.name === 'string' ? body.name.slice(0, 80) : '';
  const r = await startMission(text, typeof body?.target === 'string' ? body.target : 'new', name, cleanBrief(body?.brief));
  if ('busy' in r) return Response.json({ ok: false, error: 'A mission is already running.', running: currentMission() }, { status: 409 });
  if ('error' in r) return Response.json({ ok: false, error: r.error }, { status: 400 });
  return Response.json({ ok: true, ...r, budget: BUDGET });
}
