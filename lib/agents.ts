import type { Accessory, Character, HairStyle, Look, RoleTemplate, TeamTool } from './types';

export const AGENTS: Character[] = [
  { id: 'aiko', name: 'Aiko', role: 'Orchestrator', jp: '監督', hair: '#ff7eb6', eye: '#8a3cff', out: '#2b2d5c', c: '#ff4f9a', style: 'long', acc: 'ribbon',
    think: ['Checking the plan', 'Who goes next?', 'Reading reports', 'Unblocking the team'], start: [], done: [] },
  { id: 'finder', name: 'Ren', role: 'Directory finder', jp: '探索', hair: '#3a3f8f', eye: '#2fb5ff', out: '#e8f0ff', c: '#2fb5ff', style: 'spiky', acc: 'glasses',
    think: ['Mapping folders', 'Following imports', 'Grepping', 'Found the entry point'],
    start: ['Mapping the codebase.', 'Finding the files.'],
    done: ['Here is the map.', 'Files located.'] },
  { id: 'researcher', name: 'Hana', role: 'Docs researcher', jp: '資料', hair: '#1f4f5c', eye: '#2fc6c6', out: '#dff7f7', c: '#2fc6c6', style: 'pony', acc: 'glasses',
    think: ['Reading the docs', 'Checking versions', 'Comparing APIs', 'Citing sources'],
    start: ['Pulling up the docs.', 'Looking it up.'],
    done: ['Docs summarized.', 'Found the answer, with links.'] },
  { id: 'architect', name: 'Kenji', role: 'Architect', jp: '設計', hair: '#2b2d5c', eye: '#a56bff', out: '#e8e0ff', c: '#a56bff', style: 'spiky', acc: 'none',
    think: ['Drawing boxes', 'Weighing trade-offs', 'Naming things', 'Planning the layers'],
    start: ['Sketching the design.', 'Thinking about structure.'],
    done: ['Plan is ready.', 'Architecture decided.'] },
  { id: 'database', name: 'Mika', role: 'Database', jp: 'データ', hair: '#ffd34d', eye: '#ff7a2f', out: '#ff9fc8', c: '#ff9f2f', style: 'twin', acc: 'beret',
    think: ['Normalizing tables', 'Adding an index', 'Writing a migration', 'Checking relations'],
    start: ['Opening the schema.', 'Looking at the data.'],
    done: ['Schema is ready.', 'Migration written.'] },
  { id: 'coder', name: 'Kaito', role: 'Coder', jp: '開発', hair: '#23263a', eye: '#34e0a1', out: '#3a3f5c', c: '#34e0a1', style: 'messy', acc: 'headset',
    think: ['Writing code', 'Fixing a bug', 'Running it', 'Refactoring a bit'],
    start: ['Coding mode: on.', 'On it.'],
    done: ['Change is in.', 'Fixed and checked.'] },
  { id: 'tester', name: 'Yuki', role: 'Tester', jp: '試験', hair: '#e9f1ff', eye: '#4f7cff', out: '#7cc6ff', c: '#4f7cff', style: 'bob', acc: 'catears',
    think: ['Running the tests', 'Writing a test', 'Reproducing it', 'Checking the build'],
    start: ['Running the suite.', 'Time to break things!'],
    done: ['Tests are green.', 'Results are in.'] },
  { id: 'reviewer', name: 'Sora', role: 'Code reviewer', jp: '査読', hair: '#ff7a3d', eye: '#2a9d5c', out: '#ffe36e', c: '#ffcf2f', style: 'pony', acc: 'star',
    think: ['Reading the diff', 'Found an edge case', 'Checking types', 'Double-checking'],
    start: ['Reviewing the changes.', 'Let me look.'],
    done: ['Review done.', 'Approved, with notes.'] },
];

// What a teammate may be given. Bash runs shell commands in the target folder (guarded);
// Agent lets a teammate start helper subagents of its own.
export const TEAM_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'Agent', 'WebSearch', 'WebFetch'] as const;
// Claude Code skills: valid folder names, how many one teammate may preload, and the plugin they are served from.
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_SKILLS = 16;
export const SKILL_PLUGIN = 'agency-skills';
export const STYLES =['long', 'spiky', 'twin', 'messy', 'bob', 'pony'] as const;
export const ACCS = ['none', 'ribbon', 'glasses', 'beret', 'headset', 'catears', 'star'] as const;
export const IDLE = ['Coffee time~', 'Stretching…', 'Humming a song', 'Tidying the desk', 'Zzz…', 'Reading manga'];
export const PRESETS = ['Find and fix the bug in …', 'Review my recent changes', 'Add tests for …', 'Plan the database for …', 'Which hooks, skills and MCP servers does this project need?'];

// Static, internal SVG markup for a chibi character (no user input goes in here).
export function chara(a: Look & { id: string }): string {
  const ink = '#1b1d3a', h = a.hair, g = 'g' + a.id;
  const back = ({
    long: 'M20 62 Q14 14 60 12 Q106 14 100 62 L104 128 Q84 118 60 122 Q36 118 16 128 Z',
    twin: 'M24 64 Q18 16 60 14 Q102 16 96 64 Z M24 46 Q-4 70 6 122 Q18 102 28 80Z M96 46 Q124 70 114 122 Q102 102 92 80Z',
    spiky: 'M22 70 L8 44 L26 40 L18 14 L42 24 L50 2 L64 18 L82 4 L84 26 L106 20 L96 42 L112 48 L98 70 Z',
    messy: 'M22 70 Q10 50 20 40 Q12 22 34 20 Q40 4 60 12 Q78 2 88 20 Q110 22 100 44 Q110 56 98 70Z',
    bob: 'M18 70 Q12 14 60 12 Q108 14 102 70 Q102 96 90 98 L30 98 Q18 96 18 70Z',
    pony: 'M24 66 Q18 16 60 14 Q102 16 96 66 Z M90 26 Q128 34 120 96 Q110 74 96 60Z',
  } as Record<HairStyle, string>)[a.style];
  const eye = (x: number) => `<ellipse cx="${x}" cy="68" rx="8.5" ry="10.5" fill="#fff"/><ellipse cx="${x}" cy="69.5" rx="7" ry="9" fill="url(#${g})"/><ellipse cx="${x}" cy="71.5" rx="3.2" ry="4.4" fill="${ink}"/><circle cx="${x - 2.6}" cy="65" r="2.8" fill="#fff"/><circle cx="${x + 2.8}" cy="74" r="1.3" fill="#fff"/><path d="M${x - 10} 62 Q${x} 53 ${x + 10} 61" stroke="${ink}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  const acc = ({
    ribbon: `<path d="M80 18 L96 6 L96 30Z M80 18 L64 6 L64 30Z" fill="${a.c}" stroke="${ink}" stroke-width="2"/><circle cx="80" cy="18" r="4" fill="#fff" stroke="${ink}" stroke-width="2"/>`,
    glasses: `<g fill="none" stroke="${ink}" stroke-width="2.4"><circle cx="46" cy="69" r="12"/><circle cx="74" cy="69" r="12"/><path d="M58 68 h4"/></g>`,
    beret: `<ellipse cx="56" cy="20" rx="34" ry="11" fill="#e2405c" stroke="${ink}" stroke-width="2"/><circle cx="56" cy="8" r="3.5" fill="#e2405c" stroke="${ink}" stroke-width="2"/>`,
    headset: `<path d="M24 64 Q22 14 60 14 Q98 14 96 64" stroke="#2a2d44" stroke-width="5" fill="none"/><rect x="16" y="56" width="12" height="20" rx="5" fill="${a.c}" stroke="${ink}" stroke-width="2"/><rect x="92" y="56" width="12" height="20" rx="5" fill="${a.c}" stroke="${ink}" stroke-width="2"/><path d="M22 74 Q26 90 46 88" stroke="#2a2d44" stroke-width="3" fill="none"/>`,
    catears: `<path d="M28 34 L30 4 L52 22Z M92 34 L90 4 L68 22Z" fill="${h}" stroke="${ink}" stroke-width="2"/><path d="M32 26 L33 12 L44 21Z M88 26 L87 12 L76 21Z" fill="#ffb7d3"/>`,
    star: `<path d="M88 22 l4 8 9 1-7 6 2 9-8-5-8 5 2-9-7-6 9-1z" fill="#ffd34d" stroke="${ink}" stroke-width="2"/>`,
  } as Partial<Record<Accessory, string>>)[a.acc];
  return `<svg viewBox="0 0 120 140" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ink}"/><stop offset=".45" stop-color="${a.eye}"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
<path d="${back}" fill="${h}" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
<rect x="53" y="88" width="14" height="14" fill="#ffe6d5" stroke="${ink}" stroke-width="2"/>
<path d="M24 140 Q26 104 60 100 Q94 104 96 140Z" fill="${a.out}" stroke="${ink}" stroke-width="2.5"/>
<path d="M48 101 L60 116 L72 101Z" fill="#fff" stroke="${ink}" stroke-width="2"/>
<ellipse cx="60" cy="64" rx="32" ry="31" fill="#ffe6d5" stroke="${ink}" stroke-width="2.5"/>
<ellipse cx="40" cy="81" rx="6" ry="3" fill="#ff8fb1" opacity=".6"/><ellipse cx="80" cy="81" rx="6" ry="3" fill="#ff8fb1" opacity=".6"/>
<g class="eyes">${eye(46)}${eye(74)}</g>
<path d="M55 85 Q60 89 65 85" stroke="${ink}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
<ellipse class="mo" cx="60" cy="87" rx="4" ry="3.5" fill="#c2405c" stroke="${ink}" stroke-width="1.8"/>
<path d="M26 62 Q22 20 60 18 Q98 20 94 62 L88 44 L82 58 L75 36 L67 54 L60 32 L53 54 L45 36 L38 58 L32 44Z" fill="${h}" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
<path d="M26 54 Q20 84 28 98 L33 62Z M94 54 Q100 84 92 98 L87 62Z" fill="${h}" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"/>
<path d="M60 20 Q50 0 70 4" stroke="${ink}" stroke-width="2.5" fill="none"/>
${acc || ''}</svg>`;
}

// Models an agent can run on. 'inherit' = the mission's model (AGENCY_MODEL).
export const MODELS: { id: string; label: string }[] = [
  { id: 'inherit', label: 'Team default' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { id: 'claude-fable-5-2', label: 'Fable 5.2' },
];
export const modelLabel = (id: string): string => MODELS.find((m) => m.id === id)?.label ?? id;

// Starting points for new agents: pick a role, then adjust. Prompts don't name the agent:
// "You are <name>, <role>." is added in front of them when a mission runs.
type Colors = Pick<Look, 'c' | 'hair' | 'eye' | 'out' | 'style' | 'acc'>;
const T = (role: string, jp: string, description: string, prompt: string, tools: TeamTool[], model: string, look: Colors): RoleTemplate =>
  ({ role, jp, description, prompt, tools, model, ...look });
const READ: TeamTool[] = ['Read', 'Glob', 'Grep'], EDIT: TeamTool[] = ['Read', 'Write', 'Edit', 'Glob', 'Grep'], WEB: TeamTool[] = ['WebSearch', 'WebFetch'];
export const ROLE_TEMPLATES: Record<string, RoleTemplate> = {
  researcher: T('Researcher', '調査', 'Researcher. Use when the mission needs outside knowledge: audience, competitors, references, docs.',
    'Research the brief (use web search when useful). In a new project, write research.md: audience, 3-5 references, key insights, recommendations. In an existing project, report findings in your reply.',
    [...READ, 'Write', ...WEB], 'inherit', { c: '#2fb5ff', hair: '#3a3f8f', eye: '#2fb5ff', out: '#e8f0ff', style: 'spiky', acc: 'glasses' }),
  designer: T('Designer', 'デザイン', 'Designer. Use for visual work: palette, typography, layout, spacing, CSS and SVG assets.',
    'In a new project, write design.md (palette with hex values, fonts, layout, motifs) and put assets in assets/. In an existing project, make the visual changes directly in its styles and components.',
    EDIT, 'inherit', { c: '#ff9f2f', hair: '#ffd34d', eye: '#ff7a2f', out: '#ff9fc8', style: 'twin', acc: 'beret' }),
  engineer: T('Engineer', '開発', 'Engineer. Use to build or change code: features, flows, components, APIs, bug fixes.',
    'In a new project, build the deliverable as working files (read research.md, copy.md, design.md if present). In an existing project, make the code changes in place.',
    EDIT, 'inherit', { c: '#34e0a1', hair: '#23263a', eye: '#34e0a1', out: '#3a3f5c', style: 'messy', acc: 'headset' }),
  copywriter: T('Copywriter', '執筆', 'Copywriter. Use for wording: headlines, UI text, messaging, docs, emails.',
    'In a new project, write copy.md with all the words the deliverable needs. In an existing project, edit the wording in place.',
    EDIT, 'inherit', { c: '#4f7cff', hair: '#e9f1ff', eye: '#4f7cff', out: '#7cc6ff', style: 'bob', acc: 'catears' }),
  qa: T('QA', '品質', 'QA. Use last, to review what changed, fix small problems and report.',
    'Review the files the team created or changed against the brief: broken references or imports, missing pieces, copy errors, accessibility basics. Fix small issues directly. Report in your reply.',
    EDIT, 'inherit', { c: '#ffcf2f', hair: '#ff7a3d', eye: '#2a9d5c', out: '#ffe36e', style: 'pony', acc: 'star' }),
  product: T('Product manager', '企画', 'Product manager. Use at the start of bigger missions to turn the brief into scope, user stories and acceptance criteria.',
    'Turn the brief into a short plan: goal, target users, user stories, acceptance criteria and what is out of scope. In a new project, write plan.md; in an existing project, write the file when the brief names one or the request asks for it, otherwise reply with the plan. Keep it to what the team can build in this mission.',
    [...READ, 'Write'], 'claude-opus-5-5', { c: '#a56bff', hair: '#5a3f8f', eye: '#a56bff', out: '#e8f0ff', style: 'long', acc: 'ribbon' }),
  analyst: T('Data analyst', '分析', 'Data analyst. Use when the mission involves data files, metrics, charts or numbers to check.',
    'Read the data the mission involves (CSV, JSON, code that produces numbers). Describe its shape, compute or check the figures asked for, and note anomalies. In a new project, write analysis.md; in an existing project, write the file when the brief names one or the request asks for it, otherwise report in your reply. Show how you got every number.',
    [...READ, 'Write'], 'inherit', { c: '#2fc6c6', hair: '#1f4f5c', eye: '#2fc6c6', out: '#dff7f7', style: 'bob', acc: 'glasses' }),
  seo: T('SEO specialist', '検索', 'SEO specialist. Use for web pages that need to be found: titles, meta tags, headings, structured data, keywords.',
    'Check and improve search visibility: page titles, meta descriptions, heading structure, alt text, link text, structured data, sitemap and robots basics. Research keywords on the web when useful. Make the edits in place and list them in your reply.',
    [...EDIT, ...WEB], 'claude-haiku-5-5', { c: '#7ad13a', hair: '#3d5c1f', eye: '#7ad13a', out: '#f0ffe0', style: 'spiky', acc: 'star' }),
  marketer: T('Marketer', '宣伝', 'Marketer. Use for launch and growth work: positioning, campaigns, social posts, email sequences.',
    'Write the marketing material the mission needs: positioning, campaign ideas, social posts, email sequences. Match the brand voice in any existing copy. In a new project, write marketing.md; in an existing project, edit or add the content in place.',
    [...EDIT, ...WEB], 'inherit', { c: '#ff5f6d', hair: '#8f2f3a', eye: '#ff5f6d', out: '#ffe0e3', style: 'long', acc: 'ribbon' }),
  techwriter: T('Technical writer', '文書', 'Technical writer. Use for README files, API docs, setup guides and code comments.',
    'Write or update documentation for what the team built: README, setup steps, API reference, examples. Read the code first so every command and name is accurate. Edit docs in place.',
    EDIT, 'claude-haiku-5-5', { c: '#8a9bb8', hair: '#3a3f5c', eye: '#4f7cff', out: '#f0f3fa', style: 'messy', acc: 'glasses' }),
  a11y: T('Accessibility expert', '配慮', 'Accessibility expert. Use for UI work: semantics, keyboard use, focus, contrast, screen reader labels.',
    'Review the UI the team created or changed for accessibility: semantic HTML, labels, keyboard access, focus order and visibility, color contrast, motion. Fix issues directly and list them in your reply.',
    EDIT, 'inherit', { c: '#ffb02f', hair: '#6b3f1f', eye: '#ffb02f', out: '#fff3d6', style: 'pony', acc: 'headset' }),
  security: T('Security reviewer', '安全', 'Security reviewer. Use for code that handles input, auth, secrets, files or network calls.',
    'Review the changed code for security problems: injection, unsafe HTML, missing input validation, auth and permission gaps, leaked secrets, unsafe file paths. Fix clear issues directly; describe anything bigger in your reply with the file and line.',
    EDIT, 'claude-opus-5-5', { c: '#3a3f5c', hair: '#1b1d3a', eye: '#ff4f9a', out: '#2b2d5c', style: 'messy', acc: 'none' }),
};
