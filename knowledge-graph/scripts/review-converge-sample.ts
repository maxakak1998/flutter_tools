#!/usr/bin/env npx tsx
/**
 * The live sample of Epic knowle-t9aqmft (AC-9, EV-6): real reviewer runs, never started by a test suite (the file name has no `-test`).
 * One review per call, so the author (a builder) can fix or answer the findings between runs. Everything happens on frozen copies of the
 * sample texts in a work folder, each item in its own temporary KG folder, so a run never touches a real review record; `finish` proves it.
 *
 *   npx tsx scripts/review-converge-sample.ts init   --work DIR --project <knowledge-graph folder>
 *   npx tsx scripts/review-converge-sample.ts run    --work DIR <item> [--file F] [--answer P<n>=TEXT]...
 *   npx tsx scripts/review-converge-sample.ts note   --work DIR <item> <text>
 *   npx tsx scripts/review-converge-sample.ts finish --work DIR --project <knowledge-graph folder>
 *
 * Items: close-proof, quick-start, gate-target (the Epics of beads knowle-z2lrhvq, knowle-0xlvmyk, knowle-18kyfji as they stand) and
 * close-proof-output (the close-proof OUTPUT.md against a frozen copy of the knowle-z2lrhvq Epic). The texts to edit are DIR/<item>.md.
 * Budget (AC-9): at most 13 verdict runs and 3 error runs in total; a call over the budget is refused.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, resolve } from 'path';
import { runReview, reviewsDir } from '../src/pr/agent-review.js';
import { readBead } from '../src/pr/bead.js';
import { discoverProject } from '../src/project.js';
import { loadSettings } from '../src/pr/settings.js';
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { epicText } from '../src/pr/render.js';

const ITEMS = { 'close-proof': 'knowle-z2lrhvq', 'quick-start': 'knowle-0xlvmyk', 'gate-target': 'knowle-18kyfji' } as const;
const OUTPUT_ITEM = 'close-proof-output';
const MAX_VERDICT_RUNS = 13;
const MAX_ERROR_RUNS = 3;

interface State { verdictRuns: number; errorRuns: number; runs: Record<string, number> }

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
function need(args: string[], name: string): string {
  const v = arg(args, name);
  if (!v) { console.error(`missing --${name}`); process.exit(2); }
  return resolve(v);
}

/** Every file of a folder with its sha256, sorted: the proof that a run left the real records alone. */
function listing(dir: string): string {
  if (!existsSync(dir)) return '(folder does not exist)\n';
  return `${readdirSync(dir).sort().map(n => `${createHash('sha256').update(readFileSync(join(dir, n))).digest('hex')}  ${n}`).join('\n')}\n`;
}

const statePath = (work: string): string => join(work, 'state.json');
const readState = (work: string): State => (existsSync(statePath(work)) ? JSON.parse(readFileSync(statePath(work), 'utf-8')) as State : { verdictRuns: 0, errorRuns: 0, runs: {} });
const log = (work: string, text: string): void => { appendFileSync(join(work, 'log.md'), `${text}\n`); console.log(text); };

async function init(work: string, project: string): Promise<void> {
  mkdirSync(work, { recursive: true });
  const real = reviewsDir(join(project, '.knowledge-graph'));
  writeFileSync(join(work, 'before.txt'), listing(real));
  const info = discoverProject(project);
  if (!info) throw new Error(`no KG project at ${project}`);
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  for (const [item, ref] of Object.entries(ITEMS)) {
    const { bead } = await readBead(info, ref);
    if (!bead) throw new Error(`bead ${ref} not found`);
    writeFileSync(join(work, `${item}.md`), `${epicText(set.roles[set.set.bead], bead.title, bead.description)}\n`);
  }
  // the output item reads a frozen copy of the close-proof Epic, so nothing edited later changes its Epic hash (R-13)
  writeFileSync(join(work, 'close-proof-epic-frozen.md'), readFileSync(join(work, 'close-proof.md')));
  writeFileSync(join(work, `${OUTPUT_ITEM}.md`), readFileSync(join(project, '.knowledge-graph', 'state', 'pr', 'close-proof', 'OUTPUT.md')));
  writeFileSync(statePath(work), JSON.stringify({ verdictRuns: 0, errorRuns: 0, runs: {} }, null, 2));
  log(work, `# Sample log\ninit at ${new Date().toISOString()}; real records folder ${real}: ${listing(real).split('\n').length - 1} files (before.txt)`);
}

async function run(work: string, args: string[]): Promise<number> {
  const item = args.find(a => !a.startsWith('--') && (a in ITEMS || a === OUTPUT_ITEM));
  if (!item) { console.error(`name an item: ${[...Object.keys(ITEMS), OUTPUT_ITEM].join(', ')}`); return 2; }
  const state = readState(work);
  if (state.verdictRuns >= MAX_VERDICT_RUNS || state.errorRuns >= MAX_ERROR_RUNS) {
    console.error(`budget used: ${state.verdictRuns} verdict runs (max ${MAX_VERDICT_RUNS}), ${state.errorRuns} error runs (max ${MAX_ERROR_RUNS}); no more runs`);
    return 3;
  }
  const answers: Record<string, string> = {};
  args.forEach((a, i) => { if (a === '--answer') { const m = /^(P\d+)=([\s\S]*)$/.exec(args[i + 1] ?? ''); if (m) answers[m[1]] = m[2]; } });
  const file = arg(args, 'file') ? resolve(arg(args, 'file') as string) : join(work, `${item}.md`);
  const text = readFileSync(file, 'utf-8');
  const kgDir = join(work, `kg-${item}`); // its own temporary KG folder per item
  mkdirSync(kgDir, { recursive: true });
  const project = discoverProject(process.cwd());
  const settings = loadSettings({ projectRoot: project?.projectDir ?? null });
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  const isOutput = item === OUTPUT_ITEM;
  const epic = isOutput ? readFileSync(join(work, 'close-proof-epic-frozen.md'), 'utf-8') : text;
  const n = (state.runs[item] ?? 0) + 1;
  const r = await runReview({ kgDir, settings, set, kind: isOutput ? 'output' : 'epic', text, epic, source: `${item}.md`, answers, env: process.env });
  const verdict = r.exitCode === 0 || r.exitCode === 1 || r.exitCode === 3;
  if (verdict) { state.verdictRuns++; state.runs[item] = n; } else if (r.exitCode === 4) { state.errorRuns++; }
  writeFileSync(statePath(work), JSON.stringify(state, null, 2));
  log(work, `\n## ${item} run ${verdict ? n : `${n} (no verdict)`} at ${new Date().toISOString()}${arg(args, 'file') ? ` (text from ${file})` : ''}; exit ${r.exitCode}; verdict runs ${state.verdictRuns}/${MAX_VERDICT_RUNS}, error runs ${state.errorRuns}/${MAX_ERROR_RUNS}\n${Object.keys(answers).length ? `answers: ${JSON.stringify(answers)}\n` : ''}${r.lines.map(l => `    ${l}`).join('\n')}`);
  return r.exitCode;
}

function finish(work: string, project: string): number {
  const real = reviewsDir(join(project, '.knowledge-graph'));
  const after = listing(real);
  writeFileSync(join(work, 'after.txt'), after);
  const before = readFileSync(join(work, 'before.txt'), 'utf-8');
  const same = before === after;
  // another session may run its own reviews in the real folder meanwhile: name each difference so it can be told from a run of this sample
  const diff = same ? '' : `\n${[...new Set([...before.split('\n'), ...after.split('\n')])].filter(l => l && (before.split('\n').includes(l) !== after.split('\n').includes(l))).map(l => `  differs: ${l}`).join('\n')}`;
  const s = readState(work);
  log(work, `\n## finish\nverdict runs ${s.verdictRuns}, error runs ${s.errorRuns}, runs per item ${JSON.stringify(s.runs)}\nreal records folder before and after (names and sha256): ${same ? 'byte-identical' : 'DIFFERENT'}${diff}`);
  return same ? 0 : 1;
}

const [cmd, ...rest] = process.argv.slice(2);
(async () => {
  if (cmd === 'init') await init(need(rest, 'work'), need(rest, 'project'));
  else if (cmd === 'run') process.exitCode = await run(need(rest, 'work'), rest);
  else if (cmd === 'note') { const work = need(rest, 'work'); const t = rest.filter((a, i) => a !== '--work' && rest[i - 1] !== '--work'); log(work, `    note ${t.join(' ')}`); }
  else if (cmd === 'finish') process.exitCode = finish(need(rest, 'work'), need(rest, 'project'));
  else { console.error('usage: review-converge-sample.ts init|run|note|finish --work DIR ...'); process.exitCode = 2; }
})().catch(e => { console.error(e); process.exitCode = 1; });
