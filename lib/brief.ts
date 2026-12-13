// Project docs a new-project mission can write, from a short gist per doc.
// Shared by the server (mission prompts) and the studio page (the form).

export const BRIEF_DOCS = [
  { key: 'requirements', label: 'Requirements', file: 'docs/requirements.md', hint: 'Who it\'s for, must-have features, what\'s out of scope', about: 'goals, users, functional and non-functional requirements, acceptance criteria, out of scope' },
  { key: 'system', label: 'System', file: 'docs/system.md', hint: 'Main parts, external services, where it runs', about: 'system overview: components and how they interact, external services and integrations, environments and deployment' },
  { key: 'architecture', label: 'Architecture', file: 'docs/architecture.md', hint: 'Tech stack, patterns, folder structure', about: 'tech stack with reasons, code structure and layers, key patterns, data flow, important decisions and trade-offs' },
  { key: 'database', label: 'Database', file: 'docs/database.md', hint: 'Database choice, main entities and relations', about: 'database choice, entities with fields and types, relations, indexes, migrations and seed data' },
  { key: 'design', label: 'Design', file: 'docs/design.md', hint: 'Look and feel, key screens, brand colors', about: 'UI/UX: visual style, colors, typography, key screens and user flows, components, accessibility' },
  { key: 'implementation', label: 'Implementation', file: 'docs/implementation.md', hint: 'Build order, milestones, testing', about: 'step-by-step build plan in milestones, file-by-file tasks, testing approach, definition of done' },
] as const;

export type BriefKey = (typeof BRIEF_DOCS)[number]['key'];
/** The user's gist for each doc; a missing or empty gist means "infer it". */
export type ProjectBrief = Partial<Record<BriefKey, string>>;

export const BRIEF_MAX = 2000;

/** Validate a brief from a request: known keys only, trimmed, capped. null if every gist is empty. */
export function cleanBrief(v: unknown): ProjectBrief | null {
  if (!v || typeof v !== 'object') return null;
  const out: ProjectBrief = {};
  for (const d of BRIEF_DOCS) {
    const s = (v as Record<string, unknown>)[d.key];
    if (typeof s !== 'string') continue;
    const t = s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, BRIEF_MAX);
    if (t) out[d.key] = t;
  }
  return Object.keys(out).length ? out : null;
}
