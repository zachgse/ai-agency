'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AskQuestion } from '@/lib/types';

type Props = {
  questions: AskQuestion[];
  /** Resolve true once the server took the answer; false keeps the dialog open. */
  onAnswer: (answers: Record<string, string>) => Promise<boolean>;
  onDismiss: () => Promise<boolean>;
};
type Pick = { opts: number[]; other: string }; // opts: indexes of the chosen options

// Modal for the orchestrator's follow-up questions: options (one, or several) plus an "Other" answer.
export default function QuestionModal({ questions, onAnswer, onDismiss }: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [failed, setFailed] = useState(false);
  const [picks, setPicks] = useState<Pick[]>(() => questions.map(() => ({ opts: [], other: '' })));

  useEffect(() => { const el = dlg.current; if (el && !el.open) el.showModal(); }, []);

  const set = (i: number, f: (p: Pick) => Pick) => setPicks((all) => all.map((p, j) => (j === i ? f(p) : p)));
  const choose = (i: number, k: number, multi: boolean) => set(i, (p) => multi
    ? { ...p, opts: p.opts.includes(k) ? p.opts.filter((x) => x !== k) : [...p.opts, k] }
    : { opts: [k], other: '' });
  const typeOther = (i: number, other: string, multi: boolean) => set(i, (p) => ({ opts: multi ? p.opts : [], other }));

  const answer = (i: number) => [...picks[i].opts.map((k) => questions[i].options[k]?.label), picks[i].other.trim()].filter(Boolean).join(', ');
  const ready = questions.every((_, i) => answer(i));

  // Send, then close only if the server took it; otherwise stay open with an error.
  const send = async (go: () => Promise<boolean>) => {
    if (busy.current) return;
    busy.current = true;
    setFailed(false);
    const ok = await go();
    busy.current = false;
    if (ok) dlg.current?.close();
    else setFailed(true);
  };
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (ready) send(() => onAnswer(Object.fromEntries(questions.map((q, i) => [q.question, answer(i)]))));
  };
  const skip = () => send(onDismiss);

  return (
    <dialog ref={dlg} className="modal" aria-labelledby="ask-title" onCancel={(ev) => { ev.preventDefault(); skip(); }}>
      <form className="team ask" onSubmit={submit}>
        <div className="mh">
          <h2 id="ask-title">Aiko has {questions.length === 1 ? 'a question' : 'some questions'}</h2>
          <button type="button" className="x" aria-label="Skip the questions" onClick={skip}>×</button>
        </div>
        {questions.map((q, i) => (
          <fieldset key={i} className="ask-q">
            <legend>{q.header && <span className="ask-chip">{q.header}</span>}{q.question}</legend>
            {q.options.map((o, k) => (
              <label key={k}>
                <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`q${i}`} checked={picks[i].opts.includes(k)} onChange={() => choose(i, k, q.multiSelect)} />
                <span>{o.label}{o.description && <small>{o.description}</small>}</span>
              </label>
            ))}
            <label className="fld">
              <span>Other</span>
              <input value={picks[i].other} onChange={(ev) => typeOther(i, ev.target.value, q.multiSelect)} maxLength={500} autoComplete="off" placeholder="Type your own answer" />
            </label>
          </fieldset>
        ))}
        {failed && <p className="hint" role="alert">Couldn&apos;t reach the team. Try again.</p>}
        <p className="hint">Esc skips the questions; the team goes on with its best judgment.</p>
        <div className="mf">
          <button type="button" className="go ghost" onClick={skip}>Skip</button>
          <button type="submit" className="go" disabled={!ready}>Send answers</button>
        </div>
      </form>
    </dialog>
  );
}
