import { query } from '@anthropic-ai/claude-agent-sdk';
import type { AgentDefinition, CanUseTool, HookCallback, PermissionResult, SDKAssistantMessage, SDKResultMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs/promises';
import path from 'node:path';
import { SKILL_PLUGIN } from './agents';
import { BRIEF_DOCS, type ProjectBrief } from './brief';
import { publish } from './bus';
import { describe, type ToolInput } from './events';
import { directorPrompt, LEAD_EFFORT, leadModel, memberPrompt } from './prompts';
import { prepareSkillPlugin } from './skills';
import { loadTeam } from './team';
import type { AskQuestion, TeamAgent, Target } from './types';
import { noteRateLimit } from './usage';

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

// Both caps are opt-in: on a Claude plan the dollar figure is an estimate, the plan's own windows are the limit.
function positiveEnv(name: string, int = false): number | undefined {
  const n = Number(process.env[name]);
  const v = int ? Math.floor(n) : n;
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
export const BUDGET = positiveEnv('AGENCY_MAX_BUDGET_USD');
const MAX_TURNS = positiveEnv('AGENCY_MAX_TURNS', true);
const APP = process.cwd();                                   // this studio app
const APP_NAME = path.basename(APP);
const MISSIONS = path.join(APP, 'missions');                 // older missions (still listed)
const REPORTS = path.join(APP, 'reports');                   // every teammate's report, per mission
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

// ---------- file and command rules (enforced on every tool call) ----------

const SECRET = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)(\.pub)?|\.npmrc|credentials(\.json)?)$/i;
const SECRET_GLOB = /\.env|\.(pem|key|p12|pfx)\b|id_(rsa|ed25519|ecdsa)|\.npmrc|credentials/i;
const NO_WRITE_DIRS = new Set(['node_modules', '.next', '.git', '.claude']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit']);
const FREE = new Set(['Agent', 'Task', 'TodoWrite', 'WebSearch', 'WebFetch']);

// Shell commands a teammate may not run. A blocklist can't make a shell safe; it stops the
// common ways to cause damage outside the change itself. The SDK already runs commands in the target folder.
const BLOCKED: [RegExp, string][] = [
  [/\bgit\s+(push|commit|reset|clean|rebase|merge|checkout|switch|restore|stash|tag|branch\s+-[dDmM]|remote|config|filter-branch|gc|reflog)\b/i, 'Git commands that change history, branches or config are off-limits; the user commits.'],
  [/\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|deprecate|login|adduser|token|owner)\b|\b(vercel|netlify|firebase|fly|railway|heroku|wrangler|supabase)\b[^\n|;&]*\b(deploy|publish|prod|--prod|db\s+push)\b/i, 'Publishing and deploying are off-limits.'],
  [/\b(npm|pnpm|yarn|bun|pip|pipx|cargo|go)\b[^\n|;&]*\s(-g|--global|--location[= ]global)\b|\byarn\s+global\b/i, 'Global installs are off-limits: install inside the project only.'],
  [/\b(sudo|runas|su)\b|\b(shutdown|reboot|mkfs|diskpart|reg\s+(add|delete)|setx)\b|\bformat\s+[a-z]:/i, 'System commands are off-limits.'],
  [/\b(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n]*\|\s*(sh|bash|zsh|pwsh|powershell|iex|node|python)\b/i, 'Piping a download into a shell is off-limits.'],
  [/\.env\b|\bid_(rsa|ed25519|ecdsa)\b|\.(pem|p12|pfx)\b|\.npmrc\b|credentials|\b(printenv|env)\s*($|[|;&>])|\bGet-ChildItem\s+env:|\bgci\s+env:|\bset\s*($|[|;&>])/i, 'Secrets and environment dumps are off-limits.'],
  [/\b(rm|rmdir|del|rd|Remove-Item|ri)\b[^\n|;&]*(\s|^)(\/|~|[a-z]:[\\/]?|\.\.)(\s|$|[\\/*])/i, 'Deleting outside the project folder is off-limits.'],
];
// Absolute paths and ".." in a command must stay inside the target folder.
const ABS_PATH = /(?:^|[\s"'=(])((?:[a-z]:[\\/]|\/(?:c|d|e|home|Users|usr|etc|var|tmp|mnt)\/|~[\\/])[^\s"'|;&<>)]*)/gi;

function checkCommand(m: Mission, cmd: string): string | null {
  for (const [re, why] of BLOCKED) if (re.test(cmd)) return why;
  if (/(^|[\s"'\\/=])\.\.([\\/]|$|\s)/.test(cmd)) return 'Commands must stay inside the project folder: no "..".';
  for (const [, p] of cmd.matchAll(ABS_PATH)) {
    const abs = path.resolve(p.replace(/^\/([a-z])\//i, '$1:/').replace(/^~/, process.env.USERPROFILE || process.env.HOME || '~'));
    if (!within(abs, m.dir)) return `Commands can only touch the project folder (${m.dir}).`;
  }
  return null;
}

/** Why a tool call is refused, or null. `sub` is false for the orchestrator's own calls. */
function check(m: Mission, name: string, input: MissionInput = {}, sub = true): string | null {
  if (FREE.has(name)) return null;
  if (name === 'Bash') {
    if (!sub) return 'The orchestrator delegates commands to the coder or tester.';
    return checkCommand(m, String(input.command ?? ''));
  }
  const p = input.file_path ?? input.notebook_path ?? input.path;
  const abs = path.resolve(m.dir, p ? String(p) : '.');
  if (SECRET.test(path.basename(abs)) || (name === 'Grep' && SECRET_GLOB.test(String(input.glob || '')))) {
    return 'Secret files (.env, keys, credentials) are off-limits.';
  }
  if (READ_TOOLS.has(name)) {
    return within(abs, PROJECTS) ? null : 'You can only read inside the projects folder.';
  }
  if (WRITE_TOOLS.has(name)) {
    if (!sub) return 'The orchestrator delegates changes to the team.';
    if (!within(abs, m.dir)) return 'You can only change files inside the mission\'s target folder. Other folders are read-only.';
    if (path.relative(m.dir, abs).split(path.sep).some((s) => NO_WRITE_DIRS.has(s))) {
      return 'Generated and config folders (node_modules, .next, .git, .claude) are off-limits.';
    }
    return null;
  }
  return 'That tool is not available on this team.';
}

// ---------- prompts (shared with the Claude Code export: lib/prompts.ts) ----------

const refs = () => `Other projects and past missions under ${PROJECTS} can be read for reference (past missions are in ${MISSIONS}), but only the current working directory can be changed.`;
const where = (m: Mission) => (m.existing ? 'existing' : 'new');

// The SDK definition of each teammate (everyone except the orchestrator).
// `have` = the skills that exist and are in the mission's skill plugin.
function subagents(m: Mission, team: TeamAgent[], have: Set<string>): Record<string, AgentDefinition> {
  return Object.fromEntries(team.filter((a) => a.id !== 'aiko').map((a) => {
    const skills = (a.skills ?? []).filter((s) => have.has(s)).map((s) => `${SKILL_PLUGIN}:${s}`);
    return [a.id, {
      description: a.description ?? '',
      prompt: memberPrompt(where(m), a, (id) => id, refs()),
      tools: a.tools,
      model: a.model || 'inherit',
      ...(skills.length ? { skills } : {}),
    }];
  }));
}

// The mission message: the user's mission, plus their gists for the project docs.
function missionPrompt(m: Mission): string {
  if (!m.brief) return `Mission: ${m.text}`;
  const docs = BRIEF_DOCS.map((d) => {
    const gist = m.brief?.[d.key];
    return `## ${d.file} (${d.about})\n${gist ? `User's gist:\n${gist}` : 'No gist: infer it from the mission and the other gists.'}`;
  }).join('\n\n');
  return `Mission: ${m.text}\n\n# Project docs to write\n\n${docs}`;
}

const director = (m: Mission, team: TeamAgent[]) =>
  directorPrompt({ where: where(m), team, name: (id) => id, label: m.label, refs: refs(), brief: m.brief });

// A teammate's reply: its final text, as the Agent tool returns it.
function replyText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (c && typeof c === 'object' && (c as Raw).type === 'text' ? String((c as Raw).text ?? '') : '')).join('\n');
}
// The "## Report" block if there is one, else the whole reply; without the SDK's agentId/usage trailer.
// The SDK may wrap and indent a subagent's reply, so match the heading at any indent, then dedent.
function reportOf(text: string): string {
  const t = text.replace(/\n*\s*agentId:[\s\S]*$/, '');
  const at = /^([ \t]*)##\s*Report\b/m.exec(t);
  if (!at) return t.trim();
  const pad = at[1];
  return t.slice(at.index).split('\n').map((l) => (pad && l.startsWith(pad) ? l.slice(pad.length) : l)).join('\n').trim();
}
const summaryOf = (report: string) => /^\s*-\s*Summary:\s*(.+)$/im.exec(report)?.[1] ?? report.replace(/^##.*$/m, '');

// ---------- running ----------

// Every tool any teammate may get. The orchestrator's own Write, Edit and Bash calls are refused by check().
const TOOLS = ['Agent', 'Task', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'WebSearch', 'WebFetch', 'TodoWrite', 'AskUserQuestion'];
// Questions the orchestrator has asked and the user hasn't answered yet; `done(null)` means dismissed.
const ASK_TIMEOUT = 15 * 60 * 1000; // an unanswered question is resolved as a deny after this long
interface Ask { mission: string; questions: AskQuestion[]; done: (answers: Record<string, string> | null) => void }
const g = globalThis as typeof globalThis & { __agencyMission?: { current: Mission | null; asks?: Map<string, Ask> } };
const state = (g.__agencyMission ??= { current: null });
const asks = (state.asks ??= new Map<string, Ask>());

// Close every open question of a mission (it ended or was stopped).
function closeAsks(missionId: string) {
  for (const a of [...asks.values()]) if (a.mission === missionId) a.done(null);
}

/** The user's answer to a pending question: 'ok', 'missing' (no such question) or 'invalid' (wrong shape). */
export function answerQuestion(id: string, answers: unknown): 'ok' | 'missing' | 'invalid' {
  const a = asks.get(id);
  if (!a) return 'missing';
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return 'invalid';
  const given = answers as Raw, clean: Record<string, string> = {};
  for (const q of a.questions) {
    const v = given[q.question];
    if (typeof v !== 'string' || !v.trim()) return 'invalid';
    clean[q.question] = v.trim().slice(0, 1000);
  }
  a.done(clean);
  return 'ok';
}

/** The user closed a pending question without answering. */
export function dismissQuestion(id: string): boolean {
  const a = asks.get(id);
  if (!a) return false;
  a.done(null);
  return true;
}

// Is this AskUserQuestion input shaped as the SDK says? Returns the questions, or null.
function askQuestions(input: Raw): AskQuestion[] | null {
  if (!Array.isArray(input.questions) || !input.questions.length) return null;
  const out: AskQuestion[] = [];
  if (input.questions.length > 4) return null;
  const seen = new Set<string>();
  for (const q of input.questions as Raw[]) {
    if (!q || typeof q.question !== 'string' || !q.question.trim() || !Array.isArray(q.options)) return null;
    if (q.options.length < 2 || q.options.length > 4 || seen.has(q.question)) return null;
    seen.add(q.question);
    out.push({
      question: q.question,
      header: typeof q.header === 'string' ? q.header : '',
      multiSelect: q.multiSelect === true,
      options: (q.options as Raw[]).map((o) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') })),
    });
  }
  return out;
}

/** The open questions of the running mission, so a reloaded page can show them again. */
export function pendingQuestions(): { id: string; questions: AskQuestion[] }[] {
  const c = state.current;
  return [...asks].filter(([, a]) => c && a.mission === c.id).map(([id, a]) => ({ id, questions: a.questions }));
}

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
  const delegations = new Map<string, string>(); // Agent calls to a teammate that haven't returned -> their task
  const pending = new Map<string, string>(); // Write/Edit tool_use_id -> absolute path
  const changed = new Set<string>();       // files actually written (relative to the target)
  const members = new Set<string>();       // ids the orchestrator may delegate to
  const reportDir = path.join(REPORTS, `${new Date().toISOString().slice(0, 10)}-${folderName(path.basename(m.dir)) || 'mission'}-${m.id}`);
  let reports = 0;

  // Teammates' reports go to reports/<mission>/, outside the target project.
  const saveReport = async (name: string, text: string) => {
    try {
      await fs.mkdir(reportDir, { recursive: true });
      await fs.writeFile(path.join(reportDir, name), text, 'utf8');
    } catch (err) { console.error(`Could not save report ${name}: ${(err as Error).message}`); }
  };

  // Every teammate call runs in the foreground, so its report comes back as the call's result.
  const foreground = (name: string, input: Raw) =>
    (name === 'Agent' || name === 'Task') && input.run_in_background !== false ? { ...input, run_in_background: false } : null;

  // One agent per file at a time: the first agent to edit a file holds it until that agent finishes,
  // so parallel teammates (and the helpers they start) never edit the same file at once.
  const locks = new Map<string, { agent: string; type: string }>(); // file key -> holder (SDK agent_id)
  const fileKey = (p: unknown) => {
    const abs = path.resolve(m.dir, String(p ?? ''));
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
  };
  const lock = (tool: string, input: Raw, agent: string | undefined, type: string | undefined): string | null => {
    if (!WRITE_TOOLS.has(tool) || !agent) return null;
    const key = fileKey(input.file_path ?? input.notebook_path);
    const holder = locks.get(key);
    if (holder && holder.agent !== agent) {
      return `${slash(path.relative(m.dir, key))} is being edited by another teammate (${holder.type}) right now. Don't edit it: finish your other files, and list this one under "Next" in your report so the orchestrator can schedule it.`;
    }
    locks.set(key, { agent, type: type || 'teammate' });
    return null;
  };
  const unlock = (agent: string) => { for (const [k, h] of locks) if (h.agent === agent) locks.delete(k); };

  const stopHook: HookCallback = async (input) => {
    if (input.hook_event_name === 'SubagentStop') unlock(input.agent_id);
    return {};
  };

  const guardHook: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const toolInput = (input.tool_input || {}) as Raw;
    if (input.tool_name === 'AskUserQuestion') {
      return input.agent_id ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Only the orchestrator can ask the user questions. Put open questions under "Next" in your report.' } } : {};
    }
    const why = check(m, input.tool_name, toolInput as MissionInput, !!input.agent_id || !members.size) // with no team, Aiko does the work
      ?? lock(input.tool_name, toolInput, input.agent_id, input.agent_type);
    if (why) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } };
    const updated = foreground(input.tool_name, toolInput);
    return updated ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: updated } } : {};
  };
  // Show the questions in the studio and wait for the user's answers.
  const ask = (input: Raw, signal?: AbortSignal): Promise<PermissionResult> => {
    const questions = askQuestions(input);
    if (!questions) return Promise.resolve({ behavior: 'deny', message: 'The questions were malformed: give 1-4 questions, each with a question and 2-4 options.' });
    const id = Math.random().toString(36).slice(2, 10);
    return new Promise((resolve) => {
      let timedOut = false;
      const finish = (answers: Record<string, string> | null) => {
        if (!asks.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        publish({ type: 'ask-done', id });
        resolve(answers
          ? { behavior: 'allow', updatedInput: { ...input, answers } }
          : { behavior: 'deny', message: timedOut ? 'The user did not answer in time; proceed with your best judgment.' : 'The user declined to answer; proceed with your best judgment.' });
      };
      const timer = setTimeout(() => { timedOut = true; finish(null); }, ASK_TIMEOUT);
      const onAbort = () => finish(null);
      asks.set(id, { mission: m.id, questions, done: finish });
      signal?.addEventListener('abort', onAbort);
      if (signal?.aborted) return onAbort();
      publish({ type: 'ask', id, questions });
    });
  };
  const canUseTool: CanUseTool = async (name, input, opts) => {
    if (name === 'AskUserQuestion') {
      return opts?.agentID ? { behavior: 'deny', message: 'Only the orchestrator can ask the user questions.' } : ask(input, opts?.signal);
    }
    const why = check(m, name, input, !!opts?.agentID || !members.size);
    return why ? { behavior: 'deny', message: why } : { behavior: 'allow', updatedInput: foreground(name, input) ?? input };
  };

  const onAssistant = (msg: SDKAssistantMessage) => {
    const parent = msg.parent_tool_use_id;
    const agent = parent ? owner.get(parent) || 'aiko' : 'aiko';
    for (const b of msg.message?.content ?? []) {
      if (b.type === 'text' && b.text.trim()) {
        publish({ type: 'say', agent, text: cut(b.text) });
      } else if (b.type === 'tool_use') {
        const input = (b.input || {}) as MissionInput;
        const sub = typeof input.subagent_type === 'string' && members.has(input.subagent_type) ? input.subagent_type : null;
        if ((b.name === 'Agent' || b.name === 'Task') && sub) {
          // A delegation, from the orchestrator or from a teammate starting a helper of its own.
          owner.set(b.id, sub);
          const task = cut(input.description || 'New task', 80);
          delegations.set(b.id, task);
          if (parent) publish({ type: 'say', agent, text: `Asking ${sub} for help: ${task}` });
          publish({ type: 'activity', phase: 'start', agent: sub, long: true, text: task });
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
      const task = delegations.get(b.tool_use_id);
      if (task !== undefined) {
        delegations.delete(b.tool_use_id);
        const agent = owner.get(b.tool_use_id) ?? 'aiko';
        const report = reportOf(replyText(b.content));
        if (report) {
          const name = `${String(++reports).padStart(2, '0')}-${agent}.md`;
          void saveReport(name, `# ${agent}: ${task}\n\n${report}\n`);
          publish({ type: 'say', agent, text: `Report: ${cut(summaryOf(report), 220)}` });
        }
        publish({ type: 'activity', phase: 'end', agent });
      }
    }
  };

  let result: SDKResultMessage | null = null, error: string | null = null;
  try {
    // Snapshot the team once, so edits made during a mission apply to the next one.
    const { agents: team, error: teamError } = await loadTeam();
    for (const a of team) if (a.id !== 'aiko') members.add(a.id);
    if (teamError) publish({ type: 'say', agent: 'aiko', text: teamError });
    // Skills the teammates were given are copied into a local plugin; a failure here just means no skills.
    let plug: Awaited<ReturnType<typeof prepareSkillPlugin>> | null = null;
    try { plug = await prepareSkillPlugin(team.flatMap((a) => (a.id === 'aiko' ? [] : a.skills ?? []))); }
    catch (err) {
      console.error(`Could not prepare skills: ${(err as Error).message}`);
      publish({ type: 'say', agent: 'aiko', text: `Skills unavailable this run: ${(err as Error).message}` });
    }
    if (plug?.missing.length) publish({ type: 'say', agent: 'aiko', text: `Skipped missing skills: ${plug.missing.join(', ')}` });
    if (m.ac.signal.aborted) throw new Error('Stopped by you.');
    const q = query({
      prompt: missionPrompt(m),
      options: {
        cwd: m.dir,
        model: leadModel(team.find((a) => a.id === 'aiko')),
        effort: LEAD_EFFORT,
        systemPrompt: director(m, team),
        agents: subagents(m, team, new Set(plug?.skills)),
        plugins: plug?.skills.length ? [{ type: 'local', path: plug.path }] : [],
        tools: TOOLS,
        permissionMode: 'default',
        canUseTool,
        hooks: { PreToolUse: [{ hooks: [guardHook] }], SubagentStop: [{ hooks: [stopHook] }] },
        settingSources: [],      // isolation: ignore the target project's own hooks/CLAUDE.md
        persistSession: false,
        ...(BUDGET ? { maxBudgetUsd: BUDGET } : {}),
        ...(MAX_TURNS ? { maxTurns: MAX_TURNS } : {}),
        abortController: m.ac,
      },
    });
    for await (const msg of q) {
      if (msg.type === 'assistant') onAssistant(msg);
      else if (msg.type === 'user') onUser(msg);
      else if (msg.type === 'result') result = msg;
      else if (msg.type === 'rate_limit_event') noteRateLimit(msg.rate_limit_info);
    }
  } catch (e) {
    error = m.ac.signal.aborted ? 'Stopped by you.' : cut((e as Error)?.message || String(e), 200);
  }

  closeAsks(m.id);
  for (const [id] of delegations) publish({ type: 'activity', phase: 'end', agent: owner.get(id) ?? 'aiko' });

  const r = result as SDKResultMessage | null; // assigned inside the loop above
  const ok = !error && r?.subtype === 'success';
  if (!ok && !error) {
    error = r?.subtype === 'error_max_budget_usd' ? `Cut short: hit the usage cap (about $${BUDGET}) for one mission. Start a mission like "continue the todo list" to resume from the file, or raise AGENCY_MAX_BUDGET_USD.`
      : r?.subtype === 'error_max_turns' ? 'Cut short: ran out of turns. Start a mission like "continue the todo list" to resume from the file.'
      : 'Something went wrong while running the mission.';
  }
  // The orchestrator's final message relays the reports: keep its line breaks.
  const final = r?.subtype === 'success' && !error ? r.result.trim() : '';
  if (final || reports) await saveReport('00-summary.md', `# Mission: ${m.text}\n\nIn: ${m.label}\n\n${final || error || ''}\n`);
  publish({
    type: 'done',
    ok,
    existing: m.existing,
    text: final ? (final.length > 2000 ? final.slice(0, 1999) + '…' : final) : error ?? undefined,
    files: [...changed].slice(0, 40),
    dir: slash(path.relative(PROJECTS, m.dir)),
    reports: reports || final ? slash(path.relative(APP, reportDir)) : undefined,
    cost: typeof r?.total_cost_usd === 'number' ? r.total_cost_usd : null,
  });
}
