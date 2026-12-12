// Claude Code hook: forwards a trimmed summary of each hook event to the studio.
// Never blocks Claude Code: short timeout, all errors swallowed, always exits 0.
const url = process.env.AGENCY_URL || 'http://localhost:3000/api/events';
const cut = (s, n) => (typeof s === 'string' ? s.slice(0, n) : undefined);

let raw = '';
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', async () => {
  try {
    const h = JSON.parse(raw);
    const i = h.tool_input || {};
    const body = {
      hook_event_name: h.hook_event_name,
      tool_name: h.tool_name,
      prompt: cut(h.prompt, 200),
      // Only the fields the studio uses; file contents and edits are never sent.
      tool_input: {
        file_path: cut(i.file_path, 300), notebook_path: cut(i.notebook_path, 300), path: cut(i.path, 300),
        pattern: cut(i.pattern, 100), query: cut(i.query, 100),
        command: cut(i.command, 100), description: cut(i.description, 100),
      },
    };
    const headers = { 'content-type': 'application/json' };
    if (process.env.AGENCY_TOKEN) headers['x-agency-token'] = process.env.AGENCY_TOKEN;
    await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(800) });
  } catch {}
  process.exit(0);
});
