import type { StudioEvent } from './types';

const cut = (s: unknown, n = 60): string => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const base = (p: unknown): string => (p ? String(p).split(/[\\/]/).pop() ?? '' : '');

/** Tool input fields the studio looks at. Anything else is ignored. */
export type ToolInput = {
  file_path?: unknown; notebook_path?: unknown; path?: unknown; pattern?: unknown;
  query?: unknown; description?: unknown; command?: unknown;
};
type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

// Generic event shape anyone can POST:
//   { type: 'mission',  text }                         a new request arrives
//   { type: 'activity', agent, phase: 'start'|'end', text }  an agent starts/finishes a step
//   { type: 'say',      agent, text }                  an agent posts in team chat
//   { type: 'step',     agent, text }                  an agent takes one small step (bubble + chat)
//   { type: 'done',     text? }                         the current mission is complete
export function normalize(b: unknown, ids: string[]): StudioEvent[] {
  if (!isObject(b)) return [];
  // A hook may map to a built-in agent that was deleted: the director covers for them.
  if (b.hook_event_name) return fromHook(b).map((o) => ('agent' in o && !ids.includes(o.agent) ? { ...o, agent: 'aiko' } : o));
  const text = b.text != null ? cut(b.text, 160) : undefined;
  const agent = typeof b.agent === 'string' && ids.includes(b.agent) ? b.agent : 'aiko';
  switch (b.type) {
    case 'mission': return [{ type: 'mission', text }];
    case 'done': return [{ type: 'done', text }];
    case 'say': case 'step': return [{ type: b.type, agent, text }];
    case 'activity': return [{ type: 'activity', agent, phase: b.phase === 'end' ? 'end' : 'start', text }];
    default: return [];
  }
}

// Claude Code hook payloads -> studio events.
export function fromHook(h: Raw): StudioEvent[] {
  const ev = h.hook_event_name;
  if (ev === 'UserPromptSubmit') return [{ type: 'mission', text: cut(h.prompt, 120) || 'New request', source: 'claude-code' }];
  if (ev === 'Stop') return [{ type: 'done' }];
  if (ev === 'SubagentStop') return [{ type: 'say', agent: 'aiko', text: 'A subagent reported back.' }];
  if (ev === 'PreToolUse' || ev === 'PostToolUse') {
    const { agent, text } = describe(typeof h.tool_name === 'string' ? h.tool_name : '', isObject(h.tool_input) ? h.tool_input : {});
    return [{ type: 'activity', phase: ev === 'PreToolUse' ? 'start' : 'end', agent, text, tool: cut(h.tool_name, 40) }];
  }
  return [];
}

export function describe(tool: string, i: ToolInput): { agent: string; text: string } {
  const f = base(i.file_path || i.notebook_path || i.path);
  if (tool === 'Read') return { agent: 'finder', text: `Reading ${f || 'a file'}` };
  if (tool === 'Grep') return { agent: 'finder', text: `Searching for “${cut(i.pattern, 30)}”` };
  if (tool === 'Glob') return { agent: 'finder', text: `Looking for ${cut(i.pattern, 30)}` };
  if (tool === 'WebSearch') return { agent: 'researcher', text: `Searching the web: ${cut(i.query, 40)}` };
  if (tool === 'WebFetch') return { agent: 'researcher', text: 'Reading a web page' };
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) {
    const agent = /\.(sql|prisma)$|(^|[\\/])(migrations?|schema)[\\/]/i.test(String(i.file_path ?? '')) || /schema\.\w+$/i.test(f) ? 'database'
      : /\.(test|spec)\.\w+$/i.test(f) ? 'tester'
      : /\.(md|mdx|txt|rst)$/i.test(f) ? 'architect' : 'coder';
    return { agent, text: `${tool === 'Write' ? 'Writing' : 'Editing'} ${f || 'a file'}` };
  }
  if (tool === 'Bash' || tool === 'PowerShell') return { agent: 'tester', text: i.description ? cut(i.description, 50) : `Running ${cut(i.command, 40)}` };
  if (tool === 'Agent' || tool === 'Task') return { agent: 'aiko', text: `Briefing a helper: ${cut(i.description, 40)}` };
  if (tool === 'TodoWrite') return { agent: 'aiko', text: 'Updating the plan' };
  if (tool.startsWith('mcp__')) return { agent: 'researcher', text: `Using ${cut((tool.split('__').pop() ?? '').replace(/_/g, ' '), 30)}` };
  return { agent: 'aiko', text: `Using ${cut(tool, 30) || 'a tool'}` };
}
