/**
 * The umbrella close through a reviewed coverage table (Epic knowle-quswalr). This module holds the table parser, the checks
 * U1 to U8 that run before any reviewer starts, the files the reviewer reads, and `coverageCloseProof`, which the close check
 * (src/close-gate.ts) calls. It never closes a bead: the one close path is the client's close check (BR-10).
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { git } from './diff-hash.js';
import { ciConclusion } from './evidence.js';
import { beadDoneState, readJsonDir } from '../promises.js';
import { listRecords, runReview, normalizeText, type ReviewRecord, type ReviewRun } from './agent-review.js';
import { listPackets } from './packet-store.js';
import { sha256Hex } from './diff-hash.js';
import type { LoadedSettings } from './settings.js';
import type { TemplateSet } from './templates.js';
import { healthyDaemonUrl, readBeadFromSync } from './bead.js';
import type { ProjectInfo } from '../project.js';
import { daemonLimit } from '../links/daemon-limit.js';

export interface CoverageRow { n: number; item: string; by: string; verdict: string; proof: string }
export interface Decision { id?: string; sync_id: string; summary: string; content: string }
export interface CoverageProject { kgDir: string; projectDir: string }

const CELLS = ['item', 'verdict', 'by', 'proof'] as const;
const strip = (s: string): string => s.replace(/\*\*|`/g, '').trim();
const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

/** The first Markdown table whose header holds the cells item, verdict, by and proof (any order, any case, other columns allowed). */
export function parseCoverageTable(text: string): { rows: CoverageRow[]; found: boolean } {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) continue;
    const head = cellsOf(lines[i]).map(c => strip(c).toLowerCase());
    if (!CELLS.every(c => head.includes(c))) { while (i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) i++; continue; }
    const at = (c: string): number => head.indexOf(c);
    const rows: CoverageRow[] = [];
    for (let j = i + 1; j < lines.length && lines[j].trim().startsWith('|'); j++) {
      const cells = cellsOf(lines[j]);
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue; // the separator row
      rows.push({ n: rows.length + 1, item: strip(cells[at('item')] ?? ''), by: strip(cells[at('by')] ?? ''), verdict: strip(cells[at('verdict')] ?? '').toLowerCase(), proof: strip(cells[at('proof')] ?? '') });
    }
    return { rows, found: true };
  }
  return { rows: [], found: false };
}

interface Bead { ref: string; status: string; tags: string[]; blocked_by: string[]; content: string }
function beadsOf(kgDir: string): Map<string, Bead> {
  const m = new Map<string, Bead>();
  for (const f of readJsonDir(join(kgDir, 'sync', 'chunks'))) {
    if (typeof f.issue_ref !== 'string' || !f.issue_ref || f.issue_ref.includes('/')) continue;
    m.set(f.issue_ref, {
      ref: f.issue_ref, status: String(f.issue_status ?? ''), content: String(f.content ?? ''),
      tags: Array.isArray(f.tags) ? f.tags.map(String) : [], blocked_by: Array.isArray(f.blocked_by) ? f.blocked_by.map(String) : [],
    });
  }
  return m;
}

/** The refs of the non-step beads in `blocked_by`, sorted. */
export function childrenOf(kgDir: string, umbrella: string): string[] {
  return [...new Set((beadsOf(kgDir).get(umbrella)?.blocked_by ?? []).filter(r => r && !r.includes('/')))].sort();
}

export function decisionsFromSync(kgDir: string): Decision[] {
  return readJsonDir(join(kgDir, 'sync', 'chunks')).filter(f => f.category === 'decision' && typeof f.sync_id === 'string')
    .map(f => ({ sync_id: String(f.sync_id), summary: String(f.summary ?? ''), content: String(f.content ?? '') }));
}


/**
 * The decisions the KG service knows (`knowledge_list`, category decision: `id` and `sync_id`; the list holds no text, so the text comes from
 * the sync folder by sync id). null when no healthy service of this project answers: the service is never started here.
 */
export async function decisionsFromDaemon(project: Pick<ProjectInfo, 'kgDir' | 'projectId'>, sessionId: string): Promise<Decision[] | null> {
  const url = await healthyDaemonUrl(project);
  if (!url) return null;
  try {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'knowledge_list', params: { filters: { category: 'decision' }, limit: 100000, client_session_id: sessionId }, id: 1 }),
      signal: daemonLimit(project, 10_000),
    });
    const body = await res.json() as { result?: { chunks?: Array<{ id?: string; sync_id?: string; summary?: string }> }; error?: unknown };
    if (body.error || !Array.isArray(body.result?.chunks)) return null;
    const text = new Map(decisionsFromSync(project.kgDir).map(d => [d.sync_id, d.content]));
    return body.result.chunks.filter(c => typeof c.sync_id === 'string').map(c => ({ id: c.id, sync_id: c.sync_id as string, summary: c.summary ?? '', content: text.get(c.sync_id as string) ?? '' }));
  } catch { return null; }
}

/**
 * The `[EV-n]` ids the Markdown files of a packet folder hold (the output contract and the proof file list them), in the order of
 * the first sight. The folder is read by extension, not by file name: src/pr names no template file (pr-no-literal-test).
 */
function packetEvIds(dir: string): string[] {
  const ids: string[] = [];
  let names: string[] = [];
  try { names = readdirSync(dir).filter(n => n.endsWith('.md')).sort(); } catch { return ids; }
  for (const f of names) {
    for (const m of readFileSync(join(dir, f), 'utf-8').matchAll(/\[(EV-\d+)\]/g)) if (!ids.includes(m[1])) ids.push(m[1]);
  }
  return ids;
}

/** The EV ids of every packet of this machine whose bead is `ref`, or null when it has no packet here (an abandoned packet counts too). */
function evIdsOfChild(kgDir: string, ref: string): string[] | null {
  const mine = listPackets(kgDir).filter(e => e.packet?.bead?.ref === ref);
  if (mine.length === 0) return null;
  const ids: string[] = [];
  for (const e of mine) for (const id of packetEvIds(e.dir)) if (!ids.includes(id)) ids.push(id);
  return ids;
}

/** A word of a proof cell that is a path in a machine temp folder (quotes around it removed). */
const TEMP_PATH = /^(\/private)?\/(tmp|var\/folders)\//;
const tempPathIn = (proof: string): string | undefined => proof.split(/\s+/).map(w => w.replace(/^["'`]+|["'`,;.]+$/g, '')).find(w => TEMP_PATH.test(w));

export interface CoverageCheck { problems: string[]; info: string[]; rows: CoverageRow[]; children: string[]; commit: string; decisions: Decision[] }

/** A bead word of a `by` cell: the full ref or the short part after the project prefix. */
function resolve(word: string, beads: Map<string, Bead>): string | null {
  if (beads.has(word)) return word;
  const hits = [...beads.keys()].filter(r => r.endsWith(`-${word}`));
  return hits.length === 1 ? hits[0] : null;
}
const wordsOf = (by: string): string[] => by.split(/[^A-Za-z0-9-]+/).filter(w => w && !/^-+$/.test(w));

function refsTrailerWords(projectDir: string, commit: string, ref: string): boolean {
  const r = git(projectDir, ['log', commit, '-E', '-i', `--grep=${ref}`, '--format=%(trailers:key=Refs,valueonly,separator=%x20)%x1e']);
  if (r.status !== 0) return false;
  const want = ref.toLowerCase();
  return r.stdout.split('\x1e').some(block => block.split(/[\s,]+/).filter(Boolean).some(w => { const x = w.toLowerCase(); return x === want || x.startsWith(`${want}/`); }));
}

/** The checks U1 to U8 of the coverage rules (BR-1 to BR-6). `decisions: null` = the KG service was not reachable; the sync folder is read instead. */
export function checkCoverage(o: { project: CoverageProject; umbrella: string; table: string; commit: string; ci: string | null; decisions: Decision[] | null }): CoverageCheck {
  const { kgDir, projectDir } = o.project;
  const problems: string[] = [];
  const info: string[] = [];
  const bad = (rule: string, where: string, reason: string, fix: string): void => { problems.push(`${rule} ${where}: ${reason} | fix: ${fix}`); };
  const beads = beadsOf(kgDir);
  const children = childrenOf(kgDir, o.umbrella);
  const { rows, found } = parseCoverageTable(o.table);
  const serviceDown = o.decisions === null;
  const decisions = o.decisions ?? decisionsFromSync(kgDir);
  const rowName = (r: CoverageRow): string => `row ${r.n}`;

  if (!found) bad('U1', 'table', 'no table with the cells item, verdict, by and proof', 'write the coverage as a Markdown table whose header has the cells item, verdict, by and proof');
  if (!beads.has(o.umbrella)) bad('U6', o.umbrella, 'no such bead in the sync folder', 'give the umbrella bead ref');
  else if (children.length === 0) bad('U6', o.umbrella, 'the umbrella has no child (blocked_by lists no bead)', 'list the beads that did its work in blocked_by before the review');

  const named = new Set<string>(); // children named in a fixed row, done or not: a not-done child is U3's, not U6's
  for (const r of rows) {
    if (!['fixed', 'ruled', 'moved'].includes(r.verdict)) { bad('U2', rowName(r), `the verdict "${r.verdict}" is not fixed, ruled or moved`, 'split it into a fixed row and a moved row'); continue; }
    const rule = r.verdict === 'fixed' ? 'U3' : r.verdict === 'ruled' ? 'U4' : 'U5';
    const temp = tempPathIn(r.proof);
    if (temp) bad(rule, rowName(r), `the proof cell names a machine temp path (${temp})`, "attach the file to the child's packet (kg change evidence attach) or cite a committed test");
    if (r.proof.includes('<proof>')) bad(rule, rowName(r), 'the proof cell still holds <proof>', 'replace it with an EV id or a committed test');
    const words = wordsOf(r.by);
    if (r.verdict === 'fixed') {
      const checked: string[] = []; // the children of this row that passed the checks below
      if (words.length === 0) { bad('U3', rowName(r), 'a fixed row names no bead in the by cell', 'name the child bead that did the work'); continue; }
      for (const w of words) {
        const ref = resolve(w, beads);
        if (!ref) { bad('U3', rowName(r), `${w} is no known bead (no full or short ref matches it)`, 'write the ref of a child of the umbrella'); continue; }
        if (!children.includes(ref)) { bad('U3', rowName(r), `${ref} is not a child of ${o.umbrella}`, `add ${ref} to blocked_by before the review`); continue; }
        named.add(ref);
        const st = beadDoneState(kgDir, ref);
        if (!st.done) { bad('U3', rowName(r), `${ref} is not done (${st.text})`, `finish and close ${ref} with proof, then check again`); continue; }
        checked.push(ref);
      }
      // the EV ids of the proof cell must be EV rows of a named child's packet on this machine
      const wanted = [...new Set(r.proof.match(/\bEV-\d+\b/g) ?? [])];
      if (wanted.length) {
        const known = new Map<string, string[]>();
        for (const ref of checked) {
          const ids = evIdsOfChild(kgDir, ref);
          if (ids) known.set(ref, ids); else info.push(`info: ${rowName(r)}: ${ref} has no packet on this machine; its EV ids are not checked`);
        }
        if (known.size) for (const id of wanted) {
          if (![...known.values()].some(ids => ids.includes(id))) bad('U3', rowName(r), `${id} is no EV row of the packet of ${[...known.keys()].join(', ')}`, 'cite an EV row of that packet');
        }
      }
    } else if (r.verdict === 'ruled') {
      const m = /decision\s+([0-9a-f]{8,})/i.exec(r.proof);
      if (!m) { bad('U4', rowName(r), 'a ruled row has no "decision <id>" in the proof cell', 'write decision <the first 8 or more hex characters of the decision id>'); continue; }
      const id = m[1].toLowerCase();
      const hit = decisions.some(d => d.sync_id.toLowerCase().startsWith(id) || (d.id ?? '').toLowerCase().startsWith(id));
      if (!hit) bad('U4', rowName(r), `decision ${id} matches no decision${serviceDown ? ' by sync id (the KG service is not running, so printed ids are not known)' : ''}`, serviceDown ? "start the KG service (any KG tool call starts it) or write the decision's sync id" : 'write the id of an existing decision');
    } else {
      if (words.length === 0) { bad('U5', rowName(r), 'a moved row names no bead in the by cell', 'name the bead the work moved to'); continue; }
      for (const w of words) {
        const ref = resolve(w, beads);
        if (!ref) bad('U5', rowName(r), `${w} is no known bead`, 'name an existing bead the work moved to');
        else if (children.includes(ref)) bad('U5', rowName(r), `${ref} is a child of ${o.umbrella}, so the row is a fixed row`, 'make it a fixed row, or name another bead');
        else if (beads.get(ref)?.status === 'closed') {
          const st = beadDoneState(kgDir, ref);
          if (!st.done) bad('U5', rowName(r), `${ref} is closed and not done (${st.text})`, 'name an open bead the work moved to, or make it a ruled row with a decision');
        }
      }
    }
  }
  if (found) for (const c of children) {
    if (!named.has(c)) bad('U6', c, 'the child is named in no fixed row', 'name it in a row, or take it out of blocked_by before the review');
  }

  // U7: the integration commit and each child's commit
  let commit = o.commit;
  const resolved = /^[0-9a-fA-F]{7,40}$/.test(o.commit) ? git(projectDir, ['rev-parse', '--verify', '--quiet', `${o.commit}^{commit}`]) : null;
  if (!resolved || resolved.status !== 0) bad('U7', `commit ${o.commit}`, 'the integration commit does not resolve in this repository', 'fetch it (git fetch), then check again');
  else {
    commit = resolved.stdout.trim();
    for (const c of children) {
      const tags = beads.get(c)?.tags ?? [];
      if (tags.includes('closed-elsewhere') || tags.includes('closed-umbrella')) { info.push(`info: ${c} not looked up (${tags.includes('closed-elsewhere') ? 'closed elsewhere' : 'closed as an umbrella'})`); continue; }
      if (!refsTrailerWords(projectDir, commit, c)) bad('U7', c, `no commit reachable from ${commit.slice(0, 7)} names it in a Refs trailer`, `merge its change before ${commit.slice(0, 7)}, or give the commit that holds it`);
    }
  }
  // U8: the CI capture names the commit
  const short = commit.slice(0, 7).toLowerCase();
  if (o.ci === null || !o.ci.trim()) bad('U8', 'CI capture', 'the capture is missing or empty', 'save the CI run output (for example gh run view <id> --exit-status --json databaseId,workflowName,headSha,conclusion) and pass it with --ci');
  else if (!o.ci.toLowerCase().includes(short)) bad('U8', 'CI capture', `the capture does not hold the commit's first 7 characters (${short})`, `capture the CI run of ${short}`);
  else {
    const c = ciConclusion(o.ci);
    if (c !== undefined && c !== 'success') bad('U8', 'CI capture', c === null ? 'the capture names no result of the CI run' : c === '' ? 'the captured CI run has not finished' : `the captured CI run ended ${c}`, `capture the green CI run of ${short}`);
  }

  return { problems, info, rows, children, commit, decisions };
}

/** A coverage record's own fields (kind `coverage`): what the close check compares with the umbrella now. */
export type CoverageRecord = ReviewRecord & { coverage: { umbrella: string; children: string[]; commit: string; ci_sha256: string; bead_sha256: string } };

export interface CoverageProof { id12?: string; why?: string }

/**
 * BR-8, BR-9: the proof a close of an umbrella can carry instead of the person's consent. `id12` when the newest verdict record of
 * source `umbrella <ref>` says pass and converged, covers the same sorted children and the same umbrella text as now; else `why` (the reason line).
 */
export function coverageCloseProof(kgDir: string, ref: string, children: string[]): CoverageProof {
  const mine = listRecords(kgDir).filter(r => r.schema === 'kg-review/1' && r.kind === 'coverage' && r.source === `umbrella ${ref}` && r.status !== 'error') as CoverageRecord[];
  if (mine.length === 0) return { why: `no coverage review of ${ref}` };
  const newest = mine.reduce((a, b) => (b.finished_at > a.finished_at || (b.finished_at === a.finished_at && b.status === 'fail') ? b : a));
  if (newest.status !== 'pass') return { why: `the newest coverage review of ${ref} says ${newest.status}` };
  // a pass with an open MEDIUM exits 0 but is "Converged: no": it does not close the umbrella
  if (newest.converged !== true) return { why: `the newest coverage review of ${ref} did not converge | fix: kg change coverage review again` };
  const was = [...(newest.coverage?.children ?? [])].sort();
  const now = [...children].sort();
  if (was.join() !== now.join()) {
    const detail = was.length !== now.length ? `the coverage review covered ${was.length} children, blocked_by now lists ${now.length}`
      : `the coverage review covered ${was.join(', ')}, blocked_by now lists ${now.join(', ')}`;
    return { why: detail };
  }
  const bead = readBeadFromSync(kgDir, ref);
  if (!bead || bead.contentSha256 !== newest.coverage?.bead_sha256) return { why: "the umbrella's text changed since the coverage review" };
  return { id12: newest.sha256.replace(/^sha256:/, '').slice(0, 12) };
}

const closeLineOf = (content: string): string => [...content.matchAll(/^Closed by .+$/gm)].pop()?.[0] ?? 'no close line';

/** The reviewer's CHILDREN.md: per child its ref, title, status, close line, change address (when its packet is here) and Epic. */
function childrenFile(project: CoverageProject, children: string[]): string {
  const beads = beadsOf(project.kgDir);
  const packets = listPackets(project.kgDir);
  return children.map(c => {
    const b = beads.get(c);
    const read = readBeadFromSync(project.kgDir, c);
    const urls = packets.filter(e => e.packet?.bead?.ref === c).map(e => e.packet?.change?.url ?? '').filter(Boolean);
    return [`## ${c}`, `Title: ${read?.title ?? ''}`, `State: ${b?.status ?? 'missing'}`, `Close line: ${closeLineOf(b?.content ?? '')}`,
      ...(urls.length ? [`Change: ${urls.join(', ')}`] : []), '', 'Epic:', read?.content ?? '', ''].join('\n');
  }).join('\n');
}

/** The reviewer's DECISIONS.md: for each decision a ruled row names, both ids, the summary and the text. */
function decisionsFile(rows: CoverageRow[], decisions: Decision[], fromSync: Decision[]): string {
  const text = new Map(fromSync.map(d => [d.sync_id, d.content]));
  const seen = new Set<string>();
  const blocks: string[] = [];
  for (const r of rows.filter(x => x.verdict === 'ruled')) {
    const id = /decision\s+([0-9a-f]{8,})/i.exec(r.proof)?.[1]?.toLowerCase();
    const d = id ? decisions.find(x => x.sync_id.toLowerCase().startsWith(id) || (x.id ?? '').toLowerCase().startsWith(id)) : undefined;
    if (!d || seen.has(d.sync_id)) continue;
    seen.add(d.sync_id);
    blocks.push([`## decision ${d.sync_id}`, `Printed id: ${d.id ?? '(not known: the KG service was not running)'}`, `Ruling: ${d.summary}`, '', d.content || text.get(d.sync_id) || '', ''].join('\n'));
  }
  return blocks.length ? blocks.join('\n') : 'No ruled row names a decision.\n';
}

/**
 * `kg change coverage review` after the checks passed: the reviewer reads the umbrella text, the table plus its Integration block,
 * the CI capture, the children and the decisions; the verdict record binds the table text and, in `coverage`, what the close check compares.
 */
export async function runCoverageReview(o: {
  project: CoverageProject; settings: LoadedSettings; set: TemplateSet; umbrella: string; table: string; check: CoverageCheck; ci: string;
  runner?: string; answers?: Record<string, string>; rulings?: Record<string, string>; decisions?: Array<{ id?: string; sync_id: string }>; env?: NodeJS.ProcessEnv; now?: () => Date;
}): Promise<ReviewRun> {
  const bead = readBeadFromSync(o.project.kgDir, o.umbrella);
  if (!bead) return { exitCode: 2, lines: [`bead ${o.umbrella} is not in the sync folder | fix: give the umbrella bead ref`], record: null };
  const ciHash = sha256Hex(o.ci);
  const text = `${normalizeText(o.table)}\n\n## Integration\nCommit: ${o.check.commit}\nCI capture sha256: ${ciHash}\n`;
  const r = await runReview({
    kgDir: o.project.kgDir, settings: o.settings, set: o.set, kind: 'coverage', text, epic: bead.content, source: `umbrella ${o.umbrella}`,
    runner: o.runner, answers: o.answers, rulings: o.rulings, decisions: o.decisions, env: o.env, now: o.now,
    extraFiles: { 'CI.txt': o.ci, 'CHILDREN.md': childrenFile(o.project, o.check.children), 'DECISIONS.md': decisionsFile(o.check.rows, o.check.decisions, decisionsFromSync(o.project.kgDir)) },
    coverage: { umbrella: o.umbrella, children: o.check.children, commit: o.check.commit, ci_sha256: ciHash, bead_sha256: bead.contentSha256 },
  });
  if (r.exitCode === 0 && r.record?.converged === true) r.lines.push(`next: issue_close on ${o.umbrella} closes it with no consent (coverage review ${r.record.sha256.replace(/^sha256:/, '').slice(0, 12)})`);
  return r;
}

/** The `| Item | Verdict | By | Proof |` frame of `kg change coverage new` (R-11): one fixed row per child of the umbrella, in `childrenOf` order. */
export function coverageFrame(project: CoverageProject, umbrella: string): { lines: string[]; code: number } {
  const beads = beadsOf(project.kgDir);
  if (!beads.has(umbrella)) return { lines: [`U6 ${umbrella}: no such bead in the sync folder | fix: give the umbrella bead ref`], code: 1 };
  const children = childrenOf(project.kgDir, umbrella);
  if (children.length === 0) return { lines: [`U6 ${umbrella}: the umbrella has no child (blocked_by lists no bead) | fix: list the beads that did its work in blocked_by before the review`], code: 1 };
  const lines: string[] = [];
  if (/^\s*\d+\./m.test(beads.get(umbrella)?.content ?? '')) lines.push(`note: ${umbrella} lists numbered items; this frame has one row per child, not per item`);
  lines.push('| Item | Verdict | By | Proof |', '|---|---|---|---|');
  for (const c of children) {
    const title = (readBeadFromSync(project.kgDir, c)?.title ?? c).replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ');
    const ev = evIdsOfChild(project.kgDir, c) ?? [];
    lines.push(`| ${title} | fixed | ${c} | ${ev.length ? ev.join(', ') : '<proof>'} |`);
  }
  return { lines, code: 0 };
}
