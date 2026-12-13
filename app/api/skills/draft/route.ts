import { guard } from '@/lib/guard';
import { draftBusy, draftSkill } from '@/lib/skill-draft';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

// POST /api/skills/draft   { prompt }  -> { ok: true, draft: { name, description, body } }
// Claude writes a draft; nothing is installed until the user saves it through POST /api/skills.
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  if (prompt.length < 10 || prompt.length > 1000) {
    return Response.json({ ok: false, error: 'Describe the skill in 10 to 1000 characters.' }, { status: 400 });
  }
  if (draftBusy()) return Response.json({ ok: false, error: 'A skill is already being drafted. Wait a moment.' }, { status: 429 });
  try {
    return Response.json({ ok: true, draft: await draftSkill(prompt) });
  } catch (err) {
    console.error('[skills] draft failed:', err);
    return Response.json({ ok: false, error: (err as Error).message || 'Could not draft the skill.' }, { status: 500 });
  }
}
