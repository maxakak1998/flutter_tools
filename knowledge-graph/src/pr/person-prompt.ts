/**
 * The person's own words (Epic knowle-0579qjm, decision 623b6164). An agent types every `kg` command, so a flag cannot
 * prove the person declared a task urgent or gave the review. The UserPromptSubmit hook (`kg context`) sees the person's
 * prompt and the agent cannot call it: it appends one record per prompt to `kg-person-<root session>` in the hook marks
 * folder. `kg pr new --urgent` and `kg pr review --person` only read it; nothing else writes it.
 */
import { createHash } from 'crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { markerDir } from '../consult-push.js';
import { sanitizeSessionId } from '../goal-store.js';

export interface PersonPrompt { at: string; words: string; sha256: string; urgent: boolean }

/** An urgent declaration counts for `kg pr new --urgent` this long. */
export const URGENT_WINDOW_MS = 30 * 60 * 1000;
export const MAX_RECORDS = 20;
export const MAX_WORDS = 500;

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

export function readPersonPrompts(rootSession: string, env: NodeJS.ProcessEnv = process.env): PersonPrompt[] {
  let text: string;
  try { text = readFileSync(personFile(rootSession, env), 'utf-8'); } catch { return []; }
  const out: PersonPrompt[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Partial<PersonPrompt>;
      if (typeof r.at === 'string' && typeof r.words === 'string' && typeof r.sha256 === 'string') out.push({ at: r.at, words: r.words, sha256: r.sha256, urgent: r.urgent === true });
    } catch { /* a torn line is no record */ }
  }
  return out;
}

/** Append one record, keeping the last MAX_RECORDS. Never throws: a read-only folder only costs the record. */
export function recordPersonPrompt(rootSession: string, prompt: string, now: Date = new Date(), env: NodeJS.ProcessEnv = process.env): void {
  if (!sanitizeSessionId(rootSession) || !prompt.trim() || isAgentEnvelope(prompt)) return;
  try {
    mkdirSync(markerDir(env), { recursive: true, mode: 0o700 });
    const rec: PersonPrompt = { at: now.toISOString(), words: prompt.slice(0, MAX_WORDS), sha256: createHash('sha256').update(prompt).digest('hex'), urgent: declaresUrgent(prompt) };
    const path = personFile(rootSession, env);
    const kept = readPersonPrompts(rootSession, env);
    if (kept.length >= MAX_RECORDS) {
      const keep = [...kept.slice(kept.length - MAX_RECORDS + 1), rec];
      writeFileSync(path, `${keep.map(r => JSON.stringify(r)).join('\n')}\n`, { mode: 0o600 });
    } else appendFileSync(path, `${JSON.stringify(rec)}\n`, { mode: 0o600 });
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
