/**
 * A scratch project that adopted the PR flow: git repo with a bare origin, KG config,
 * shared settings with a pr section, a Makefile and test files, an architecture module.
 * HOME is a temp folder and CLAUDE_CODE_SESSION_ID is empty, so beads are read from the
 * sync folder and no real settings or daemon are touched.
 */
import { mkdirSync, writeFileSync, readFileSync, cpSync, readdirSync, rmSync, mkdtempSync, realpathSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import './no-model.js';
import { makeRepo, gitc, commitAll, GIT_ENV, type ScratchRepo } from './pr-git.js';
import { sha256Hex } from '../../src/pr/diff-hash.js';
import { setupSettings } from '../../src/pr/setup.js';
import { discoverProject, type ProjectInfo } from '../../src/project.js';
import { loadSettings, getSetting, type LoadedSettings } from '../../src/pr/settings.js';
import { activeTemplateSet, loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../../src/pr/templates.js';

const REPO = new URL('../..', import.meta.url).pathname;
export const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
export const CLI = join(REPO, 'src', 'cli.ts');

export interface CmdOut { status: number | null; out: string; errOut: string }

export interface PrProjectFixture {
  repo: ScratchRepo; root: string; kgDir: string; home: string; env: NodeJS.ProcessEnv;
  kg(args: string[], input?: string): CmdOut;
  project(): ProjectInfo; settings(): LoadedSettings; set(): TemplateSet;
  cleanup(): void;
}

export interface ProjectOptions {
  prefix?: string;
  /** Merged into the pr section of the shared settings (top-level keys replaced). */
  shared?: Record<string, unknown>;
  /** Copy the shipped set to .knowledge-graph/pr-templates/, edit it, commit it on main. */
  editTemplates?: (dir: string) => void;
}

export function makePrProject(opts: ProjectOptions = {}): PrProjectFixture {
  const repo = makeRepo(opts.prefix ?? 'kg-pr-fx-');
  const root = repo.root;
  const kgDir = join(root, '.knowledge-graph');
  mkdirSync(kgDir, { recursive: true });
  writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'fixture', project_name: 'fixture' }));
  setupSettings(root);
  const path = join(kgDir, 'settings.json');
  const s = JSON.parse(readFileSync(path, 'utf-8'));
  // the built-in points stop for the owner; the fixture's users test the gate, not approvals, so their project says `agent`
  s.pr.approvals = { epic: 'agent', output: 'agent', handover: 'agent', release: 'agent' };
  Object.assign(s.pr, opts.shared);
  writeFileSync(path, JSON.stringify(s, null, 2));
  if (opts.editTemplates) {
    const dir = join(kgDir, 'pr-templates');
    cpSync(shippedTemplatesDir(), dir, { recursive: true });
    opts.editTemplates(dir);
  }
  mkdirSync(join(root, 'lib'), { recursive: true });
  mkdirSync(join(root, 'test'), { recursive: true });
  mkdirSync(join(root, 'docs', 'architect', 'M01-export'), { recursive: true });
  writeFileSync(join(root, 'lib', 'export.dart'), 'void exportInvoices() {}\n');
  writeFileSync(join(root, 'test', 'export_test.dart'), "test('exports selected invoices', () {});\ntest('rejects 501 invoices', () {});\n");
  writeFileSync(join(root, 'Makefile'), 'gate:\n\t@echo gate $(TEST)\nfail:\n\t@exit 1\n');
  writeFileSync(join(root, 'docs', 'architect', 'arch-kit.yaml'), 'title: fixture\n');
  writeFileSync(join(root, 'docs', 'architect', 'M01-export', 'module.yaml'), 'id: M01\nname: "Export"\nowns:\n  - "lib/**"\n');
  writeFileSync(join(root, 'docs', 'architect', 'M01-export', 'contract.yaml'), 'module: M01\n');
  commitAll(root, 'kg project');
  gitc(root, 'push', '-q', 'origin', 'main');
  return bindProject(repo);
}

/** The project fixture object for a scratch repo that already holds the project (a fresh build or a copy of one). */
function bindProject(repo: ScratchRepo): PrProjectFixture {
  const root = repo.root;
  const kgDir = join(root, '.knowledge-graph');
  const home = join(repo.tmp, 'home');
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, ...GIT_ENV, HOME: home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
  const userFile = join(home, '.knowledge-graph', 'knowledge.json');
  const fx: PrProjectFixture = {
    repo, root, kgDir, home, env,
    kg: (args, input) => {
      const r = spawnSync(TSX, [CLI, ...args], { cwd: root, env, encoding: 'utf-8', input });
      return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' };
    },
    project: () => discoverProject(root) as ProjectInfo,
    settings: () => loadSettings({ projectRoot: root, userFile, env: {} }),
    set: () => activeTemplateSet(root, getSetting(fx.settings(), 'pr.gate.modes')).set as TemplateSet,
    cleanup: () => repo.cleanup(),
  };
  return fx;
}

/** The issue_approval JSON the daemon writes (spec 8.4) for `content`. */
export function approvalFor(content: string, by = 'Kiet'): string {
  return JSON.stringify({ by, at: '2026-12-09T03:10:00Z', content_sha256: sha256Hex(content) });
}

/** A bead as the daemon exports it: `.knowledge-graph/sync/chunks/<ref>.json`; `approvedBy` adds a valid approval. */
export function writeBead(kgDir: string, ref: string, title: string, description: string, version = 1, approvedBy?: string, reviewed = true): void {
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  const content = description.trim() ? `${title}\n\n${description.trim()}` : title;
  // Epic knowle-mpwa6d9: a fixture Epic counts as reviewed (a passing record of this text) unless the test says otherwise
  if (reviewed) { const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet; fakeReview(kgDir, 'epic', epicOf(set, title, description.trim())); }
  writeFileSync(join(kgDir, 'sync', 'chunks', `${ref}.json`), JSON.stringify({
    sync_id: ref, version, content_hash: '', content, summary: title, domain: 'issues', category: 'issue',
    importance: 'medium', layer: 'core-knowledge', keywords: [], entities: [], tags: [], lifecycle: 'active',
    source: 'prompt', created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-09T00:00:00Z',
    issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
    issue_approval: approvedBy ? approvalFor(content, approvedBy) : '',
  }, null, 2));
}

import { createPacket, packetsDir, writePacket, readPacket, openPacket, type RelatedEntry } from '../../src/pr/packet-store.js';
import { readBead } from '../../src/pr/bead.js';
import { effectiveModes, type RoleSection } from '../../src/pr/templates.js';
import { renderDocument, type FillValue, type ItemSpec } from '../../src/pr/render.js';
import { captureRun, syncEvidence } from '../../src/pr/evidence.js';
import { writeRecord, textHash, epicKeyOfText, type ReviewKind } from '../../src/pr/agent-review.js';
import { epicText } from '../../src/pr/render.js';
import { fileDeclaring } from '../../src/pr/templates.js';

/** A passing review record for `text`, as if the reviewer had run (Epic knowle-mpwa6d9): tests that open packets or commit need one. */
export function fakeReview(kgDir: string, kind: ReviewKind, text: string, status: 'pass' | 'fail' | 'needs_review' | 'error' = 'pass'): void {
  const now = new Date().toISOString();
  writeRecord(kgDir, { schema: 'kg-review/1', kind, sha256: textHash(text), status, model_status: status, findings: [], text: '', error: null, source: 'fixture',
    runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: now, finished_at: now });
}
/** A review record of an Epic FILE (first line "# T"), with its Epic key, as `kg change epic review --file` writes it. */
export function fakeFileReview(kgDir: string, text: string, status: 'pass' | 'fail' | 'needs_review' = 'pass', finishedAt = new Date().toISOString()): void {
  const roles = (loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet).roles.EPIC;
  writeRecord(kgDir, { schema: 'kg-review/1', kind: 'epic', sha256: textHash(text), epic_key: epicKeyOfText(text, roles), status, model_status: status, findings: [], text: '', error: null, source: 'fixture file',
    runner: 'claude', launcher: 'claude', model: 'opus', prompt_sha256: '0'.repeat(64), kg_version: 'test', started_at: finishedAt, finished_at: finishedAt });
}
/** The Epic text of a bead, as the reviewer and the record read it. */
export function epicOf(set: TemplateSet, title: string, description: string): string { return epicText(set.roles[set.set.bead], title, description); }
/** Records for the Epic and the output contract of a packet fixture's current texts. */
export function fakeReviews(g: { kgDir: string; dir: string }, set: TemplateSet, bead: { title: string; description: string }): void {
  fakeReview(g.kgDir, 'epic', epicOf(set, bead.title, bead.description));
  const out = fileDeclaring(set, 'requirements');
  if (out) fakeReview(g.kgDir, 'output', readFileSync(join(g.dir, `${out}.md`), 'utf-8'));
}

const it = (id: string, text: string, refs: string[] = [], checked?: boolean): ItemSpec => ({ id, text, refs, checked });
/** A commit message that names the bead in a `Refs:` trailer (links 6.1, rule B5). */
export function withRefs(subject: string, ref: string): string {
  return `${subject}\n\nRefs: ${ref}`;
}

export const FIX_TITLE = 'Bulk invoice export';
export const BEAD_REF = 'upcozm-fix0001';
export function fixItems(): Record<string, ItemSpec[]> {
  return {
    business_rules: [it('BR-1', 'Only accessible invoices can be exported.'), it('BR-2', 'Maximum 500 invoices per export.'), it('BR-3', 'Audit trail must be preserved.')],
    acceptance_criteria: [it('AC-1', 'A customer can export selected invoices in one go.'), it('AC-2', 'An export of up to 500 invoices completes and is audited.')],
    requirements: [
      it('R-1', 'User can export up to 500 invoices.', ['AC-2', 'BR-2'], true), it('R-2', 'User can only export invoices they may access.', ['AC-1', 'BR-1'], true),
      it('R-3', 'Export returns an export id.', ['AC-1'], true), it('R-4', 'A completed export gives a downloadable file.', ['AC-1'], true),
      it('R-5', 'Export activity is in the audit log.', ['AC-2', 'BR-3'], true),
    ],
    edge_cases: [it('E-1', 'More than 500 invoices are rejected.', ['R-1']), it('E-2', 'An unauthorized invoice is not exported.', ['R-2']), it('E-3', 'A failed job shows its failure.', ['R-4'])],
    evidence_required: [
      it('EV-1', 'Happy-path test `test:test/export_test.dart::exports selected invoices`', ['R-3', 'R-4'], true),
      it('EV-2', 'Authorization test', ['R-2', 'E-2'], true),
      it('EV-3', 'Boundary test `test:test/export_test.dart::rejects 501 invoices`', ['R-1', 'E-1'], true),
      it('EV-4', 'Regression test for the single download', ['R-4', 'E-3'], true),
      it('EV-5', 'Audit log test', ['R-5'], true),
    ],
  };
}
export const FIX_PHASES = [
  { title: 'Model', goal: 'Shape the request.', done: 'A request returns an id.', tasks: [it('T-1.1', 'Define the request type.', ['R-3', 'EV-1'], true), it('T-1.2', 'Resolve permitted invoices.', ['R-2', 'EV-2'], true)] },
  { title: 'Rules', goal: 'Reject bad requests.', done: 'Bad requests fail early.', tasks: [it('T-2.1', 'Enforce the 500 maximum.', ['R-1', 'E-1', 'EV-3'], true), it('T-2.2', 'Reject unauthorized invoices.', ['R-2', 'E-2', 'EV-2'], true)] },
  { title: 'Jobs', goal: 'Run in the background.', done: 'Jobs finish or fail visibly.', tasks: [it('T-3.1', 'Run the export job.', ['R-4', 'E-3', 'EV-4'], true), it('T-3.2', 'Write the audit entry.', ['R-5', 'EV-5'], true)] },
  { title: 'Proof', goal: 'Prove every item.', done: 'Every evidence item has a run.', tasks: [it('T-4.1', 'Run every evidence test.', ['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], true)] },
];

/** Content for any declared section, by role; unknown plain sections get one line of text. */
export function fixFill(decl: RoleSection, i: number): FillValue {
  if (decl.role === 'phases') { const p = FIX_PHASES[i]; return { title: p.title, parts: { phase_goal: p.goal, tasks: p.tasks, definition_of_done: p.done } }; }
  if (decl.list) return { items: fixItems()[decl.role] ?? [] };
  if (decl.table) return { rows: [] };
  if (decl.parts) return { parts: {} };
  if (decl.none_text) return { lines: [decl.none_text] };
  return { lines: [`Text for ${decl.key ?? decl.role}.`] };
}

export function epicDescription(set: TemplateSet): string {
  return renderDocument(set.roles[set.set.bead], FIX_TITLE, fixFill).split('\n').slice(1).join('\n').trim();
}

/** The body of an Epic the shipped template set accepts (`kg change epic check`), without its title line: tests that review an Epic through the command need one since the review runs the check first. */
export function shippedEpicBody(): string { return epicDescription(loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet); }

export interface GoodPacket extends PrProjectFixture { dir: string; id: string; branch: string; target: string; beadRef: string; resync(): Promise<void>; capture(rows: string[], argv: string[], allowDirty?: boolean): Promise<void> }

export interface GoodOptions extends ProjectOptions { scope?: string[]; related?: RelatedEntry[]; emptyDiff?: boolean }

export async function makeGoodPacket(opts: GoodOptions = {}): Promise<GoodPacket> {
  const fx = makePrProject(opts);
  const target = 'main';
  const branch = 'feat/bulk-export';
  gitc(fx.root, 'checkout', '-q', '-b', branch);
  const beadRef = BEAD_REF;
  if (!opts.emptyDiff) { writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* max 500 */ }\n'); commitAll(fx.root, withRefs('feature', beadRef)); }
  const set = fx.set();
  writeBead(fx.kgDir, beadRef, FIX_TITLE, epicDescription(set), 1, 'Kiet');
  const project = fx.project();
  const bead = (await readBead(project, beadRef, '')).bead;
  if (!bead) throw new Error('fixture bead not readable');
  const modeFiles = effectiveModes(set, getSetting(fx.settings(), 'pr.gate.modes')).full;
  const id = 'bulk-export';
  const { dir } = createPacket(fx.kgDir, { id, mode: 'full', branch, target, bead, scope: opts.scope ?? [], set, modeFiles, architectDocs: ['docs/architect'] });
  const evName = Object.keys(set.roles).find(n => (set.roles[n].sections ?? []).some(s => s.table)) as string;
  for (const name of modeFiles) {
    if (name === set.set.bead || name === evName) continue;
    writeFileSync(join(dir, `${name}.md`), renderDocument(set.roles[name], bead.title, fixFill, { phases: FIX_PHASES.length }));
  }
  const account = set.set.account;
  if (account) writeFileSync(join(dir, `${account}.md`), renderDocument(set.roles[account], bead.title, fixFill)); // the filled account
  const packet = readPacket(dir);
  packet.related = opts.related ?? [];
  writePacket(dir, packet);
  {
    writeFileSync(join(dir, 'sources.json'), JSON.stringify({
      'BR-2': [{ kind: 'kg', id: '3f2a9c1b', category: 'rule', lifecycle: 'promoted', confidence: 0.82, summary: 'Bulk operations are capped at 500 items' }],
      'AC-1': [{ kind: 'ticket', url: 'https://tracker.example/FT-1149' }],
      'E-2': [{ kind: 'arch', path: 'docs/architect/M01-export/contract.yaml', anchor: 'lifecycle.transitions' }],
      'BR-1': [{ kind: 'human', by: 'Kiet', at: '2026-12-09T03:10:00Z' }],
    }, null, 2));
  }
  const g = bindGood(fx, dir, id, branch, target, beadRef);
  fakeReviews(g, set, bead);
  await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
  await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
  await g.resync();
  return g;
}

/** The GoodPacket object for a project fixture that already holds the packet `dir` (a fresh build or a copy of one). */
function bindGood(fx: PrProjectFixture, dir: string, id: string, branch: string, target: string, beadRef: string): GoodPacket {
  const remote = String(getSetting(fx.settings(), 'pr.remote'));
  const capture = async (rows: string[], argv: string[], allowDirty = false) => {
    await captureRun({ root: fx.root, packetDir: dir, packet: readPacket(dir), remote, rows, argv, allowDirty, tailLines: 2 });
  };
  const resync = async () => {
    const o = await openPacket({ root: fx.root, packetId: id, sessionId: '', userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true });
    await syncEvidence(o, '');
  };
  return { ...fx, dir, id, branch, target, beadRef, resync, capture };
}

const goldens = new Map<string, Promise<GoodPacket>>();
const goldenTmps: string[] = [];

/** Key of a build: every option, a function by its source, so options that change the build never share a golden copy. */
function optionsKey(opts: GoodOptions): string {
  return JSON.stringify(opts, (_k, v) => typeof v === 'function' ? `fn:${String(v)}` : v);
}

function rewritePaths(dir: string, from: string, to: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'objects') rewritePaths(p, from, to); continue; } // objects are compressed: no path inside
    if (!e.isFile()) continue;
    const text = readFileSync(p).toString('latin1');
    if (text.includes(from)) writeFileSync(p, Buffer.from(text.split(from).join(to), 'latin1'));
  }
}

/** The golden copy for `opts`, built on first request (in its own temporary folder, removed when this process exits). */
function goldenFor(opts: GoodOptions): Promise<GoodPacket> {
  const key = optionsKey(opts);
  let p = goldens.get(key);
  if (!p) {
    if (goldens.size === 0) process.on('exit', dropGoldenPackets);
    p = makeGoodPacket(opts).then(g => { goldenTmps.push(g.repo.tmp); return g; });
    goldens.set(key, p);
  }
  return p;
}

/** Folder of the golden copy built for `opts` (builds it when missing); a test of the fixture reads it. */
export async function goldenTmpFor(opts: GoodOptions = {}): Promise<string> { return (await goldenFor(opts)).repo.tmp; }

/** Remove every golden copy of this process; runs at exit, also after a failure or `process.exit`. */
export function dropGoldenPackets(): void {
  for (const t of goldenTmps.splice(0)) rmSync(t, { recursive: true, force: true });
  goldens.clear();
}

/**
 * Same result as `makeGoodPacket(opts)`, in about 1/200 of the time: the first request for a set of options builds a
 * golden copy, every request copies it into a fresh temporary folder and points the git remote at the copy. A copy shares
 * no file, git history, remote or KG folder with the golden copy or another copy; its `cleanup` removes only itself.
 */
export async function makeGoodPacketCopy(opts: GoodOptions = {}): Promise<GoodPacket> {
  return copyGoodPacket(await goldenFor(opts), opts.prefix);
}

/** A copy of a good packet as it stands now, for a test that brings one further (proofs, check, hand-over) once and uses it many times. */
export function copyGoodPacket(gold: GoodPacket, prefix = 'kg-pr-fx-'): GoodPacket {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cpSync(gold.repo.tmp, tmp, { recursive: true, preserveTimestamps: true });
  rewritePaths(tmp, gold.repo.tmp, tmp); // the only absolute path the build writes is the git remote URL (.git/config)
  const repo: ScratchRepo = { tmp, root: join(tmp, 'work'), origin: join(tmp, 'origin.git'), cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
  return bindGood(bindProject(repo), join(tmp, relative(gold.repo.tmp, gold.dir)), gold.id, gold.branch, gold.target, gold.beadRef);
}

import { loadLedger, recordId } from '../../src/pr/evidence.js';

/**
 * Write a run record straight to runs/<id>.json, the way an older kg did before `kg pr evidence run` refused
 * machine paths, then sync so EVIDENCE.md cites it for every EV row. The record copies the fixture's `make gate`
 * run (same diff hash and head), with `command` and a later start time.
 */
export async function injectRun(g: GoodPacket, command: string, extra: Record<string, unknown> = {}): Promise<string> {
  const base = loadLedger(g.dir).records.filter(r => r.command === 'make gate').pop(); // the latest: it carries the current diff after a reprove
  if (!base) throw new Error('injectRun: no make gate record in the ledger');
  const rec: Record<string, unknown> = { ...base, rows: ['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], command, started_at: new Date(Date.now() + 5000).toISOString(), ...extra };
  rec.id = recordId(rec);
  writeFileSync(join(g.dir, 'runs', `${rec.id}.json`), `${JSON.stringify(rec, null, 2)}\n`);
  await g.resync();
  return String(rec.id);
}

/**
 * Empties the run ledger of a good packet and resyncs the proof file, so every proof row shows no run (test-load R-12). `makeGoodPacket` captures
 * a run for every EV row, so a test of "a task whose proof is missing" starts from this instead of building a packet with a hole in it.
 */
export async function clearLedger(g: GoodPacket): Promise<void> {
  const runs = join(g.dir, 'runs');
  for (const f of readdirSync(runs)) rmSync(join(runs, f), { recursive: true, force: true });
  await g.resync();
}

import { packetHash } from '../../src/pr/gate.js';
import { diffHash } from '../../src/pr/diff-hash.js';

/** A current local verdict (spec 7.7) and its Validation file in the packet, so V1-V3 pass locally; `extra` overrides fields (e.g. overrides). */
export async function writeCurrentVerdict(g: GoodPacket, extra: Record<string, unknown> = {}): Promise<void> {
  const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const bead = (await readBead(o.project, g.beadRef, '')).bead;
  const remote = String(getSetting(o.settings, 'pr.remote'));
  writeFileSync(join(g.dir, `${o.set.set.validation_file}.md`), 'validation text written by the fixture\n');
  writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({
    schema: 'kg-pr-verdict/1', status: 'pass', model_status: 'pass', mode: o.packet.mode,
    diff_hash: diffHash(g.root, remote, g.target).hash, packet_hash: packetHash(o, bead?.contentSha256 ?? null),
    producer: 'runner', runner: 'claude', overrides: [], requirements: [], issues: [], missing_evidence: [], error: null, ...extra,
  }, null, 2));
}
