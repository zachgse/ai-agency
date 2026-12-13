// Types shared by the server (API routes, missions) and the studio page.
import type { ACCS, STYLES, TEAM_TOOLS } from './agents';

export type HairStyle = (typeof STYLES)[number];
export type Accessory = (typeof ACCS)[number];
export type TeamTool = (typeof TEAM_TOOLS)[number];

/** How a character looks and is labelled. Colors are #rrggbb. */
export interface Look {
  name: string;
  role: string;
  jp: string;
  c: string;
  hair: string;
  eye: string;
  out: string;
  style: HairStyle;
  acc: Accessory;
}

/** A character the studio can draw and animate (the built-in roster). */
export interface Character extends Look {
  id: string;
  think: string[];
  start: string[];
  done: string[];
}

/** A team member as the server returns it: built-in defaults merged with the user's edits. */
export interface TeamAgent extends Character {
  /** A model id from MODELS, or 'inherit'. */
  model: string;
  /** For the director: optional extra instructions. For teammates: their prompt. */
  prompt: string;
  /** Teammates only: when the director should use them. */
  description?: string;
  /** Teammates only. */
  tools?: TeamTool[];
  /** Teammates only: skill names (folders in ~/.claude/skills), preloaded at start. */
  skills?: string[];
  /** Short label the director's team list uses for an unchanged built-in. */
  short?: string;
  builtin: boolean;
  renamed?: boolean;
}

/** The fields a user can set when adding or editing an agent. */
export interface AgentFields extends Look {
  description: string;
  prompt: string;
  tools: TeamTool[];
  model: string;
  skills: string[];
}

export interface RoleTemplate extends Omit<AgentFields, 'name' | 'skills'> { skills?: string[] }

/** An installed Claude Code skill. studio: installed by this app. */
export interface SkillInfo { name: string; description: string; studio: boolean }
/** A skill to install: SKILL.md name, description and markdown body. */
export interface SkillDraft { name: string; description: string; body: string }
/** GET /api/skills. */
export interface SkillsResponse { skills: SkillInfo[]; catalog: { name: string; description: string }[]; dir: string; error?: string }

/** GET /api/agents, and a successful POST. */
export interface TeamResponse {
  agents: TeamAgent[];
  removed: TeamAgent[];
  error?: string;
  id?: string;
}

export type Phase = 'start' | 'end';

/** One plan-limit window: percent used (0-100) and when it resets (ISO). */
export interface UsageWindow {
  pct: number;
  resetsAt: string | null;
}

/** GET /api/usage: Claude plan limits. available is false for API-key sessions. */
export interface UsageInfo {
  available: boolean;
  fiveHour?: UsageWindow;
  sevenDay?: UsageWindow;
  fetchedAt: number;
  error?: string;
}

/** One question the orchestrator asks the user (the SDK's AskUserQuestion tool). */
export interface AskQuestion {
  question: string;
  header: string;
  options: { label: string; description: string }[];
  multiSelect: boolean;
}

/** Events on the studio's live feed (/api/stream). */
export type StudioEvent =
  | { type: 'hello' }
  | { type: 'team' }
  | { type: 'mission'; text?: string; where?: string; source?: string; id?: string }
  | { type: 'activity'; agent: string; phase: Phase; text?: string; long?: boolean; tool?: string }
  | { type: 'say'; agent: string; text?: string }
  | { type: 'step'; agent: string; text?: string }
  | { type: 'usage'; usage: UsageInfo }
  | { type: 'ask'; id: string; questions: AskQuestion[] }
  | { type: 'ask-done'; id: string }
  | { type: 'done'; ok?: boolean; existing?: boolean; text?: string; files?: string[]; dir?: string; reports?: string; cost?: number | null };

export type Stamped<E extends StudioEvent = StudioEvent> = E & { at: number };

/** A place a mission can work, from GET /api/mission. */
export interface Target {
  id: string;
  label: string;
  group: 'new' | 'projects' | 'missions';
}
