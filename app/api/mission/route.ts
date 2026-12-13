import { cleanBrief } from '@/lib/brief';
import { guard } from '@/lib/guard';
import { BUDGET, answerQuestion, currentMission, dismissQuestion, listTargets, pendingQuestions, startMission, stopMission } from '@/lib/mission';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET  /api/mission   -> { running, budget, targets, asks: [{ id, questions }] }  (asks: the open questions, for a reloaded page)
export async function GET() {
  return Response.json({ running: currentMission(), budget: BUDGET, targets: await listTargets(), asks: pendingQuestions() });
}

// POST /api/mission   { text, target?, name?, brief? }   -> start a real Claude mission
//                     target: "new" (default) or an id from GET's targets
//                     brief (new projects only): { requirements?, system?, architecture?, database?, design?, implementation? }:
//                     a short gist per doc, which the team expands into docs/<key>.md
// POST /api/mission   { action: "stop" }  -> stop the running mission
// POST /api/mission   { action: "answer", id, answers: { [question]: answer } } -> answer the orchestrator's question (404 if none is pending)
// POST /api/mission   { action: "dismiss", id }  -> close it without answering
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  if (body?.action === 'stop') return Response.json({ ok: stopMission() });
  if (body?.action === 'answer' || body?.action === 'dismiss') {
    const id = typeof body.id === 'string' ? body.id : '';
    if (body.action === 'dismiss') {
      return dismissQuestion(id) ? Response.json({ ok: true }) : Response.json({ ok: false, error: 'No such question.' }, { status: 404 });
    }
    const r = answerQuestion(id, body.answers);
    if (r === 'missing') return Response.json({ ok: false, error: 'No such question.' }, { status: 404 });
    if (r === 'invalid') return Response.json({ ok: false, error: 'Answer every question.' }, { status: 400 });
    return Response.json({ ok: true });
  }

  const text = String(body?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return Response.json({ ok: false, error: 'text is required' }, { status: 400 });
  const name = typeof body?.name === 'string' ? body.name.slice(0, 80) : '';
  const r = await startMission(text, typeof body?.target === 'string' ? body.target : 'new', name, cleanBrief(body?.brief));
  if ('busy' in r) return Response.json({ ok: false, error: 'A mission is already running.', running: currentMission() }, { status: 409 });
  if ('error' in r) return Response.json({ ok: false, error: r.error }, { status: 400 });
  return Response.json({ ok: true, ...r, budget: BUDGET });
}
