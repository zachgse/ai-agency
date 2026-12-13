import { guard } from '@/lib/guard';
import { CATALOG } from '@/lib/skill-catalog';
import { installSkill, listSkills, SKILLS_DIR } from '@/lib/skills';
import type { SkillsResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET  /api/skills   -> { skills, catalog, dir, error? }   installed skills and the built-in catalog
export async function GET() {
  const catalog = CATALOG.map(({ name, description }) => ({ name, description }));
  const res: SkillsResponse = { skills: [], catalog, dir: SKILLS_DIR };
  try { res.skills = await listSkills(); }
  catch (err) { res.error = `Could not read ${SKILLS_DIR}: ${(err as Error).message}`; }
  return Response.json(res);
}

// POST /api/skills   -> install a skill into the skills folder
//   { source: "catalog", name, overwrite? }
//   { source: "custom", name, description, body, overwrite? }
export async function POST(req: Request) {
  const bad = guard(req);
  if (bad) return bad;
  const body = await req.json().catch(() => null);
  const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status });
  if (!body || typeof body !== 'object') return fail('Skill details are required.');
  const overwrite = body.overwrite === true;
  let draft;
  if (body.source === 'catalog') {
    draft = CATALOG.find((s) => s.name === body.name);
    if (!draft) return fail('Unknown catalog skill.');
  } else if (body.source === 'custom') {
    draft = { name: String(body.name ?? ''), description: String(body.description ?? ''), body: String(body.body ?? '') };
  } else {
    return fail('Unknown source.');
  }
  const r = await installSkill(draft, overwrite);
  if ('error' in r) return Response.json({ ok: false, error: r.error, ...(r.exists ? { exists: true } : {}), ...(r.foreign ? { foreign: true } : {}) }, { status: r.status });
  let skills = [r.skill];
  try { skills = await listSkills(); } catch { /* the install worked; the list can be reloaded */ }
  return Response.json({ ok: true, skill: r.skill, skills });
}
