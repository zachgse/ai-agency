# AI Agency studio

An anime-style studio for a dev team of AI agents: an orchestrator and seven specialists. You can run them from the studio, or from Claude Code in any project. The chibi characters animate live from Claude Code activity, or from anything that POSTs events to the API.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

Claude Code sessions opened in this folder send their activity to the studio through the hooks in `.claude/settings.json`. If the server isn't running, the hooks fail silently and Claude Code is unaffected.

## The team and the workflow

| Agent | Id | Model | Tools | Job |
|---|---|---|---|---|
| Aiko | `aiko` | Opus 5.5, medium effort | Agent, Read, Glob, Grep | **Orchestrator.** Reads your request, decides who to call, delegates, and relays their reports. Never edits files itself. |
| Ren | `finder` | Haiku 5.5 | Read, Glob, Grep | **Directory finder.** Locates files, symbols, routes and configs; maps the project. |
| Hana | `researcher` | Haiku 5.5 | Read, Glob, Grep, Web | **Docs researcher.** Library docs, API references, error messages, version changes. |
| Kenji | `architect` | Opus 5.5 | Read, Write, Edit, Glob, Grep, Web | **Architect.** Plans, structure, trade-offs; the Claude Code setup review. |
| Mika | `database` | Sonnet 5.5 | Read, Write, Edit, Glob, Grep | **Database.** Schemas, migrations, queries, indexes, ORM models. |
| Kaito | `coder` | Sonnet 5.5 | Read, Write, Edit, Glob, Grep, **Bash**, **Agent** | **Coder.** Features and bug fixes; runs type checks, tests and builds; can start `finder` and `researcher` helpers of its own. |
| Yuki | `tester` | Haiku 5.5 (Sonnet when needed) | Read, Write, Edit, Glob, Grep, **Bash** | **Tester.** Runs and writes tests, type checks and builds. Reports failures; never changes app code to make a test pass. |
| Sora | `reviewer` | Sonnet 5.5 | Read, Glob, Grep | **Code reviewer.** Bugs, edge cases, security, fit; findings with file:line and severity. |

How Aiko works, using only the steps a request needs:

1. **Understand**: `finder` (and `researcher` when docs or an error message matter), in parallel.
2. **Plan**: `architect`, for features and changes that span several modules. Small fixes skip this.
3. **Build**: `database` and `coder`. Independent parts run as parallel calls on separate files.
4. **Verify**: `tester` runs the relevant checks; Aiko asks for Sonnet when the testing needs judgment. Then `reviewer` reviews. Real problems go back to whoever made the change, for at most 2 rounds.

**One agent per file at a time.** Aiko gives each agent working in parallel its own list of files to edit. Work on a shared file runs one agent after another. Helpers a coder starts only read. In studio missions the guard also enforces this. The first agent to edit a file holds it until that agent finishes. If another agent tries to edit it meanwhile, the edit is refused, and that agent lists the file under "Next" in its report so Aiko can schedule it. Read-only agents can read anything in parallel. The lock covers Write and Edit, not files a shell command changes. In Claude Code only the prompt rules apply.

**Reports.** Every agent ends its reply with the same block: `## Report: <role>`, with Status, Summary, Files, Findings, Commands and Next. Aiko's final message relays them: the outcome, one line per agent, files changed, test results and open issues. In the studio, each report's summary appears in the team chat. The full reports are saved in `reports/<date>-<project>-<id>/`, which holds one file per agent plus `00-summary.md`. They are saved here, never in your project.

**Claude Code setup review.** In every new project, `architect` writes `docs/claude-setup.md` first. It recommends the hooks, skills, MCP servers and subagents the project needs, based on the mission and the project docs. Each pick comes with the reason and ready-to-paste config. It is recommendations only: nothing under `.claude/` is created. In Claude Code, ask Aiko "which hooks, skills and MCP servers does this project need?" to get the same review for any project.

## Use the team in any project (Claude Code)

The studio writes the team to Claude Code's user-level agents folder, `~/.claude/agents/`. It does this on server start and after every change in the studio:

- `agency.md`: Aiko, the orchestrator
- `agency-finder.md`, `agency-coder.md` and so on: one file per agent, with the same prompts, models and tools as in the studio

So in any project, for example `photobooth-app`:

```bash
cd ../photobooth-app
claude --agent agency        # Aiko is the main agent and delegates to the agency-* subagents
```

In the VS Code extension (or to make it the default in a project), add `"agent": "agency"` to that project's `.claude/settings.local.json` (just you) or `.claude/settings.json` (shared). New sessions there then start with Aiko as the main agent.

Or stay in a normal session and ask for one directly: "use agency-reviewer on my last changes".

- Edit the team in the studio, not in those files. Generated files carry a marker comment and are overwritten. Files of your own in `~/.claude/agents` are never touched, even if their names start with `agency`.
- In Claude Code the studio's guard does not apply: Claude Code's own permission prompts and your settings decide what runs. Agents follow the project's `CLAUDE.md`.
- `AGENCY_EXPORT=off` turns the export off; `AGENCY_AGENTS_DIR` writes the files somewhere else.

## Real missions (studio)

Pick where the team works, type a mission and press Launch. The server runs it with the Claude Agent SDK.

**Work in** chooses the target folder:

- **New project**: a fresh folder in your Projects folder, next to this app. Type a name in **Folder**, or leave it empty to name it from the mission (`-2`, `-3`… is added if the name is taken). Once the mission starts, the new folder is selected under "Edit an existing project", so your next task continues there. Older missions in `missions/` are still listed under "Continue a past mission". `architect` does the Claude Code setup review (`docs/claude-setup.md`) first, then the workflow above builds it.
  - **Project docs** (optional): jot a rough gist for Requirements, System, Architecture, Database, Design or Implementation. If you fill in at least one, the team writes all six as full documents in `docs/` (`docs/requirements.md`, `docs/system.md`, `docs/architecture.md`, `docs/database.md`, `docs/design.md`, `docs/implementation.md`) before building. Empty boxes are worked out from the mission and the other gists. `database` writes the database doc and `architect` writes the rest; `coder` then builds by following them. Over the API, send `brief: { requirements, system, architecture, database, design, implementation }` with `POST /api/mission` (each optional, up to 2000 characters). Writing the docs uses more of the per-mission usage cap.
- **An existing project** (any folder next to this app in the projects folder, including this app): the team reads the code first and makes focused edits in place, without adding notes files.
- **A past mission**: continue or fix something an earlier mission built.

### Editing the team

Changes are saved in `data/agents.json` and used from the next mission.

- **Add an agent**: press **+ Add agent** in the top bar, then **Start from a role** (Researcher, Designer, Engineer, Copywriter, QA, Product manager, Data analyst, SEO specialist, Marketer, Technical writer, Accessibility expert, Security reviewer). That fills in the role, description, instructions, tools, model and look. Change anything you like, give them a name, and save. You can have up to 12 added agents.
- **Edit or delete an agent**: click them in the studio. Any agent except Aiko can be deleted; Aiko runs every mission. **Reset to defaults** undoes your changes to a built-in agent.
- **Bring back a deleted built-in**: press **+ Add agent** and pick them under "Bring back a deleted agent". They return with their default settings.
- **With built-ins deleted**: Aiko's workflow uses whoever is left (with no teammates, Aiko does the work), Claude Code activity that would go to a deleted agent shows on Aiko, and the free demo skips their tasks.
- **What you can change**: the role title, description ("When should the orchestrator use them?"), instructions, tools, look or **Model**. "Team default" means the orchestrator's model for teammates, and `AGENCY_MODEL` for the orchestrator. In a prompt, `{{finder}}` (any agent id) becomes that agent's subagent name, `"finder"` in the studio and `"agency-finder"` in Claude Code.

Over the API (`POST /api/agents`):

```json
{ "action": "create", "template": "security", "agent": { "name": "Nova" } }
{ "action": "update", "id": "tester", "agent": { "model": "claude-sonnet-5-5" } }
{ "action": "delete", "id": "nova" }
{ "action": "reset", "id": "tester" }
{ "action": "create", "id": "finder", "agent": {} }
```

The last one brings back a deleted built-in.

On create, the fields you send override the template's. On update, only the fields you send change. Models: `inherit`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`.

Rules, enforced on every tool call by a `PreToolUse` hook:

- Agents can **change** files only inside the target folder, and never in `node_modules`, `.next`, `.git` or `.claude`.
- They can **read** anything in the projects folder, so a mission can say "apply the flow from the last mission to this app".
- `.env` files, keys and credentials are off-limits, for both reading and searching.
- Only agents given the **Bash** tool (by default `coder` and `tester`) can run commands, and only in the target folder. Aiko can't. Blocked: git commands that change history, branches or config (commit, push, reset, checkout…; the user commits); publishing and deploying; global installs; system commands; piping downloads into a shell; touching secrets or dumping the environment; absolute paths or `..` outside the target folder. Read-only git (`status`, `diff`, `log`) and project scripts (`npm test`, `npm run build`, `npx prisma migrate dev`) are allowed. A blocklist is not a sandbox, so use it on projects you trust and review the changes.

The chat lists the files each mission created or changed.
- Each tool call and delegation streams to the studio, so the characters animate from real work.
- One mission runs at a time; Stop aborts it.

It uses Claude Code's sign-in on this machine (or `ANTHROPIC_API_KEY` if set) and counts against that usage. Settings, in `.env.local`:

| Variable | Default | |
|---|---|---|
| `AGENCY_MAX_BUDGET_USD` | off | Optional usage cap per mission, in estimated API dollars. Only applied when set to a positive number. On a Claude plan (Pro, Max) nothing is billed: it limits how much of your plan's usage one mission can take |
| `AGENCY_MAX_TURNS` | off | Optional turn cap per mission. Only applied when set to a positive number |
| `AGENCY_MODEL` | `claude-opus-5-5` | Model for the orchestrator (teammates have their own) |
| `AGENCY_EFFORT` | `medium` | Orchestrator effort: `low`, `medium`, `high`, `xhigh` or `max` |
| `AGENCY_EXPORT` | on | `off` stops writing the team to `~/.claude/agents` |
| `AGENCY_AGENTS_DIR` | `~/.claude/agents` | Where the Claude Code export goes |

`POST /api/mission` with `{"text": "..."}` starts a mission, `{"action": "stop"}` stops it, and `GET /api/mission` reports the running one.

The server only listens on 127.0.0.1, and API calls need a JSON content type and a same-origin `Origin`, so other websites can't start missions from your browser.

## API

`POST /api/events` with one event or an array of events (max 50):

| Event | Fields | What happens |
|---|---|---|
| `mission` | `text` | New card on the task board; Aiko announces it |
| `activity` | `agent`, `phase` (`start` / `end`), `text` | Agent works (speech bubble, glow, paper plane), then finishes |
| `say` | `agent`, `text` | Agent posts in team chat |
| `step` | `agent`, `text` | Agent takes one step (speech bubble and chat line) |
| `done` | — | Current mission completes, with the 完成! stamp |

Agents: `aiko` (orchestrator), `finder`, `researcher`, `architect`, `database`, `coder`, `tester`, `reviewer`.

```bash
curl -X POST http://localhost:3000/api/events -H "content-type: application/json" \
  -d '[{"type":"mission","text":"Ship the landing page"},{"type":"activity","agent":"coder","phase":"start","text":"Building the hero"}]'
```

Raw Claude Code hook payloads (anything with `hook_event_name`) are accepted too and mapped to agents by tool:
Read/Grep/Glob → finder · Web, MCP tools → researcher · Edit/Write code → coder · schema, migrations, .sql → database · test files, Bash/PowerShell → tester · docs → architect · subagents, plans → Aiko.

`GET /api/stream` is the Server-Sent Events feed the page listens to.

### Security

The server only listens on 127.0.0.1. To also require a shared secret, set `AGENCY_TOKEN` in `.env.local`; every API call must then send it in an `x-agency-token` header. The hook script sends it automatically when `AGENCY_TOKEN` is set in its environment. The hook only forwards file names, search patterns and the first 100 characters of commands, never file contents.

## Files

The app is TypeScript (strict). `npx tsc --noEmit` type-checks it; `next build` does too.

- `components/Agency.tsx`: the studio UI and animation engine
- `components/TeamEditor.tsx`: the add / edit / delete agent modal
- `lib/types.ts`: types shared by the server and the page (agents, events, targets)
- `lib/agents.ts`: characters (data and SVG), models and role templates
- `lib/team.ts`: the team store (`data/agents.json`)
- `lib/mission.ts`: running missions with the Agent SDK
- `lib/events.ts`: event validation and Claude Code hook → agent mapping
- `app/api/agents`, `app/api/events`, `app/api/mission`, `app/api/stream`: the API
- `hooks/agency-hook.mjs`: the Claude Code hook script (plain JavaScript, so `node` can run it from `.claude/settings.json`)
- `standalone-demo.html`: the original single-file version (demo only)
