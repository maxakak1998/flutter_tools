/**
 * Step beads from the CLI (KG decision 6c0e065f): the packet's tasks as step specs, the call of the
 * daemon method issue_steps_sync (through a healthy daemon of this project; never starts one), and
 * `kg pr abandon`. Prints nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { healthyDaemonUrl, readBead } from './bead.js';
import { validatorNextLine } from './validation-rules.js';
import { fileDeclaring, lightRolesFor } from './templates.js';
import { readPacket, updatePacket, listPackets, type Opened, type PacketJson } from './packet-store.js';
import { checkTick, formatViolation } from './lint.js';
import { parseFile, type ParsedFile } from './roles-parse.js';
import { parseStepRef } from '../tools/step-ref.js';
import { packetDiffHash, sha256Hex, type DiffHash } from './diff-hash.js';
import { getSetting } from './settings.js';
import { endPacketGoals } from './epic-goal.js';
import type { StepSpec } from '../tools/step-ref.js';
import { daemonLimit } from '../links/daemon-limit.js';

export interface StepsSync { synced: boolean; lines: string[]; info: string[] }

/** The tasks of the packet's task file, or null with the reason the projection does not apply. */
export function desiredSteps(o: Pick<Opened, 'set' | 'packet' | 'model' | 'modeFiles'>): { steps: StepSpec[] | null; why: string } {
  const name = fileDeclaring(o.set, 'tasks');
  if (!name || !o.modeFiles.includes(name)) return { steps: null, why: `no file of mode ${o.packet.mode} declares tasks` };
  const pf = o.model?.files[name] ?? null;
  if (!pf) return { steps: null, why: `${name}.md is missing` };
  // any bad item of the file counts: a task line that landed below the Problems section is a bad problems item
  const bad = pf.badItems;
  if (bad.length) return { steps: null, why: `${name}.md has ${bad.length} list line(s) the linter rejects (kg change lint)` };
  const steps = pf.items.filter(i => i.role === 'tasks').map(i => ({ tid: i.id, text: i.text, phase: i.phase ?? 0, done: i.checked === true, after: i.after }));
  if (!steps.length) return { steps: null, why: 'no task lines' };
  return { steps, why: '' };
}

const notSynced = (why: string): StepsSync => ({ synced: false, lines: [], info: [`info: step beads not synced: ${why}`] });

/**
 * The step sync a command runs after its own work (lint, evidence sync and rerun, the end of tick): a side step. A save that
 * fails becomes one line of `info` and the command goes on; the next step sync makes the save.
 */
export async function sideSyncSteps(o: Opened, sessionId: string): Promise<StepsSync> {
  const failed: string[] = [];
  const r = await syncSteps(o, sessionId, undefined, failed);
  return { ...r, info: [...failed, ...r.info] };
}

/**
 * Project the tasks (or `override`, e.g. [] to drop every step) through the daemon. A save of packet.json that fails ends the
 * call with its error; with `failed` (sideSyncSteps) the error is added there instead.
 */
export async function syncSteps(o: Opened, sessionId: string, override?: StepSpec[], failed?: string[]): Promise<StepsSync> {
  const save = (write: () => void): void => {
    try { write(); }
    catch (e) {
      if (!failed) throw e;
      const why = (e as Error).message.split('\n')[0];
      // the lock error names the packet and what to do already
      failed.push(why.includes('| fix: ') ? why : `packet ${o.packet.id}: ${why} | fix: repair that file, then kg change todo sync`);
    }
  };
  let steps = override;
  if (!steps) {
    const d = desiredSteps(o);
    if (!d.steps) return notSynced(d.why);
    steps = d.steps;
    const named = steps;
    save(() => forgetTicks(o, named)); // before the daemon call: it holds with no daemon too
  }
  const r = await pushSteps(o.project, o.packet.bead.ref, o.packet.id, steps, sessionId);
  if (r.synced && !override) save(() => clearStepsOpen(o.dir));
  return r;
}

/**
 * A box emptied in the task file takes its tick back. Only the entry this sync opened with is removed (re-read from disk):
 * one written meanwhile, for this task or another, belongs to a box marked after the task file was read.
 */
function forgetTicks(o: Opened, steps: StepSpec[]): void {
  const gone = (p: PacketJson) => steps.filter(s => !s.done && p.ticks?.[s.tid] && p.ticks[s.tid].at === o.packet.ticks?.[s.tid]?.at);
  if (!gone(readPacket(o.dir)).length) return; // nothing to take back: no lock
  updatePacket(o.dir, p => { for (const s of gone(p)) delete p.ticks![s.tid]; });
}

/** A step sync through the daemon closed the beads of the ticked tasks: forget every `steps_open` flag (re-read from disk, so a tick written meanwhile is kept). */
function clearStepsOpen(dir: string): void {
  const open = (p: PacketJson) => Object.values(p.ticks ?? {}).filter(t => t.steps_open);
  if (!open(readPacket(dir)).length) return; // nothing to clear: no lock
  updatePacket(dir, p => { for (const t of open(p)) delete t.steps_open; });
}

/** The daemon call behind syncSteps; needs no packet folder (`kg pr abandon --epic` passes an empty list). */
async function pushSteps(project: Opened['project'], epicRef: string, packetId: string, steps: StepSpec[], sessionId: string): Promise<StepsSync> {
  if (!sessionId) return notSynced('no session id (CLAUDE_CODE_SESSION_ID, or --session ID)');
  const url = await healthyDaemonUrl(project);
  if (!url) return notSynced('no running daemon of this project (kg never starts one for this)');
  let body: { result?: { created: string[]; updated: string[]; dropped?: string[]; skipped: string }; error?: { message?: string } };
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'issue_steps_sync', params: { epic_ref: epicRef, packet_id: packetId, steps, client_session_id: sessionId }, id: 1 }),
      signal: daemonLimit(project, 15000),
    });
    body = await res.json() as typeof body;
  } catch (e) { return notSynced((e as Error).message); }
  if (body.error || !body.result) return notSynced(body.error?.message ?? 'the daemon gave no result');
  const r = body.result;
  const dropped = r.dropped ?? [];
  const n = r.created.length + r.updated.length + dropped.length;
  const names = dropped.map(x => parseStepRef(x)?.tid ?? x).join(', ');
  return {
    synced: true,
    lines: [n ? `step beads of ${epicRef}: ${r.created.length} created, ${r.updated.length} updated${dropped.length ? `, ${dropped.length} dropped (${names})` : ''}` : `step beads of ${epicRef}: current`],
    info: r.skipped ? [`info: ${r.skipped}`] : [],
  };
}

/** Open step beads of one packet (every packet of the Epic when `packet` is omitted) in the sync folder (no daemon). */
export function openStepsInSync(kgDir: string, epic: string, packet?: string): string[] {
  const dir = join(kgDir, 'sync', 'chunks');
  if (!existsSync(dir)) return [];
  const prefix = packet === undefined ? `${epic}/` : `${epic}/${packet}/`;
  const open: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const f = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as { issue_ref?: unknown; issue_status?: unknown };
      if (typeof f.issue_ref === 'string' && f.issue_ref.startsWith(prefix) && f.issue_status !== 'closed') open.push(f.issue_ref);
    } catch { /* an unreadable file is not a step we can judge */ }
  }
  return open.sort();
}

const LOCK = '.tick.lock';
const LOCK_WAIT_MS = 20000;
const LOCK_STALE_MS = 30000;

/** `mkdir` is atomic: the one holder wins. A lock older than 30 s is broken (its holder died); one info line says so. */
async function takeLock(dir: string, token: string, info: string[]): Promise<boolean> {
  const lock = join(dir, LOCK);
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { mkdirSync(lock); writeFileSync(join(lock, 'owner'), token); return true; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
          // rename to a unique name: of several waiters only one rename succeeds, so only one breaks it
          const gone = `${lock}.stale-${token}`;
          try { renameSync(lock, gone); } catch { continue; }
          rmSync(gone, { recursive: true, force: true });
          info.push(`info: broke a tick lock older than ${LOCK_STALE_MS / 1000} s`);
          continue;
        }
      } catch { continue; } // the holder just released it
      if (Date.now() > until) return false;
      await new Promise(r => setTimeout(r, 50));
    }
  }
}

/**
 * `kg pr tick T-x [--undo]`: flip one task's checkbox under a per-packet lock, record the tick snapshot, then
 * project the steps. A tick is refused (exit 1, the lint lines) when W4 or W5 would fire for that task.
 * `open` is called again under the lock, so a concurrent tick's write is never lost.
 */
export async function tickTask(open: () => Promise<Opened>, a: { tid: string; undo: boolean; sessionId: string }): Promise<{ exitCode: number; lines: string[]; info: string[] }> {
  const info: string[] = [];
  const first = await open();
  info.push(...first.notes);
  const token = randomUUID();
  if (!(await takeLock(first.dir, token, info))) return { exitCode: 1, info, lines: [`tick: ${first.packet.id} is locked by another tick | fix: retry, or remove ${join(first.dir, LOCK)} if no kg is running`] };
  try {
    const o = await open();
    const task = (o.model?.byRole.tasks ?? []).find(t => t.id === a.tid);
    if (!task) return { exitCode: 1, info, lines: [`tick: no task ${a.tid} in the packet's task file`] };
    let diff: DiffHash | null = null;
    try { diff = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* W4 staleness is then skipped, with an info line */ }
    if (!a.undo) {
      const r = checkTick(o, task, diff);
      info.push(...r.info);
      if (r.violations.length) return { exitCode: 1, info, lines: [...r.violations.map(formatViolation), `tick: ${a.tid} not ticked`] };
    }
    const path = join(o.dir, task.file);
    // the box and its entry change together or not at all: a lock that is not given leaves both
    updatePacket(o.dir, p => {
      const lines = readFileSync(path, 'utf-8').split('\n');
      lines[task.line - 1] = lines[task.line - 1].replace(/^(\s*- )\[[ xX]\]/, `$1[${a.undo ? ' ' : 'x'}]`);
      writeFileSync(path, lines.join('\n'));
      const ticks = { ...(p.ticks ?? {}) };
      if (a.undo) delete ticks[a.tid];
      else ticks[a.tid] = { at: new Date().toISOString(), diff_hash: diff?.hash ?? '', served: Object.fromEntries(task.refs.map(id => [id, sha256Hex(o.model?.byId.get(id)?.text ?? '')])), steps_open: true };
      p.ticks = ticks;
    });
    const now = await open();
    // knowle-u1n678b BR-7: nothing else names the moment the validation is due
    const next = a.undo ? null : validatorNextLine(now, diff, (await readBead(now.project, now.packet.bead.ref, a.sessionId)).bead?.contentSha256 ?? null);
    const s = await sideSyncSteps(now, a.sessionId);
    info.push(...s.lines, ...s.info);
    // BR-3: the tick never starts a daemon; without one the step bead is left as it was, and the person is told how to catch up
    if (!s.synced) info.push(`warning: ${a.tid} is ${a.undo ? 'unticked' : 'ticked'} and its step bead stays ${a.undo ? 'closed' : 'open'} | fix: kg change todo sync inside a Claude Code session of this project`);
    return { exitCode: 0, info, lines: [`${a.undo ? 'unticked' : 'ticked'} ${a.tid}`, ...(next ? [next] : [])] };
  } finally {
    // only our own lock: a stale one broken meanwhile belongs to somebody else now
    try { if (readFileSync(join(first.dir, LOCK, 'owner'), 'utf-8') === token) rmSync(join(first.dir, LOCK), { recursive: true, force: true }); } catch { /* already gone */ }
  }
}

// ---------- what the session sees of a step (U2): pure view, local reads, no daemon, no git ----------

export interface StepView { tid: string; text: string; serves: string[]; done: boolean; blockers: Array<{ id: string; open: boolean }> }

/** The step `tid` of a parsed task file: blockers by the planStepSync rule (highest lower phase plus `after`), each open or ticked. */
export function stepView(todo: ParsedFile, tid: string): StepView | null {
  const tasks = todo.items.filter(i => i.role === 'tasks');
  const t = tasks.find(i => i.id === tid);
  if (!t) return null;
  const phase = t.phase ?? 0;
  const lower = tasks.filter(x => (x.phase ?? 0) < phase).map(x => x.phase ?? 0);
  const prev = lower.length ? Math.max(...lower) : null;
  const ids = [...new Set([...(prev === null ? [] : tasks.filter(x => (x.phase ?? 0) === prev).map(x => x.id)), ...t.after.filter(a => tasks.some(x => x.id === a))])];
  return { tid, text: t.text, serves: t.refs, done: t.checked === true, blockers: ids.map(id => ({ id, open: tasks.find(x => x.id === id)?.checked !== true })) };
}

const openBlockers = (v: StepView): string[] => v.blockers.filter(b => b.open).map(b => `${b.id} (open)`);

/** The text under `Step:`: `<ref>: <T-id> <text> | serves R-1, EV-2 | ready` or `| blocked by T-1.3 (open)`. */
export function stepLine(ref: string, v: StepView): string {
  const open = openBlockers(v);
  if (v.done) return `${ref}: ${v.tid} ${v.text} | done: anchor the next ready step`;
  return `${ref}: ${v.tid} ${v.text}${v.serves.length ? ` | serves ${v.serves.join(', ')}` : ''} | ${open.length ? `blocked by ${open.join(', ')}` : 'ready'}`;
}

/** The warning for anchoring a blocked step (never a refusal), or null when it is ready. */
export function blockedWarning(v: StepView): string | null {
  const open = openBlockers(v);
  return !v.done && open.length ? `${v.tid} is blocked by ${open.join(', ')}: finish it or untick it first` : null;
}

/** The first unticked task whose blockers are all ticked. */
export function nextReadyStep(todo: ParsedFile): { tid: string; text: string } | null {
  for (const t of todo.items.filter(i => i.role === 'tasks' && i.checked !== true)) {
    const v = stepView(todo, t.id);
    if (v && openBlockers(v).length === 0) return { tid: t.id, text: t.text };
  }
  return null;
}

/** The packet's task file parsed with the roles of the file that declares `tasks` only (no set check, no git, no openPacket). */
export function readPacketTodo(kgDir: string, projectDir: string, packet: string): ParsedFile | null {
  try {
    const decl = lightRolesFor(projectDir, 'tasks');
    const file = decl ? join(kgDir, 'state', 'pr', packet, decl.textFile) : '';
    if (!decl || !existsSync(file)) return null;
    return parseFile(decl.name, readFileSync(file, 'utf-8'), decl.roles);
  } catch { return null; }
}

/** The view of a step ref from the packet folder on disk, or null. */
export function stepViewOfRef(kgDir: string, projectDir: string, ref: string): StepView | null {
  const p = parseStepRef(ref);
  const todo = p ? readPacketTodo(kgDir, projectDir, p.packet) : null;
  return p && todo ? stepView(todo, p.tid) : null;
}

/** Local anchor marker (so the pre-edit hook never calls the daemon): state/steps/<session>[-<agent>].json = {ref, at}. */
const markerPath = (kgDir: string, sessionId: string, agentId?: string): string =>
  join(kgDir, 'state', 'steps', `${sessionId}${agentId ? `-${agentId}` : ''}`.replace(/[^A-Za-z0-9_.-]/g, '_') + '.json');

export function writeStepMarker(kgDir: string, sessionId: string, agentId: string | undefined, ref: string): void {
  const p = markerPath(kgDir, sessionId, agentId);
  mkdirSync(join(kgDir, 'state', 'steps'), { recursive: true });
  writeFileSync(p, `${JSON.stringify({ ref, at: new Date().toISOString() })}\n`);
}

const MARKER_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/** Remove markers not touched for 7 days (nothing else cleans them up); best effort. */
export function pruneStepMarkers(kgDir: string, now = Date.now()): void {
  const dir = join(kgDir, 'state', 'steps');
  try {
    for (const n of readdirSync(dir)) {
      try { if (now - statSync(join(dir, n)).mtimeMs > MARKER_MAX_AGE_MS) rmSync(join(dir, n), { force: true }); } catch { /* skip */ }
    }
  } catch { /* no folder */ }
}

export function clearStepMarker(kgDir: string, sessionId: string, agentId?: string): void {
  rmSync(markerPath(kgDir, sessionId, agentId), { force: true });
}

export function readStepMarker(kgDir: string, sessionId: string, agentId?: string): string | null {
  try { const r = JSON.parse(readFileSync(markerPath(kgDir, sessionId, agentId), 'utf-8')) as { ref?: unknown }; return typeof r.ref === 'string' ? r.ref : null; }
  catch { return null; }
}

export const ABANDONED_DIR = 'pr-abandoned';

/** `kg pr abandon`: drop the packet's steps (through the daemon), then move its folder out of state/pr/. */
export async function abandonPacket(o: Opened, a: { sessionId: string; reason: string; now?: Date }): Promise<{ exitCode: number; lines: string[]; info: string[] }> {
  const s = await syncSteps(o, a.sessionId, []);
  if (!s.synced) {
    const open = openStepsInSync(o.project.kgDir, o.packet.bead.ref, o.packet.id);
    if (open.length) {
      return { exitCode: 2, info: s.info, lines: [`abandon: ${open.length} step bead(s) of ${o.packet.id} are still open (${open.join(', ')}) and no daemon dropped them | fix: run kg change abandon inside a Claude Code session of this project`] };
    }
  }
  const at = (a.now ?? new Date()).toISOString();
  const base = join(o.project.kgDir, 'state', ABANDONED_DIR);
  mkdirSync(base, { recursive: true });
  const dest = join(base, `${o.packet.id}-${at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);
  writeFileSync(join(o.dir, 'abandoned.json'), `${JSON.stringify({ at, reason: a.reason, bead: o.packet.bead.ref }, null, 2)}\n`);
  renameSync(o.dir, dest);
  const goalsEnded = endPacketGoals(o.project.kgDir, o.packet.id, a.sessionId);
  const lines = [...s.lines, `abandoned packet ${o.packet.id}: moved to ${dest}`, `bead ${o.packet.bead.ref} stays open; close it with issue_close when the work is dropped`, ...(goalsEnded.length ? [`goal: ended ${goalsEnded.length} session goal(s) made for this packet`] : [])];
  return { exitCode: 0, info: s.info, lines };
}

/**
 * `kg pr abandon --epic <ref> --reason TEXT`: the way out when no `state/pr/<id>/` is on this
 * machine (M1 of the U1 review). Drops every open step of the Epic through issue_steps_sync with an empty list, one
 * call per packet found in the open step refs. Refuses while a working folder of a packet of that
 * Epic exists (the next todo sync would reopen the steps): use --packet <id> then. The reason is stored in
 * `state/pr-abandoned/<epic>-<time>/abandoned.json`, like a packet's.
 */
export async function abandonEpic(project: Opened['project'], a: { epic: string; sessionId: string; reason: string; now?: Date }): Promise<{ exitCode: number; lines: string[]; info: string[] }> {
  const live = listPackets(project.kgDir).find(e => e.packet?.bead.ref === a.epic)?.id;
  if (live) return { exitCode: 2, info: [], lines: [`abandon: packet ${live} of ${a.epic} still has a working folder | fix: kg change abandon --packet ${live} --reason TEXT`] };
  const open = openStepsInSync(project.kgDir, a.epic);
  if (!open.length) return { exitCode: 1, info: [], lines: [`abandon: ${a.epic} has no open step bead; nothing was dropped`] };
  const packets = [...new Set(open.map(r => parseStepRef(r)?.packet).filter((p): p is string => !!p))];
  const lines: string[] = [];
  const info: string[] = [];
  for (const p of packets) {
    const s = await pushSteps(project, a.epic, p, [], a.sessionId);
    info.push(...s.info);
    if (!s.synced) return { exitCode: 4, info, lines: [`abandon: ${open.length} step bead(s) of ${a.epic} are still open (${open.join(', ')}) and no daemon dropped them | fix: run kg change abandon --epic ${a.epic} inside a Claude Code session of this project`] };
    lines.push(...s.lines);
  }
  const at = (a.now ?? new Date()).toISOString();
  const rec = join(project.kgDir, 'state', ABANDONED_DIR, `${a.epic}-${at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);
  mkdirSync(rec, { recursive: true });
  writeFileSync(join(rec, 'abandoned.json'), `${JSON.stringify({ at, reason: a.reason, bead: a.epic, steps: open }, null, 2)}\n`);
  lines.push(`abandoned the steps of ${a.epic} (${packets.join(', ')}); reason recorded in ${rec}`, `bead ${a.epic} stays open; close it with issue_close when the work is dropped`);
  return { exitCode: 0, info, lines };
}
