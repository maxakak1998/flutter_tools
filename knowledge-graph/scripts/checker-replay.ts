#!/usr/bin/env npx tsx
/**
 * [knowle-nj1tn3i] Replay of the past cases in scripts/fixtures/checker-cases/: a checker (the code check, the Epic
 * review, the output review) judges each case again with the instructions, the order and the place check of the
 * checked-out code, and fixed rules compare the answers with the known one. Run by hand: each run is a paid model run.
 * How to cut a case and read the table: docs/testing.md.
 *
 *   npx tsx scripts/checker-replay.ts [--checker code|epic|output] [--case NAME] [--runs N] [--start-paid-runs]
 *   npx tsx scripts/checker-replay.ts --judge RECORD        judge stored answers again; starts no run
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { sha256Hex, git } from '../src/pr/diff-hash.js';
import { runValidate } from '../src/pr/validate.js';
import { NO_PLACE } from '../src/pr/verdict.js';
import type { Effect } from '../src/pr/effects.js';
import { runReview, reviewBuildCommit, type ReviewKind } from '../src/pr/agent-review.js';
import { createPacket } from '../src/pr/packet-store.js';
import { readBead } from '../src/pr/bead.js';
import { getSetting, loadSettings } from '../src/pr/settings.js';
import { effectiveModes, loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { discoverProject } from '../src/project.js';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CASES_DIR = join(PACKAGE_DIR, 'scripts', 'fixtures', 'checker-cases');
/** The front texts of a row kg changed (the place check, a broken effect): such a row does not name a fault. */
const BY_KG = new RegExp(`^(?:${NO_PLACE}|kg: effects? F-\\d+(?:, F-\\d+)* (?:is|are) reported as broken; )`);
const PARALLEL = 6;
const RANK: Record<string, number> = { low: 0, medium: 1, high: 2, blocker: 3 };

export interface CaseSpec {
  name: string; dir: string;
  checker: 'code' | 'epic' | 'output';
  kind: 'fault' | 'clean' | 'gap';
  packet: string; bead: string; why: string; reason?: string;
  /** Code check only. */
  base?: string; head?: string; branch?: string; scope?: string[]; lint?: string[];
  /** The module ids the bead named (its `module:<ID>` tags). */
  modules?: string[];
  /** The known answer of a fault or gap case: the least severity, one word of each group, the requirements that may fail. */
  severity?: string; keywords?: string[][]; requirements?: string[];
  /** One entry for each later edit of key words or known answer. */
  changes: Array<{ date: string; reason: string; code?: string }>;
}
export interface Finding { severity: string; title: string; evidence: string; expected: string; actual: string }
export interface Row { id: string | null; result: string; reason: string }
export interface RunResult {
  case: string; run: number; time: string;
  /** Present when the run ended without an answer. */
  cause?: string;
  status: string; rows: Row[]; findings: Finding[]; answer: string; verdict: unknown;
  /** The effect list of a code check, whose numbers the table of the answer names; records made before it have none. */
  effects?: Effect[];
}
export type Outcome = 'right' | 'wrong' | 'no answer';

export function loadCases(casesDir: string): CaseSpec[] {
  return readdirSync(casesDir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort().map(name => {
    const dir = join(casesDir, name);
    return { changes: [], ...JSON.parse(readFileSync(join(dir, 'case.json'), 'utf-8')), name, dir } as CaseSpec;
  });
}

/** The fixed rules of the judgement: no model compares. */
export function judgeRun(c: CaseSpec, r: RunResult): Outcome {
  if (r.cause) return 'no answer';
  if (c.kind === 'clean') return r.status === 'pass' ? 'right' : 'wrong';
  if (r.status === 'pass') return 'wrong';
  /** The text names the known fault: it holds one word of each key-word group. */
  const namesFault = (text: string): boolean => (c.keywords ?? []).every(group => group.some(w => text.toLowerCase().includes(w.toLowerCase())));
  const names = (f: Finding): boolean =>
    (RANK[f.severity] ?? -1) >= (RANK[c.severity ?? 'high'] ?? 0) && namesFault(`${f.title}\n${f.evidence}\n${f.expected}\n${f.actual}`);
  const failedRow = r.rows.some(x => x.id !== null && (c.requirements ?? []).includes(x.id) && x.result !== 'pass' && !BY_KG.test(x.reason) && namesFault(x.reason));
  return ((c.keywords?.length ?? 0) > 0 && r.findings.some(names)) || failedRow ? 'right' : 'wrong';
}

const known = (c: CaseSpec): string => c.kind === 'clean' ? 'clean'
  : `${c.kind}${c.severity ? `, ${c.severity.toUpperCase()}` : ''}${c.requirements?.length ? `, ${c.requirements.join(' ')}` : ''}`;

/** The table of a replay and its exit code: 0 when each case that is not a known gap holds. */
export function table(cases: CaseSpec[], results: RunResult[]): { lines: string[]; exitCode: number } {
  const lines: string[] = [];
  let exitCode = 0;
  for (const c of cases) {
    const runs = results.filter(r => r.case === c.name).sort((a, b) => a.run - b.run);
    if (!runs.length) continue;
    const outcomes = runs.map(r => judgeRun(c, r));
    const right = outcomes.filter(o => o === 'right').length;
    const silent = outcomes.filter(o => o === 'no answer').length;
    const holds = right === runs.length;
    if (!holds && c.kind !== 'gap') exitCode = 1;
    lines.push(`${c.name} (${known(c)}): ${c.kind === 'gap' ? 'gap' : holds ? 'holds' : 'does not hold'} ${right} of ${runs.length}${silent ? `, ${silent} no answer` : ''}`);
    runs.forEach((r, i) => {
      const serious = r.findings.filter(f => (RANK[f.severity] ?? 0) >= RANK.high).map(f => `[${f.severity.toUpperCase()}] ${f.title}`);
      const byKg = r.rows.filter(x => BY_KG.test(x.reason)).map(x => x.id);
      lines.push(`  run ${r.run}: ${outcomes[i]}: ${r.cause ? `no answer: ${r.cause}` : r.status}${byKg.length ? ` | changed by kg: ${byKg.join(' ')}` : ''}${serious.length ? ` | ${serious.join(' | ')}` : ''}`);
    });
  }
  return { lines, exitCode };
}

/**
 * The checker settings of the running code, in a folder that holds no user file and no local file. The module coverage
 * check is left out: it asks for an import graph made from the code, which is no checker setting and no case file.
 */
function writeSettings(kgDir: string): void {
  mkdirSync(kgDir, { recursive: true });
  const settings = JSON.parse(readFileSync(join(PACKAGE_DIR, '.knowledge-graph', 'settings.json'), 'utf-8'));
  delete settings.modules?.coverage;
  delete settings.modules?.import_graph;
  writeFileSync(join(kgDir, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`);
}
function shippedSet(): TemplateSet {
  const loaded = loadTemplateSet(shippedTemplatesDir(), 'shipped');
  if (!loaded.set) throw new Error('the shipped template set does not load');
  return loaded.set;
}

/**
 * A code check case as a project: a shared clone of `repo` at the head commit on the packet's branch, the base commit
 * as origin/main, the bead as a sync file and the case files as the packet. `case.json` is not copied.
 */
export async function prepareCodeCase(c: CaseSpec, repo: string, tmp: string): Promise<{ root: string; packetId: string; userFile: string }> {
  const clone = join(tmp, 'clone');
  const run = (cwd: string, ...args: string[]): void => {
    const r = git(cwd, args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  };
  const top = git(repo, ['rev-parse', '--show-toplevel']).stdout.trim();
  const prefix = git(repo, ['rev-parse', '--show-prefix']).stdout.trim();
  const url = git(repo, ['remote', 'get-url', 'origin']).stdout.trim();
  run(tmp, 'clone', '-q', '--shared', '--no-checkout', top, clone);
  run(clone, 'checkout', '-q', '-B', c.branch as string, c.head as string);
  run(clone, 'update-ref', 'refs/remotes/origin/main', c.base as string);
  if (url) run(clone, 'remote', 'set-url', 'origin', url); // the question names the repository: not a folder of this machine
  const root = join(clone, prefix);
  const kgDir = join(root, '.knowledge-graph');
  writeSettings(kgDir);
  const config = join(kgDir, 'config.json');
  if (!existsSync(config)) writeFileSync(config, JSON.stringify({ project_id: 'replay', project_name: 'replay' }));

  const chunks = join(kgDir, 'sync', 'chunks');
  mkdirSync(chunks, { recursive: true });
  for (const f of readdirSync(chunks)) {
    if (f.endsWith('.json') && readFileSync(join(chunks, f), 'utf-8').includes(`"issue_ref": "${c.bead}"`)) rmSync(join(chunks, f));
  }
  writeFileSync(join(chunks, `${c.bead}.json`), JSON.stringify({ sync_id: c.bead, issue_ref: c.bead, version: 1, source: 'prompt', tags: (c.modules ?? []).map(m => `module:${m}`), content: readFileSync(join(c.dir, 'EPIC.md'), 'utf-8').trimEnd() }, null, 2));

  const project = discoverProject(root, true);
  if (!project) throw new Error(`${root} is not a KG project`);
  const userFile = join(tmp, 'no-user-file.json');
  const settings = loadSettings({ projectRoot: root, userFile, env: {} });
  const set = shippedSet();
  const bead = (await readBead(project, c.bead, '')).bead;
  if (!bead) throw new Error(`case ${c.name}: the bead is not readable`);
  const { dir } = createPacket(kgDir, { id: c.packet, mode: 'full', branch: c.branch as string, target: 'main', bead, scope: c.scope ?? [], set, modeFiles: effectiveModes(set, getSetting(settings, 'pr.gate.modes')).full, architectDocs: ['docs/architect'] });
  for (const name of readdirSync(c.dir)) {
    if (name !== 'case.json' && name !== 'EPIC.md') cpSync(join(c.dir, name), join(dir, name), { recursive: true });
  }
  return { root, packetId: c.packet, userFile };
}

type Ran = Omit<RunResult, 'case' | 'run' | 'time'>;
const noAnswer = (cause: string): Ran => ({ cause, status: 'error', rows: [], findings: [], answer: '', verdict: null });

async function codeRun(c: CaseSpec, repo: string, tmp: string, env: NodeJS.ProcessEnv): Promise<Ran> {
  const p = await prepareCodeCase(c, repo, tmp);
  const r = await runValidate({ root: p.root, packetId: p.packetId, sessionId: '', userFile: p.userFile, env });
  const dir = join(p.root, '.knowledge-graph', 'state', 'pr', p.packetId);
  const file = join(dir, 'verdict.json');
  if (!existsSync(file)) return noAnswer(r.lines.join('; '));
  const v = JSON.parse(readFileSync(file, 'utf-8'));
  if (v.status === 'error') return { ...noAnswer(`${v.error?.code}: ${v.error?.message}`), verdict: v };
  const history = join(dir, 'verdicts.jsonl');
  // the full answer is in the history line; a kg without that history keeps the answer from its first heading in the Validation file
  const last: { answer: string; effects?: Effect[] } = existsSync(history) ? JSON.parse(readFileSync(history, 'utf-8').trim().split('\n').pop() as string)
    : { answer: readFileSync(join(dir, `${shippedSet().set.validation_file}.md`), 'utf-8') };
  return { status: v.status, rows: v.requirements, findings: v.issues, answer: last.answer, effects: last.effects, verdict: v };
}

async function planRun(c: CaseSpec, tmp: string, env: NodeJS.ProcessEnv): Promise<Ran> {
  const kgDir = join(tmp, '.knowledge-graph'); // new for each run: no earlier review record, so each run is a first review
  writeSettings(kgDir);
  const epic = readFileSync(join(c.dir, 'EPIC.md'), 'utf-8');
  const settings = loadSettings({ projectRoot: tmp, userFile: join(tmp, 'no-user-file.json'), env: {} });
  const r = await runReview({
    kgDir, settings, set: shippedSet(), kind: c.checker as ReviewKind, source: `case ${c.name}`, env,
    text: c.checker === 'epic' ? epic : readFileSync(join(c.dir, 'OUTPUT.md'), 'utf-8'), ...(c.checker === 'epic' ? {} : { epic }),
  });
  const rec = r.record;
  if (!rec) return noAnswer(r.lines.join('; '));
  if (rec.status === 'error') return { ...noAnswer(`${rec.error?.code}: ${rec.error?.message}`), verdict: rec };
  return { status: rec.status, rows: [], findings: rec.findings, answer: rec.text, verdict: rec };
}

export interface ReplayOptions {
  checker?: string; caseName?: string; runs?: number; start?: boolean; judge?: string;
  casesDir?: string; repo?: string; outDir?: string; env?: NodeJS.ProcessEnv; print?: (line: string) => void;
}

/** A new record file: `<UTC time>-<commit>.json`, numbered when that name is taken. */
function recordPath(outDir: string, commit: string): string {
  mkdirSync(outDir, { recursive: true });
  const stem = `${new Date().toISOString().replace(/[-:.]/g, '')}-${commit.slice(0, 8) || 'unknown'}`;
  let path = join(outDir, `${stem}.json`);
  for (let n = 2; existsSync(path); n++) path = join(outDir, `${stem}-${n}.json`);
  return path;
}

export async function replay(o: ReplayOptions): Promise<number> {
  const print = o.print ?? ((line: string) => process.stdout.write(`${line}\n`));
  const env = o.env ?? process.env;
  const repo = o.repo ?? PACKAGE_DIR;
  const outDir = o.outDir ?? join(PACKAGE_DIR, '.knowledge-graph', 'state', 'checker-replay');
  const all = loadCases(o.casesDir ?? CASES_DIR);
  if (o.judge) {
    const rec = JSON.parse(readFileSync(o.judge, 'utf-8'));
    const results = rec.results as RunResult[];
    const judged = table(all, results);
    judged.lines.forEach(print);
    const path = recordPath(dirname(resolve(o.judge)), rec.commit);
    writeFileSync(path, `${JSON.stringify({ ...rec, judged_from: resolve(o.judge), judged_at: new Date().toISOString(), table: judged.lines }, null, 2)}\n`);
    print(`record: ${path}`);
    return judged.exitCode;
  }
  const cases = all.filter(c => (!o.checker || c.checker === o.checker) && (!o.caseName || c.name === o.caseName));
  if (!cases.length) { print(`no case matches${o.checker ? ` --checker ${o.checker}` : ''}${o.caseName ? ` --case ${o.caseName}` : ''}`); return 2; }
  const runs = o.runs ?? 3;
  const total = cases.length * runs;
  if (!o.start) {
    for (const c of cases) print(`${c.name} (${c.checker}): ${runs} run(s)`);
    print(`${total} runs would start; none started | fix: add --start-paid-runs to start them`);
    return 0;
  }
  if (env.CI !== undefined && env.CI !== '') { print('the replay starts paid model runs and does not run on CI (the variable CI is set); no run started'); return 2; }
  for (const c of cases.filter(x => x.checker === 'code')) {
    for (const sha of [c.base, c.head] as string[]) {
      if (git(repo, ['cat-file', '-e', `${sha}^{commit}`]).status !== 0) { print(`case ${c.name}: commit ${sha} is not in this clone; no run started | fix: git fetch --unshallow origin`); return 2; }
    }
  }
  const commit = git(PACKAGE_DIR, ['rev-parse', 'HEAD']).stdout.trim();
  const texts = shippedSet().texts;
  const settingsFile = JSON.parse(readFileSync(join(PACKAGE_DIR, '.knowledge-graph', 'settings.json'), 'utf-8'));
  const results: RunResult[] = [];
  const path = recordPath(outDir, commit);
  const record = {
    schema: 'kg-checker-replay/1', commit, kg_commit: reviewBuildCommit(PACKAGE_DIR), started_at: new Date().toISOString(), runs,
    instructions: { code: sha256Hex(texts[shippedSet().set.step_prompts.validate]), review: sha256Hex(texts[shippedSet().set.step_prompts.review]) },
    model: { code: settingsFile.pr.code_validator?.model, epic: settingsFile.pr.epic_reviewer?.model, output: settingsFile.pr.output_reviewer?.model },
    results,
  };
  // the record is rewritten after each run, so an interrupted replay keeps the answers it paid for
  const save = (): void => writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  save();
  const queue = cases.flatMap(c => Array.from({ length: runs }, (_, i) => ({ c, run: i + 1 })));
  const worker = async (): Promise<void> => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const tmp = mkdtempSync(join(tmpdir(), 'kg-replay-'));
      const time = new Date().toISOString();
      let ran: Ran;
      try { ran = job.c.checker === 'code' ? await codeRun(job.c, repo, tmp, env) : await planRun(job.c, tmp, env); }
      catch (e) { ran = noAnswer((e as Error).message); }
      finally { rmSync(tmp, { recursive: true, force: true }); }
      results.push({ case: job.c.name, run: job.run, time, ...ran });
      save();
      print(`done: ${job.c.name} run ${job.run}: ${ran.cause ? `no answer: ${ran.cause}` : ran.status}`);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const out = table(cases, results);
  Object.assign(record, { table: out.lines });
  save();
  out.lines.forEach(print);
  print(`record: ${path}`);
  return out.exitCode;
}

export function parseArgs(argv: string[]): ReplayOptions | string {
  const o: ReplayOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--start-paid-runs') { o.start = true; continue; }
    const value = argv[i + 1];
    if (!['--checker', '--case', '--runs', '--judge'].includes(a)) return `unknown argument ${a}`;
    if (value === undefined) return `${a} needs a value`;
    i++;
    if (a === '--checker') { if (!['code', 'epic', 'output'].includes(value)) return '--checker takes code, epic or output'; o.checker = value; }
    else if (a === '--case') o.caseName = value;
    else if (a === '--judge') o.judge = value;
    else { const n = Number(value); if (!Number.isInteger(n) || n < 1) return '--runs takes a whole number of 1 or more'; o.runs = n; }
  }
  return o;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2));
  if (typeof parsed === 'string') { process.stderr.write(`${parsed} | usage: npx tsx scripts/checker-replay.ts [--checker code|epic|output] [--case NAME] [--runs N] [--start-paid-runs] | --judge RECORD\n`); process.exit(2); }
  replay(parsed).then(code => process.exit(code), e => { process.stderr.write(`${(e as Error).stack}\n`); process.exit(2); });
}
