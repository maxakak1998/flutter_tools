/**
 * The person's own words (Epic knowle-0579qjm, decision 623b6164). An agent types every `kg` command, so a flag cannot
 * prove the person declared a task urgent or gave the review. The UserPromptSubmit hook (`kg context`) sees the person's
 * prompt and the agent cannot call it: it appends one record per prompt to `kg-person-<root session>` in the hook marks
 * folder. `kg pr new --urgent` and `kg pr review --person` only read it; nothing else writes it.
 */
import { createHash, randomBytes } from 'crypto';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { markerDir } from '../consult-push.js';
import { sanitizeSessionId } from '../goal-store.js';
import { parseQuestion, type ConsentQuestion } from './consent.js';

/** `long`, `q` and `reply` are the consent fields (Epic knowle-z2lrhvq); a line without them reads as not long, no reply. `last` is the last line of the agent's last text, shown in refusals only (Epic knowle-e7erx1q). */
export interface PersonPrompt { at: string; words: string; sha256: string; urgent: boolean; long?: boolean; q?: ConsentQuestion; reply?: boolean; last?: string }

/** The transcript tail the hook reads to find the agent's last text. */
export const TRANSCRIPT_TAIL_BYTES = 256 * 1024;

/** An urgent declaration counts for `kg pr new --urgent` this long. */
export const URGENT_WINDOW_MS = 30 * 60 * 1000;
export const MAX_RECORDS = 20;
export const MAX_WORDS = 500;
/** `last` keeps at most this many characters. */
export const MAX_LAST = 160;

/** "urgent" as a whole word (any case), or `/kg-work urgent`. */
export function declaresUrgent(prompt: string): boolean {
  return /\burgent\b/i.test(prompt);
}

/** Text that arrives as a "prompt" but is an agent's or the harness's message (a teammate's SendMessage, a task notification): never the person. */
export function isAgentEnvelope(prompt: string): boolean {
  return /^\s*<(teammate-message|task-notification|system-reminder)\b/.test(prompt);
}

/** A system message: an agent's or the harness's text, never the person's words. Decides hits and the rule line only. */
export function isSystemMessage(prompt: string): boolean {
  return isAgentEnvelope(prompt) || /^\s*<cross-session-message\b/.test(prompt);
}

const RULE_PHRASES: string[][] = [
  'từ giờ', 'từ nay', 'từ bây giờ', 'không được', 'luôn luôn', 'bắt buộc', 'quy tắc', 'phải',
  'from now on', 'always', 'never', 'must', 'do not ever', 'rule', 'rules',
].map((p) => p.split(' '));

/**
 * BR-6: does the person's message state a standing rule? Whole words (letters and digits form words, anything
 * else separates them), any case, after NFC. An occurrence of `phải` inside `phải không`, `có phải` or `phải ko`
 * is dropped, other occurrences stay. A message ending in `?` and a system message never match.
 */
export function readsAsStandingRule(prompt: string): boolean {
  if (isSystemMessage(prompt)) return false;
  const text = prompt.normalize('NFC').trim().toLowerCase();
  if (!text || text.endsWith('?')) return false;
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = words.map((w, i) => (w === 'phải' && (words[i - 1] === 'có' || words[i + 1] === 'không' || words[i + 1] === 'ko') ? '' : w));
  return RULE_PHRASES.some((ph) => {
    for (let i = 0; i + ph.length <= kept.length; i++) if (ph.every((w, j) => kept[i + j] === w)) return true;
    return false;
  });
}

export const PERSON_RULE_LINE = 'the person may have set a standing rule: add it to goal_set rules (keep the others) and to memory now';
export const PERSON_RULE_LINE_NO_GOAL = 'the person may have set a standing rule: goal_set {goal, rules} with it, and add it to memory now';

export function personFile(rootSession: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(markerDir(env), `kg-person-${sanitizeSessionId(rootSession)}`);
}

/** The record folder: one file per record, so a writer never rewrites another window's record. */
export function personDir(rootSession: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(markerDir(env), `kg-person-${sanitizeSessionId(rootSession)}.d`);
}

/** A record file name: 15 digits (save order), a dash, 8 hex letters. Plain text order equals number order. */
const RECORD_NAME = /^\d{15}-[0-9a-f]{8}\.json$/;

function parseRecord(text: string): PersonPrompt | null {
  try {
    const r = JSON.parse(text) as Partial<PersonPrompt>;
    if (!r || typeof r.at !== 'string' || typeof r.words !== 'string' || typeof r.sha256 !== 'string') return null;
    const rec: PersonPrompt = { at: r.at, words: r.words, sha256: r.sha256, urgent: r.urgent === true };
    if (r.long === true) rec.long = true;
    if (typeof r.last === 'string') rec.last = r.last;
    const q = r.q as Partial<ConsentQuestion> | undefined;
    if (q && (q.kind === 'close' || q.kind === 'drop' || q.kind === 'approve') && Array.isArray(q.words) && q.words.every(w => typeof w === 'string') && typeof q.fp === 'string') {
      rec.q = { kind: q.kind, words: q.words, fp: q.fp };
      if (r.reply === true) rec.reply = true;
    }
    return rec;
  } catch { return null; /* a torn line or an empty file is no record */ }
}

/** The last MAX_RECORDS records, oldest first: the old single file's lines, then the folder's files in name order. */
export function readPersonPrompts(rootSession: string, env: NodeJS.ProcessEnv = process.env): PersonPrompt[] {
  const out: PersonPrompt[] = [];
  try {
    for (const line of readFileSync(personFile(rootSession, env), 'utf-8').split('\n')) {
      const rec = line.trim() ? parseRecord(line) : null;
      if (rec) out.push(rec);
    }
  } catch { /* no old file */ }
  const dir = personDir(rootSession, env);
  let names: string[] = [];
  try { names = readdirSync(dir).filter(n => RECORD_NAME.test(n)).sort(); } catch { /* no folder */ }
  for (const name of names) {
    let text: string;
    try { text = readFileSync(join(dir, name), 'utf-8'); } catch { continue; /* removed by another writer's cleanup */ }
    const rec = parseRecord(text);
    if (rec) out.push(rec);
  }
  return out.slice(-MAX_RECORDS);
}

/** The agent's last text entry in the last 256 KB of the transcript: its raw line and its text. null when there is none or the file cannot be read. */
function lastAssistantText(transcriptPath: string | undefined): { raw: string; text: string } | null {
  if (!transcriptPath) return null;
  let tail: string;
  try {
    const fd = openSync(transcriptPath, 'r');
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - TRANSCRIPT_TAIL_BYTES);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      tail = buf.toString('utf-8');
      if (start > 0) tail = tail.slice(tail.indexOf('\n') + 1); // the first line is cut in the middle
    } finally { closeSync(fd); }
  } catch { return null; }
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    let text = '';
    try {
      const e = JSON.parse(raw) as { type?: string; message?: { role?: string; content?: unknown } };
      if (e.type !== 'assistant' && e.message?.role !== 'assistant') continue;
      const c = e.message?.content;
      if (typeof c === 'string') text = c;
      else if (Array.isArray(c)) text = c.map(b => (b && typeof b === 'object' && (b as { type?: string }).type === 'text' ? String((b as { text?: unknown }).text ?? '') : '')).filter(Boolean).join('\n');
    } catch { continue; }
    if (!text.trim()) continue;
    return { raw, text };
  }
  return null;
}

/**
 * The consent question the agent's last text ends with, read from the last 256 KB of the transcript: the last assistant entry
 * that holds text, its last non-empty line. `fp` = the first 16 hex characters of the SHA-256 of that raw entry line.
 * A missing or unreadable transcript, or no assistant text in the tail: null.
 */
export function lastQuestion(transcriptPath: string | undefined): ConsentQuestion | null {
  const e = lastAssistantText(transcriptPath);
  if (!e) return null;
  const q = parseQuestion(e.text);
  return q ? { kind: q.kind, words: q.words, fp: createHash('sha256').update(e.raw).digest('hex').slice(0, 16) } : null;
}

/** The last non-empty line of the agent's last text (at most MAX_LAST characters), question or not; null when there is no text. */
export function lastLine(transcriptPath: string | undefined): string | null {
  const e = lastAssistantText(transcriptPath);
  if (!e) return null;
  const lines = e.text.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, MAX_LAST) : null;
}

/**
 * Save one record as its own file, keeping the newest MAX_RECORDS names. Never throws: a read-only folder only costs the
 * record. The file is written as `.tmp-<name>` (flag `wx`) and renamed, so a reader never sees half a record, and no
 * writer opens an existing record: no lock, retry or wait is needed.
 */
export function recordPersonPrompt(rootSession: string, prompt: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env, transcriptPath?: string): void {
  if (!sanitizeSessionId(rootSession) || !prompt.trim() || isSystemMessage(prompt)) return;
  try {
    const dir = personDir(rootSession, env);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const rec: PersonPrompt = { at: now.toISOString(), words: prompt.slice(0, MAX_WORDS), sha256: createHash('sha256').update(prompt).digest('hex'), urgent: declaresUrgent(prompt) };
    const existing = readdirSync(dir).filter(n => RECORD_NAME.test(n)).sort();
    const greatest = existing.length ? Number(existing[existing.length - 1].slice(0, 15)) : 0;
    const name = `${String(Math.max(now.getTime(), greatest + 1)).padStart(15, '0')}-${randomBytes(4).toString('hex')}.json`;
    const kept = readPersonPrompts(rootSession, env);
    if (prompt.length > MAX_WORDS) rec.long = true;
    const last = lastLine(transcriptPath);
    if (last) rec.last = last;
    const q = lastQuestion(transcriptPath);
    if (q) { rec.q = q; if (!kept.some(k => k.q?.fp === q.fp)) rec.reply = true; }
    const tmp = join(dir, `.tmp-${name}`);
    writeFileSync(tmp, `${JSON.stringify(rec)}\n`, { mode: 0o600, flag: 'wx' });
    try { renameSync(tmp, join(dir, name)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; // another writer's cleanup removed it: it was older than 20 newer records
      throw e;
    }
    const names = readdirSync(dir);
    const recs = names.filter(n => RECORD_NAME.test(n)).sort();
    if (recs.length <= MAX_RECORDS) return;
    const cut = recs[recs.length - MAX_RECORDS];
    for (const n of names) {
      const final = n.startsWith('.tmp-') ? n.slice(5) : n;
      if (!RECORD_NAME.test(final) || final >= cut) continue;
      try { unlinkSync(join(dir, n)); } catch { /* another writer removed it first */ }
    }
  } catch { /* fail open */ }
}

/** The newest urgent record made no longer than URGENT_WINDOW_MS before `now`, else null. */
export function latestUrgent(rootSession: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): PersonPrompt | null {
  const hits = readPersonPrompts(rootSession, env).filter(r => r.urgent && Date.parse(r.at) <= now.getTime() && now.getTime() - Date.parse(r.at) <= URGENT_WINDOW_MS);
  return hits.length ? hits[hits.length - 1] : null;
}

/** The newest record strictly after `iso`, else null. */
export function latestAfter(rootSession: string, iso: string, env: NodeJS.ProcessEnv = process.env): PersonPrompt | null {
  const t = Date.parse(iso);
  const hits = readPersonPrompts(rootSession, env).filter(r => Date.parse(r.at) > t);
  return hits.length ? hits[hits.length - 1] : null;
}
