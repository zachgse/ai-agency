// Claude plan limits (5-hour session + weekly window). Read through the SDK's usage
// control request on a short-lived streaming-input query: no prompt is ever sent, so no
// model turn runs and no tokens are spent. Credentials are never read here.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { publish } from './bus';
import type { UsageInfo, UsageWindow } from './types';

const TTL = 60_000;        // how long a result (including an error) is served from cache
const MIN_FORCE = 10_000;  // minimum gap between any two fetches, forced or not
const TIMEOUT = 15_000;

type State = { cache?: UsageInfo; pending?: Promise<UsageInfo>; lastFetch: number };
const g = globalThis as typeof globalThis & { __agencyUsage?: State };
const state = (g.__agencyUsage ??= { lastFetch: 0 });

function win(w: { utilization?: number | null; utilization_precise?: number | null; resets_at?: string | null } | null | undefined): UsageWindow | undefined {
  if (!w) return undefined;
  const pct = w.utilization_precise ?? w.utilization;
  if (typeof pct !== 'number') return undefined;
  return { pct: Math.max(0, Math.min(100, pct)), resetsAt: w.resets_at ?? null };
}

async function fetchUsage(): Promise<UsageInfo> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT);
  let q: ReturnType<typeof query> | undefined;
  try {
    // Streaming-input mode: an iterable that never yields, so the query just idles.
    const idle = (async function* (): AsyncGenerator<never> {
      await new Promise<void>((res) => ac.signal.addEventListener('abort', () => res(), { once: true }));
    })();
    q = query({ prompt: idle, options: { settingSources: [], persistSession: false, abortController: ac } });
    const r = await Promise.race([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      new Promise<never>((_, rej) => ac.signal.addEventListener('abort', () => rej(new Error('Timed out reading plan limits.')), { once: true })),
    ]);
    const fiveHour = win(r.rate_limits?.five_hour), sevenDay = win(r.rate_limits?.seven_day);
    const available = r.rate_limits_available && !!(fiveHour || sevenDay);
    return { available, fiveHour, sevenDay, fetchedAt: Date.now() };
  } finally {
    clearTimeout(timer);
    ac.abort();
    try { q?.close(); } catch { /* already closed */ }
  }
}

/** Plan limits, cached for a minute. Never throws. Every fetch (forced or after an error) is throttled. */
export async function getUsage(force = false): Promise<UsageInfo> {
  const now = Date.now();
  const c = state.cache;
  if (state.pending) return state.pending;
  if (c && now - state.lastFetch < MIN_FORCE) return c;
  if (c && !force && now - c.fetchedAt < TTL) return c;
  state.lastFetch = now;
  const p = fetchUsage()
    .catch((e): UsageInfo => {
      console.error('[usage] fetch failed:', e);
      return { available: false, fetchedAt: Date.now(), error: 'Usage unavailable' };
    })
    .then((u) => {
      // Keep the last good numbers if a refresh fails.
      state.cache = u.error && c && !c.error ? c : u;
      publish({ type: 'usage', usage: state.cache });
      return state.cache;
    })
    .finally(() => { state.pending = undefined; });
  state.pending = p;
  return p;
}

/** Merge a rate_limit_event from a running mission into the cache. */
export function noteRateLimit(info: { resetsAt?: number; rateLimitType?: string; utilization?: number }) {
  const key = info.rateLimitType === 'five_hour' ? 'fiveHour' : info.rateLimitType === 'seven_day' ? 'sevenDay' : null;
  if (!key) return;
  const c = state.cache;
  const cur = c?.[key];
  if (c?.available && cur && typeof info.resetsAt === 'number' && info.resetsAt > 0) {
    // The event's unit is unspecified: treat values below 1e12 as seconds, otherwise milliseconds.
    const resetsAt = new Date(info.resetsAt < 1e12 ? info.resetsAt * 1000 : info.resetsAt).toISOString();
    if (resetsAt !== cur.resetsAt) {
      state.cache = { ...c, [key]: { ...cur, resetsAt } };
      publish({ type: 'usage', usage: state.cache });
    }
  }
  // Event utilization is not used (scale unclear); refresh authoritative percentages instead (throttled, never throws).
  void getUsage(true);
}
