# AI Agency studio

An anime-style studio where six chibi agents animate live from Claude Code activity, or from anything that POSTs events to its API.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

Claude Code sessions opened in this folder send their activity to the studio through the hooks in `.claude/settings.json`. If the server isn't running, the hooks fail silently and Claude Code is unaffected.

## Real missions

Pick where the team works, type a mission and press Launch. The server runs it with the Claude Agent SDK.

**Work in** chooses the target folder:

- **New project**: a fresh folder in your Projects folder, next to this app. Type a name in **Folder**, or leave it empty to name it from the mission (`-2`, `-3`… is added if the name is taken). Once the mission starts, the new folder is selected under "Edit an existing project", so your next task continues there. Older missions in `missions/` are still listed under "Continue a past mission". The full workflow runs: Ren researches (`research.md`), Yuki writes copy (`copy.md`), Mika designs (`design.md`, `assets/`), Kaito builds, Sora reviews (`qa-report.md`).
  - **Project docs** (optional): jot a rough gist for Requirements, System, Architecture, Database, Design or Implementation. If you fill in at least one, the team writes all six as full documents in `docs/` (`docs/requirements.md`, `docs/system.md`, `docs/architecture.md`, `docs/database.md`, `docs/design.md`, `docs/implementation.md`) before building. Empty boxes are worked out from the mission and the other gists. Ren writes the requirements, Mika the design doc, Kaito the rest; Kaito then builds by following them and Sora checks the build against the requirements. Over the API, send `brief: { requirements, system, architecture, database, design, implementation }` with `POST /api/mission` (each optional, up to 2000 characters). Writing the docs uses more of the per-mission usage cap.
- **An existing project** (any folder next to this app in the projects folder, including this app): the team reads the code first and makes focused edits in place, without adding notes files.
- **A past mission**: continue or fix something an earlier mission built.

**Aiko** (the director, `claude-sonnet-5-5`) plans and delegates to the five subagents and skips roles a mission doesn't need.

### Editing the team

Changes are saved in `data/agents.json` and used from the next mission.

- **Add an agent**: press **+ Add agent** in the top bar, then **Start from a role** (Researcher, Designer, Engineer, Copywriter, QA, Product manager, Data analyst, SEO specialist, Marketer, Technical writer, Accessibility expert, Security reviewer). That fills in the role, description, instructions, tools, model and look. Change anything you like, give them a name, and save. You can have up to 12 added agents.
- **Edit or delete an agent**: click them in the studio. Any agent except Aiko can be deleted; Aiko runs every mission. **Reset to defaults** undoes your changes to a built-in agent.
- **Bring back a deleted built-in**: press **+ Add agent** and pick them under "Bring back a deleted agent". They return with their default settings.
- **With built-ins deleted**: Aiko's workflow uses whoever is left (with no teammates, Aiko does the work), Claude Code activity that would go to a deleted agent shows on Aiko, and the free demo skips their tasks.
- **What you can change**: the role title, description ("When should the director use them?"), instructions, tools, look or **Model**. "Team default" means the director's model for teammates, and `AGENCY_MODEL` for the director.

Over the API (`POST /api/agents`):

```json
{ "action": "create", "template": "security", "agent": { "name": "Nova" } }
{ "action": "update", "id": "ren", "agent": { "role": "Lead researcher", "description": "…", "model": "claude-opus-5-5" } }
{ "action": "delete", "id": "nova" }
{ "action": "reset", "id": "ren" }
{ "action": "create", "id": "ren", "agent": {} }
```

The last one brings back a deleted built-in.

On create, the fields you send override the template's. On update, only the fields you send change. Models: `inherit`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`.

Rules, enforced on every tool call by a `PreToolUse` hook:

- Agents can **change** files only inside the target folder, and never in `node_modules`, `.next`, `.git` or `.claude`.
- They can **read** anything in the projects folder, so a mission can say "apply the flow from the last mission to this app".
- `.env` files, keys and credentials are off-limits, for both reading and searching.
- There's no shell: agents can't install packages, build or run tests, so check changes yourself.

The chat lists the files each mission created or changed.
- Each tool call and delegation streams to the studio, so the characters animate from real work.
- One mission runs at a time; Stop aborts it.

It uses Claude Code's sign-in on this machine (or `ANTHROPIC_API_KEY` if set) and counts against that usage. Settings, in `.env.local`:

| Variable | Default | |
|---|---|---|
| `AGENCY_MAX_BUDGET_USD` | `3` | Usage cap per mission, in estimated API dollars. On a Claude plan (Pro, Max) nothing is billed: it limits how much of your plan's usage one mission can take |
| `AGENCY_MODEL` | `claude-sonnet-5-5` | Model for the director and its team |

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

Agents: `aiko` (director), `ren` (research), `mika` (design), `kaito` (engineering), `yuki` (writing), `sora` (QA).

```bash
curl -X POST http://localhost:3000/api/events -H "content-type: application/json" \
  -d '[{"type":"mission","text":"Ship the landing page"},{"type":"activity","agent":"kaito","phase":"start","text":"Building the hero"}]'
```

Raw Claude Code hook payloads (anything with `hook_event_name`) are accepted too and mapped to agents by tool:
Read/Grep/Glob/Web → Ren · Edit/Write code → Kaito · Edit CSS/images → Mika · Edit docs, MCP tools → Yuki · Bash/PowerShell → Sora · subagents, plans → Aiko.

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
