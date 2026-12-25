/**
 * Shared helper of the timed hook checks (hook-time R-15): the kill time, the environment that loads the clock preload,
 * and `judgeClock`, which turns a run into one failure line (or null). No timed check waits forever: it kills the hook at
 * HOOK_KILL_MS and then fails with the line below.
 */
import { existsSync, readFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

export const HOOK_KILL_MS = 20_000;
const PRELOAD = resolve(dirname(fileURLToPath(import.meta.url)), 'hook-clock.cjs');

/** `base` plus the variables that make a Node child load the preload, write its clock to `clockFile` and wait `delayMs` first. */
export function preloadEnv(clockFile: string, delayMs: number, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const opts = [base.NODE_OPTIONS, `--require "${PRELOAD}"`].filter(Boolean).join(' ');
  return { ...base, NODE_OPTIONS: opts, KG_TEST_HOOK_CLOCK: clockFile, KG_TEST_HOOK_DELAY_MS: String(delayMs) };
}

/** The one-hour budget of a run on the stand-in clock: real time never uses it up, only the stand-in moves do. */
export const STANDIN_BUDGET_MS = 3_600_000;

/**
 * `base` plus the variables of the stand-in clock mode (hook-clock.cjs): the hook's Date.now and performance.now read a stand-in that
 * starts `spentMs` ahead (the time spent before the lookup), the budget is one hour, and a stand-in git changes the clock by appending
 * `move <ms>` (the clock goes forward) or `freeze <ms>` (frozen that many ms before the deadline, until the hook starts its next
 * child process) to `clockFile`.
 */
export function standInEnv(clockFile: string, spentMs: number, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const opts = [base.NODE_OPTIONS, `--require "${PRELOAD}"`].filter(Boolean).join(' ');
  return { ...base, NODE_OPTIONS: opts, KG_TEST_STANDIN_CLOCK: clockFile, KG_TEST_STANDIN_SPENT_MS: String(spentMs), KG_PUSH_BUDGET_MS: String(STANDIN_BUDGET_MS), KG_PUSH_NO_DEADLINE: '' };
}

/** `base` plus the variables that make a Node child load the preload and append its timeline (spawns, fetches, long timers, loop stalls) to `timelineFile`. */
export function timelineEnv(timelineFile: string, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const opts = [base.NODE_OPTIONS, `--require "${PRELOAD}"`].filter(Boolean).join(' ');
  return { ...base, NODE_OPTIONS: opts, KG_TEST_HOOK_TIMELINE: timelineFile };
}

export interface TimelineEvent { at: number; kind: string; rest: string }

/** The timeline file as events: each line is `<wall clock ms> <kind> <rest>`; a missing file is an empty timeline. */
export function readTimeline(file: string): TimelineEvent[] {
  let text = '';
  try { text = readFileSync(file, 'utf-8'); } catch { return []; }
  const out: TimelineEvent[] = [];
  for (const line of text.split('\n')) {
    const m = /^(\d+(?:\.\d+)?) (\S+) ?(.*)$/.exec(line);
    if (m) out.push({ at: Number(m[1]), kind: m[2], rest: m[3] });
  }
  return out;
}

/**
 * Null when every git call and fetch of a stand-in clock run got the time that was left, else one failure line. Before the `freeze`
 * event a call needs a limit of its own, up to the one-hour budget; after it the limit must be `n` or `n - 1` (1 ms for the rounding up
 * of the time already spent). The first git call after the freeze, or the first fetch that ends by its limit, is the cut one: no git
 * call or fetch may start after it.
 */
export function judgeLimits(timeline: TimelineEvent[], n: number): string | null {
  if (!timeline.some(e => e.kind === 'freeze')) return 'no freeze event: the stand-in clock never stopped';
  let frozen = false;
  let cut = false;
  let fetchLimit: number | undefined;
  for (let i = 0; i < timeline.length; i++) {
    const { kind, rest } = timeline[i];
    if (kind === 'freeze') { frozen = true; continue; }
    if (kind === 'limit' && rest.endsWith(' fetch')) { fetchLimit = Number(rest.split(' ')[0]); continue; }
    if (frozen && kind === 'fetch' && /^error \S+ (TimeoutError|AbortError)$/.test(rest)) { cut = true; continue; }
    const git = kind === 'spawn' && /^start git( |$)/.test(rest);
    if (!git && !(kind === 'fetch' && rest.startsWith('start '))) continue;
    const next = timeline[i + 1];
    const limit = git ? (next?.kind === 'limit' && next.rest.endsWith(' spawn') ? Number(next.rest.split(' ')[0]) : undefined) : fetchLimit;
    if (!git) fetchLimit = undefined;
    const call = `${git ? 'git call' : 'fetch'} \`${rest.slice('start '.length)}\``;
    if (cut) return `${call} starts after the cut one`;
    if (limit === undefined) return `${call} has no limit of its own`;
    const [min, max] = frozen ? [n - 1, n] : [1, STANDIN_BUDGET_MS];
    if (!(limit >= min && limit <= max)) return `${call} has a limit of ${limit} ms, not ${min} to ${max}`;
    if (frozen && git) cut = true;
  }
  return null;
}

export interface HookClock { pid: number; clockMs: number; exitAt: number }

export function readClock(clockFile: string): HookClock | null {
  try {
    const c = JSON.parse(readFileSync(clockFile, 'utf-8')) as Partial<HookClock>;
    return typeof c.clockMs === 'number' && typeof c.exitAt === 'number' && typeof c.pid === 'number' ? c as HookClock : null;
  } catch { return null; }
}

/**
 * A failure line for a bad run, null for a good one. `killed`: the kill timer fired. `receivedAt` is passed (as a key) by
 * the U5c check only: undefined there means the stub daemon never got the call.
 */
export function judgeClock(o: { killed: boolean; clockFile: string; pid: number; receivedAt?: number; killMs?: number }): string | null {
  if (o.killed) return `killed after ${o.killMs ?? HOOK_KILL_MS} ms`;
  if (!existsSync(o.clockFile)) return 'no clock file';
  let c: Partial<HookClock> = {};
  try { c = JSON.parse(readFileSync(o.clockFile, 'utf-8')); } catch { /* handled below */ }
  if (typeof c.clockMs !== 'number' || typeof c.exitAt !== 'number') return 'clock file without a numeric clockMs or exitAt';
  if (c.pid !== o.pid) return `clock written by pid ${c.pid}, not the hook's ${o.pid}`;
  if ('receivedAt' in o && typeof o.receivedAt !== 'number') return 'the daemon never received the call';
  return null;
}

export const clockPath = (dir: string, name: string): string => join(dir, `${name}.clock.json`);

/** The live child processes of `pid` as `pid age command` entries joined by `; ` (pgrep -P, then ps), or `none`. Taken before a kill. */
export function liveChildren(pid: number): string {
  const kids = (spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf-8' }).stdout ?? '').split('\n').map(x => x.trim()).filter(Boolean);
  if (!kids.length) return 'none';
  const ps = (spawnSync('ps', ['-o', 'pid=,etime=,command=', '-p', kids.join(',')], { encoding: 'utf-8' }).stdout ?? '').split('\n').map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return ps.length ? ps.join('; ') : 'none';
}

/**
 * The failure text of the U5c hang check (Epic knowle-lfi0bfa, R-2, R-3): where the time went, every time in ms after the test spawned the
 * hook (wall clock on both sides). `health <ms|never>, work <ms|never>, exit <code> at <ms>` (or `killed at <ms>`), the judgeClock verdict
 * when there is one, `hook:` its last stderr line, `timeline:` its events, and after a kill `live children:` and `last event:`.
 */
export function hangLine(o: {
  spawnedAt: number; healthAt?: number; receivedAt?: number; killedAtMs?: number; exitAt?: number; code: number | null;
  stderr: string; timeline: TimelineEvent[]; children?: string; verdict: string | null;
}): string {
  const rel = (t: number | undefined): string => (t === undefined ? 'never' : String(Math.round(t - o.spawnedAt)));
  const end = o.killedAtMs !== undefined ? `killed at ${Math.round(o.killedAtMs)}`
    : `exit ${o.code} at ${o.exitAt === undefined ? 'unknown' : rel(o.exitAt)}${o.exitAt !== undefined && o.receivedAt !== undefined ? ` (${Math.round(o.exitAt - o.receivedAt)} after the work call)` : ''}`;
  const events = o.timeline.map(e => `${Math.round(e.at - o.spawnedAt)} ${e.kind} ${e.rest}`.replace(/[|]/g, '/'));
  const lastErr = o.stderr.split('\n').map(x => x.trim()).filter(Boolean).pop() ?? 'no stderr';
  const parts = [`health ${rel(o.healthAt)}, work ${rel(o.receivedAt)}, ${end}`];
  if (o.verdict && o.killedAtMs === undefined && !o.verdict.includes('never received')) parts.push(o.verdict); // a kill and a missing work call are already in the first part
  parts.push(`hook: ${lastErr.replace(/[|]/g, '/')}`, `timeline: ${events.join('; ') || 'empty'}`);
  if (o.killedAtMs !== undefined) {
    parts.push(`live children: ${(o.children ?? 'none').replace(/[|]/g, '/')}`);
    const last = events.length ? events[events.length - 1].replace(/^\d+ /, '') : 'none';
    parts.push(`last event: ${last}`);
  }
  return parts.join(' | ');
}

/**
 * The failure line of a timed hook run, so a red line says where the time went (test-load R-5): `hook clock <ms|none> | start delay <ms> |
 * start-up <ms|unknown> | timeline: <events|none>`. Events are `<ms after the spawn> <kind> <rest>` joined by `; `; start-up is the first
 * event's time minus the spawn time minus the start delay (the time Node needed to begin). `clockMs` missing or not finite reads `none`.
 */
export function clockLine(o: { spawnedAt: number; clockMs?: number; delayMs: number; timeline: TimelineEvent[] }): string {
  const events = o.timeline.map(e => `${Math.round(e.at - o.spawnedAt)} ${e.kind} ${e.rest}`.replace(/[|]/g, '/'));
  const startUp = o.timeline.length ? String(Math.round(o.timeline[0].at - o.spawnedAt - o.delayMs)) : 'unknown';
  const clock = o.clockMs !== undefined && Number.isFinite(o.clockMs) ? String(Math.round(o.clockMs)) : 'none';
  return `hook clock ${clock} | start delay ${o.delayMs} | start-up ${startUp} | timeline: ${events.join('; ') || 'none'}`;
}
