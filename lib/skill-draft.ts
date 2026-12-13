// Server only: asks Claude to draft a SKILL.md from a short description. One model turn, no tools.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { SKILL_NAME } from './agents';
import { cleanDraft } from './skills';
import type { SkillDraft } from './types';

const TIMEOUT = 90_000;
const SYSTEM = `You write Claude Code skills (SKILL.md files). Reply with ONLY a JSON object, no markdown fences and no other text, with exactly these keys:
{"name": "...", "description": "...", "body": "..."}
- name: short, lowercase, letters, digits and hyphens (for example "release-notes").
- description: one or two sentences saying what the skill does and when Claude should use it (under 600 characters).
- body: the skill's instructions as markdown: a title, then clear steps or rules and a short checklist. Be specific and concise. Do not use shell-injection syntax (an exclamation mark followed by a backtick).`;

const g = globalThis as typeof globalThis & { __agencySkillDraft?: { pending: boolean } };
const state = (g.__agencySkillDraft ??= { pending: false });

export const draftBusy = () => state.pending;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '');

/** Draft a skill from the user's description. Throws an Error with a readable message on failure. */
export async function draftSkill(prompt: string): Promise<SkillDraft> {
  if (state.pending) throw new Error('A skill draft is already running.');
  state.pending = true;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT);
  try {
    let text = '';
    for await (const msg of query({
      prompt: `Write a skill for this request:\n\n${prompt}`,
      options: { settingSources: [], tools: [], maxTurns: 1, persistSession: false, maxBudgetUsd: 0.25, model: 'sonnet', systemPrompt: SYSTEM, abortController: ac },
    })) {
      if (msg.type === 'result') {
        if (msg.subtype !== 'success') throw new Error('Claude could not draft the skill.');
        text = msg.result;
      }
    }
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    if (!json) throw new Error('Claude did not return a skill. Try again.');
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(json); } catch { throw new Error('Claude returned a skill that could not be read. Try again.'); }
    const d = cleanDraft({ name: slug(String(raw.name ?? '')), description: String(raw.description ?? ''), body: String(raw.body ?? '') });
    if (!SKILL_NAME.test(d.name) || !d.description || !d.body) throw new Error('The draft was incomplete. Try again with more detail.');
    return d;
  } catch (e) {
    if (ac.signal.aborted) throw new Error('Drafting took too long. Try again.');
    throw e;
  } finally {
    clearTimeout(timer);
    state.pending = false;
  }
}
