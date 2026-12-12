// Server only: the team = built-in agents (defaults) + the user's edits and additions,
// saved in data/agents.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { ACCS, AGENTS, MODELS, ROLE_TEMPLATES, STYLES, TEAM_TOOLS } from './agents';
import type { Character, TeamAgent, TeamResponse, TeamTool } from './types';

type Raw = Record<string, unknown>;
/** What data/agents.json holds per agent id: changed fields, or { deleted: true } for a removed built-in. */
type Saved = Record<string, Raw>;
type Fail = { error: string; status: number };
export type SaveResult = (TeamResponse & { id: string }) | Fail;
type Clean = (v: unknown) => unknown;

const FILE = path.join(process.cwd(), 'data', 'agents.json');
const DIRECTOR = 'aiko';
const MAX_CUSTOM = 12;
const ID = /^[a-z][a-z0-9_-]{1,23}$/;
const RESERVED = new Set([DIRECTOR, 'director', 'main', 'lead', 'you', 'user', 'agent', 'team', 'claude', 'default',
  'general-purpose', 'explore', 'plan', 'statusline-setup', 'output-style-setup', '__proto__', 'constructor', 'prototype']);

// SDK definitions of the built-in teammates. `short` is how the director's team list names them.
const ROLE: Record<string, { short: string; description: string; prompt: string; tools: TeamTool[] }> = {
  ren: { short: 'research', description: 'Researcher. Use when the mission needs outside knowledge: audience, competitors, references, docs.',
    prompt: 'You are Ren, the researcher. Research the brief (use web search when useful). In a new project, write research.md: audience, 3-5 references, key insights, recommendations.',
    tools: ['Read', 'Write', 'Glob', 'Grep', 'WebSearch', 'WebFetch'] },
  mika: { short: 'design and styling', description: 'Designer. Use for visual work: palette, typography, layout, spacing, CSS and SVG assets.',
    prompt: 'You are Mika, the designer. In a new project, write design.md (palette with hex values, fonts, layout, motifs) and put assets in assets/. In an existing project, make the visual changes directly in its styles and components.',
    tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'] },
  kaito: { short: 'code', description: 'Engineer. Use to build or change code: features, flows, components, APIs, bug fixes.',
    prompt: 'You are Kaito, the engineer. In a new project, build the deliverable as working files (read research.md, copy.md, design.md if present). In an existing project, make the code changes in place.',
    tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'] },
  yuki: { short: 'copy', description: 'Copywriter. Use for wording: headlines, UI text, messaging, docs, emails.',
    prompt: 'You are Yuki, the copywriter. In a new project, write copy.md with all the words the deliverable needs. In an existing project, edit the wording in place.',
    tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'] },
  sora: { short: 'QA, always last', description: 'QA. Use last, to review what changed, fix small problems and report.',
    prompt: 'You are Sora, QA. Review the files the team created or changed against the brief: broken references or imports, missing pieces, copy errors, accessibility basics. Fix small issues directly. In a new project, write qa-report.md; in an existing project, report in your reply only.',
    tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep'] },
};

const LINES = {
  think: ['Thinking it over', 'Taking notes', 'Almost there', 'Double-checking'],
  start: ['On it!', 'Starting now.'],
  done: ['All done. Take a look.', 'Finished my part.'],
};

// ---------- validation ----------

const line = (max: number, min = 1) => (v: unknown) => {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\s+/g, ' ').trim();
  return s.length >= min && s.length <= max ? s : undefined;
};
const block = (max: number, min = 1) => (v: unknown) => {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\r\n?/g, '\n').trim();
  return s.length >= min && s.length <= max ? s : undefined;
};
const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);
const oneOf = (list: readonly string[]) => (v: unknown) => (typeof v === 'string' && list.includes(v) ? v : undefined);
// Agents saved before models existed have none: they use the team default.
const model = (v: unknown) => (v === undefined || v === '' ? 'inherit' : MODELS.some((m) => m.id === v) ? v : undefined);
const tools = (v: unknown) => (Array.isArray(v) && v.length && v.every((t) => TEAM_TOOLS.includes(t))
  ? TEAM_TOOLS.filter((t) => v.includes(t)) : undefined);

// Each returns the cleaned value, or undefined if it is not acceptable.
// Colors end up inside SVG markup, so they must stay strict.
const LOOK: Record<string, Clean> = { name: line(24), role: line(30), jp: line(8, 0), c: color, hair: color, eye: color, out: color, style: oneOf(STYLES), acc: oneOf(ACCS), model };
const MEMBER: Record<string, Clean> = { ...LOOK, description: line(300), prompt: block(4000), tools };
const LEAD: Record<string, Clean> = { ...LOOK, prompt: block(4000, 0) };   // the director: prompt = optional extra instructions
const fieldsFor = (id: string) => (id === DIRECTOR ? LEAD : MEMBER);

const isBuiltin = (id: string) => AGENTS.some((a) => a.id === id);
const isCustomId = (id: string) => ID.test(id) && !RESERVED.has(id) && !(id in {}) && !isBuiltin(id);
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const defaults = (a: Character): TeamAgent => ({ ...a, builtin: true, model: 'inherit', prompt: '', ...(a.id === DIRECTOR ? {} : ROLE[a.id]) });

// ---------- storage ----------

// A missing file means no changes yet. An unreadable or broken one is reported and never overwritten.
async function readStore(): Promise<{ saved: Saved; error?: string }> {
  try {
    const j = JSON.parse((await fs.readFile(FILE, 'utf8')).replace(/^﻿/, ''));
    if (!isObject(j?.agents)) throw new Error('no "agents" object');
    return { saved: j.agents as Saved };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { saved: {} };
    console.error(`Could not load ${FILE}: ${(err as Error).message}`);
    return { saved: {}, error: 'Saved team changes could not be read (data/agents.json). Using the built-in team; fix or move that file to save again.' };
  }
}

async function writeStore(saved: Saved) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ version: 1, agents: saved }, null, 2), 'utf8');
  await fs.rename(tmp, FILE);
}

// ---------- the merged team ----------

// A deleted built-in is stored as { deleted: true } so it can be brought back later.
const isDeleted = (saved: Saved, id: string) => Object.hasOwn(saved, id) && saved[id]?.deleted === true;

function merge(saved: Saved): TeamAgent[] {
  const builtins = AGENTS.filter((a) => a.id === DIRECTOR || !isDeleted(saved, a.id)).map((a) => {
    const base = defaults(a), out: TeamAgent = { ...base };
    const own = Object.hasOwn(saved, a.id) && isObject(saved[a.id]) ? saved[a.id] : {};
    for (const [k, clean] of Object.entries(fieldsFor(a.id))) {
      const v = clean(own[k]);
      if (v !== undefined) (out as unknown as Raw)[k] = v;
    }
    out.renamed = out.name !== base.name;
    // Once its job is redefined, the director needs the new description instead of the short label.
    if (out.description !== base.description || out.role !== base.role) delete out.short;
    return out;
  });
  const custom: TeamAgent[] = [];
  for (const [id, own] of Object.entries(saved)) {
    if (!isCustomId(id) || !isObject(own) || custom.length >= MAX_CUSTOM) continue;
    const out: Raw = { id, builtin: false, ...LINES };
    for (const [k, clean] of Object.entries(MEMBER)) out[k] = clean(own[k]);
    if (Object.keys(MEMBER).every((k) => out[k] !== undefined)) custom.push(out as unknown as TeamAgent);
  }
  // Sora (QA) stays last.
  return [...builtins.filter((a) => a.id !== 'sora'), ...custom, ...builtins.filter((a) => a.id === 'sora')];
}

// Deleted built-ins, with their default settings, so the UI can offer to bring them back.
const removedBuiltins = (saved: Saved): TeamAgent[] => AGENTS.filter((a) => a.id !== DIRECTOR && isDeleted(saved, a.id)).map(defaults);
const result = (id: string, saved: Saved): SaveResult => ({ id, agents: merge(saved), removed: removedBuiltins(saved) });

export async function loadTeam(): Promise<TeamResponse> {
  const { saved, error } = await readStore();
  return { agents: merge(saved), removed: removedBuiltins(saved), error };
}

// Saves run one at a time so two requests can't overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
export function saveAgent(action: unknown, id: unknown, input: unknown, template: unknown): Promise<SaveResult> {
  const next = queue.then(() => save(action, id, input, template));
  queue = next.catch(() => {});
  return next;
}

const fail = (error: string, status = 400): Fail => ({ error, status });
async function commit(id: string, next: Saved): Promise<SaveResult> {
  try { await writeStore(next); }
  catch (err) { return fail(`Could not save: ${(err as Error).message}`, 500); }
  return result(id, next);
}

// create: { template?, agent } -- fields left out come from the role template, if one is named.
//                                 With the id of a deleted built-in, brings that agent back.
// update: { agent }            -- fields left out keep their current value, so { model } alone works.
// delete: {}                   -- removes an agent (any but the director).
// reset:  {}                   -- drops your changes to a built-in, back to its defaults.
async function save(action: unknown, rawId: unknown, input: unknown, template: unknown): Promise<SaveResult> {
  if (action === 'delete' || action === 'reset') return remove(action, rawId);
  if (!isObject(input)) return fail('Agent details are required.');
  if (template !== undefined && template !== '' && (typeof template !== 'string' || !Object.hasOwn(ROLE_TEMPLATES, template))) return fail('Unknown role template.');
  const { saved, error } = await readStore();
  if (error) return fail(error, 409);
  const team = merge(saved);
  let id = typeof rawId === 'string' ? rawId.trim() : '';

  if (action === 'create') {
    // Without an id, make one from the name ("Dr. Nova" -> "dr-nova").
    id = id ? id.toLowerCase() : String(input.name ?? '').toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
    if (isBuiltin(id)) {
      if (!isDeleted(saved, id)) return fail('That agent is already on the team.');
    } else {
      if (!isCustomId(id)) return fail('Pick another id: 2-24 characters (a-z, 0-9, - or _), starting with a letter, and not a reserved word.');
      if (Object.hasOwn(saved, id)) return fail('That id is already taken.');
      if (team.filter((a) => !a.builtin).length >= MAX_CUSTOM) return fail(`You can add up to ${MAX_CUSTOM} agents.`);
    }
  } else if (action !== 'update') {
    return fail('Unknown action.');
  } else if (!team.some((a) => a.id === id)) {
    return fail('Unknown agent.', 404);
  }
  const base = AGENTS.find((a) => a.id === id);
  if (action === 'create') {
    // A returning built-in starts from its defaults; a new agent from the template.
    input = { ...(base ? defaults(base) : typeof template === 'string' && template ? ROLE_TEMPLATES[template] : {}), ...input };
  } else {
    const current = team.find((a) => a.id === id) as unknown as Raw;
    input = { ...Object.fromEntries(Object.keys(fieldsFor(id)).map((k) => [k, current[k]])), ...input };
  }

  const fields = input as Raw, entry: Raw = {};
  for (const [k, clean] of Object.entries(fieldsFor(id))) {
    const v = clean(fields[k]);
    if (v === undefined) return fail(k === 'tools' ? 'Pick at least one allowed tool.' : `Check the "${k}" field: it is missing, too long or not allowed.`);
    entry[k] = v;
  }

  // For built-ins keep only what differs from the default.
  if (base) {
    const d = defaults(base) as unknown as Raw;
    for (const k of Object.keys(entry)) if (JSON.stringify(entry[k]) === JSON.stringify(d[k])) delete entry[k];
  }
  const next = { ...saved, [id]: entry };
  if (base && !Object.keys(entry).length) delete next[id];
  return commit(id, next);
}

async function remove(action: 'delete' | 'reset', rawId: unknown): Promise<SaveResult> {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  const { saved, error } = await readStore();
  if (error) return fail(error, 409);
  const agent = merge(saved).find((a) => a.id === id);
  if (!agent) return fail('Unknown agent.', 404);
  const next = { ...saved };
  if (action === 'reset') {
    if (!agent.builtin) return fail('Only built-in agents can be reset.');
    delete next[id];
  } else if (id === DIRECTOR) {
    return fail(`${agent.name} directs every mission and can't be deleted. Edit or reset the director instead.`);
  } else if (agent.builtin) {
    next[id] = { deleted: true };
  } else {
    delete next[id];
  }
  return commit(id, next);
}
