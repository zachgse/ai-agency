import { publish } from '@/lib/bus';
import { guard } from '@/lib/guard';
import { normalize } from '@/lib/events';
import { loadTeam } from '@/lib/team';

export const dynamic = 'force-dynamic';

// POST /api/events  — body: one event or an array of events (or a Claude Code hook payload).
// Requires a JSON content type; if AGENCY_TOKEN is set, also the x-agency-token header.
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ ok: false, error: 'invalid JSON' }, { status: 400 });

  const ids = (await loadTeam()).agents.map((a) => a.id);
  const events = (Array.isArray(body) ? body.slice(0, 50) : [body]).flatMap((b) => normalize(b, ids));
  let listeners = 0;
  for (const ev of events) listeners = publish(ev);
  return Response.json({ ok: true, received: events.length, listeners });
}
