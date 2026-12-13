'use client';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type InputHTMLAttributes } from 'react';
import { ACCS, MODELS, ROLE_TEMPLATES, STYLES, TEAM_TOOLS, chara } from '@/lib/agents';
import SkillPicker from './SkillPicker';
import type { AgentFields, TeamAgent, TeamResponse, TeamTool } from '@/lib/types';

export const NEW = '+new';
const BLANK: AgentFields = { name: '', role: '', jp: '', description: '', prompt: '', tools: ['Read', 'Glob', 'Grep'], c: '#a56bff', hair: '#5a3f8f', eye: '#a56bff', out: '#e8f0ff', style: 'bob', acc: 'star', model: 'inherit', skills: [] };
type ColorKey = 'c' | 'hair' | 'eye' | 'out';
type TextKey = 'name' | 'role' | 'jp' | 'description';
const COLORS: [ColorKey, string][] = [['c', 'Theme'], ['hair', 'Hair'], ['eye', 'Eyes'], ['out', 'Outfit']];
const pickFields = (a: Partial<AgentFields>): AgentFields => {
  const out = { ...BLANK };
  for (const k of Object.keys(BLANK) as (keyof AgentFields)[]) if (a[k] !== undefined) (out as Record<string, unknown>)[k] = a[k];
  return out;
};

type Props = {
  /** An agent id, or NEW to add one. */
  target: string;
  team: TeamAgent[];
  /** Deleted built-ins, which can be brought back. */
  removed?: TeamAgent[];
  ready: boolean;
  error?: string;
  onSaved: (agents: TeamAgent[], removed: TeamAgent[]) => void;
  onClose: () => void;
};
type Body = { action: 'create' | 'update' | 'delete' | 'reset'; id: string; template?: string; agent?: AgentFields };

// Modal to add an agent (target = NEW) or edit / delete one (target = its id).
export default function AgentModal({ target, team, removed = [], ready, error, onSaved, onClose }: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const agent = team.find((x) => x.id === target);
  const create = target === NEW;
  const director = target === 'aiko';
  const [d, setD] = useState<AgentFields>(() => (agent ? pickFields(agent) : BLANK));
  const [id, setId] = useState('');
  const [tpl, setTpl] = useState('');  // a role template key, or "back:<id>" to bring back a deleted built-in
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'reset' | null>(null);
  const back = tpl.startsWith('back:') ? tpl.slice(5) : '';

  useEffect(() => { const el = dlg.current; if (el && !el.open) el.showModal(); }, []);
  // The team may finish loading after the modal opens.
  const loaded = useRef(!!agent);
  useEffect(() => { if (agent && !loaded.current) { loaded.current = true; setD(pickFields(agent)); } }, [agent]);

  const set = (k: keyof AgentFields) => (ev: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => { const v = ev.target.value; setD((x) => ({ ...x, [k]: v })); setNote(''); };
  const toggle = (t: TeamTool) => { setD((x) => ({ ...x, tools: x.tools.includes(t) ? x.tools.filter((y) => y !== t) : [...x.tools, t] })); setNote(''); };
  // Creating from a role fills in everything but the name; it can all be changed before saving.
  const applyTemplate = (k: string) => {
    setTpl(k); setNote('');
    const returning = k.startsWith('back:') && removed.find((a) => a.id === k.slice(5));
    if (returning) { setD(pickFields(returning)); setId(''); }
    else setD((x) => ({ ...BLANK, ...(ROLE_TEMPLATES[k] || {}), name: x.name }));
  };

  const send = async (body: Body, done: (j: TeamResponse) => void) => {
    setBusy(true); setNote('');
    try {
      const r = await fetch('/api/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j: Partial<TeamResponse> = await r.json().catch(() => ({}));
      if (!r.ok || !j.agents) setNote(j.error || `Couldn't save (${r.status}).`);
      else { const ok = { ...j, agents: j.agents, removed: j.removed ?? [] }; onSaved(ok.agents, ok.removed); done(ok); }
    } catch { setNote("Couldn't reach the server."); }
    setBusy(false);
  };

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const body: Body = !create ? { action: 'update', id: target, agent: d }
      : back ? { action: 'create', id: back, agent: d }
      : { action: 'create', id, template: tpl || undefined, agent: d };
    send(body, () => onClose());
  };
  const remove = () => confirm && send({ action: confirm, id: target }, (j) => {
    if (confirm === 'delete') return onClose();
    setD(pickFields(j.agents.find((x) => x.id === target) ?? {})); setConfirm(null); setNote('Back to the defaults.');
  });

  const field = (label: string, k: TextKey, props: InputHTMLAttributes<HTMLInputElement>) => (
    <label className="fld"><span>{label}</span><input value={d[k]} onChange={set(k)} autoComplete="off" {...props} /></label>
  );

  return (
    <dialog ref={dlg} className="modal" aria-labelledby="agent-title" onClose={onClose}
      onClick={(ev) => { if (ev.target === ev.currentTarget) ev.currentTarget.close(); }}>
      <form className="team" onSubmit={submit}>
        <div className="mh">
          <h2 id="agent-title">{create ? 'Add an agent' : `Edit ${agent?.name ?? 'agent'}`}</h2>
          <button type="button" className="x" aria-label="Close" onClick={() => dlg.current?.close()}>×</button>
        </div>
        {error && <p className="hint" role="alert">{error}</p>}
        {!ready ? <p className="hint">Loading the team…</p> : !create && !agent ? <p className="hint">This agent is no longer on the team.</p> : (
          <>
            {create && (
              <label className="fld">
                <span>Start from a role</span>
                <select value={tpl} onChange={(ev) => applyTemplate(ev.target.value)}>
                  <option value="">Blank (write everything yourself)</option>
                  <optgroup label="New agent from a role">
                    {Object.entries(ROLE_TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.role}</option>)}
                  </optgroup>
                  {removed.length > 0 && (
                    <optgroup label="Bring back a deleted agent">
                      {removed.map((a) => <option key={a.id} value={`back:${a.id}`}>{a.name} ({a.role})</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
            )}
            <div className="preview" dangerouslySetInnerHTML={{ __html: chara({ ...d, id: 'preview' }) }} />
            {field('Name', 'name', { required: true, maxLength: 24 })}
            {create && !back && (
              <label className="fld"><span>Id (optional, made from the name; can't be changed later)</span><input value={id} onChange={(ev) => setId(ev.target.value)} maxLength={24} autoComplete="off" /></label>
            )}
            {field('Role title', 'role', { required: true, maxLength: 30 })}
            {field('Japanese tag (optional)', 'jp', { maxLength: 8 })}
            <label className="fld">
              <span>Model</span>
              <select value={d.model} onChange={set('model')}>
                {MODELS.map((m) => <option key={m.id} value={m.id}>{m.id === 'inherit' ? (director ? 'Team default (AGENCY_MODEL, Opus 5.5)' : "Team default (the orchestrator's model)") : m.label}</option>)}
              </select>
            </label>
            {!director && field('When should the orchestrator use them?', 'description', { required: true, maxLength: 300 })}
            <label className="fld">
              <span>{director ? 'Extra instructions for the orchestrator (optional)' : 'Instructions (their prompt)'}</span>
              <textarea value={d.prompt} onChange={set('prompt')} required={!director} maxLength={4000} rows={5} />
            </label>
            {!director && (
              <fieldset>
                <legend>Tools</legend>
                {TEAM_TOOLS.map((t) => <label key={t}><input type="checkbox" checked={d.tools.includes(t)} onChange={() => toggle(t)} />{t}</label>)}
              </fieldset>
            )}
            {!director && <SkillPicker value={d.skills ?? []} onChange={(skills) => { setD((x) => ({ ...x, skills })); setNote(''); }} />}
            <fieldset>
              <legend>Look</legend>
              {COLORS.map(([k, label]) => <label key={k}><input type="color" value={d[k]} onChange={set(k)} />{label}</label>)}
              <label>Hair style<select value={d.style} onChange={set('style')}>{STYLES.map((s) => <option key={s}>{s}</option>)}</select></label>
              <label>Accessory<select value={d.acc} onChange={set('acc')}>{ACCS.map((s) => <option key={s}>{s}</option>)}</select></label>
            </fieldset>
            <p className="hint" role="status">{note || 'Changes apply from the next mission.'}</p>
            {confirm ? (
              <div className="mf danger">
                <span>{confirm === 'reset' ? `Undo all your changes to ${agent?.name}?`
                  : agent?.builtin ? `Delete ${agent?.name}? You can bring them back later from “+ Add agent”.`
                  : `Delete ${agent?.name}? This can't be undone.`}</span>
                <button type="button" className="go stop" onClick={remove} disabled={busy}>{confirm === 'reset' ? 'Yes, reset' : 'Yes, delete'}</button>
                <button type="button" className="go ghost" onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            ) : (
              <div className="mf">
                {!create && agent?.builtin && (
                  <button type="button" className="go ghost" onClick={() => setConfirm('reset')} disabled={busy}>Reset to defaults</button>
                )}
                {!create && !director && (
                  <button type="button" className="go ghost" onClick={() => setConfirm('delete')} disabled={busy}>Delete</button>
                )}
                <button className="go" type="submit" disabled={busy}>{busy ? 'Saving…' : back ? 'Bring back' : create ? 'Add agent' : 'Save changes'}</button>
              </div>
            )}
          </>
        )}
      </form>
    </dialog>
  );
}
