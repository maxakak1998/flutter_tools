/**
 * `kg pr feedback <file>` (spec 11.3; workflow-tools design 7, W4): a Validation file that came back from
 * the host is read through the validate step prompt's `output` roles (verdict.ts), copied into the
 * packet's `validations/` folder with the packet's hashes, and turned into findings (each keyed by a hash
 * of its text) and one ready life_store call per finding not yet marked. It stores no learning itself:
 * the agent runs the calls (D3: learnings stay local). No host, no model (D12). Prints nothing.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { diffHash } from './diff-hash.js';
import { fullTemplateCheck } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened } from './packet-store.js';
import { getSetting } from './settings.js';
import { packetHash } from './gate.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';

export interface Finding { key: string; kind: 'row' | 'issue' | 'missing'; result: string; text: string; detail: string }
export interface LifeStoreCall {
  content: string;
  metadata: { summary: string; keywords: string[]; domain: string; category: 'insight'; importance: 'high' | 'medium'; tags: string[]; source: string };
}

/** Every finding learning lands in one domain, so `knowledge_list {filters: {domain}}` finds them all. */
export const FINDING_DOMAIN = 'pr-findings';
export const FINDING_TAGS = ['life:gotcha', 'pr-finding'];

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Stable across runs and machines: the kind, the result and the text with whitespace folded. */
export function findingKey(kind: Finding['kind'], result: string, text: string, detail = ''): string {
  return `f-${sha256([kind, result, text.replace(/\s+/g, ' ').trim(), detail.replace(/\s+/g, ' ').trim()].join('\n')).slice(0, 10)}`;
}

/** A returned file is untrusted: terminal escapes and carriage returns never reach stdout. */
const stripControl = (s: string): string => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

function finding(kind: Finding['kind'], result: string, rawText: string, rawDetail: string): Finding {
  const text = stripControl(rawText);
  const detail = stripControl(rawDetail);
  return { key: findingKey(kind, result, text, kind === 'issue' ? detail : ''), kind, result, text, detail };
}

/** Spec 11.3 step 3: the rows that are not pass, the issues and the missing evidence, in file order, each once. */
export function findingsOf(p: Pick<ParsedValidation, 'requirements' | 'issues' | 'missing_evidence'>): Finding[] {
  const all: Finding[] = [];
  for (const r of p.requirements) {
    if (r.result !== 'pass') all.push(finding('row', r.result, r.text, r.reason));
  }
  for (const i of p.issues) {
    const detail = [i.expected && `expected ${i.expected}`, i.actual && `actual ${i.actual}`, i.evidence && `seen in ${i.evidence}`].filter(Boolean).join('; ');
    all.push(finding('issue', i.severity, i.title, detail));
  }
  for (const m of p.missing_evidence) all.push(finding('missing', 'missing', m, ''));
  return all.filter((f, n) => all.findIndex(x => x.key === f.key) === n);
}

/** Spec 11.3: the learning a finding becomes; the skill rewrites content and summary as a class of gap before running it. */
export function lifeStoreCall(f: Finding, source: string, blockingSeverities: Set<string>): LifeStoreCall {
  const words = [...new Set(`${f.text} ${f.detail}`.toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g) ?? [])]
    .filter(w => w !== 'pr-finding' && w.length <= 40);
  const high = f.kind === 'row' ? f.result === 'fail' : f.kind === 'issue' && blockingSeverities.has(f.result);
  const content = `Review finding (${f.kind} ${f.result}): ${f.text}${f.detail ? `. ${f.detail}` : ''}`;
  return {
    content: content.slice(0, 5000),
    metadata: {
      summary: (f.text.trim() || f.kind).slice(0, 200),
      keywords: ['pr-finding', ...words].slice(0, 15),
      domain: FINDING_DOMAIN, category: 'insight', importance: high ? 'high' : 'medium',
      tags: [...FINDING_TAGS], source,
    },
  };
}

export const VALIDATIONS_DIR = 'validations';

export interface FeedbackOptions {
  root: string; file: string; packetId?: string; mark?: string[]; json?: boolean;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: () => Date;
}
export interface FeedbackRun { exitCode: number; lines: string[]; info: string[] }

/** Spec 11.3 step 2: one copy per distinct content; its sidecar keeps the packet's hashes at that moment. */
function keepCopy(o: Opened, raw: string, meta: Record<string, unknown>, now: Date): { name: string; fresh: boolean } {
  const dir = join(o.dir, VALIDATIONS_DIR);
  const h = sha256(raw);
  const suffix = `-${h.slice(0, 8)}.md`;
  const old = existsSync(dir) ? readdirSync(dir).find(n => n.endsWith(suffix) && readFileSync(join(dir, n), 'utf-8') === raw) : undefined;
  if (old) return { name: old, fresh: false };
  mkdirSync(dir, { recursive: true });
  const name = `${now.toISOString().replace(/[:.]/g, '-')}${suffix}`;
  writeFileSync(join(dir, name), raw);
  writeFileSync(join(dir, name.replace(/\.md$/, '.json')), `${JSON.stringify({ schema: 'kg-pr-feedback/1', sha256: h, copied_at: now.toISOString(), ...meta }, null, 2)}\n`);
  return { name, fresh: true };
}

export async function runFeedback(v: FeedbackOptions): Promise<FeedbackRun> {
  if (!existsSync(v.file)) return { exitCode: 2, lines: [`feedback: ${v.file} does not exist`], info: [] };
  let o: Opened;
  try { o = await openPacket({ root: v.root, packetId: v.packetId, sessionId: v.sessionId, userFile: v.userFile, env: v.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, lines: e.lines, info: [] }; throw e; }
  const info = [...o.notes];
  const name = o.set.set.step_prompts.validate;
  const out = name ? o.set.roles[name]?.output : undefined;
  if (!name || !out) return { exitCode: 4, lines: ['K1 template: set.json names no validate step prompt with an output block'], info };
  const raw = readFileSync(v.file, 'utf-8');
  // a host's file may carry no ids: no row is required (spec 11.3, last paragraph)
  const parsed = parseValidation(raw, out, []);
  if (!parsed.ok) return { exitCode: 4, lines: [`feedback: ${v.file} does not parse; nothing was copied or stored:`, ...parsed.problems.map(p => `  ${p}`)], info };
  const findings = findingsOf(parsed);
  const mark = v.mark ?? [];
  const unknown = mark.filter(k => !findings.some(f => f.key === k));
  if (unknown.length) return { exitCode: 2, lines: [`feedback: no finding of ${v.file} has the key ${unknown.join(', ')} | fix: use the keys kg pr feedback ${v.file} lists`], info };
  const status = tighten(parsed, out);
  const remote = String(getSetting(o.settings, 'pr.remote'));
  let diff = '';
  try { diff = diffHash(o.project.projectDir, remote, o.packet.target).hash; }
  catch (e) { info.push(`info: the copy records no diff hash: ${(e as Error).message.split('\n')[0]}`); }
  const beadSha = o.packet.mode === 'full' ? o.model?.bead?.contentSha256 ?? null : null;
  const copy = keepCopy(o, raw, { from: v.file, diff_hash: diff, packet_hash: packetHash(o, beadSha), status, model_status: parsed.model_status }, v.now?.() ?? new Date());
  if (mark.length) {
    o.packet.feedback_marked = [...new Set([...o.packet.feedback_marked, ...mark])];
    writePacket(o.dir, o.packet);
  }
  const open = findings.filter(f => !o.packet.feedback_marked.includes(f.key));
  const blocking = new Set((out.issues?.severities ?? []).filter(s => s.blocking).map(s => s.key));
  const calls = open.map(f => lifeStoreCall(f, `code-review:${o.packet.change.url || `packet:${o.packet.id}`}`, blocking));
  if (v.json) {
    return { exitCode: 0, lines: [JSON.stringify({ status, model_status: parsed.model_status, copy: join(VALIDATIONS_DIR, copy.name), findings: open, life_store: calls }, null, 2)], info };
  }
  const lines = [
    `feedback: ${status} (the file said ${parsed.model_status}), ${findings.length} finding(s), ${findings.length - open.length} marked`,
    `${copy.fresh ? 'copied to' : 'already in'} ${join(o.dir, VALIDATIONS_DIR, copy.name)}`,
    ...open.map(f => `  ${f.key} ${f.kind} ${f.result}: ${f.text}${f.detail ? ` (${f.detail})` : ''}`),
  ];
  if (open.length) {
    lines.push(
      `after storing them: kg pr feedback '${v.file.replace(/'/g, "'\\''")}' --mark ${open.map(f => f.key).join(',')}`,
      'one learning per finding: rewrite content and summary as the class of gap to cover next time, then run:',
      ...calls.map(c => `life_store ${JSON.stringify(c)}`),
    );
  }
  return { exitCode: 0, lines, info };
}
