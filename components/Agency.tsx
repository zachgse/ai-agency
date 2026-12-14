'use client';
import { useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { AGENTS, IDLE, PRESETS, chara } from '@/lib/agents';
import { BRIEF_DOCS, BRIEF_MAX, type ProjectBrief } from '@/lib/brief';
import type { AskQuestion, Stamped, Target, TeamAgent, TeamResponse, UsageInfo, UsageWindow } from '@/lib/types';
import QuestionModal from './QuestionModal';
import AgentModal, { NEW } from './TeamEditor';

// ---- the studio's mutable state (kept in a ref, re-rendered with force()) ----
type Mode = '' | 'work' | 'done';
interface Task { a: string; t: string; dep: number[]; s: 'todo' | 'fly' | 'doing' | 'done'; p: number }
/** One agent's desk: what they show right now. */
interface Desk { mode: Mode; bubble: string; pop: number; p: number; task: Task | null; until: number }
interface MissionCard { id: number; text: string; where?: string; s: 'plan' | 'run' | 'done'; live?: boolean; real?: boolean; demo?: boolean; failed?: boolean; tasks: Task[] }
interface LogLine { k: number; who: string | null; text: string }
interface Engine {
  missions: MissionCard[]; log: LogLine[]; n: number; beat: number; seenLive: boolean; greeted?: boolean;
  S: { m: number; t: number; k: number };
  ag: Record<string, Desk>;
  team: TeamAgent[]; ids: Set<string>; by: Record<string, TeamAgent>; removed: TeamAgent[];
  teamReady?: boolean; teamError?: string; budget?: number; running?: string | null;
}
type Fold = { mission: boolean; tasks: boolean };
type Deco = { petals: { left: number; dur: number; delay: number; op: number }[]; clouds: { w: number; top: number; d: number; delay: number }[] };
type MissionInfo = { running?: { id: string } | null; budget?: number; targets?: Target[]; asks?: { id: string; questions: AskQuestion[] }[]; error?: string };
/** CSS custom properties like --c. */
const vars = (v: Record<`--${string}`, string>) => v as CSSProperties;

const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const PLAN: [string, string, number[]][] = [
  ['finder', 'Map the code involved', []],
  ['researcher', 'Look up the docs', []],
  ['architect', 'Plan the change', [0, 1]],
  ['designer', 'Set the visual direction', [2]],
  ['database', 'Update the schema', [2]],
  ['coder', 'Build it', [2, 3, 4]],
  ['tester', 'Run the tests', [5]],
  ['reviewer', 'Review the changes', [6]],
];
// The demo plan, minus deleted agents. A task that waited on a removed one waits on what that one waited on.
function demoPlan(ids: Set<string>): Task[] {
  const at: number[] = [], tasks: Task[] = [];
  const deps = (d: number): number[] => (ids.has(PLAN[d][0]) ? [at[d]] : PLAN[d][2].flatMap(deps));
  PLAN.forEach(([a, t, dep], i) => {
    if (!ids.has(a)) return;
    at[i] = tasks.length;
    tasks.push({ a, t, dep: [...new Set(dep.flatMap(deps))], s: 'todo', p: 0 });
  });
  return tasks;
}
const planeSvg = (c: string) => `<svg viewBox="0 0 40 30"><path d="M2 14 L38 2 L24 28 L18 18Z" fill="#fff" stroke="#1b1d3a" stroke-width="2" stroke-linejoin="round"/><path d="M18 18 L38 2" stroke="${c}" stroke-width="2"/></svg>`;

function Dot({ a }: { a?: TeamAgent }) {
  if (!a) return <span className="dot you">You</span>;
  return <span className="dot" style={vars({ '--c': a.c })} dangerouslySetInnerHTML={{ __html: chara(a) }} />;
}

// "resets in 2h 14m" within a day, otherwise "resets Thu 9:00".
function resetText(iso: string | null): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (isNaN(t)) return '';
  const ms = t - Date.now();
  if (ms <= 0) return 'resetting now';
  const min = Math.ceil(ms / 60000);
  if (min < 60) return `resets in ${min}m`;
  if (ms < 86400000) return `resets in ${Math.floor(min / 60)}h ${min % 60}m`;
  const d = new Date(t);
  return `resets ${d.toLocaleDateString(undefined, { weekday: 'short' })} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

function Meter({ label, w }: { label: string; w?: UsageWindow }) {
  const pct = w ? Math.round(w.pct) : 0, lvl = pct >= 90 ? ' hot' : pct >= 75 ? ' warn' : '';
  return (
    <div className={'meter' + lvl}>
      <span className="ml">{label}</span>
      <span className="bar"><i style={{ width: `${w ? Math.max(2, Math.min(100, w.pct)) : 0}%` }} /></span>
      <b>{w ? `${pct}%` : '–'}</b>
      <small>{w ? resetText(w.resetsAt) : ''}</small>
    </div>
  );
}

const fresh = (): Desk => ({ mode: '', bubble: 'Ready!', pop: 0, p: 0, task: null, until: 0 });
const QUIPS: Record<string, string> = { aiko: 'is delegating', finder: 'knows where everything is', researcher: 'has 40 docs tabs open', architect: 'is drawing one more box', designer: 'nudged a margin by 1px', database: 'added another index', coder: 'says it works on their machine', tester: 'found one more bug', reviewer: 'left a nit' };

// Put a roster (built-ins plus the user's edits and additions) on the studio floor.
function setTeam(e: Engine, list: TeamAgent[], removed?: TeamAgent[]) {
  e.team = list;
  e.ids = new Set(list.map((a) => a.id));
  if (removed) e.removed = removed;
  // Removed agents stay in `by` so old chat lines and tasks still show who did them.
  e.by = { ...e.by, ...Object.fromEntries(list.map((a) => [a.id, a])) };
  for (const a of list) e.ag[a.id] ??= fresh();
}

function initState(): Engine {
  const e: Engine = {
    missions: [], log: [], n: 0, beat: 0, seenLive: false,
    S: { m: 0, t: 0, k: 0 },
    ag: {}, team: [], ids: new Set(), by: {}, removed: [],
  };
  // Until /api/agents answers, show the built-in roster.
  setTeam(e, AGENTS.map((a) => ({ ...a, model: 'inherit', prompt: '', builtin: true })));
  return e;
}

export default function Agency() {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const E = useRef<Engine>(null as unknown as Engine);
  if (!E.current) E.current = initState();
  const studio = useRef<HTMLDivElement>(null), planes = useRef<HTMLDivElement>(null), logRef = useRef<HTMLDivElement>(null);
  const st = useRef<Record<string, HTMLDivElement | null>>({});
  const usageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [stamp, setStamp] = useState<{ k: number; text: string } | null>(null);
  const [text, setText] = useState('');
  const [folder, setFolder] = useState('');
  const [brief, setBrief] = useState<ProjectBrief>({}); // gists for the new project's docs
  const briefCount = BRIEF_DOCS.filter((d) => brief[d.key]?.trim()).length;
  const [fold, setFold] = useState<Fold>({ mission: false, tasks: false });
  const [editing, setEditing] = useState<string | null>(null); // agent id, NEW, or null
  const [asking, setAsking] = useState<{ id: string; questions: AskQuestion[] } | null>(null); // the orchestrator's open question
  const onTeam = (list: TeamAgent[], removed?: TeamAgent[]) => { const e = E.current; setTeam(e, list, removed); e.teamReady = true; force(); };
  const loadTeam = () => fetch('/api/agents').then((r) => r.json()).then((j: Partial<TeamResponse>) => {
    E.current.teamError = j.error;
    if (Array.isArray(j.agents)) onTeam(j.agents, j.removed);
  }).catch(() => {});
  // An event may name an agent this tab hasn't loaded yet.
  // One that was deleted is covered by the director.
  const known = (id?: string): string => {
    const e = E.current;
    if (!id || e.removed.some((a) => a.id === id)) return 'aiko';
    if (e.ids.has(id)) return id;
    loadTeam(); return 'aiko';
  };
  useEffect(() => { try { const f = JSON.parse(localStorage.getItem('agency-fold') || 'null'); if (f) setFold(f); } catch {} }, []);
  const toggleFold = (k: keyof Fold, isOpen: boolean) => setFold((f) => {
    if (f[k] === !isOpen) return f;
    const n = { ...f, [k]: !isOpen };
    try { localStorage.setItem('agency-fold', JSON.stringify(n)); } catch {}
    return n;
  });
  const [targets, setTargets] = useState<Target[]>([{ id: 'new', label: 'New project (new folder in Projects)', group: 'new' }]);
  const [target, setTargetState] = useState('new');
  const setTarget = (v: string) => { setTargetState(v); try { localStorage.setItem('agency-target', v); } catch {} };
  const loadTargets = () => fetch('/api/mission').then((r) => r.json()).then((j: MissionInfo) => {
    const list = j.targets;
    const e = E.current;
    e.budget = j.budget;
    e.running = j.running ? j.running.id : e.running;
    if (Array.isArray(j.asks)) { // an open question survives a reload or reconnect; one answered meanwhile goes away
      const open = j.asks;
      setAsking((cur) => (cur && open.some((a) => a.id === cur.id) ? cur : open[0] ?? null));
    }
    if (Array.isArray(list)) {
      setTargets(list);
      let saved: string | null = null;
      try { saved = localStorage.getItem('agency-target'); } catch {}
      setTargetState((cur) => (list.some((t) => t.id === cur) ? cur : saved && list.some((t) => t.id === saved) ? saved : 'new'));
    }
    force();
  }).catch(() => {});
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const loadUsage = (refresh = false) => fetch('/api/usage' + (refresh ? '?refresh=1' : '')).then((r) => (r.ok ? r.json() : Promise.reject(new Error('usage ' + r.status)))).then((j: UsageInfo) => setUsage(j)).catch(() => {});
  const [link, setLink] = useState<'connecting' | 'on' | 'off'>('connecting');
  const [deco, setDeco] = useState<Deco>({ petals: [], clouds: [] });

  // ---- engine helpers (operate on the mutable ref, then force a render) ----
  const say = (id: string, t: string) => { const g = E.current.ag[id]; g.bubble = t; g.pop++; };
  const mode = (id: string, m: Mode) => { E.current.ag[id].mode = m; };
  const flash = (id: string, m: Mode, ms: number) => { const g = E.current.ag[id]; g.mode = m; g.until = Date.now() + ms; };
  const post = (who: string | null, t: string) => {
    const e = E.current;
    e.log.push({ k: ++e.n, who, text: t });
    if (e.log.length > 60) e.log.shift();
  };
  const fly = (from: string, to: string, c: string, cb?: () => void) => {
    const box = studio.current, layer = planes.current;
    const a = st.current[from]?.querySelector('.chara'), b = st.current[to]?.querySelector('.chara');
    if (!box || !layer || !a || !b) return cb && cb();
    const r = box.getBoundingClientRect();
    const pos = (el: Element) => { const q = el.getBoundingClientRect(); return [q.left - r.left + q.width / 2 - 17, q.top - r.top + q.height / 3]; };
    const [x1, y1] = pos(a), [x2, y2] = pos(b);
    const el = document.createElement('div');
    el.className = 'plane'; el.innerHTML = planeSvg(c); layer.append(el);
    const ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    const an = el.animate([
      { transform: `translate(${x1}px,${y1}px) rotate(${ang}deg) scale(.6)` },
      { transform: `translate(${(x1 + x2) / 2}px,${Math.min(y1, y2) - 70}px) rotate(${ang}deg) scale(1.1)` },
      { transform: `translate(${x2}px,${y2}px) rotate(${ang}deg) scale(.6)` },
    ], { duration: 900, easing: 'ease-in-out' });
    an.onfinish = () => { el.remove(); cb && cb(); };
  };
  const finish = (m: MissionCard) => {
    const e = E.current;
    m.s = 'done'; e.S.m++;
    flash('aiko', 'done', 1500); say('aiko', 'Great work, team!');
    setTimeout(() => { post('aiko', `Mission complete: “${m.text}”. Everyone gets mochi!`); force(); }, 900);
    setStamp({ k: Date.now(), text: m.text.length > 34 ? m.text.slice(0, 32) + '…' : m.text });
  };

  // ---- demo missions (simulated) ----
  const launch = (t: string) => {
    const e = E.current;
    const m: MissionCard = { id: ++e.n, text: t, s: 'plan', tasks: [], demo: true };
    e.missions.push(m);
    post(null, t);
    mode('aiko', 'work'); say('aiko', 'Planning…');
    setTimeout(() => { post('aiko', pick(['Got it! Splitting this into tasks.', 'Ooh, good one. Assembling the team!', 'Leave it to us!'])); force(); }, 500);
    setTimeout(() => {
      m.tasks = demoPlan(e.ids);
      m.s = 'run';
      if (!m.tasks.length) {
        post('aiko', 'The demo needs at least one of the original teammates. Add one back with “+ Add agent”.');
        m.s = 'done'; m.failed = true; mode('aiko', ''); force(); return;
      }
      post('aiko', `Plan ready: ${m.tasks.length} ${m.tasks.length === 1 ? 'task' : 'tasks'}. ${e.by[m.tasks[0].a].name} goes first!`);
      if (!e.missions.some((x) => x.s === 'plan')) { mode('aiko', ''); say('aiko', 'Supervising'); }
      force();
    }, 1800);
    force();
  };

  // ---- real missions (Claude Agent SDK on the server) ----
  const startReal = async (t: string, where: string, name: string, docs: ProjectBrief | null) => {
    try {
      const r = await fetch('/api/mission', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t, target: where, name, brief: docs ?? undefined }) });
      const j = await r.json().catch(() => ({}));
      // A new project shows up in the list right away; select it so the next task continues there.
      if (r.ok && where === 'new' && j.folder) { setFolder(''); setBrief({}); setTarget(j.folder); loadTargets(); }
      if (!r.ok) { post('aiko', r.status === 409 ? "We're still on the current mission! Stop it first or wait." : `Couldn't start: ${j.error || r.status}`); force(); }
    } catch { post('aiko', "Couldn't reach the server."); force(); }
  };
  // Send the user's answer (or dismissal) to the orchestrator. Resolves true when the question is settled
  // (answered, or already gone: 404), false when it is still open (bad answer, network error): the modal stays.
  const reply = (body: { action: 'answer' | 'dismiss'; id: string; answers?: Record<string, string> }): Promise<boolean> =>
    fetch('/api/mission', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => {
        if (!r.ok && r.status !== 404) return false;
        setAsking((a) => (a?.id === body.id ? null : a));
        return true;
      }).catch(() => false);
  const stopReal = () => fetch('/api/mission', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop' }) }).catch(() => {});

  // ---- live events from /api/stream ----
  const liveMission = () => {
    const e = E.current;
    let m = [...e.missions].reverse().find((x) => x.live && x.s !== 'done');
    if (!m) { m = { id: ++e.n, text: 'Claude Code session', s: 'run', live: true, tasks: [] }; e.missions.push(m); }
    return m;
  };
  const apply = (ev: Stamped) => {
    const e = E.current;
    if (ev.type === 'team') return loadTeam();
    if (ev.type === 'usage') return setUsage(ev.usage);
    if (ev.type === 'ask') { post('aiko', 'I have a question for you.'); return setAsking({ id: ev.id, questions: ev.questions }); }
    if (ev.type === 'ask-done') return setAsking((a) => (a?.id === ev.id ? null : a));
    e.seenLive = true;
    if (ev.type === 'mission') {
      const real = ev.source === 'claude';
      e.missions.push({ id: ++e.n, text: ev.text || 'New request', where: ev.where, s: 'run', live: true, real, tasks: [] });
      if (real) e.running = ev.id;
      post(null, ev.text || 'New request');
      flash('aiko', 'work', real ? 600000 : 2500); say('aiko', real ? 'Planning the mission…' : 'New request!');
    } else if (ev.type === 'step') {
      const id = known(ev.agent), g = e.ag[id];
      if (!g) return;
      e.S.k++; say(id, ev.text || 'Working…'); post(id, ev.text || 'Working…');
      if (g.mode !== 'work') { g.p = 60; flash(id, 'work', 90000); } else g.until = Math.max(g.until, Date.now() + 90000);
    } else if (ev.type === 'say') {
      const id = known(ev.agent);
      say(id, ev.text || '…'); post(id, ev.text || '…');
    } else if (ev.type === 'done') {
      const m = [...e.missions].reverse().find((x) => x.live && x.s !== 'done');
      if (ev.dir) {
        e.running = null;
        for (const a of e.team) if (e.ag[a.id].mode === 'work') { e.ag[a.id].until = Date.now() + 800; }
        if (ev.text) post('aiko', ev.text);
        const cost = typeof ev.cost === 'number' ? ` · used ≈ $${ev.cost.toFixed(2)} of usage` : '';
        const files = ev.files ?? [], n = files.length, list = n ? `: ${files.slice(0, 8).join(', ')}${n > 8 ? '…' : ''}` : '';
        post('aiko', n ? `${ev.existing ? 'Changed' : 'Created'} ${n} ${n === 1 ? 'file' : 'files'} in ${ev.dir}${list}${cost}` : `No files were ${ev.existing ? 'changed' : 'saved'}${cost}.`);
        if (ev.reports) post('aiko', `Full reports from each agent: ${ev.reports}/`);
        setTimeout(loadTargets, 300);
        clearTimeout(usageTimer.current);
        usageTimer.current = setTimeout(() => loadUsage(true), 1500);
        if (m && !ev.ok) { m.s = 'done'; m.failed = true; flash('aiko', '', 1); say('aiko', 'Mission stopped'); return; }
      }
      if (m) finish(m);
    } else if (ev.type === 'activity') {
      const id = known(ev.agent), g = e.ag[id], m = liveMission();
      if (!g) return;
      if (ev.phase === 'end') {
        const t = [...m.tasks].reverse().find((x) => x.a === id && x.s === 'doing');
        if (t) { t.s = 'done'; t.p = 100; }
        e.S.t++; g.p = 100; flash(id, 'done', 1200);
        if (id !== 'aiko') fly(id, 'aiko', e.by[id].c);
      } else {
        e.S.k++; g.p = 60; flash(id, 'work', ev.long ? 600000 : 20000);
        say(id, ev.text || 'Working…'); post(id, ev.text || 'Working…');
        m.tasks.push({ a: id, t: ev.text || 'Working…', dep: [], s: 'doing', p: 60 });
        if (m.tasks.length > 8) m.tasks.shift();
        if (id !== 'aiko') fly('aiko', id, e.by[id].c);
      }
    }
  };

  // decorative petals/clouds: random, so generate after mount (avoids hydration mismatch)
  useEffect(() => {
    setDeco({
      petals: Array.from({ length: 16 }, () => ({ left: rnd(5, 105), dur: rnd(7, 13), delay: rnd(0, 12), op: rnd(0.5, 0.95) })),
      clouds: [[60, 140, 28], [260, 90, 40], [180, 60, 22]].map(([w, t, d], i) => ({ w: w + 60, top: t - 60, d, delay: i * 9 })),
    });
  }, []);

  // SSE connection
  useEffect(() => {
    const es = new EventSource('/api/stream');
    es.onopen = () => { setLink('on'); loadTargets(); }; // also restores a question that is still open
    es.onerror = () => setLink('off');
    es.onmessage = (msg) => {
      let ev; try { ev = JSON.parse(msg.data); } catch { return; }
      if (ev.type === 'hello') return setLink('on');
      apply(ev); force();
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // game loop: demo progress, live timeouts, idle chatter
  useEffect(() => {
    const e = E.current;
    if (!e.greeted) { e.greeted = true; post('aiko', 'Good morning, team! Give us a mission and we will get to work.'); }
    loadTargets();
    loadTeam();
    loadUsage();
    const poll = setInterval(() => loadUsage(), 120000);
    const iv = setInterval(() => {
      e.beat++;
      const now = Date.now();
      for (const m of e.missions) {
        if (m.s !== 'run' || !m.demo) continue;
        for (const t of m.tasks) {
          const g = e.ag[t.a], a = e.by[t.a];
          if (t.s === 'todo' && !g.task && t.dep.every((d) => m.tasks[d].s === 'done')) {
            t.s = 'fly'; g.task = t; g.until = 0;
            say('aiko', `${a.name}, you're up!`);
            fly('aiko', t.a, a.c, () => { t.s = 'doing'; mode(t.a, 'work'); say(t.a, pick(a.think)); post(t.a, pick(a.start)); });
          } else if (t.s === 'doing') {
            t.p = Math.min(100, t.p + rnd(1.2, 3.4)); g.p = t.p;
            if (e.beat % 12 === 0) say(t.a, pick(a.think));
            if (t.p >= 100) {
              t.s = 'done'; g.task = null; e.S.t++;
              flash(t.a, 'done', 1400); say(t.a, 'Done!'); post(t.a, pick(a.done));
              fly(t.a, 'aiko', a.c);
              if (m.tasks.every((x) => x.s === 'done')) finish(m);
            }
          }
        }
      }
      for (const a of e.team) {
        const g = e.ag[a.id];
        if (g.until && now > g.until && !g.task) { g.until = 0; g.mode = ''; g.p = 0; say(a.id, pick(IDLE)); }
      }
      if (e.beat % 30 === 0) {
        const free = e.team.filter((a) => !e.ag[a.id].task && !e.ag[a.id].mode);
        if (free.length) say(pick(free).id, pick(IDLE));
      }
      force();
    }, 200);
    return () => { clearInterval(iv); clearInterval(poll); clearTimeout(usageTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const e = E.current;
  useEffect(() => { const l = logRef.current; if (l) l.scrollTop = l.scrollHeight; }, [e.log.length && e.log[e.log.length - 1].k]);

  const shown = e.missions.slice(-4).reverse();
  const open = e.missions.reduce((s, m) => s + m.tasks.filter((t) => t.s !== 'done').length, 0);
  const busy = e.team.filter((a) => e.ag[a.id].mode === 'work').length;
  const status = (m: MissionCard): [string, string] => (m.s === 'plan' ? ['Planning', ''] : m.failed ? ['Stopped', ''] : m.s === 'done' ? ['Complete', 'ok'] : m.real ? ['Claude at work', 'lv'] : m.live ? ['Live', 'lv'] : ['Demo', '']);

  return (
    <>
      <header className="top"><div className="in">
        <div className="logo"><h1>AI Agency</h1><span className="jp">エージェント社</span></div>
        <span className={'live' + (link === 'on' ? ' on' : '')}><i />{link === 'on' ? 'Listening for Claude Code' : link === 'off' ? 'Stream offline' : 'Connecting…'}</span>
        <button type="button" className="add" onClick={() => setEditing(NEW)}>+ Add agent</button>
        {usage?.available ? (
          <div className="usage" title="Your Claude plan limits">
            <Meter label="Session" w={usage.fiveHour} />
            <Meter label="Week" w={usage.sevenDay} />
          </div>
        ) : (
          <div className="usage na" title={usage ? usage.error || 'Plan limits are only shown when signed in with a Claude subscription (not an API key).' : 'Reading your plan limits…'}>
            {usage ? 'Plan limits n/a' : 'Plan limits…'}
          </div>
        )}
        <div className="stats">
          <div className="stat"><b>{e.S.m}</b><span>Missions done</span></div>
          <div className="stat"><b>{e.S.t}</b><span>Tasks done</span></div>
          <div className="stat"><b>{e.S.k}</b><span>Live tool calls</span></div>
        </div>
      </div></header>

      <main>
        <aside className="side">
          <details className="panel fold" open={!fold.mission} onToggle={(ev) => toggleFold('mission', ev.currentTarget.open)}>
            <summary className="ph"><h2>New mission</h2>{e.running && <small>Team at work</small>}</summary>
            <form onSubmit={(ev) => { ev.preventDefault(); const v = text.trim(); if (v && !e.running) { startReal(v, target, folder.trim(), target === 'new' && briefCount ? brief : null); setText(''); } }}>
              <label className="where">
                <span>Work in</span>
                <select value={target} onChange={(ev) => setTarget(ev.target.value)} disabled={!!e.running}>
                  {[['new', null], ['projects', 'Edit an existing project'], ['missions', 'Continue a past mission']].map(([g, title]) => {
                    const opts = targets.filter((t) => t.group === g).map((t) => <option key={t.id} value={t.id}>{t.label}</option>);
                    return !opts.length ? null : title ? <optgroup key={g} label={title}>{opts}</optgroup> : opts;
                  })}
                </select>
              </label>
              {target === 'new' && (
                <label className="where">
                  <span>Folder</span>
                  <input value={folder} onChange={(ev) => setFolder(ev.target.value)} maxLength={50} placeholder="my-new-app (optional)" autoComplete="off" disabled={!!e.running} />
                </label>
              )}
              {target === 'new' && (
                <details className="brief">
                  <summary>Project docs <small>{briefCount ? `${briefCount} of ${BRIEF_DOCS.length} gists filled in` : 'optional'}</small></summary>
                  <p className="hint">Jot a rough gist for any of these and the team writes the full doc in docs/, then builds from them. Leave a box empty and they work it out from the mission.</p>
                  {BRIEF_DOCS.map((d) => (
                    <label key={d.key} className="fld">
                      <span>{d.label} <small>{d.file}</small></span>
                      <textarea rows={2} value={brief[d.key] ?? ''} onChange={(ev) => setBrief((b) => ({ ...b, [d.key]: ev.target.value }))} maxLength={BRIEF_MAX} placeholder={d.hint} disabled={!!e.running} />
                    </label>
                  ))}
                </details>
              )}
              <div className="row">
                <input value={text} onChange={(ev) => setText(ev.target.value)} maxLength={500} placeholder={target === 'new' ? 'What should the team make?' : 'What should the team change?'} autoComplete="off" aria-label="Mission" />
                {e.running
                  ? <button className="go stop" type="button" onClick={stopReal}>Stop</button>
                  : <button className="go" type="submit" disabled={!text.trim()}>Launch</button>}
              </div>
              <div className="chips">{PRESETS.map((p) => <button key={p} type="button" onClick={() => setText(p)}>{p}</button>)}</div>
              <p className="hint">{target === 'new' ? 'Creates a new folder next to your other projects (named from the mission if you leave Folder empty).' : 'Edits files in the folder you picked; your other projects stay read-only.'} Runs real Claude agents and uses your Claude plan's usage{e.budget ? `, capped at about $${e.budget} of usage a mission` : ''}. <button type="button" className="link" onClick={() => launch(text.trim() || PRESETS[0])}>Play a free demo instead</button></p>
            </form>
          </details>

          <details className="panel fold" open={!fold.tasks} onToggle={(ev) => toggleFold('tasks', ev.currentTarget.open)}>
            <summary className="ph"><h2>Task board</h2><small>{open} {open === 1 ? 'task' : 'tasks'} open</small></summary>
            <div className="board">
              {shown.length ? shown.map((m) => {
                const [label, cls] = status(m);
                return (
                  <div className="ms" key={m.id}>
                    <h3>{m.text} <em className={cls}>{label}</em></h3>
                    {m.where && <div className="in">in {m.where}</div>}
                    {m.tasks.map((t, i) => (
                      <div className="tk" key={i} style={vars({ '--c': e.by[t.a].c })}>
                        <Dot a={e.by[t.a]} />
                        <div>{t.t}<div className="bar"><i style={{ width: (t.p | 0) + '%' }} /></div></div>
                        <small>{t.s === 'todo' ? 'Waiting' : t.s === 'fly' ? 'Sent' : t.s === 'done' ? 'Done' : m.live ? 'Working' : (t.p | 0) + '%'}</small>
                      </div>
                    ))}
                  </div>
                );
              }) : <div className="empty">No missions yet. Launch one above, or work in Claude Code in this folder.</div>}
            </div>
          </details>

        </aside>

        <section className="panel stage">
          <div className="ph"><h2>The studio</h2><small>{busy} of {e.team.length} agents working · click one to edit</small></div>
          <div className="studio" ref={studio}>
            <div className="sun" />
            {deco.clouds.map((c, i) => <div key={i} className="cloud" style={{ width: c.w, top: c.top, animationDuration: c.d + 's', animationDelay: -c.delay + 's' }} />)}
            <div className="floor" />
            <div className="grid">
              {e.team.map((a) => {
                const g = e.ag[a.id];
                return (
                  <div key={a.id} ref={(el) => { st.current[a.id] = el; }} className={'st ' + g.mode} style={vars({ '--c': a.c })}
                    role="button" tabIndex={0} aria-label={`Edit ${a.name}, ${a.role}`} title={`Edit ${a.name}`}
                    onClick={() => setEditing(a.id)}
                    onKeyDown={(ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setEditing(a.id); } }}>
                    <div className="bubble" key={g.pop}>{g.bubble}</div>
                    <div className="aura" /><div className="spark">✦</div>
                    <div className="chara" dangerouslySetInnerHTML={{ __html: chara(a) }} />
                    <div className="desk"><div className="screen"><i /><i /><i /></div></div>
                    <div className="tag"><b>{a.name}</b><span>{a.role} · {a.jp}</span></div>
                    <div className="bar"><i style={{ width: g.p + '%' }} /></div>
                  </div>
                );
              })}
            </div>
            {deco.petals.map((p, i) => <span key={i} className="petal" style={{ left: p.left + '%', animationDuration: p.dur + 's', animationDelay: -p.delay + 's', opacity: p.op }} />)}
            <div className="planes" ref={planes} />
            {stamp && <div className="stamp" key={stamp.k}><div><b>完成!</b><span>{stamp.text}</span></div></div>}
            <div className="note">Missions run real Claude agents; the free demo is simulated. Claude Code activity in this folder shows up too.</div>
          </div>
        </section>

        <section className="panel chat">
          <div className="ph"><h2>Team chat</h2></div>
          <div className="log" ref={logRef} aria-live="polite">
            {e.log.map((l) => {
              const a = l.who ? e.by[l.who] : undefined;
              return (
                <div key={l.k} className={'msg' + (a ? '' : ' you')}>
                  <Dot a={a} />
                  <p><b style={a ? { color: a.c } : undefined}>{a ? a.name : 'You'}</b><span>{l.text}</span></p>
                </div>
              );
            })}
          </div>
        </section>
      </main>
      {asking && <QuestionModal key={asking.id} questions={asking.questions} onAnswer={(answers) => reply({ action: 'answer', id: asking.id, answers })} onDismiss={() => reply({ action: 'dismiss', id: asking.id })} />}
      {editing && <AgentModal key={editing} target={editing} team={e.team} removed={e.removed} ready={!!e.teamReady} error={e.teamError} onSaved={onTeam} onClose={() => setEditing(null)} />}
      <footer><div>{e.team.map((a) => `${a.name} ${QUIPS[a.id] || 'just joined the team'}`).join(' · ')}</div></footer>
    </>
  );
}
