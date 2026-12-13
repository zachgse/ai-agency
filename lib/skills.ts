// Server only: Claude Code skills in ~/.claude/skills (one folder per skill, with a SKILL.md).
// Skills installed by the studio carry MARK, so they can be told apart from your own.
import fs, { type FileHandle } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SKILL_NAME, SKILL_PLUGIN } from './agents';
import type { SkillDraft, SkillInfo } from './types';

export const SKILLS_DIR = process.env.AGENCY_SKILLS_DIR || path.join(os.homedir(), '.claude', 'skills');
const MARK = '# Installed by the ai-agency studio.';
const PLUGIN_DIR = path.join(process.cwd(), 'data', 'skill-plugin');
const MAX_READ = 64 * 1024;
const MAX_BODY = 20000;
const MAX_DESC = 1024;

type Fail = { error: string; status: number; exists?: boolean; foreign?: boolean };

// ---------- SKILL.md text ----------

/** Pull name, description and body out of a SKILL.md. Handles plain, quoted, > and | descriptions. */
export function parseSkill(text: string): { name?: string; description: string; body: string } {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(src);
  if (!m) return { description: '', body: src.trim() };
  const lines = m[1].split('\n');
  const get = (key: string): string | undefined => {
    const i = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
    if (i < 0) return undefined;
    let v = lines[i].replace(new RegExp(`^${key}\\s*:\\s*`), '').trim();
    if (/^[>|][+-]?$/.test(v)) {
      const parts: string[] = [];
      for (let j = i + 1; j < lines.length && (/^\s/.test(lines[j]) || lines[j] === ''); j++) parts.push(lines[j].trim());
      return parts.join(v.startsWith('|') ? '\n' : ' ').replace(/\s+/g, ' ').trim();
    }
    if (v.startsWith('"')) { try { return String(JSON.parse(v)); } catch { /* fall through */ } }
    if (v.length > 1 && /^(['"]).*\1$/.test(v)) v = v.slice(1, -1).replace(/''/g, "'");
    return v;
  };
  return { name: get('name'), description: get('description') ?? '', body: m[2].trim() };
}

const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
// Lines like !`cmd` and fenced blocks opened with ```! (or ~~~!) run shell commands when a skill loads: never write them.
function cleanBody(s: string): string {
  const out: string[] = [];
  let fence: RegExp | null = null; // closing fence of the block being dropped
  for (const l of s.replace(/\r\n?/g, '\n').split('\n')) {
    if (fence) {
      if (fence.test(l)) fence = null;
      continue;
    }
    const open = /^\s*(`{3,}|~{3,})\s*!/.exec(l);
    if (open) { fence = new RegExp(`^\\s*${open[1][0] === '`' ? '`' : '~'}{${open[1].length},}\\s*$`); continue; }
    if (!/!`/.test(l)) out.push(l);
  }
  return out.join('\n').trim().slice(0, MAX_BODY);
}

/** The SKILL.md text for a draft. Only name and description go in the frontmatter. */
export function renderSkill(d: SkillDraft): string {
  return `---\nname: ${d.name}\ndescription: ${JSON.stringify(oneLine(d.description, MAX_DESC))}\n${MARK}\n---\n\n${cleanBody(d.body)}\n`;
}

/** A draft with its fields cleaned the way renderSkill writes them. */
export const cleanDraft = (d: SkillDraft): SkillDraft => ({ name: d.name, description: oneLine(d.description, MAX_DESC), body: cleanBody(d.body) });

// ---------- listing ----------

async function readHead(file: string): Promise<string | null> {
  let fh: FileHandle | undefined;
  try {
    fh = await fs.open(file, 'r');
    const buf = Buffer.alloc(MAX_READ);
    const { bytesRead } = await fh.read(buf, 0, MAX_READ, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch { return null; }
  finally { await fh?.close(); }
}

export async function listSkills(): Promise<SkillInfo[]> {
  let entries;
  try { entries = await fs.readdir(SKILLS_DIR, { withFileTypes: true }); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
  const out: SkillInfo[] = [];
  for (const e of entries) {
    if (!SKILL_NAME.test(e.name)) continue;
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    const text = await readHead(path.join(SKILLS_DIR, e.name, 'SKILL.md'));
    if (text === null) continue;
    out.push({ name: e.name, description: oneLine(parseSkill(text).description, MAX_DESC), studio: text.includes(MARK) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- installing ----------

let queue: Promise<unknown> = Promise.resolve();
/** Installs run one at a time so two requests can't collide. */
export function installSkill(d: SkillDraft, overwrite = false): Promise<{ skill: SkillInfo } | Fail> {
  const next = queue.then(() => install(d, overwrite));
  queue = next.catch(() => {});
  return next;
}

async function install(d: SkillDraft, overwrite: boolean): Promise<{ skill: SkillInfo } | Fail> {
  const bad = (error: string, status = 400): Fail => ({ error, status });
  if (typeof d?.name !== 'string' || !SKILL_NAME.test(d.name)) return bad('Skill names use a-z, 0-9 and "-", up to 64 characters, starting with a letter or digit.');
  const description = oneLine(String(d.description ?? ''), MAX_DESC + 1);
  if (!description || description.length > MAX_DESC) return bad(`The description is required (up to ${MAX_DESC} characters).`);
  const body = cleanBody(String(d.body ?? ''));
  if (!body) return bad('The skill needs instructions.');
  const dir = path.join(SKILLS_DIR, d.name);
  if (path.relative(SKILLS_DIR, dir) !== d.name) return bad('Invalid skill name.');
  const text = renderSkill({ name: d.name, description, body });
  try {
    await fs.mkdir(SKILLS_DIR, { recursive: true });
    const file = path.join(dir, 'SKILL.md');
    if (!overwrite) {
      try { await fs.mkdir(dir); }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return { error: `A skill named "${d.name}" is already installed.`, status: 409, exists: true };
        throw err;
      }
      await fs.writeFile(file, text, { encoding: 'utf8', flag: 'wx' });
    } else {
      const old = await readHead(file);
      if (old !== null && !old.includes(MARK)) return { error: `${d.name} is not a studio-installed skill; edit it by hand`, status: 409, exists: true, foreign: true };
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, text, 'utf8');
      await fs.rename(tmp, file);
    }
  } catch (err) {
    return bad(`Could not install the skill: ${(err as Error).message}`, 500);
  }
  return { skill: { name: d.name, description, studio: true } };
}

// ---------- missions ----------

/** Copies the assigned skills into a local plugin folder for the SDK's `plugins` option. */
export async function prepareSkillPlugin(names: string[]): Promise<{ path: string; skills: string[]; missing: string[] }> {
  await fs.rm(PLUGIN_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(PLUGIN_DIR, '.claude-plugin'), { recursive: true });
  await fs.writeFile(path.join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'),
    JSON.stringify({ name: SKILL_PLUGIN, version: '1.0.0', description: 'Skills assigned in the ai-agency studio' }, null, 2), 'utf8');
  const skills: string[] = [], missing: string[] = [];
  for (const name of new Set(names)) {
    const src = path.join(SKILLS_DIR, name);
    if (!SKILL_NAME.test(name) || path.relative(SKILLS_DIR, src) !== name) { missing.push(name); continue; }
    try {
      await fs.access(path.join(src, 'SKILL.md'));
      await fs.cp(src, path.join(PLUGIN_DIR, 'skills', name), { recursive: true, dereference: true });
      skills.push(name);
    } catch { missing.push(name); }
  }
  return { path: PLUGIN_DIR, skills, missing };
}
