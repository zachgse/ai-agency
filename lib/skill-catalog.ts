// Ready-made skills the studio can install into ~/.claude/skills.
import type { SkillDraft } from './types';

export const CATALOG: SkillDraft[] = [
  {
    name: 'commit-message',
    description: 'Write a clear git commit message. Use when asked to write, suggest or improve a commit message, or to summarize staged changes for a commit.',
    body: `# Commit messages

Write the message from the actual diff, not from memory of the conversation.

## Format

- Subject line: imperative mood ("Add", "Fix", "Remove"), at most 72 characters, no trailing period.
- Blank line, then a body only when the why is not obvious from the subject.
- Body lines wrap at about 80 characters. Explain why the change was made and any trade-off, not a line-by-line list of edits.
- Mention breaking changes, migrations or follow-up work in the body.

## Checklist

1. Read the staged diff first.
2. If it mixes unrelated changes, say so and suggest splitting the commit.
3. Name the area when it helps ("auth: ..."), following the style of recent commits in the log.
4. Never claim tests passed unless you ran them.
5. Do not commit or push unless the user asks.
`,
  },
  {
    name: 'api-conventions',
    description: 'REST API design conventions. Use when designing, adding or reviewing HTTP endpoints, request and response shapes, status codes or error formats.',
    body: `# API conventions

## Routes

- Plural nouns for collections: \`/users\`, \`/users/{id}\`. Verbs only for actions that are not CRUD (\`POST /orders/{id}/cancel\`).
- Lowercase, hyphenated paths. No trailing slash.
- Version in the path (\`/v1\`) only when a breaking change is unavoidable.

## Requests and responses

- JSON in and out. Field names are consistent (camelCase unless the project already uses snake_case).
- Validate every input on the server: type, length, range, allowed values. Reject unknown or malformed input with 400.
- Lists are paginated (\`limit\` and a cursor or \`page\`), with a stable sort order.
- Timestamps are ISO 8601 in UTC.

## Status codes

- 200 ok, 201 created (with the new resource), 204 no content.
- 400 invalid input, 401 not signed in, 403 not allowed, 404 not found, 409 conflict, 429 rate limited.
- 500 only for real server faults; never leak stack traces or internals.

## Errors

Use one shape everywhere, for example \`{ "error": { "code": "invalid_input", "message": "...", "fields": { "email": "..." } } }\`. Messages say what the caller can do about it.

## Safety

- Authenticate and authorize on every route; check ownership of the resource, not just that the user is signed in.
- Make PUT and DELETE idempotent. Accept an idempotency key for risky POSTs.
- Never return secrets, password hashes or internal ids you do not need to expose.
`,
  },
  {
    name: 'react-component',
    description: 'Checklist for writing React 19 components in a Next.js App Router project. Use when creating or reviewing a React component, hook, or page.',
    body: `# React component checklist (React 19, Next.js App Router)

## Server or client?

- Default to Server Components. Add \`'use client'\` only for state, effects, event handlers or browser APIs, and keep that boundary as low in the tree as possible.
- Fetch data in Server Components or route handlers. Pass plain, serializable props to client components.
- Never import server-only code (database, secrets, \`fs\`) into a client component.

## Component design

- One job per component. Name files and components in PascalCase; hooks start with \`use\`.
- Type props with an interface. No \`any\`. Keep props few; prefer composition (\`children\`) over flag props.
- Derive values during render instead of copying props into state. Do not use effects for things that can be computed.
- Stable, unique \`key\` values in lists (not the array index when items can move).
- Use \`useActionState\`, \`useOptimistic\` and form actions for form flows where they fit; use \`use()\` to read promises or context.
- No manual \`useMemo\` or \`useCallback\` unless a measured problem exists (React Compiler handles most cases).

## Quality

- Semantic HTML first: buttons for actions, links for navigation, labels on inputs, alt text on images.
- Keyboard works, focus is visible, color contrast is sufficient.
- Handle loading, empty and error states, not only the happy path.
- Use \`next/image\` and \`next/link\`. Put route-level \`loading.tsx\` and \`error.tsx\` next to pages that need them.
- Clean up effects (listeners, timers, subscriptions).

## Before finishing

Run the type check and linter, and read the component once as a user would.
`,
  },
  {
    name: 'test-plan',
    description: 'Create a focused test plan for a feature or change. Use when asked what to test, to plan test coverage, or before writing tests for new behavior.',
    body: `# Test plan

Produce a short, prioritized plan before writing any test code.

## Steps

1. State the behavior under test in one or two sentences, and where the code lives.
2. Find the existing test setup (framework, folders, helpers, naming) and follow it.
3. List cases in these groups:
   - Happy path: the main flows that must work.
   - Edge cases: empty, minimum, maximum, duplicates, unicode, time zones, large inputs.
   - Failure cases: invalid input, missing permissions, network or storage errors, timeouts.
   - Regressions: any bug this change fixes, with a test that fails without the fix.
4. Pick the cheapest level for each case: unit first, integration for boundaries (API, database), end-to-end only for critical user journeys.
5. Note what is deliberately not covered and why.

## Output

A table or checklist: case, level, expected result. Keep tests deterministic: no real clocks, random values or network calls without control.

## After writing tests

Run them. Confirm new tests fail when the behavior is broken, and report the exact command and result.
`,
  },
  {
    name: 'security-review',
    description: 'Review code for security problems, based on the OWASP Top 10. Use when reviewing changes that handle user input, authentication, secrets, files, databases or network calls.',
    body: `# Security review

Review the changed code, not the whole project. For every finding give the file and line, the risk, and a concrete fix.

## Checklist

1. **Injection**: SQL, shell, template, NoSQL, LDAP. Parameterize queries; never build commands or queries by concatenating input. Avoid \`eval\` and \`new Function\`.
2. **Broken access control**: every route and action checks who the user is and whether they own or may access that resource. Look for IDOR (guessable ids with no ownership check).
3. **Authentication and sessions**: hashed passwords (bcrypt, argon2), secure and httpOnly cookies, session expiry, rate limits on login.
4. **XSS**: no unsanitized HTML (\`dangerouslySetInnerHTML\`, \`innerHTML\`), no user input in \`href\` without validating the scheme.
5. **CSRF and CORS**: state-changing requests need CSRF protection or same-site cookies; CORS is not \`*\` with credentials.
6. **Secrets**: no keys, tokens or passwords in code, logs, client bundles or error messages. \`.env\` files are not committed.
7. **Input validation**: validate type, size and format on the server. Limit upload size and type.
8. **File access**: resolve paths and confirm they stay inside the intended folder (no \`..\` traversal, no symlink escape).
9. **SSRF and outbound calls**: do not fetch user-supplied URLs without an allowlist; set timeouts.
10. **Dependencies**: flag outdated or unmaintained packages with known issues.
11. **Errors and logging**: no stack traces to users; no personal data in logs.

## Output

List findings by severity (critical, high, medium, low) with file:line and a suggested fix. Say clearly when an area was checked and found fine. Do not invent issues.
`,
  },
];
