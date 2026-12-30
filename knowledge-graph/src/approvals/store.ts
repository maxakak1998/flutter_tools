/**
 * Approval records (board-approvals, choice 3): one file per question at `.knowledge-graph/state/approvals/<id>.json`.
 * Every write goes to a temp file and renames over the record; an answer takes `<id>.lock` (exclusive create), re-reads the
 * record and writes only while it is still `pending`, so the first answer wins (BR-12).
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, statSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { join } from 'path';
import type { AskPoint, RecheckChoice } from '../pr/config.js';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'stale';

export interface ApprovalRecord {
  schema: 'kg-approval/1';
  id: string;
  kind: AskPoint;
  /** What the record is about: the bead ref (epic), the packet id (output, handover) or the subject string (release). */
  work: string;
  subject: { hash: string; text?: string; url?: string };
  /** A `recheck` question only: the way it proposes. */
  choice?: RecheckChoice;
  /** A `recheck` question only: the state of the check history when it was asked (repeat-stop.ts `historyState`). */
  history_state?: string;
  bead: string;
  packet: string;
  asked_by: string;
  asked_at: string;
  status: ApprovalStatus;
  reason: string;
  via: string;
  answered_at: string;
  replaced_by: string;
  /** A terminal answer: the person's words and their sha256 (a board answer has none). */
  words?: string;
  prompt_sha256?: string;
}

/** `subject.text` holds at most this many characters (the bead description limit). */
export const MAX_SUBJECT_TEXT = 20000;
export const CUT_LINE = '[cut at 20000 characters]';

export function capText(t: string): string {
  return t.length <= MAX_SUBJECT_TEXT ? t : `${t.slice(0, MAX_SUBJECT_TEXT)}\n${CUT_LINE}`;
}

export function approvalsDir(kgDir: string): string {
  return join(kgDir, 'state', 'approvals');
}

const ID = /^[0-9a-f]{8}$/;
const recordPath = (kgDir: string, id: string): string => join(approvalsDir(kgDir), `${id}.json`);

function write(kgDir: string, r: ApprovalRecord): void {
  mkdirSync(approvalsDir(kgDir), { recursive: true });
  const path = recordPath(kgDir, r.id);
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(r, null, 2)}\n`);
  renameSync(tmp, path);
}

/** The record, or null when the id is malformed, the file is missing or it does not parse. */
export function readApproval(kgDir: string, id: string): ApprovalRecord | null {
  if (!ID.test(id)) return null;
  try {
    const r = JSON.parse(readFileSync(recordPath(kgDir, id), 'utf-8')) as ApprovalRecord;
    return r && r.schema === 'kg-approval/1' && r.id === id ? r : null;
  } catch { return null; }
}

/** Every readable record, oldest ask first; one without the ask time or the subject that ordering and judging read is not readable. */
export function listApprovals(kgDir: string): ApprovalRecord[] {
  let names: string[] = [];
  try { names = readdirSync(approvalsDir(kgDir)); } catch { return []; }
  const out: ApprovalRecord[] = [];
  for (const n of names) {
    const m = /^([0-9a-f]{8})\.json$/.exec(n);
    const r = m ? readApproval(kgDir, m[1]) : null;
    if (r && typeof r.asked_at === 'string' && r.subject) out.push(r);
  }
  return out.sort((a, b) => a.asked_at.localeCompare(b.asked_at) || a.id.localeCompare(b.id));
}

export type AnswerResult = { ok: true; record: ApprovalRecord } | { ok: false; code: 'missing' | 'answered'; line: string };

const sleepMs = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const LOCK_STALE_MS = 10_000;

/** Run `fn` while holding `<id>.lock`; another holder is waited for (the lock is held for one small write). */
function withLock<T>(kgDir: string, id: string, fn: () => T): T {
  mkdirSync(approvalsDir(kgDir), { recursive: true });
  const lock = join(approvalsDir(kgDir), `${id}.lock`);
  const deadline = Date.now() + LOCK_STALE_MS + 2000;
  for (;;) {
    try { closeSync(openSync(lock, 'wx')); break; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; /* released between the two calls */ }
      if (age > LOCK_STALE_MS) { try { unlinkSync(lock); } catch { /* another process took it over */ } continue; } // a crashed holder
      if (Date.now() > deadline) throw new Error(`approval ${id} is locked by another process`);
      sleepMs(5);
    }
  }
  try { return fn(); } finally { try { unlinkSync(lock); } catch { /* already gone */ } }
}

export interface AnswerInput { status: 'approved' | 'rejected'; via: string; reason?: string; words?: string; prompt_sha256?: string }

/** The first answer to a pending record wins; any other gets `already answered: <status> via <via>` (BR-12). */
export function answerApproval(kgDir: string, id: string, a: AnswerInput, now: Date = new Date()): AnswerResult {
  if (!readApproval(kgDir, id)) return { ok: false, code: 'missing', line: `no approval ${id} | fix: kg change ask <point>` };
  return withLock(kgDir, id, (): AnswerResult => {
    const r = readApproval(kgDir, id);
    if (!r) return { ok: false, code: 'missing', line: `no approval ${id} | fix: kg change ask <point>` };
    if (r.status !== 'pending') return { ok: false, code: 'answered', line: `already answered: ${r.status}${r.via ? ` via ${r.via}` : ''}` };
    const next: ApprovalRecord = { ...r, status: a.status, via: a.via, reason: a.reason ?? '', answered_at: now.toISOString() };
    if (a.words !== undefined) next.words = a.words;
    if (a.prompt_sha256 !== undefined) next.prompt_sha256 = a.prompt_sha256;
    write(kgDir, next);
    return { ok: true, record: next };
  });
}

/** Close a question nobody has to answer: written only while it is still pending, so an answer given meanwhile stays. */
export function closeApproval(kgDir: string, id: string, reason: string): boolean {
  return withLock(kgDir, id, () => {
    const r = readApproval(kgDir, id);
    if (r?.status !== 'pending') return false;
    write(kgDir, { ...r, status: 'stale', reason });
    return true;
  });
}

export interface NewApproval {
  kind: AskPoint; work: string; subject: { hash: string; text?: string; url?: string };
  choice?: RecheckChoice;
  history_state?: string;
  bead?: string; packet?: string; askedBy: string;
}

/** The channel of a release work (`dev:<sha>` gives `dev:`): the text up to and with its first colon; '' when there is none or nothing before it. */
function channelOf(work: string): string {
  const i = work.indexOf(':');
  return i > 0 ? work.slice(0, i + 1) : '';
}

/**
 * Write a pending record, then mark stale, with `replaced_by`, every earlier record of the same point and work whatever its
 * status (BR-8), and, for a release, every earlier PENDING release record of the same channel (a newer ask for a channel
 * replaces the older open ones; an answered record is a decision about its commit and stays). The id is 8 random hex
 * characters, drawn again on a clash.
 */
export function createApproval(kgDir: string, n: NewApproval, now: Date = new Date()): ApprovalRecord {
  mkdirSync(approvalsDir(kgDir), { recursive: true });
  let id = '';
  do { id = randomBytes(4).toString('hex'); } while (existsSync(recordPath(kgDir, id)));
  const subject = { ...n.subject, ...(n.subject.text !== undefined ? { text: capText(n.subject.text) } : {}) };
  const rec: ApprovalRecord = {
    schema: 'kg-approval/1', id, kind: n.kind, work: n.work, subject, bead: n.bead ?? '', packet: n.packet ?? '',
    asked_by: n.askedBy, asked_at: now.toISOString(), status: 'pending', reason: '', via: '', answered_at: '', replaced_by: '',
  };
  if (n.choice) rec.choice = n.choice;
  if (n.history_state) rec.history_state = n.history_state;
  write(kgDir, rec);
  const channel = n.kind === 'release' ? channelOf(n.work) : '';
  for (const old of listApprovals(kgDir)) {
    if (old.id === id || old.kind !== n.kind || old.status === 'stale') continue;
    const sameWork = old.work === n.work;
    if (!sameWork && !(channel !== '' && old.status === 'pending' && old.work.startsWith(channel))) continue;
    withLock(kgDir, old.id, () => {
      const cur = readApproval(kgDir, old.id);
      // a record matched by channel only is replaced while it is still pending: the owner may have answered it since the listing
      if (cur && cur.status !== 'stale' && (sameWork || cur.status === 'pending')) write(kgDir, { ...cur, status: 'stale', replaced_by: id });
    });
  }
  return rec;
}
