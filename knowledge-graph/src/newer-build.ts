/**
 * The hand-off glue of Epic knowle-btlkh93: when the installed kg blocks (gate hook) or refuses (close gate), the build of
 * the judged branch's checkout may judge again (qualify, src/build-stamp.ts). This module runs that build as a child,
 * words the outcome, and records a lift. The callers (src/pr/gate.ts, src/close-gate.ts) decide when to ask.
 * No environment variable, flag or setting picks the folder or the build.
 */
import { spawnSync } from 'child_process';
import { join } from 'path';
import { appendActivity } from './activity-log.js';
import { readPacket, writePacket } from './pr/packet-store.js';
import { diffHash } from './pr/diff-hash.js';

export type ChildRun = { kind: 'exit'; code: number; stdout: string; stderr: string } | { kind: 'gone'; why: string };

export const HANDOFF_LIMIT_MS = 30_000;

export const short7 = (c: string): string => c.slice(0, 7);

/** Run `<node> <cli> <args>`; the environment loses CLAUDE_PROJECT_DIR (the child finds the project from its cwd). */
export function runChild(cli: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; input: string; timeoutMs?: number }): ChildRun {
  const env: NodeJS.ProcessEnv = { ...process.env, ...o.env };
  delete env.CLAUDE_PROJECT_DIR;
  const limit = o.timeoutMs ?? HANDOFF_LIMIT_MS;
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: o.cwd, env, input: o.input, encoding: 'utf-8', timeout: limit, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) {
    return { kind: 'gone', why: (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? `killed after ${limit / 1000} s` : `could not start: ${r.error.message}` };
  }
  if (r.status === null) return { kind: 'gone', why: `killed by ${r.signal ?? 'a signal'}` };
  return { kind: 'exit', code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** The rule ids a block holds: the first word of each line when it is a rule id (capital letters, digits), each once in order; any other line counts as `other`. */
export function blockIds(lines: string[]): string {
  const ids: string[] = [];
  for (const l of lines) {
    const id = /^([A-Z]+\d+)\b/.exec(l.trimStart())?.[1] ?? 'other';
    if (!ids.includes(id)) ids.push(id);
  }
  return ids.join(', ');
}

export const splitLines = (text: string): string[] => text.split('\n').map(l => l.replace(/\s+$/, '')).filter(Boolean);

/** The `gave no answer` line for a child that did not answer usefully. */
export const noAnswerText = (newer: string, why: string): string => `newer build ${short7(newer)} gave no answer: ${why}`;

/**
 * Record a lift: one `newer-build` entry in the gate_bypass list of each packet (the entry the evidence sync prints as a
 * "Gate bypassed" line) and one `pr_gate_newer_build` event in the activity log. A packet that cannot be written still
 * leaves the activity event.
 */
export function recordLift(o: { kgDir: string; packetDirs: string[]; remote: string; command: string; session: string; installed: string; newer: string; ids: string; workDir: string }): string {
  const at = new Date().toISOString();
  const reason = `judged by the newer build ${short7(o.newer)}; the installed kg ${short7(o.installed)} blocked with ${o.ids}`;
  for (const dir of o.packetDirs) {
    try {
      const packet = readPacket(dir);
      let hash = '';
      try { hash = diffHash(o.workDir, o.remote, packet.target).hash; } catch { /* recorded without a hash */ } // plain-diff-hash: a gate-skip record: recorded, never judged
      packet.gate_bypass.push({ at, kind: 'newer-build', reason, command: o.command, diff_hash: hash });
      writePacket(dir, packet);
    } catch { /* unreadable packet: the activity line still records it */ }
  }
  appendActivity(join(o.kgDir, 'activity.log'), { ts: at, session: o.session || 'unknown', event: 'pr_gate_newer_build', installed: o.installed, newer: o.newer, blocked_with: o.ids, command: o.command });
  return reason;
}
