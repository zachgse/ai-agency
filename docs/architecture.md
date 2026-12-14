# Architecture

## Overview

ai-agency is a local Next.js 16 (App Router, React 19, TypeScript) studio for a reusable AI dev team. An orchestrator (Aiko) delegates to teammates (finder, researcher, architect, designer, database, coder, tester, reviewer, plus user-defined ones). The UI shows them as animated characters with live activity and chat.

The same team runs in two places:

- Studio missions: `startMission()` in `lib/mission.ts` runs the team through the `@anthropic-ai/claude-agent-sdk` `query()` against a target project folder.
- Claude Code: `lib/export.ts` writes the team to `~/.claude/agents/` so `claude --agent agency` works in any project. Prompts are shared via `lib/prompts.ts`.

The server binds to 127.0.0.1 (`npm run dev` / `npm start`). Everything is in-process: no database, no queue.

## Structure

```
app/
  page.tsx                 renders <Agency />
  layout.tsx, globals.css  shell and styles
  api/
    agents/route.ts        GET team; POST create/update/delete/reset a teammate (lib/team.ts)
    mission/route.ts       GET targets/running/budget; POST start a mission, { action: "stop" }, or answer/dismiss the orchestrator's question
    stream/route.ts        GET Server-Sent Events feed of the event bus (15 s ping)
    events/route.ts        POST events or Claude Code hook payloads into the bus
    skills/route.ts        GET/POST Claude Code skills in ~/.claude/skills
    skills/draft/route.ts  POST: Claude drafts a SKILL.md from a description
    usage/route.ts         GET plan usage (5-hour and weekly windows)
components/
  Agency.tsx               main client UI: stage, characters, chat, mission form, SSE client
  TeamEditor.tsx           add/edit/delete/reset teammates
  QuestionModal.tsx        modal for the orchestrator's AskUserQuestion follow-ups
  SkillPicker.tsx          pick, install and draft skills per teammate
lib/                       server-only unless noted (types.ts, agents.ts are shared with the client)
  prompts.ts               ROLE defaults (prompt/tools/model, optional default skills per built-in; the designer preloads `ui-ux-pro-max`), REPORT format, memberRules/memberPrompt, directorPrompt (Aiko), LEAD_MODEL/LEAD_EFFORT
  agents.ts                characters (looks), tool/model/skill constants, SVG chara(), ROLE_TEMPLATES for new agents
  mission.ts               runs a mission; guard rules, file locks, reports, targets, BUDGET
  team.ts                  built-ins + data/agents.json diffs = the team; validation; serialized atomic saves
  export.ts                syncs the team to ~/.claude/agents
  events.ts                normalize() posted events, fromHook() hook payloads, describe() a tool call in words
  bus.ts                   in-process pub/sub (publish/subscribe) on globalThis
  guard.ts                 request checks for API routes (JSON content type, same origin, AGENCY_TOKEN)
  skills.ts                read/install skills in ~/.claude/skills; builds data/skill-plugin per mission
  skill-catalog.ts         ready-made installable skills
  skill-draft.ts           one-turn SDK query that drafts a skill
  brief.ts                 BRIEF_DOCS: the project docs a new-project mission writes into docs/
  usage.ts                 plan limits via an SDK usage request (cached, no tokens spent)
  types.ts                 shared types (Character, TeamAgent, StudioEvent, ...)
hooks/agency-hook.mjs      Claude Code hook: forwards trimmed hook events to AGENCY_URL
.claude/settings.json      registers the hook for UserPromptSubmit, PreToolUse, PostToolUse, Stop, SubagentStop
data/                      runtime state (gitignored): agents.json, skill-plugin/
missions/                  older mission folders, still listed as read-only targets (gitignored)
reports/                   per-mission teammate reports (gitignored)
standalone-demo.html       standalone static demo of the studio
AGENTS.md                  Next.js agent rules (auto-managed by next dev)
```

## Data flow

### Starting a mission

1. `Agency.tsx` POSTs `/api/mission` `{ text, target, name?, brief? }`. `guard()` checks the request.
2. `startMission()` allows one mission at a time (module state on `globalThis`; a second start returns 409). Target `new` creates a folder in the projects root; otherwise the target must be one from `listTargets()`.
3. `run()` snapshots the team with `loadTeam()`, copies selected skills into a local plugin (`prepareSkillPlugin`), and calls the SDK `query()`:
   - `cwd` = target folder, `systemPrompt` = `directorPrompt(...)`, `agents` = one subagent per teammate (`memberPrompt`, tools, model, skills).
   - `settingSources: []` so the target project's own hooks and CLAUDE.md are ignored; `persistSession: false`; `maxBudgetUsd` (BUDGET) and `maxTurns` (`AGENCY_MAX_TURNS`) are passed only when the env var is set; no cap by default.
4. Teammate calls run in the foreground; their reports come back as the Agent tool result.

### Guard and locks

Every tool call goes through `check()` in `lib/mission.ts`, from both `canUseTool` and a `PreToolUse` hook:

- Reads only inside the projects root; writes only inside the target folder (not node_modules, .next, .git, .claude); secret files (.env, keys, credentials) denied.
- The orchestrator cannot Write/Edit/Bash when it has a team; Bash for teammates passes a blocklist (git history changes, publish/deploy, global installs, secrets, paths outside the target).
- Per-file write locks: the first agent to edit a file holds it until its `SubagentStop`; another agent's edit is denied with a message to list the file under "Next".

### Events to the UI

`onAssistant`/`onUser` in `run()` turn SDK messages into events (`mission`, `say`, `step`, `activity`, `done`) with `publish()` (`lib/bus.ts`). `/api/stream` subscribes and writes each as an SSE `data:` line; `Agency.tsx` reads that stream. Teammate reports are saved to `reports/<date>-<folder>-<id>/NN-<agent>.md`, plus `00-summary.md`. `done` carries changed files, cost and the reports path.

Follow-up questions: only the orchestrator may use the SDK's `AskUserQuestion` tool. `canUseTool` in `lib/mission.ts` stores a pending resolver (on `globalThis`), publishes `ask` `{ id, questions }`, and waits. `Agency.tsx` shows `QuestionModal`; the user's choice (or typed "Other") is POSTed to `/api/mission` as `{ action: "answer", id, answers }` (question text -> label, multi-select comma-joined) or `{ action: "dismiss", id }`. The tool then resolves with `updatedInput.answers` (allow), or a deny telling it to use its best judgment. Stop, abort or mission end resolves pending questions as dismissed; `ask-done` `{ id }` closes the modal. A page reload mid-question does not bring the modal back.

### Hook path (Claude Code in any project)

`.claude/settings.json` runs `hooks/agency-hook.mjs` on hook events. It POSTs a trimmed payload (no file contents) to `AGENCY_URL` (default `http://localhost:3000/api/events`), with `x-agency-token` if `AGENCY_TOKEN` is set. `/api/events` calls `guard()`, `normalize()` (which uses `fromHook()` for hook payloads), then `publish()`, so a Claude Code session shows up on the same stage.

### Team save to export

`Agency`/`TeamEditor` POST `/api/agents` -> `saveAgent()` in `lib/team.ts` (queued, validated, only diffs from built-in defaults stored, atomic temp-file rename into `data/agents.json`) -> `exportTeam()` writes `~/.claude/agents/agency.md` and `agency-<id>.md`. Only files carrying the generated-by marker are overwritten or removed. The first `loadTeam()` per server process also exports.

## Where to change what

| Change | Where |
| --- | --- |
| A built-in teammate's default prompt, tools, model, skills | `lib/prompts.ts` `ROLE` (defaults merged in `lib/team.ts`) |
| Shared rules for all teammates, report format | `lib/prompts.ts` (`REPORT`, `memberRules`, `memberPrompt`) |
| Orchestrator behavior | `lib/prompts.ts` `directorPrompt` |
| Characters, models, tool list, role templates for new agents | `lib/agents.ts` |
| Team validation, limits, storage format | `lib/team.ts` |
| What a mission may read/write/run, file locks | `lib/mission.ts` (`check`, `BLOCKED`, `lock`) |
| Budget, turns, SDK options | `lib/mission.ts` `run()` |
| New-project docs form | `lib/brief.ts` |
| Claude Code export format | `lib/export.ts` |
| Event shapes, hook payload mapping | `lib/events.ts`, `lib/types.ts` |
| Request protection | `lib/guard.ts` |
| Skills (install, catalog, draft) | `lib/skills.ts`, `lib/skill-catalog.ts`, `lib/skill-draft.ts` |
| UI | `components/Agency.tsx`, `TeamEditor.tsx`, `SkillPicker.tsx`, `app/globals.css` |
| API endpoints | `app/api/*/route.ts` |

## State and storage

- `data/agents.json`: `{ version: 1, agents: { <id>: changed fields | { deleted: true } | full custom agent } }`. A broken file is reported and never overwritten.
- `data/skill-plugin/`: per-mission local plugin (`agency-skills`) with the skills teammates preload. The built-in designer defaults to `skills: ['ui-ux-pro-max']` (from `~/.claude/skills`; skipped with a notice if not installed); clearing it is stored as a diff in `data/agents.json`.
- `reports/`: teammate reports per mission. `missions/`: older mission folders.
- `~/.claude/agents/`: generated team export. `~/.claude/skills/`: user skills (studio-installed ones are marked).
- In memory (on `globalThis`, survives dev hot reload): the current mission, the event bus listeners, usage cache, skill-draft lock. A server restart loses a running mission. Open AskUserQuestion prompts are kept there too: `GET /api/mission` returns them as `asks`, and the page restores the modal on load and on every SSE (re)connect; an unanswered one is denied after 15 minutes.
- All of `data/`, `missions/`, `reports/` are gitignored.

## Environment variables

Names only; set them in the environment or `.env.local`.

| Name | Purpose |
| --- | --- |
| `AGENCY_MODEL` | Orchestrator model (default in `lib/prompts.ts`) |
| `AGENCY_EFFORT` | Orchestrator effort: low, medium, high, xhigh, max |
| `AGENCY_MAX_BUDGET_USD` | Optional per-mission cost cap, positive number (off by default) |
| `AGENCY_MAX_TURNS` | Optional per-mission turn cap, positive integer (off by default) |
| `AGENCY_PROJECTS_ROOT` | Folder missions may read and create projects in (default: the app's parent folder) |
| `AGENCY_AGENTS_DIR` | Where the Claude Code export is written (default `~/.claude/agents`) |
| `AGENCY_EXPORT` | `0`/`off`/`false`/`no` disables the export |
| `AGENCY_SKILLS_DIR` | Skills folder (default `~/.claude/skills`) |
| `AGENCY_URL` | Where the hook posts events (default `http://localhost:3000/api/events`) |
| `AGENCY_TOKEN` | Optional shared token for non-browser callers of the API |
