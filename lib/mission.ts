import { query } from '@anthropic-ai/claude-agent-sdk';
import type { AgentDefinition, CanUseTool, HookCallback, SDKAssistantMessage, SDKResultMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BRIEF_DOCS, type ProjectBrief } from './brief';
import { publish } from './bus';
import { describe, type ToolInput } from './events';
import { loadTeam } from './team';
import type { TeamAgent, Target } from './types';

/** A running mission. */
interface Mission {
  id: string;
  text: string;
  dir: string;      // absolute path of the folder the team works in
  label: string;
  existing: boolean;
  brief: ProjectBrief | null; // new projects only: the user's gists for the docs in docs/
  ac: AbortController;
}
type MissionInput = ToolInput & { glob?: unknown; subagent_type?: unknown };
type Raw = Record<string, unknown>;

const MODEL = process.env.AGENCY_MODEL || 'claude-sonnet-5-5';
export const BUDGET = Number(process.env.AGENCY_MAX_BUDGET_USD || 3);
const APP = process.cwd();                                   // this studio app
const APP_NAME = path.basename(APP);
const MISSIONS = path.join(APP, 'missions');                 // older missions (still listed)
const PROJECTS = path.resolve(process.env.AGENCY_PROJECTS_ROOT || path.dirname(APP)); // readable root

const cut = (s: unknown, n = 180): string => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const within = (abs: string, dir: string) => abs === dir || abs.startsWith(dir + path.sep);
const slash = (p: string) => p.replace(/\\/g, '/');

// ---------- where a mission can work ----------

export async function listTargets(): Promise<Target[]> {
  const out: Target[] = [{ id: 'new', label: 'New project (new folder in Projects)', group: 'new' }];
  try {
    const dirs = (await fs.readdir(PROJECTS, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
      .map((d) => d.name)
      .sort((a, b) => (a === APP_NAME ? -1 : b === APP_NAME ? 1 : a.localeCompare(b)));
    for (const n of dirs) out.push({ id: n, label: n === APP_NAME ? `${n} (this studio app)` : n, group: 'projects' });
  } catch {}
  try {
    const ms = (await fs.readdir(MISSIONS, { withFileTypes: true }))
      .filter((d) => d.isDirectory()).map((d) => d.name)
      .sort((a, b) => parseInt(b.split('-').pop() ?? '', 36) - parseInt(a.split('-').pop() ?? '', 36)) // newest first (id is a timestamp)
      .slice(0, 15);
    for (const n of ms) {
      out.push({
        id: slash(path.relative(PROJECTS, path.join(MISSIONS, n))),
        label: n.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-[a-z0-9]+$/, ''),
        group: 'missions',
      });
    }
  } catch {}
  return out;
}

// ---------- file rules (enforced on every tool call) ----------

const SECRET = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)(\.pub)?|\.npmrc|credentials(\.json)?)$/i;
const SECRET_GLOB = /\.env|\.(pem|key|p12|pfx)\b|id_(rsa|ed25519|ecdsa)|\.npmrc|credentials/i;
const NO_WRITE_DIRS = new Set(['node_modules', '.next', '.git', '.claude']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit']);
const FREE = new Set(['Agent', 'Task', 'TodoWrite', 'WebSearch', 'WebFetch']);

function check(m: Mission, name: string, input: MissionInput = {}): string | null {
  if (FREE.has(name)) return null;
  const p = input.file_path ?? input.notebook_path ?? input.path;
  const abs = path.resolve(m.dir, p ? String(p) : '.');
  if (SECRET.test(path.basename(abs)) || (name === 'Grep' && SECRET_GLOB.test(String(input.glob || '')))) {
    return 'Secret files (.env, keys, credentials) are off-limits.';
  }
  if (READ_TOOLS.has(name)) {
    return within(abs, PROJECTS) ? null : 'You can only read inside the projects folder.';
  }
  if (WRITE_TOOLS.has(name)) {
    if (!within(abs, m.dir)) return 'You can only change files inside the mission\'s target folder. Other folders are read-only.';
    if (path.relative(m.dir, abs).split(path.sep).some((s) => NO_WRITE_DIRS.has(s))) {
      return 'Generated and config folders (node_modules, .next, .git, .claude) are off-limits.';
    }
    return null;
  }
  return 'That tool is not available on this team.';
}

// ---------- prompts ----------

// The SDK definition of each teammate (everyone except the director).
function subagents(m: Mission, team: TeamAgent[]): Record<string, AgentDefinition> {
  return Object.fromEntries(team.filter((a) => a.id !== 'aiko').map((a) => {
    const who = !a.builtin ? `You are ${a.name}, ${a.role}.\n` : '';
    const renamed = a.renamed ? `\nYour name on this team is ${a.name}.` : '';
    return [a.id, { description: a.description ?? '', prompt: `${who}${a.prompt}${renamed}\n${rules(m)}`, tools: a.tools, model: a.model || 'inherit' }];
  }));
}

function rules(m: Mission) {
  const ref = `Other projects and past missions under ${PROJECTS} can be read for reference (past missions are in ${MISSIONS}), but you may only write inside the current working directory.`;
  return m.existing
    ? `You are working in an EXISTING project: the current working directory. Read the relevant files before changing anything. Make focused edits that match the existing style; never rewrite or reformat unrelated code. Do not add notes or report files to the project (this overrides any instruction to write .md files): put findings in your reply. ${ref} Nobody can run commands, so re-read your changes to check them. When finished, reply with a short summary of what you changed and in which files.`
    : `You are working in a new, empty project folder (the current working directory); use relative paths. Write your output to the files your brief names. ${ref} Keep it focused and useful, not filler. When finished, reply with one short sentence saying what you produced and where.`;
}

// Added to the director's prompt when the user filled in the project docs form (new projects only).
const DOCS_RULE = `
Project docs: this project needs ${BRIEF_DOCS.map((d) => d.file).join(', ')}. The mission message gives the user's short gist for some of them. A gist is a starting point, not the finished doc: expand it into a complete, specific Markdown document that keeps every decision the user made and fills in the rest. Write a doc with no gist too, inferring it from the mission and the other gists. The docs must agree with each other (same stack, names, entities and screens), and the build must follow them.`;

// The mission message: the user's mission, plus their gists for the project docs.
function missionPrompt(m: Mission): string {
  if (!m.brief) return `Mission: ${m.text}`;
  const docs = BRIEF_DOCS.map((d) => {
    const gist = m.brief?.[d.key];
    return `## ${d.file} (${d.about})\n${gist ? `User's gist:\n${gist}` : 'No gist: infer it from the mission and the other gists.'}`;
  }).join('\n\n');
  return `Mission: ${m.text}\n\n# Project docs to write\n\n${docs}`;
}

// Built from whoever is on the team: any built-in teammate may have been deleted.
function director(m: Mission, members: TeamAgent[]): string {
  const lead = members.find((a) => a.id === 'aiko');
  if (!lead) throw new Error('The team has no director.');
  const by = Object.fromEntries(members.map((a) => [a.id, a]));
  const has = (id: string) => !!by[id];
  const custom = members.filter((a) => !a.builtin).map((a) => a.id);
  const ids = [...['ren', 'yuki', 'mika', 'kaito'].filter(has), ...custom, ...(has('sora') ? ['sora'] : [])];
  const more = lead.prompt ? `\nAdditional instructions from the user:\n${lead.prompt}` : '';
  const ref = `Other projects and past missions under ${PROJECTS} can be read for reference but not changed; past missions are in ${MISSIONS}. Use them when the mission refers to earlier work${ids.length ? ', and tell teammates the exact path to read' : ''}.`;
  const close = `Keep any chat text to one or two short sentences.`;
  const finish = m.existing
    ? 'Finish with 2-3 sentences: what changed, in which files, and anything the user should check by hand.'
    : 'Finish with a 2-3 sentence summary of what was delivered and which file to open first.';
  const where = m.existing
    ? `This mission changes an EXISTING project, "${m.label}", which is the current working directory.`
    : 'This mission starts a new project in the current working directory; use relative paths.';
  const rules = m.existing
    ? "Rules: focused edits in the project's existing style; no rewriting or reformatting unrelated code; no notes or report files in the project. Nobody can run commands, so check the work by reading it."
    : 'All new files go in the current working directory; use relative paths.';

  const docs = m.brief ? DOCS_RULE : '';

  if (!ids.length) {
    return `You are ${lead.name}, director of a small creative agency. ${where} Your team is empty right now, so do the work yourself with your tools: read what you need, then write or edit the files.${m.brief ? ' Write the project docs first, then build from them.' : ''}
${rules}${docs}
${ref}
${close} ${finish}${more}`;
  }

  const list = ids.map((id) => {
    const a = by[id];
    if (!a.short) return `${id} (${a.name}, ${a.role}: ${a.description})`;
    return `${id} (${a.renamed ? `${a.name}, ` : ''}${a.short})`;
  }).join(', ');
  const qa = has('sora');
  const extra = custom.length ? `\nAlso delegate to ${custom.join(', ')} whenever their role fits the mission${qa ? ', always before sora. sora is always the last step' : ''}.` : '';
  const team = `Team (use these exact subagent_type values): ${list}.${extra}`;

  let flow;
  if (m.existing) {
    flow = `Workflow: first have the right teammate look at the project structure and the files involved, then make the change${qa ? '; finish with sora reviewing the changed files' : ''}. Use only the roles the mission needs. Give each teammate a specific brief: what to change, in which files, and what must keep working.`;
  } else {
    const steps: string[] = [];
    if (m.brief) {
      // Docs first, each by the teammate whose role fits it best; the build then follows them.
      const builder = has('kaito') ? 'kaito' : ids.find((id) => id !== 'sora') ?? ids[0];
      const req = has('ren') ? 'ren' : builder, des = has('mika') ? 'mika' : builder;
      steps.push(req === 'ren' ? 'ren first (research.md and docs/requirements.md)' : `${req} first (docs/requirements.md)`);
      const work = new Map<string, string[]>();
      const give = (who: string, file: string) => work.set(who, [...(work.get(who) ?? []), file]);
      for (const d of BRIEF_DOCS) if (d.key !== 'requirements') give(d.key === 'design' ? des : builder, d.file);
      if (has('mika')) give('mika', 'assets/');
      if (has('yuki')) give('yuki', 'copy.md');
      const mid = [...work].map(([who, files]) => `${who} (${files.join(', ')})`);
      steps.push(`${mid.join(' and ')}${mid.length > 1 ? ' in parallel' : ''}, reading docs/requirements.md first`);
      steps.push(`${builder} builds by following the docs, in the order docs/implementation.md sets`);
      if (qa) steps.push('sora reviews the build against docs/requirements.md (qa-report.md)');
    } else {
      if (has('ren')) steps.push('ren first (research.md)');
      const mid = [has('yuki') && 'yuki (copy.md)', has('mika') && 'mika (design.md, assets/)'].filter((s): s is string => !!s);
      if (mid.length) steps.push(mid.join(' and ') + (mid.length > 1 ? ' in parallel' : ''));
      steps.push(has('kaito') ? 'kaito builds from their files' : 'the teammate whose role fits building it best builds the deliverable');
      if (qa) steps.push('sora reviews (qa-report.md)');
    }
    flow = m.brief
      ? `Default workflow for a new project: ${steps.join('; then ')}. Skip roles the mission doesn't need, but always write all the project docs. Give each teammate a specific brief that names the files to read and write, and pass on, word for word, the user's gist for each doc they write.`
      : `Default workflow for a new project: ${steps.join('; then ')}. Skip roles the mission doesn't need. Give each teammate a specific brief that names the files to read and write.`;
  }
  return `You are ${lead.name}, director of a small creative agency. ${where} You never do the hands-on work yourself: you plan, delegate with the Agent tool, check the result, and report.
${team}
${flow}
${rules}${docs}
${ref}
${close} ${finish}${more}`;
}

// ---------- running ----------

const TOOLS = ['Agent', 'Task', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite'];
const g = globalThis as typeof globalThis & { __agencyMission?: { current: Mission | null } };
const state = (g.__agencyMission ??= { current: null });

export function currentMission() {
  const c = state.current;
  return c ? { id: c.id, text: c.text, where: c.label } : null;
}

// A safe folder name: lowercase letters, digits, "-", "_" and ".", no Windows device names.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;
export function folderName(s: unknown): string {
  const n = String(s ?? '').toLowerCase().replace(/[^a-z0-9._]+/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 50).replace(/[-._]+$/, '');
  return n && !RESERVED.test(n) && n !== 'node_modules' ? n : '';
}

// Make a new, empty project folder next to this app (in the projects root).
async function newProjectDir(name: string, text: string): Promise<{ dir: string; name: string }> {
  const base = folderName(name) || folderName(text.split(/\s+/).slice(0, 5).join(' ')) || 'new-project';
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? base : `${base}-${i}`;
    const dir = path.join(PROJECTS, n);
    try { await fs.mkdir(dir); return { dir, name: n }; } // fails if it already exists
    catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
  }
  throw new Error('Could not find a free folder name.');
}

export type StartResult = { busy: true } | { error: string } | { id: string; where: string; folder: string };
export async function startMission(text: string, target = 'new', name = '', brief: ProjectBrief | null = null): Promise<StartResult> {
  if (state.current) return { busy: true };
  const id = Date.now().toString(36);
  let dir: string, label: string, folder: string | undefined, existing = false;
  if (target === 'new') {
    try { ({ dir, name: folder } = await newProjectDir(name, text)); }
    catch (err) { return { error: `Could not create the project folder: ${(err as Error).message}` }; }
    label = `${folder} (new)`;
  } else {
    brief = null; // the project docs form is for new projects only
    const t = (await listTargets()).find((x) => x.id === target && x.id !== 'new');
    if (!t) return { error: 'Unknown target folder.' };
    dir = path.join(PROJECTS, t.id);
    label = t.label;
    existing = true;
  }
  const m: Mission = { id, text, dir, label, existing, brief, ac: new AbortController() };
  state.current = m;
  publish({ type: 'mission', id, text, where: label, source: 'claude' });
  run(m).finally(() => { if (state.current === m) state.current = null; });
  return { id, where: label, folder: folder ?? target };
}

export function stopMission() {
  if (!state.current) return false;
  state.current.ac.abort();
  return true;
}

async function run(m: Mission) {
  const owner = new Map<string, string>(); // tool_use_id -> agent id that made the call
  const delegations = new Set<string>();   // Agent calls made by the director that haven't returned
  const pending = new Map<string, string>(); // Write/Edit tool_use_id -> absolute path
  const changed = new Set<string>();       // files actually written (relative to the target)
  const members = new Set<string>();       // ids the director may delegate to

  const guardHook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const why = check(m, input.tool_name, (input.tool_input || {}) as MissionInput);
    return why ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } } : {};
  };
  const canUseTool: CanUseTool = async (name, input) => {
    const why = check(m, name, input);
    return why ? { behavior: 'deny', message: why } : { behavior: 'allow', updatedInput: input };
  };

  const onAssistant = (msg: SDKAssistantMessage) => {
    const parent = msg.parent_tool_use_id;
    const agent = parent ? owner.get(parent) || 'aiko' : 'aiko';
    for (const b of msg.message?.content ?? []) {
      if (b.type === 'text' && b.text.trim()) {
        publish({ type: 'say', agent, text: cut(b.text) });
      } else if (b.type === 'tool_use') {
        const input = (b.input || {}) as MissionInput;
        if ((b.name === 'Agent' || b.name === 'Task') && !parent) {
          const sub = typeof input.subagent_type === 'string' && members.has(input.subagent_type) ? input.subagent_type : 'aiko';
          owner.set(b.id, sub);
          delegations.add(b.id);
          publish({ type: 'activity', phase: 'start', agent: sub, long: true, text: cut(input.description || 'New task', 80) });
        } else {
          owner.set(b.id, agent);
          if (WRITE_TOOLS.has(b.name)) pending.set(b.id, path.resolve(m.dir, String(input.file_path ?? input.notebook_path ?? '')));
          publish({ type: 'step', agent, text: describe(b.name, input).text });
        }
      }
    }
  };

  const onUser = (msg: SDKUserMessage) => {
    const content = msg.message?.content;
    if (!Array.isArray(content)) return;
    for (const b of content) {
      if (b.type !== 'tool_result') continue;
      const done = pending.get(b.tool_use_id);
      if (done !== undefined) {
        if (!b.is_error) changed.add(slash(path.relative(m.dir, done)));
        pending.delete(b.tool_use_id);
      }
      if (delegations.has(b.tool_use_id)) {
        delegations.delete(b.tool_use_id);
        publish({ type: 'activity', phase: 'end', agent: owner.get(b.tool_use_id) ?? 'aiko' });
      }
    }
  };

  let result: SDKResultMessage | null = null, error: string | null = null;
  try {
    // Snapshot the team once, so edits made during a mission apply to the next one.
    const { agents: team, error: teamError } = await loadTeam();
    for (const a of team) if (a.id !== 'aiko') members.add(a.id);
    if (teamError) publish({ type: 'say', agent: 'aiko', text: teamError });
    if (m.ac.signal.aborted) throw new Error('Stopped by you.');
    const leadModel = team.find((a) => a.id === 'aiko')?.model;
    const q = query({
      prompt: missionPrompt(m),
      options: {
        cwd: m.dir,
        model: leadModel && leadModel !== 'inherit' ? leadModel : MODEL,
        systemPrompt: director(m, team),
        agents: subagents(m, team),
        tools: TOOLS,
        permissionMode: 'default',
        canUseTool,
        hooks: { PreToolUse: [{ hooks: [guardHook] }] },
        settingSources: [],      // isolation: ignore the target project's own hooks/CLAUDE.md
        persistSession: false,
        maxBudgetUsd: BUDGET,
        maxTurns: m.brief ? 120 : 80, // writing the docs adds a round of work
        abortController: m.ac,
      },
    });
    for await (const msg of q) {
      if (msg.type === 'assistant') onAssistant(msg);
      else if (msg.type === 'user') onUser(msg);
      else if (msg.type === 'result') result = msg;
    }
  } catch (e) {
    error = m.ac.signal.aborted ? 'Stopped by you.' : cut((e as Error)?.message || String(e), 200);
  }

  for (const id of delegations) publish({ type: 'activity', phase: 'end', agent: owner.get(id) ?? 'aiko' });

  const r = result as SDKResultMessage | null; // assigned inside the loop above
  const ok = !error && r?.subtype === 'success';
  if (!ok && !error) {
    error = r?.subtype === 'error_max_budget_usd' ? `Hit the usage cap (about $${BUDGET}) for one mission.`
      : r?.subtype === 'error_max_turns' ? 'Ran out of turns.'
      : 'Something went wrong while running the mission.';
  }
  publish({
    type: 'done',
    ok,
    existing: m.existing,
    text: r?.subtype === 'success' && !error ? cut(r.result, 300) : error ?? undefined,
    files: [...changed].slice(0, 40),
    dir: slash(path.relative(PROJECTS, m.dir)),
    cost: typeof r?.total_cost_usd === 'number' ? r.total_cost_usd : null,
  });
}
