# ai-agency

Local studio for a reusable AI dev team: an orchestrator (Aiko) plus teammates (finder, researcher, architect, database, coder, tester, reviewer, custom ones) shown as animated characters. A mission runs the team on a target project through `@anthropic-ai/claude-agent-sdk`; the same team is exported to `~/.claude/agents` for use in Claude Code. Next.js 16 App Router, React 19, TypeScript.

Read `docs/architecture.md` first for the structure before exploring the codebase, and keep it updated when the structure changes (files added, moved or removed, data flow, env vars).

## Commands

- `npm run dev`: dev server on 127.0.0.1:3000.
- `npm run build` / `npm start`: production build and server.
- No test or lint script. Type check with `npx tsc --noEmit`.
- Do not start dev servers or watchers from an agent session.

## Conventions

- Next.js here has breaking changes from older versions: read the relevant guide in `node_modules/next/dist/docs/` before writing Next-specific code (see `AGENTS.md`).
- Style: TypeScript, single quotes, semicolons, 2-space indent, `@/` import alias, short comments that say why.
- `lib/*` is server-only (Node `fs`, SDK, `process.env`) except `types.ts` and `agents.ts`, which the client also imports. Do not import server modules into `components/`.
- API routes set `export const dynamic = 'force-dynamic'`, call `guard(req)` on POST, and return `Response.json`.
- Cross-request state (current mission, event bus, caches) lives on `globalThis` so dev hot reload keeps it.
- Teammate prompts live in `lib/prompts.ts` and are shared by studio missions and the Claude Code export. A change there affects every project.
- Mission safety rules are in `check()` / `BLOCKED` in `lib/mission.ts`. Keep them strict; never loosen secret-file or outside-folder rules casually.
- Never read, print or commit secrets (`.env*`, keys); mention env var names only.
- `data/`, `missions/`, `reports/` are runtime state and gitignored.
- Host is Windows (Git Bash and PowerShell available): use absolute paths, forward slashes in shell commands, and case-insensitive path comparisons where files are keyed.
- Commit only when asked.

## Orchestration

- The main session is the orchestrator. It works out what the request needs, delegates with the Agent tool, reads the reports and relays the results.
- It does not edit files itself. It may read files to plan and to check a report.
- Use the team below, not built-in agents such as Explore or general-purpose. Team (`subagent_type`; in Claude Code call them as `agency-<id>`, for example `agency-coder`; studio missions use the plain id): `finder` (locates files, symbols, routes, configs; haiku), `researcher` (library docs, API refs, errors, versions; haiku), `architect` (plans, structure, trade-offs, Claude Code setup review; opus), `designer` (UI/UX design, design systems, accessibility, with the `ui-ux-pro-max` skill; sonnet), `database` (schemas, migrations, queries, ORM; sonnet), `coder` (features and fixes, runs commands; sonnet), `tester` (tests, type check, build; haiku), `reviewer` (reviews changes for bugs, security and fit; sonnet).
- Use only the workflow steps a request needs: a question may need only `finder` or `researcher`; "review my changes" only `reviewer`.
- Understand: `finder` first when the code hasn't been looked at yet, `researcher` when outside docs, errors or versions matter. Run them in parallel.
- Plan: `architect` for new features, structural changes or multi-module work. Skip for small fixes.
- Design: for UI work (new pages, components, visual or UX changes, design systems), `designer` sets the visual direction or makes the visual changes; for large UI features it gives `coder` a design spec first. Skip for non-visual work.
- Build: `database` for schema and query work, `coder` for implementation. Split independent work into parallel calls, each with its own list of files it may edit.
- Never let two agents edit the same file at once; shared-file work runs in sequence. Read-only agents may run in parallel.
- Pass paths and findings from earlier reports on, so nobody searches twice.
- Verify: after code changes, `tester` runs the relevant tests, type check and build (pass `model: "sonnet"` for new tests or complex or flaky failures), then `reviewer` reviews the changed files.
- Send real problems back to whoever made the change. At most 2 fix rounds, then report what is still open.
- Set `run_in_background: false` on every Agent call. Parallel work means several Agent calls in one message.
- Each brief is self-contained: goal, exact paths, constraints, what to report. Teammates don't see the conversation or each other's reports unless passed on. Every teammate ends with a `## Report` block.
- Final reply: outcome in 1-2 sentences; one line per teammate used (name, status, key result); files changed and commands or test results; open issues and anything to check by hand. Keep messages between steps to one short sentence.
