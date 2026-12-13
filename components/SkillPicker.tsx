'use client';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { MAX_SKILLS } from '@/lib/agents';
import type { SkillDraft, SkillInfo, SkillsResponse } from '@/lib/types';

type Catalog = SkillsResponse['catalog'];
type Reply = { ok?: boolean; error?: string; exists?: boolean; foreign?: boolean; skill?: SkillInfo; skills?: SkillInfo[]; draft?: SkillDraft };
type Pending = { body: Record<string, unknown>; name: string; fromDraft: boolean };

// Enter inside a text input would submit the surrounding modal form.
const noEnter = (ev: KeyboardEvent) => { if (ev.key === 'Enter' && (ev.target as HTMLElement).tagName === 'INPUT') ev.preventDefault(); };

// Pick which installed skills an agent gets; install more from the catalog or generate one from a description.
export default function SkillPicker({ value, onChange }: { value: string[]; onChange: (names: string[]) => void }) {
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [catalog, setCatalog] = useState<Catalog>([]);
  const [dir, setDir] = useState('the skills folder');
  const [loaded, setLoaded] = useState(false);
  const [cat, setCat] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [working, setWorking] = useState<'' | 'install' | 'generate'>('');
  const [err, setErr] = useState('');
  const [replace, setReplace] = useState<Pending | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/skills').then((r) => r.json() as Promise<Partial<SkillsResponse>>).then((j) => {
      if (!live) return;
      setSkills(j.skills ?? []); setCatalog(j.catalog ?? []); if (j.dir) setDir(j.dir);
      if (j.error) setErr(j.error);
    }).catch(() => { if (live) setErr("Couldn't load skills."); }).finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  const installed = new Set(skills.map((s) => s.name));
  const missing = value.filter((n) => !installed.has(n));
  const full = value.length >= MAX_SKILLS;
  const toggle = (n: string) => onChange(value.includes(n) ? value.filter((x) => x !== n) : [...value, n]);

  const post = async (url: string, body: Record<string, unknown>): Promise<{ r: Response; j: Reply }> => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { r, j: await r.json().catch(() => ({})) as Reply };
  };

  const install = async (body: Record<string, unknown>, name: string, fromDraft = false) => {
    setWorking('install'); setErr(''); setReplace(null);
    try {
      const { r, j } = await post('/api/skills', body);
      if (j.foreign) setErr(j.error || `${name} is not a studio-installed skill; edit it by hand.`);
      else if (r.status === 409 || j.exists) setReplace({ body, name, fromDraft });
      else if (!r.ok || !j.ok) setErr(j.error || `Couldn't install (${r.status}).`);
      else {
        if (j.skills) setSkills(j.skills);
        const n = j.skill?.name ?? name;
        if (!value.includes(n) && value.length < MAX_SKILLS) onChange([...value, n]);
        if (fromDraft) { setDraft(null); setPrompt(''); } else setCat('');
      }
    } catch { setErr("Couldn't reach the server."); }
    setWorking('');
  };

  const generate = async () => {
    setWorking('generate'); setErr(''); setReplace(null);
    try {
      const { r, j } = await post('/api/skills/draft', { prompt: prompt.trim() });
      if (r.status === 429) setErr('The studio is busy generating. Try again in a moment.');
      else if (!r.ok || !j.ok || !j.draft) setErr(j.error || `Couldn't generate (${r.status}).`);
      else setDraft(j.draft);
    } catch { setErr("Couldn't reach the server."); }
    setWorking('');
  };

  const edit = (k: keyof SkillDraft, v: string) => setDraft((x) => (x ? { ...x, [k]: v } : x));
  const p = prompt.trim();

  return (
    <fieldset className="skills" onKeyDown={noEnter}>
      <legend>Skills</legend>
      <div className="skill-list">
        {!loaded ? <p className="hint">Loading skills…</p> : skills.length === 0 && missing.length === 0 && <p className="hint">No skills in {dir} yet.</p>}
        {skills.map((s) => (
          <label key={s.name} title={s.description}>
            <input type="checkbox" checked={value.includes(s.name)} disabled={!!working || (!value.includes(s.name) && full)} onChange={() => toggle(s.name)} />
            <span>{s.name}<small className="hint"> {s.description}</small></span>
          </label>
        ))}
        {missing.map((n) => (
          <label key={n} title="This skill is no longer installed">
            <input type="checkbox" checked onChange={() => toggle(n)} />
            <span>{n}<small className="hint"> (missing)</small></span>
          </label>
        ))}
      </div>
      {full && <p className="hint">At most {MAX_SKILLS} skills per agent.</p>}

      {catalog.length > 0 && (
        <div className="skill-row">
          <select value={cat} onChange={(ev) => setCat(ev.target.value)} aria-label="Add a skill from the catalog">
            <option value="">Add a skill…</option>
            {catalog.map((c) => <option key={c.name} value={c.name} disabled={installed.has(c.name)} title={c.description}>{c.name}{installed.has(c.name) ? ' (installed)' : ''}</option>)}
          </select>
          <button type="button" className="go ghost" disabled={!cat || !!working} onClick={() => install({ source: 'catalog', name: cat }, cat)}>
            {working === 'install' && !draft ? 'Installing…' : 'Install'}
          </button>
        </div>
      )}

      <div className="skill-gen">
        <textarea value={prompt} onChange={(ev) => setPrompt(ev.target.value)} rows={2} maxLength={1000} aria-label="Describe a skill"
          placeholder="Describe a skill and the studio will write it (10 to 1000 characters)" />
        <button type="button" className="go ghost" disabled={p.length < 10 || !!working} onClick={generate}>
          {working === 'generate' ? 'Writing… (up to 90s)' : 'Generate'}
        </button>
      </div>

      {draft && (
        <div className="skill-draft">
          <p className="hint">Draft. Review and edit it, then install.</p>
          <label className="fld"><span>Name</span><input value={draft.name} onChange={(ev) => edit('name', ev.target.value)} maxLength={64} autoComplete="off" /></label>
          <label className="fld"><span>Description</span><input value={draft.description} onChange={(ev) => edit('description', ev.target.value)} autoComplete="off" /></label>
          <label className="fld"><span>Instructions</span><textarea value={draft.body} onChange={(ev) => edit('body', ev.target.value)} rows={8} /></label>
          <div className="mf">
            <button type="button" className="go ghost" disabled={!!working} onClick={() => { setDraft(null); setReplace(null); }}>Discard</button>
            <button type="button" className="go" disabled={!!working || !draft.name.trim() || !draft.description.trim() || !draft.body.trim()}
              onClick={() => install({ source: 'custom', name: draft.name.trim(), description: draft.description.trim(), body: draft.body }, draft.name.trim(), true)}>
              {working === 'install' ? 'Installing…' : 'Install'}
            </button>
          </div>
        </div>
      )}

      {replace && (
        <div className="mf danger">
          <span>Replace the existing {replace.name}?</span>
          <button type="button" className="go stop" disabled={!!working} onClick={() => install({ ...replace.body, overwrite: true }, replace.name, replace.fromDraft)}>Replace</button>
          <button type="button" className="go ghost" onClick={() => setReplace(null)}>Cancel</button>
        </div>
      )}
      {err && <p className="hint" role="alert">{err}</p>}
    </fieldset>
  );
}
