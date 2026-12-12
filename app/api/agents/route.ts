import { publish } from '@/lib/bus';
import { guard } from '@/lib/guard';
import { loadTeam, saveAgent } from '@/lib/team';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET  /api/agents   -> { agents, error? }
export async function GET() {
  return Response.json(await loadTeam());
}

// POST /api/agents   -> save one agent (used from the next mission on)
//   { action: "create", id?, template?, agent }  template: a role from ROLE_TEMPLATES; agent fields override it
//   { action: "update", id, agent }              only the fields given change (e.g. { role, description, model })
//   { action: "delete", id }                     remove an agent (any but the director); create with its id brings a built-in back
//   { action: "reset", id }                      undo your changes to a built-in
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  const r = await saveAgent(body?.action, body?.id, body?.agent, body?.template);
  if ('error' in r && 'status' in r) return Response.json({ ok: false, error: r.error }, { status: r.status });
  publish({ type: 'team' }); // open tabs reload the roster
  return Response.json({ ok: true, ...r });
}
