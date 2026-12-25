/**
 * Packet hash and the validation rules V1 to V5 (spec 9.4; Epic knowle-mpwa6d9 BR-6): one implementation, run by `kg pr gate`
 * (V1 to V3 when `pr.code_validator.required` is on) and by `kg pr lint --complete` for an autonomy packet (V1 to V5).
 * No process, no host. Prints nothing.
 */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { sha256Hex, type DiffHash } from './diff-hash.js';
import { formatViolation, type Violation } from './lint.js';
import type { Opened } from './packet-store.js';
import { getSetting } from './settings.js';
import { BYPASS_PREFIX } from './evidence.js';
import { readBead } from './bead.js';
import { fileDeclaring } from './templates.js';
import { currentRecord, currentEpicRecord, REVIEW_FIX } from './agent-review.js';
import { epicText } from './render.js';
import { impactHashText } from './module-impact.js';

/** Spec 7.6: one line per name of the mode; the change and commit lines and the bypass lines are left out. */
export function packetHash(o: Pick<Opened, 'set' | 'modeFiles' | 'dir' | 'packet'>, beadSha: string | null): string {
  const drop: string[] = [];
  for (const r of Object.values(o.set.roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) {
    if ((p.role === 'change_ref' || p.role === 'commit_ref') && p.line_prefix) drop.push(p.line_prefix);
  }
  const lines: string[] = [];
  for (const name of o.modeFiles) {
    if (name === o.set.set.bead) { lines.push(`${name} ${beadSha ?? 'missing'}`); continue; }
    const path = join(o.dir, `${name}.md`);
    if (!existsSync(path)) { lines.push(`${name} missing`); continue; }
    const kept = readFileSync(path, 'utf-8').replace(/\r\n/g, '\n').split('\n')
      .filter(l => !drop.some(d => l.startsWith(d)) && !l.startsWith(BYPASS_PREFIX));
    while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
    lines.push(`${name} ${sha256Hex(kept.join('\n'))}`);
  }
  const impact = impactHashText(o.dir); // gate 3: a verdict edit makes an earlier review stale; a packet without modules.md hashes as before
  if (impact !== null) lines.push(`modules.md ${sha256Hex(impact)}`);
  return `sha256:${sha256Hex(lines.join('\n'))}`;
}

export const short = (h: string | undefined): string => (h ?? '').replace(/^sha256:/, '').slice(0, 12) || 'none';

/** The model family of a model name: `claude-sonnet-4-5` and `sonnet` are both `sonnet`; any other name is its own family. */
export function modelFamily(name: string | undefined): string {
  const n = (name ?? '').trim().toLowerCase();
  return /(opus|sonnet|haiku|fable)/.exec(n)?.[1] ?? n;
}

const GATE_FIX = 'kg change gate (it starts the code validator once nothing else is missing)';
/** The next step once every task is ticked and there is no valid result, printed by the tick and by `kg change status` (knowle-u1n678b). */
export const NEXT_LINE = 'every task is ticked | next: kg change lint --complete, then kg change gate in the background: it runs the code validator; a draft does not wait';

/** The error of a validator run made on this very diff and packet, else null: that state is not run again by itself. */
export function errorResult(o: Opened, diff: DiffHash | null, beadSha: string | null): { code: string; message: string } | null {
  let v: { status?: string; diff_hash?: string; packet_hash?: string; error?: { code?: string; message?: string } | null };
  try { v = JSON.parse(readFileSync(join(o.dir, 'verdict.json'), 'utf-8')); } catch { return null; }
  if (v.status !== 'error' || v.diff_hash !== (diff?.hash ?? '') || v.packet_hash !== packetHash(o, beadSha)) return null;
  return { code: v.error?.code ?? 'error', message: (v.error?.message ?? '').split('\n')[0].slice(0, 80) };
}

/** The line that follows the last tick: null while a task is open or once a result is there; the V1 error line after a failed run. */
export function validatorNextLine(o: Opened, diff: DiffHash | null, beadSha: string | null): string | null {
  const tasks = o.model?.byRole.tasks ?? [];
  if (!tasks.length || tasks.some(t => !t.checked)) return null;
  const v = rulesV(o, diff, beadSha)[0];
  if (!v || (v.rule !== 'V1' && v.rule !== 'V2')) return null;
  return errorResult(o, diff, beadSha) ? formatViolation(v) : NEXT_LINE;
}

/** V1-V3 (spec 9.4), when code_validator.required is on (a local file may turn it on, never off) or the packet is in autonomy mode, which adds V4. */
export function rulesV(o: Opened, diff: DiffHash | null, beadSha: string | null): Violation[] {
  const agent = o.packet.review_mode === 'agent';
  if (getSetting(o.settings, 'pr.code_validator.required') !== true && !agent) return [];
  const failedRun = errorResult(o, diff, beadSha);
  if (failedRun) return [{ rule: 'V1', file: 'packet', reason: `the last validation ended with ${failedRun.code}: ${failedRun.message}`, fix: 'remove the cause, then kg change validate' }];
  const vName = `${o.set.set.validation_file}.md`;
  const verdictPath = join(o.dir, 'verdict.json');
  if (!existsSync(join(o.dir, vName)) || !existsSync(verdictPath)) return [{ rule: 'V1', file: 'packet', reason: 'no local validation', fix: GATE_FIX }];
  let verdict: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string; model?: string };
  try { verdict = JSON.parse(readFileSync(verdictPath, 'utf-8')); }
  catch (e) { return [{ rule: 'V1', file: 'verdict.json', reason: `does not parse: ${(e as Error).message}`, fix: GATE_FIX }]; }
  const ph = packetHash(o, beadSha);
  const dh = diff?.hash ?? '';
  if (verdict.diff_hash !== dh || verdict.packet_hash !== ph || verdict.mode !== o.packet.mode) {
    const mode = verdict.mode !== o.packet.mode ? ` in mode ${verdict.mode}` : '';
    return [{ rule: 'V2', file: 'verdict.json', reason: `made for diff ${short(verdict.diff_hash)} / packet ${short(verdict.packet_hash)}${mode}, the change is now ${short(dh)} / ${short(ph)}`, fix: GATE_FIX }];
  }
  const out: Violation[] = [];
  const accepted = (getSetting(o.settings, 'pr.gate.accepted_status') as string[] | undefined) ?? ['pass'];
  if (!accepted.includes(String(verdict.status))) out.push({ rule: 'V3', file: 'verdict.json', reason: `status is ${verdict.status}, accepted: ${accepted.join(', ')}`, fix: `answer the findings in ${vName}, then kg change validate` });
  // V4 (Epic knowle-mpwa6d9, BR-6): in autonomy mode the validator runs on another model family than the author
  if (agent) {
    const vm = modelFamily(verdict.model);
    const am = modelFamily(o.packet.author_model);
    if (!verdict.model || verdict.model === 'unknown') out.push({ rule: 'V4', file: 'verdict.json', reason: `the validator's model is unknown, so it cannot be shown to differ from the author's (${am || 'unknown'})`, fix: 'kg settings set pr.code_validator.model <model> (a model name), then kg change validate' });
    else if (!am || vm === am) out.push({ rule: 'V4', file: 'verdict.json', reason: `the validator ran on ${verdict.model}, the same model family as the author (${o.packet.author_model ?? 'unknown'})`, fix: 'kg settings set pr.code_validator.model <a model of another family> --local, then kg change validate' });
  }
  return out;
}

/** V5 (Epic knowle-mpwa6d9, BR-6): in autonomy mode the Epic and the output contract each need a current record that says pass. */
export async function rulesAgentReview(o: Opened, sessionId: string | undefined): Promise<Violation[]> {
  if (o.packet.review_mode !== 'agent') return [];
  const out: Violation[] = [];
  const judge = (label: string, kind: 'epic' | 'output', text: string | null, fix: string, epic?: { title: string; description: string }): void => {
    if (text === null) return;
    const rec = epic ? currentEpicRecord(o.project.kgDir, o.set.roles[o.set.set.bead], epic.title, epic.description) : currentRecord(o.project.kgDir, kind, text);
    if (!rec) out.push({ rule: 'V5', file: 'packet', reason: `no current agent review of the ${label}: never reviewed, or edited since`, fix });
    else if (rec.status !== 'pass') out.push({ rule: 'V5', file: 'packet', reason: `the agent review of the ${label} says ${rec.status}, not pass`, fix: `answer its findings in the text, then ${fix}` });
  };
  const beadName = o.set.set.bead;
  const { bead } = await readBead(o.project, o.packet.bead.ref, sessionId);
  judge('Epic', 'epic', bead ? epicText(o.set.roles[beadName], bead.title, bead.description) : null, REVIEW_FIX.epic(o.packet.bead.ref), bead ?? undefined);
  const outName = fileDeclaring(o.set, 'requirements');
  const outPath = outName ? join(o.dir, `${outName}.md`) : '';
  judge('output contract', 'output', outPath && existsSync(outPath) ? readFileSync(outPath, 'utf-8') : null, REVIEW_FIX.output);
  return out;
}

