# PR flow sub-project 4, part c: the verdict, `kg pr validate`, docs, final run

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**The "Rules for every task" section of part a applies to every task below** (karpathy skill, consult gate, tests first, `tsc`, build lock, CLI locks, marker files `/tmp/kg-sub4/<TASK>.done` with subshell waits, no `console.log`, PR5, no commit / install / live KG, no real model call except C6 step 5, new files in `owns`, line numbers as of b3dc953).

Spec: 7.7 (verdict, tightening, stale), section 10 (the run), 11.3 (a returned file parses the same way; `kg pr feedback` is sub-project 5), 14.6, 14.8. A shared test fixture, `scripts/fixtures/validation-answer.ts`, builds Validation answers from the shipped words (owner C1).

---

### Task C1: `verdict.ts`: parse a Validation through the `output` roles, tighten the status

Spec 7.7 (field mapping, tightening "never loosens"), 10 step 5 (malformed), 14.8 (launcher lines before the answer give the same verdict; "locate the Validation by the template's roles ... ignore text before the first of them"). Index deviation 12.

**Files:** Create `src/pr/verdict.ts`, `scripts/fixtures/validation-answer.ts`, `scripts/pr-verdict-test.ts`.

**Depends on:** nothing. **Parallel:** lane `verdict`, b3 after B5.

- [ ] **Step 1: The answer fixture** `scripts/fixtures/validation-answer.ts`

```ts
/** A Validation answer in the shipped format (VALIDATION_PROMPT.md "Required Output"), for tests. */
export type RowSpec = [string, string, string];
export const ALL_ROWS: RowSpec[] = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'].map(id => [`[${id}] requirement ${id}`, 'PASS', 'proved by the captured run']);
export function answer(a: { status?: string; rows?: RowSpec[]; issues?: string[]; missing?: string[] } = {}): string {
  return [
    '### Validation Result', `Status: ${a.status ?? 'PASS'}`, '',
    '### Requirement Validation', '| Requirement | Result | Evidence / Reason |', '| --- | --- | --- |',
    ...(a.rows ?? ALL_ROWS).map(r => `| ${r.join(' | ')} |`), '',
    '### Issues Found', ...(a.issues?.length ? a.issues : ['None.']), '',
    '### Missing Evidence', ...(a.missing?.length ? a.missing.map(m => `* ${m}`) : ['None.']), '',
    '### Final Summary', 'The change satisfies the contract and can go to QA.', '',
  ].join('\n');
}
```

- [ ] **Step 2: Write the failing test** `scripts/pr-verdict-test.ts`

```ts
#!/usr/bin/env npx tsx
/** verdict.ts (spec 7.7, 10 step 5, 14.8): parse through the output roles, tighten, launcher noise. Pure. */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { parseValidation, tighten } from '../src/pr/verdict.js';
import { answer, ALL_ROWS } from './fixtures/validation-answer.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const out = set.roles[set.set.step_prompts.validate].output!;
const IDS = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'];
const parse = (t: string, ids = IDS) => parseValidation(t, out, ids);

let p = parse(answer());
assert(p.ok && p.model_status === 'pass' && tighten(p, out) === 'pass' && p.requirements.map(r => r.id).join() === IDS.join(), 'a pass answer: pass, one row per requirement', JSON.stringify(p));
assert(p.text === answer().trimEnd() && p.issues.length === 0 && p.missing_evidence.length === 0, 'the text is the answer; none-texts give empty lists');
const noisy = parse(`[i] Joined existing CLIProxy on port 8317 (http)\n${answer()}`);
assert(JSON.stringify(noisy) === JSON.stringify(p), 'launcher lines before the answer give the same verdict (14.8)');
p = parse(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] }));
assert(p.ok && p.model_status === 'pass' && tighten(p, out) === 'fail', 'a failed row tightens pass to fail');
p = parse(answer({ issues: ['* [HIGH] Boundary not tested', '* Evidence: no test at 500', '* Expected: a test at 500', '* Actual: none'] }));
assert(p.ok && p.issues[0]?.severity === 'high' && p.issues[0].evidence === 'no test at 500' && p.issues[0].actual === 'none' && tighten(p, out) === 'fail', 'a blocking issue fails, with its fields', JSON.stringify(p.issues));
p = parse(answer({ issues: ['* [MEDIUM] A naming nit'] }));
assert(p.ok && tighten(p, out) === 'pass', 'a non-blocking issue does not fail');
p = parse(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'NOT_PROVEN', 'no run']] }));
assert(tighten(p, out) === 'needs_review', 'a not_proven row needs review');
p = parse(answer({ missing: ['R-4 has no download test'] }));
assert(p.missing_evidence.join() === 'R-4 has no download test' && tighten(p, out) === 'needs_review', 'missing evidence needs review');
assert(tighten(parse(answer({ status: 'NEEDS_REVIEW' })), out) === 'needs_review' && tighten(parse(answer({ status: 'FAIL' })), out) === 'fail', 'the model status is never loosened');

const bad = (t: string, ids = IDS) => { const r = parse(t, ids); return r.ok ? '' : r.problems.join('; '); };
assert(bad(answer().replace('Status: PASS', 'Verdict: PASS')).includes('status line is missing'), 'malformed: no status line');
assert(bad(answer({ status: 'PASS / FAIL / NEEDS_REVIEW' })).includes('is not one of'), 'malformed: the template placeholder copied');
assert(bad(answer().replace('### Missing Evidence', '### Gaps')).includes('is missing'), 'malformed: a declared heading is missing');
assert(bad(answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] x', 'MAYBE', 'y']] })).includes('"MAYBE"'), 'malformed: an unknown result word');
assert(bad(answer(), [...IDS, 'R-6']).includes('R-6 has no row'), 'malformed: a requirement of the Output has no row');
assert(bad(answer({ issues: ['* [CRITICAL] x'] })).includes('severity'), 'malformed: an undeclared severity word (index deviation 12)');
assert(bad('no answer at all').includes('no declared heading'), 'malformed: no answer');
p = parse(answer({ rows: [['User can export', 'PASS', 'ok']] }), []);
assert(p.ok && p.requirements[0].id === null && p.requirements[0].text === 'User can export', 'a row without an id is read as it is (a returned file, 11.3)');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 3: Run it; expected FAIL** — `npx tsx scripts/pr-verdict-test.ts`: `Cannot find module '../src/pr/verdict.js'`.

- [ ] **Step 4: Implement** `src/pr/verdict.ts`

```ts
/**
 * A Validation answer read through the step prompt's `output` roles (spec 7.7, 10 step 5, 11.3) and the
 * tightened status. Every heading, prefix and word comes from the roles (PR5); the answer is found at its
 * first declared heading, so a launcher's notices in front of it are ignored (14.8). No I/O, prints nothing.
 */
import type { OutputDecl } from './templates.js';
import { splitRow } from './roles-parse.js';

export interface VerdictRow { id: string | null; text: string; result: string; reason: string }
export interface VerdictIssue { severity: string; title: string; evidence: string; expected: string; actual: string }
export interface ParsedValidation {
  ok: boolean; problems: string[]; text: string; model_status: string;
  requirements: VerdictRow[]; issues: VerdictIssue[]; missing_evidence: string[];
}

const clean = (s: string): string => s.replace(/[*`]/g, '').trim();
const LEADING_ID = /^\[?([A-Z]+-\d+(?:\.\d+)?)\]?(?![\w.-])/;
const SEPARATOR = /^:?-+:?$/;

export function parseValidation(raw: string, out: OutputDecl, requiredIds: string[] = []): ParsedValidation {
  const problems: string[] = [];
  const headings = [out.verdict?.heading, out.requirement_table?.heading, out.issues?.heading, out.missing_evidence?.heading, out.summary?.heading]
    .filter((h): h is string => !!h);
  const all = raw.replace(/\r\n/g, '\n').split('\n');
  const start = all.findIndex(l => headings.includes(l.trim()));
  if (start < 0) return { ok: false, problems: ['no declared heading of the answer was found'], text: '', model_status: '', requirements: [], issues: [], missing_evidence: [] };
  const lines = all.slice(start);
  const hits = (h: string): number[] => lines.flatMap((l, i) => (l.trim() === h ? [i] : []));
  for (const h of headings) { const n = hits(h).length; if (n !== 1) problems.push(n ? `heading "${h}" occurs ${n} times` : `heading "${h}" is missing`); }
  const body = (h: string | undefined): string[] => {
    const i = h ? hits(h)[0] : undefined;
    if (i === undefined) return [];
    const rest = lines.slice(i + 1);
    const end = rest.findIndex(l => headings.includes(l.trim()));
    return end < 0 ? rest : rest.slice(0, end);
  };

  let model_status = '';
  const v = out.verdict;
  if (v) {
    const st = body(v.heading).filter(l => l.trim().startsWith(v.line_prefix));
    if (st.length !== 1) problems.push(st.length ? 'the status line is repeated' : 'the status line is missing');
    else {
      const word = clean(st[0].trim().slice(v.line_prefix.length));
      const key = Object.entries(v.words).find(([, w]) => w === word)?.[0];
      if (key) model_status = key;
      else problems.push(`status "${word}" is not one of ${Object.values(v.words).join(', ')}`);
    }
  }

  const requirements: VerdictRow[] = [];
  const t = out.requirement_table;
  if (t) {
    const rows = body(t.heading).filter(l => l.trim().startsWith('|'));
    const header = rows.length ? splitRow(rows[0]).map(clean) : [];
    const col = (role: string): number => { const h = t.columns.find(c => c.role === role)?.header; return h === undefined ? -1 : header.indexOf(h); };
    const [ci, cr, cw] = [col('requirement'), col('result'), col('reason')];
    if (ci < 0 || cr < 0) problems.push('the requirement table has no header row with the declared columns');
    else for (const line of rows.slice(1)) {
      const cells = splitRow(line);
      if (cells.every(c => SEPARATOR.test(c.trim()))) continue;
      const text = clean(cells[ci] ?? '');
      const word = clean(cells[cr] ?? '');
      const key = Object.entries(t.result_words).find(([, w]) => w === word)?.[0];
      if (!key) { problems.push(`row "${text}": result "${word}" is not one of ${Object.values(t.result_words).join(', ')}`); continue; }
      requirements.push({ id: LEADING_ID.exec(text)?.[1] ?? null, text, result: key, reason: cw >= 0 ? clean(cells[cw] ?? '') : '' });
    }
    for (const id of requiredIds) if (!requirements.some(r => r.id === id)) problems.push(`requirement ${id} has no row`);
  }

  const issues: VerdictIssue[] = [];
  const is = out.issues;
  if (is) for (const line of body(is.heading)) {
    const l = line.trim().replace(/^-\s+/, '* ');
    const field = is.fields.find(f => l.startsWith(f.line_prefix));
    if (field) { const last = issues[issues.length - 1]; if (last) (last as unknown as Record<string, string>)[field.role] = l.slice(field.line_prefix.length).trim(); continue; }
    const m = /^\*\s+\[([^\]]+)\]\s*(.*)$/.exec(l);
    if (!m) continue;
    const sev = is.severities.find(s => s.word === clean(m[1]));
    if (!sev) { problems.push(`issue severity "${m[1]}" is not one of ${is.severities.map(s => s.word).join(', ')}`); continue; }
    issues.push({ severity: sev.key, title: m[2].trim(), evidence: '', expected: '', actual: '' });
  }

  const me = out.missing_evidence;
  const missing_evidence = me ? body(me.heading).map(l => l.trim().replace(/^[-*]\s+/, '')).filter(x => x && x !== me.none_text) : [];
  return { ok: problems.length === 0, problems, text: lines.join('\n').trimEnd(), model_status, requirements, issues, missing_evidence };
}

/** Spec 7.7: fail on a fail status, row or blocking issue; else needs_review on a not_proven row or missing evidence; never looser than the model. */
export function tighten(p: Pick<ParsedValidation, 'model_status' | 'requirements' | 'issues' | 'missing_evidence'>, out: OutputDecl): 'pass' | 'fail' | 'needs_review' {
  const blocking = new Set((out.issues?.severities ?? []).filter(s => s.blocking).map(s => s.key));
  if (p.model_status === 'fail' || p.requirements.some(r => r.result === 'fail') || p.issues.some(i => blocking.has(i.severity))) return 'fail';
  if (p.model_status === 'needs_review' || p.requirements.some(r => r.result === 'not_proven') || p.missing_evidence.length > 0) return 'needs_review';
  return 'pass';
}
```

- [ ] **Step 5: Run; expected PASS** — `npx tsx scripts/pr-verdict-test.ts`, `npx tsx scripts/pr-no-literal-test.ts` exit 0; `tsc` clean.

- [ ] **Step 6: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/C1.done`

**Done when:** both tests pass, `tsc` clean.

---

### Task C2: The prompt (section 10 step 3) and `kg pr validate --print-prompt`

Spec 10 step 3: (a) a preamble of facts and three answer-form instructions, no instruction on how to judge; (b) the step prompt with its slots filled; (c) the Epic rendered from the bead (8.6) and each packet file; (d) the diff without the KG data paths, or above `validator.max_diff_bytes` the file list and the instruction to read with git. Hotfix: "no Output; the contract is the evidence file's claims". `--print-prompt FILE` "writes the prompt and stops" (no runner needed). Assumptions 5, 6.

**Files:** Create `src/pr/validate.ts` (the prompt and `runValidate` up to `--print-prompt`), `scripts/pr-validate-test.ts` (Part A); Modify `src/pr/cli.ts` (lock; the `validate` handler).

**Depends on:** B3 (`checkStep` comes in B4: C2 does not call it), C1 (lane order: none in code). **Parallel:** lane `validate`, b2 after A6. Wait: `( until [ -f /tmp/kg-sub4/B4.done ] && [ -f /tmp/kg-sub4/C1.done ]; do sleep 30; done )` (C2 imports `runner.ts` and `verdict.ts`).

- [ ] **Step 1: Write the failing test** `scripts/pr-validate-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * kg pr validate (spec 10, 7.7; tests 14.6, 14.8). Fixture packets and the fake runner; no model.
 *   Part A (task C2): the prompt: order, slots, hotfix fact, a diff above max_diff_bytes; --print-prompt needs no runner.
 *   Part B (task C3): the run: verdicts, retries, timeout, setup errors, provenance, the status line.
 * Usage: npx tsx scripts/pr-validate-test.ts [A|B]
 */
import { existsSync, readFileSync, writeFileSync, rmSync, mkdirSync, chmodSync } from 'fs';
import { basename, dirname, join } from 'path';
import { makeGoodPacket, type GoodPacket } from './fixtures/pr-fixture.js';
import { runValidate } from '../src/pr/validate.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: the prompt (task C2)');
  const g = await makeGoodPacket({ prefix: 'kg-val-a-' });
  try {
    const file = join(g.repo.tmp, 'prompt.md');
    const r = await runValidate({ root: g.root, printPrompt: file, sessionId: '', userFile: userFileOf(g), env: {} });
    const p = existsSync(file) ? readFileSync(file, 'utf-8') : '';
    assert(r.exitCode === 0 && p.length > 0, '--print-prompt writes the prompt and needs no runner (env has no PATH)', r.lines.join('; '));
    const order = ['Facts about this change', 'You are an independent Software Validation Agent', '----- EPIC.md -----', '----- OUTPUT.md -----', '----- TODO.md -----', '----- EVIDENCE.md -----', '----- diff -----', 'diff --git'].map(s => p.indexOf(s));
    assert(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), 'facts, the step prompt, the Epic, the files, the diff, in that order (14.6)', order.join(','));
    assert(p.includes('on branch feat/bulk-export at repos ') && !p.includes('{{'), 'the slots are filled');
    assert(p.includes('- mode: full') && p.includes('Bead: upcozm-fix0001') && p.includes('- diff hash: sha256:'), 'the facts and the Epic footer');
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({ prefix: 'kg-val-h-', mode: 'hotfix', shared: { validator: { timeout_seconds: 1500, max_diff_bytes: 10 } } });
  try {
    const file = join(h.repo.tmp, 'prompt.md');
    await runValidate({ root: h.root, printPrompt: file, sessionId: '', userFile: userFileOf(h), env: {} });
    const p = readFileSync(file, 'utf-8');
    assert(p.includes('- mode: hotfix: there is no output contract') && !p.includes('----- EPIC.md -----'), 'hotfix: the fact, and no Epic file');
    assert(p.includes('above 10; read each changed file') && !p.includes('diff --git'), 'a diff above max_diff_bytes: the list and the git instruction');
  } finally { h.cleanup(); }
}

// Part B: task C3.

const only = process.argv[2];
(async () => {
  if (!only || only === 'A') await partA();
  // <parts>
})().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/pr-validate-test.ts A`: `Cannot find module '../src/pr/validate.js'`.

- [ ] **Step 3: Implement** `src/pr/validate.ts` (C3 completes `runValidate` below the `--print-prompt` return)

```ts
/**
 * `kg pr validate` (spec 10, 7.7): the optional local validation. Template check and lint --complete,
 * the diff and packet hashes, the prompt (facts, the step prompt with its slots filled, the Epic and the
 * packet files, the diff), the runner through runStep (runner.ts, the only process start), parse and tighten
 * (verdict.ts), VALIDATION.md and verdict.json. No host, no scheduling (D12, D17). Prints nothing.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { diffHash, git, sha256Hex, KG_DATA_EXCLUDES, type DiffHash } from './diff-hash.js';
import { fullTemplateCheck, runLint } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened } from './packet-store.js';
import { getSetting, loadSettings } from './settings.js';
import { packetHash } from './gate.js';
import { renderEpicFile } from './export.js';
import { loadLedger } from './evidence.js';
import { briefsFromSync, relatedBeadsLine } from '../links/bead-links.js';
import { checkStep, runStep, RunnerError, type StepRun } from './runner.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';
import { getRuntimeVersion } from '../version.js';

export interface PromptInput { o: Opened; diff: DiffHash; lintLines: string[]; maxDiffBytes: number; repo: string }

/** Spec 10 step 3: (a) facts and the answer's form, (b) the step prompt, slots filled, (c) the Epic and the files, (d) the diff. */
export function buildPrompt(i: PromptInput): string {
  const { o, diff } = i;
  const p = o.packet;
  const set = o.set;
  const root = o.project.projectDir;
  const range = [diff.range.base, diff.range.head, '--', '.', ...KG_DATA_EXCLUDES];
  const files = git(root, ['-c', 'core.quotepath=off', 'diff', '--numstat', '--no-renames', ...range]).stdout.split('\n').filter(Boolean)
    .map(l => { const [a, d, f] = l.split('\t'); return `  - ${f} (+${a} -${d})`; });
  const runs = loadLedger(o.dir).records.map(r => `  - ${r.id} ${r.kind === 'manual' ? 'manual check' : `\`${r.command}\``}, exit ${r.exit_code}, rows ${r.rows.join(', ')}, for the current diff: ${r.diff_hash === diff.hash ? 'yes' : 'no'}`);
  const facts = [
    'Facts about this change, from kg pr validate (the knowledge graph tool):',
    `- repository: ${i.repo}`,
    `- branch: ${p.branch}, target ${p.target} (diff base ${diff.range.targetRef})`,
    `- base commit: ${diff.range.base}`,
    `- head commit: ${diff.range.head}`,
    `- diff hash: ${diff.hash}`,
    p.mode === 'full' ? '- mode: full' : '- mode: hotfix: there is no output contract; the contract is the claims of the evidence file',
    '- changed files:', ...(files.length ? files : ['  - none']),
    `- lint (kg pr lint --complete): ${i.lintLines.length ? `${i.lintLines.length} problem(s)` : 'clean'}`, ...i.lintLines.map(l => `  - ${l}`),
    '- captured runs:', ...(runs.length ? runs : ['  - none']),
    `- scope: ${p.scope.length ? p.scope.join(', ') : 'every item of the bead'}`,
    ...p.related.filter(r => r.carries.length).map(r => `- related change ${r.ref} (${r.relation}) carries ${r.carries.join(', ')}`),
    'Answer form:',
    '1. Start each row of the requirement table with the item id in brackets, for example [R-1].',
    '2. Read only; change nothing in the checkout.',
    '3. Answer in the required format below and write nothing after it.',
  ];
  const name = set.set.step_prompts.validate;
  let prompt = set.texts[name] ?? '';
  const values: Record<string, string> = { branch: p.branch, repo: i.repo };
  for (const [slot, token] of Object.entries(set.roles[name]?.slots ?? {})) prompt = prompt.split(token).join(values[slot] ?? '');
  const parts = [facts.join('\n'), '', prompt.trimEnd(), ''];
  for (const f of o.modeFiles) {
    if (f === set.set.bead) {
      const bead = o.model?.bead;
      if (p.mode === 'full' && bead) parts.push(`----- ${f}.md -----`, renderEpicFile(set.roles[f], bead, p, relatedBeadsLine(bead.ref, briefsFromSync(o.project.kgDir))).trimEnd(), '');
      continue;
    }
    const path = join(o.dir, `${f}.md`);
    parts.push(`----- ${f}.md -----`, existsSync(path) ? readFileSync(path, 'utf-8').trimEnd() : '(missing)', '');
  }
  const d = git(root, ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--no-renames', '--unified=3', ...range]).stdout;
  parts.push('----- diff -----');
  parts.push(Buffer.byteLength(d) <= i.maxDiffBytes ? d.trimEnd()
    : `The diff is ${Buffer.byteLength(d)} bytes, above ${i.maxDiffBytes}; read each changed file listed above with: git diff ${diff.range.base} ${diff.range.head} -- <file>`);
  return `${parts.join('\n')}\n`;
}

export interface ValidateOptions {
  root: string; packetId?: string; runner?: string; base?: string; printPrompt?: string;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: () => Date;
}
export interface ValidateRun { exitCode: number; lines: string[]; info: string[] }

export async function runValidate(v: ValidateOptions): Promise<ValidateRun> {
  let o: Opened;
  try { o = await openPacket({ root: v.root, packetId: v.packetId, sessionId: v.sessionId, userFile: v.userFile, env: v.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, lines: e.lines, info: [] }; throw e; }
  const info = [...o.notes];
  const name = o.set.set.step_prompts.validate;
  const out = name ? o.set.roles[name]?.output : undefined;
  if (!name || !out) return { exitCode: 4, lines: ['K1 template: set.json names no validate step prompt with an output block'], info };
  const env = v.env ?? process.env;
  const settings = loadSettings({ projectRoot: o.project.projectDir, userFile: v.userFile, env: v.env, flags: v.runner ? { pr: { steps: { validate: { runner: v.runner } } } } : undefined });
  // <runner-check> (task C3)
  const remote = String(getSetting(o.settings, 'pr.remote'));
  let diff: DiffHash;
  try { diff = diffHash(o.project.projectDir, remote, o.packet.target, { base: v.base }); }
  catch (e) { return { exitCode: 2, lines: [`validate: cannot compute the diff hash: ${(e as Error).message.split('\n')[0]} | fix: git fetch ${remote}`], info }; }
  const lint = await runLint({ root: o.project.projectDir, packetId: o.packet.id, complete: true, sessionId: v.sessionId, userFile: v.userFile, env: v.env });
  const url = git(o.project.projectDir, ['remote', 'get-url', remote]);
  const prompt = buildPrompt({ o, diff, lintLines: lint.lines, maxDiffBytes: Number(getSetting(o.settings, 'pr.validator.max_diff_bytes') ?? 400000), repo: url.status === 0 ? url.stdout.trim() : basename(o.project.projectDir) });
  if (v.printPrompt) { writeFileSync(v.printPrompt, prompt); return { exitCode: 0, lines: [`wrote the prompt to ${v.printPrompt}`], info }; }
  // <run> (task C3)
  return { exitCode: 4, lines: ['validate: the run is built by task C3'], info };
}
```

(`settings`, `env`, `out`, `rmSync`, `sha256Hex`, `writePacket`, `runStep`, `checkStep`, `RunnerError`, `StepRun`, `parseValidation`, `tighten`, `ParsedValidation`, `getRuntimeVersion`, `packetHash` are used by C3; if `tsc` reports an unused import under `noUnusedLocals`, add them in C3 instead.)

- [ ] **Step 4: The CLI** (take `/tmp/kg-prcli.lock`): import `import { runValidate } from './validate.js';`; inside `// <pr-commands>`:

```ts
  validate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', 'packet-dir': 'string', runner: 'string', base: 'string', 'print-prompt': 'string' });
    if (flags['packet-dir'] !== undefined) throw new UsageError('--packet-dir is deferred to sub-project 6 (spec 16.2)');
    const r = await runValidate({
      root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      runner: typeof flags.runner === 'string' ? flags.runner : undefined, base: typeof flags.base === 'string' ? flags.base : undefined,
      printPrompt: typeof flags['print-prompt'] === 'string' ? resolve(process.cwd(), flags['print-prompt']) : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
```

- [ ] **Step 5: Run; expected PASS** — `npx tsx scripts/pr-validate-test.ts A`, `npx tsx scripts/pr-no-literal-test.ts`, `npx tsx scripts/pr-cli-test.ts` exit 0; `tsc` clean.

- [ ] **Step 6: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/C2.done`

**Done when:** Part A and the two regression tests pass, `tsc` clean.

---

### Task C3: The run: runner, retry, verdict, provenance, the status line

Spec 10 steps 4-6, 7.7 (verdict fields, `overrides`, `launcher` base name, stale), 5.2 (a missing launcher: exit 2 before the prompt, no verdict), 5.3 (provenance of a runner-written file), 14.6, 14.8. Index deviations 12, 13, 15. Exit: pass 0, fail 1, needs_review 3, error 4, setup 2.

**Files:** Modify `src/pr/validate.ts`, `src/pr/stamp.ts` (`ProvenanceEntry`), `src/pr/cli.ts` (lock; the `status` handler), `scripts/pr-validate-test.ts` (Part B).

**Depends on:** C2, B4. **Parallel:** lane `validate`, b2.

- [ ] **Step 1: Write the failing test** — in `scripts/pr-validate-test.ts` add `import { answer, ALL_ROWS } from './fixtures/validation-answer.js';`, `import { runGate } from '../src/pr/gate.js';`, `partB` above `// Part B`, and `if (!only || only === 'B') await partB();` after `// <parts>`:

```ts
const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const NODE_PATH = `${dirname(process.execPath)}:/usr/bin:/bin`;

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the run (task C3)');
  const g = await makeGoodPacket({ prefix: 'kg-val-b-', shared: { validator: { timeout_seconds: 2, max_diff_bytes: 400000 } } });
  const log = join(g.repo.tmp, 'fake.log');
  const answers = join(g.repo.tmp, 'answers.json');
  const launcher = (argv: string[]) => writeFileSync(userFileOf(g), JSON.stringify({ agents: { launchers: { claude: argv } } }));
  const starts = () => (existsSync(log) ? readFileSync(log, 'utf-8').split('\n').filter(l => l.includes('"argv"')).length : 0);
  const verdict = () => JSON.parse(readFileSync(join(g.dir, 'verdict.json'), 'utf-8'));
  const vmd = join(g.dir, 'VALIDATION.md');
  const run = async (texts: string[], extra: Record<string, string> = {}, opts: { runner?: string; base?: string } = {}) => {
    writeFileSync(answers, JSON.stringify(texts));
    rmSync(log, { force: true });
    return runValidate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: { PATH: NODE_PATH, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: answers, ...extra }, ...opts });
  };
  try {
    launcher([process.execPath, FAKE]);
    let r = await run([answer()]);
    let vd = verdict();
    assert(r.exitCode === 0 && vd.status === 'pass' && vd.model_status === 'pass' && readFileSync(vmd, 'utf-8') === `${answer().trimEnd()}\n`, 'canned pass: exit 0, VALIDATION.md equals the answer', r.lines.join('; '));
    assert(vd.runner === 'claude' && vd.launcher === basename(process.execPath) && vd.producer === 'runner' && vd.model === 'opus' && vd.requirements.length === 5 && /^sha256:/.test(vd.diff_hash), 'verdict fields (7.7)');
    assert(vd.overrides.some((x: { key: string; layer: string }) => x.key === 'agents.launchers.claude' && x.layer === 'user'), 'a user-layer launcher is listed in overrides (14.8)');
    const prov = JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8')).provenance.VALIDATION;
    assert(prov?.producer === 'runner' && prov.launcher === basename(process.execPath) && prov.model_source === 'runner', 'the runner-written file has its provenance');
    writeFileSync(join(g.kgDir, 'settings.local.json'), JSON.stringify({ pr: { gate: { require_validation: true } } }));
    const gate = await runGate({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(!gate.violations.some(x => /^V[123]$/.test(x.rule)), 'with require_validation the gate accepts this verdict (V1-V3)', gate.lines.join('; '));
    rmSync(join(g.kgDir, 'settings.local.json'));
    const st = g.kg(['pr', 'status']);
    assert(st.out.includes('validation: pass (model said pass)') && !st.out.includes('stale'), 'kg pr status shows the verdict line', st.out);

    r = await run([answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'FAIL', 'no test']] })]);
    assert(r.exitCode === 1 && verdict().status === 'fail' && verdict().model_status === 'pass', 'pass with a failed row: fail (tightening)');
    r = await run([answer({ issues: ['* [BLOCKER] Data loss'] })]);
    assert(r.exitCode === 1 && verdict().issues[0].severity === 'blocker', 'a blocking issue: fail');
    r = await run([answer({ rows: [...ALL_ROWS.slice(0, 4), ['[R-5] requirement R-5', 'NOT_PROVEN', 'no run']] })]);
    assert(r.exitCode === 3 && verdict().status === 'needs_review', 'a not_proven row: needs_review, exit 3');
    r = await run(['garbage', 'garbage again']);
    assert(r.exitCode === 4 && starts() === 2 && verdict().status === 'error' && verdict().error.code === 'malformed_output' && !existsSync(vmd), 'malformed twice: exit 4, the runner started exactly twice, no VALIDATION.md');
    r = await run(['garbage', answer()]);
    assert(r.exitCode === 0 && starts() === 2, 'malformed once, then good: pass on the second start');
    const t0 = Date.now();
    r = await run([answer()], { FAKE_RUNNER_SLEEP_MS: '30000' });
    assert(r.exitCode === 4 && verdict().error.code === 'runner_timeout' && Date.now() - t0 < 12000, 'timeout: killed, error runner_timeout', `${Date.now() - t0}ms`);

    rmSync(join(g.dir, 'verdict.json'), { force: true });
    r = await run([answer()], {}, { runner: 'nope' });
    assert(r.exitCode === 2 && starts() === 0 && !existsSync(join(g.dir, 'verdict.json')), 'unknown runner: exit 2 before any start, no verdict');
    launcher(['ccs', 'claude']);
    r = await run([answer()]);
    assert(r.exitCode === 2 && r.lines[0].startsWith('launcher "ccs" for claude is not on PATH') && !existsSync(join(g.dir, 'verdict.json')), 'launcher not on PATH: exit 2, no verdict (14.8)', r.lines.join('; '));
    const bin = join(g.repo.tmp, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'ccs'), `#!/bin/sh\nshift\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(join(bin, 'ccs'), 0o755);
    launcher(['ccs', '--secret-profile']);
    r = await run([answer()], { PATH: `${bin}:${NODE_PATH}` });
    const raw = readFileSync(join(g.dir, 'verdict.json'), 'utf-8') + readFileSync(join(g.dir, 'packet.json'), 'utf-8');
    assert(r.exitCode === 0 && verdict().launcher === 'ccs' && !raw.includes('secret-profile'), 'a launcher argument never reaches the verdict or packet.json (14.8)');
    r = await run([answer()], { PATH: `${bin}:${NODE_PATH}` }, { base: 'no-such-ref' });
    assert(r.exitCode === 2 && r.lines[0].includes('cannot compute the diff hash'), 'no diff hash: exit 2 (index deviation 13)');
    const c = g.kg(['pr', 'validate', '--packet-dir', 'x']);
    assert(c.status === 2 && c.errOut.includes('deferred'), '--packet-dir is deferred');
  } finally { g.cleanup(); }
}
```

- [ ] **Step 2: Run; expected FAIL** — `npx tsx scripts/pr-validate-test.ts B`: the run cases fail (`the run is built by task C3`).

- [ ] **Step 3: Provenance type** — in `src/pr/stamp.ts`, `ProvenanceEntry` becomes `producer: 'session' | 'person' | 'runner'`, `model_source: 'transcript' | 'self-reported' | 'runner' | 'none'`, and gains `launcher?: string; // only when a runner wrote the file (spec 5.2)`.

- [ ] **Step 4: Implement the run** in `src/pr/validate.ts`: replace `// <runner-check> (task C3)` with

```ts
  if (!v.printPrompt) {
    try { checkStep('validate', { settings, workdir: o.project.projectDir, env }); }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], info }; throw e; }
  }
```

and replace `// <run> (task C3)` and the line after it with

```ts
  const timeoutMs = Number(getSetting(settings, 'pr.validator.timeout_seconds') ?? 1500) * 1000;
  const required = o.packet.mode === 'full' ? (o.model?.byRole.requirements ?? []).map(x => x.id) : [];
  const startedAt = (v.now?.() ?? new Date()).toISOString();
  let run!: StepRun;
  let parsed: ParsedValidation | null = null;
  let error: { code: string; message: string } | null = null;
  let ask = prompt;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { run = await runStep('validate', { settings, prompt: ask, workdir: o.project.projectDir, timeoutMs, env }); }
    catch (e) { if (e instanceof RunnerError) return { exitCode: 2, lines: [e.message], info }; throw e; }
    if (run.kind === 'timeout') { error = { code: 'runner_timeout', message: `killed after ${timeoutMs / 1000} s` }; break; }
    if (run.kind === 'failed') { error = { code: 'runner_failed', message: `exit ${run.exitCode}: ${run.stderrTail.trim().split('\n').pop() ?? ''}` }; break; }
    const p = parseValidation(run.output, out, required);
    if (p.ok) { parsed = p; error = null; break; }
    error = { code: 'malformed_output', message: p.problems.join('; ') };
    ask = `${prompt}\nYour previous answer could not be read:\n${p.problems.map(x => `- ${x}`).join('\n')}\nAnswer again, in the required format only.\n`;
  }
  const status = parsed ? tighten(parsed, out) : 'error';
  const finishedAt = (v.now?.() ?? new Date()).toISOString();
  const beadSha = o.packet.mode === 'full' ? o.model?.bead?.contentSha256 ?? null : null;
  const vName = o.set.set.validation_file;
  const vPath = join(o.dir, `${vName}.md`);
  const text = parsed ? `${parsed.text.trimEnd()}\n` : '';
  const verdict = {
    schema: 'kg-pr-verdict/1', status, model_status: parsed?.model_status ?? '', mode: o.packet.mode,
    diff_hash: diff.hash, packet_hash: packetHash(o, beadSha), producer: 'runner', runner: run.resolved.name,
    launcher: run.resolved.launcher_program, model: run.resolved.model, overrides: settings.overrides,
    kg_version: getRuntimeVersion(), prompt_sha256: sha256Hex(prompt), started_at: startedAt, finished_at: finishedAt,
    requirements: (parsed?.requirements ?? []).map(r => ({ id: r.id, result: r.result, reason: r.reason })),
    issues: parsed?.issues ?? [], missing_evidence: parsed?.missing_evidence ?? [], error,
  };
  // a stale text never sits beside a new verdict (index deviation 12)
  if (parsed) writeFileSync(vPath, text); else rmSync(vPath, { force: true });
  writeFileSync(join(o.dir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
  if (parsed) {
    o.packet.provenance[vName] = { producer: 'runner', runner: run.resolved.name, launcher: run.resolved.launcher_program, model: run.resolved.model, model_source: run.resolved.model === 'unknown' ? 'none' : 'runner', session_id: '', at: finishedAt, sha256: sha256Hex(text) };
    writePacket(o.dir, o.packet);
  }
  const head = `validation ${status}${parsed && status !== parsed.model_status ? ` (the model said ${parsed.model_status}; tightened, 7.7)` : ''}: runner ${run.resolved.name} via ${run.resolved.launcher_program}, model ${run.resolved.model}, ${Math.round(run.durationMs / 1000)} s`;
  const lines = [head, parsed ? `wrote ${vPath} and verdict.json` : `no ${vName}.md: ${error?.code} (${error?.message}); verdict.json records it`,
    ...(parsed?.requirements ?? []).filter(r => r.result !== 'pass').map(r => `  ${r.id ?? r.text}: ${r.result}: ${r.reason}`)];
  return { exitCode: ({ pass: 0, fail: 1, needs_review: 3, error: 4 } as Record<string, number>)[status], lines, info: [...info, ...lint.info] };
```

Then add the status line helper at the end of the file:

```ts
/** Spec 7.7: `kg pr status` shows the tightened status and the model's, and whether the verdict is stale. */
export function verdictLine(o: Opened, diff: DiffHash | null, beadSha: string | null): string | null {
  const path = join(o.dir, 'verdict.json');
  if (!existsSync(path)) return null;
  let v: { status?: string; model_status?: string; diff_hash?: string; packet_hash?: string; mode?: string };
  try { v = JSON.parse(readFileSync(path, 'utf-8')); } catch { return 'validation: verdict.json does not parse (kg pr validate)'; }
  const stale = v.diff_hash !== (diff?.hash ?? '') || v.packet_hash !== packetHash(o, beadSha) || v.mode !== o.packet.mode;
  return `validation: ${v.status} (model said ${v.model_status || 'nothing'})${stale ? ', stale (kg pr validate)' : ''}`;
}
```

- [ ] **Step 5: The status line** (take `/tmp/kg-prcli.lock`): import `verdictLine` from `./validate.js` (extend the C2 import); in the `status` handler, right before `out('Next: kg pr lint --complete (lists each problem with its fix).');`:

```ts
    let sd: ReturnType<typeof diffHash> | null = null;
    try { sd = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); } catch { /* lint reported X0 */ }
    const vl = verdictLine(o, sd, o.packet.mode === 'full' ? (await readBead(o.project, o.packet.bead.ref)).bead?.contentSha256 ?? null : null);
    if (vl) out(vl);
```

- [ ] **Step 6: Run; expected PASS** — `npx tsx scripts/pr-validate-test.ts` (A and B), `npx tsx scripts/pr-gate-test.ts`, `npx tsx scripts/pr-export-test.ts`, `npx tsx scripts/pr-stamp-test.ts`, `npx tsx scripts/pr-cli-test.ts`, `npx tsx scripts/pr-no-literal-test.ts` exit 0; `tsc` clean.

- [ ] **Step 7: Mark done** — `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/C3.done`

**Done when:** the tests above pass, `tsc` clean.

---

### Task C4: Architecture docs

**Files:** `docs/architect/M10-pr-packet/module.yaml`, `contract.yaml`, `decisions/D004-runner-is-a-thin-launcher.yaml`, `examples/verdict.schema.yaml`; `docs/architect/M05-work-tracking/module.yaml`, `decisions/` (next free id: `ls` first) `D00x-step-beads-are-a-projection.yaml`, `examples/issue.schema.yaml`; generated READMEs, specs, PNGs.

**Depends on:** nothing (step 2 at once, before lanes create files). **Parallel:** lane `docs`, b3 (step 2 first; steps 3-6 after C1).

- [ ] **Step 1:** load the skill `architect-docs`; `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check` (expected now: `0 violation(s)`).
- [ ] **Step 2: owns first.** M10 `owns` gains `"src/pr/steps.ts"`, `"src/pr/runner.ts"`, `"src/pr/verdict.ts"`, `"src/pr/validate.ts"`; `build_note` ends `; sub-project 4: step beads (CLI side), the claude runner and launcher, the local validator`; `does` gains `"Project an approved Epic's TODO into step beads through the daemon"`, `"Start the runner of a step through the launcher (the only process start from runner settings)"`, `"Run the optional local validation and write the verdict"`. M05 `owns` gains `"src/tools/step-ref.ts"`, `"src/tools/issue-steps.ts"`; `does` gains `"Keep step beads: a hidden projection of a packet's TODO (daemon method issue_steps_sync, no MCP tool)"`. Run `node $A check`: no O1/O2 line.
- [ ] **Step 3: contract output** — M10 `contract.yaml` `outputs:` gains (same `to:` / stage form as `handover_folder`):

```yaml
  - id: local_verdict
    label: "local verdict"
    to: M09
    stage: 6
    step: 52
    format: file
    schema: examples/verdict.schema.yaml
    trigger: "an agent or a person runs kg pr validate"
```

  and `examples/verdict.schema.yaml`:

```yaml
# The local validation's record (spec 7.7).
verdict:
  status: {type: "string", key: true, description: "pass, fail, needs_review or error; tightened from the model's, never looser"}
  model_status: {type: "string", description: "the status line of the answer"}
  diff_hash: {type: "string", description: "stale when it differs from the current diff hash (V2)"}
  packet_hash: {type: "string"}
  runner: {type: "string"}
  launcher: {type: "string", description: "the program's base name only"}
  overrides: {type: "list<object>", description: "runner, step or launcher values not from the shared file, with their layer"}
```

- [ ] **Step 4: decisions** (the style of `D002-hook-blocks-own-gaps.yaml`): M10 `D004-runner-is-a-thin-launcher.yaml` — context "D4, D17, D18: a runner is an existing agent command; the KG must not become a workflow engine"; options A "an SDK client per provider" / B "one resolver plus one spawn in runner.ts, the launcher per machine"; chosen B; consequences "runStep is the only process start from runner settings (pr-runner-test Part C)", "a missing launcher is a setup error, exit 2, no verdict", "the verdict records the launcher's base name only"; evidence `scripts/pr-runner-test.ts`, `scripts/pr-validate-test.ts`. M05 `D00x-step-beads-are-a-projection.yaml` — context "decision 6c0e065f: TODO items as beads for a team's ready queue, TODO.md stays the one linted source"; options A "beads written by agents" / B "a one-way projection written only by issue_steps_sync"; chosen B; consequences "hidden by default, listed on the Epic", "placeholder embedding: no model call, no auto-link", "the Epic's blocked_by names its steps without a version raise"; evidence `scripts/step-beads-test.ts`, `scripts/pr-steps-test.ts`.
- [ ] **Step 5:** M05 `examples/issue.schema.yaml`, under `issue:`: `tags: {type: "list<string>", description: "pr-step marks a step bead (ref <epic>/<packet>/<T-id>); pr-step-dropped a step whose TODO line was removed"}`.
- [ ] **Step 6:** `node $A gen && node $A render --stale && node $A check` — expected `0 violation(s)`; glossary terms go into `docs/architect/glossary.yaml` in sorted position. A tooling failure of `render`: stop and report (never hand-stamp a `source_sha256`). Then `mkdir -p /tmp/kg-sub4 && touch /tmp/kg-sub4/C4.done`.

**Done when:** `check` prints `0 violation(s)`; `grep -c 'src/pr/' docs/architect/M10-pr-packet/module.yaml` prints `24`.

---

### Task C5: Docs sync (`CLAUDE.md`, `docs/*.md`)

**Depends on:** every code task. **Parallel:** lane `docs`, b1. Wait: `( until for t in A1 A2 A3 A4 A5 A6 B1 B2 B3 B4 B5 C1 C2 C3; do [ -f /tmp/kg-sub4/$t.done ] || exit 1; done; do sleep 30; done )`.

- [ ] **Step 1:** load the repo skill `sync-docs` and its doc map; read the real code for every fact (the code wins over this plan).
- [ ] **Step 2: `CLAUDE.md`** — CLI row `pr <sub>` gains `validate [--packet ID] [--runner NAME] [--base REF] [--print-prompt FILE]`, `todo sync`, `abandon --reason TEXT`; Testing gains `npx tsx scripts/step-beads-test.ts`, `step-links-test`, and the PR loop gains `pr-steps pr-runner pr-verdict pr-validate`; Key Files rows for `src/tools/step-ref.ts`, `src/tools/issue-steps.ts`, `src/pr/steps.ts`, `src/pr/runner.ts`, `src/pr/verdict.ts`, `src/pr/validate.ts`, `scripts/fixtures/fake-runner.mjs`, `scripts/fixtures/validation-answer.ts`; kg beads: step beads (tag `pr-step`, ref `<epic>/<packet>/<T-id>`, `issue_steps_sync` daemon method only so "MCP tools exposed 47" stays, `include_steps` on `issue_list` / `issue_ready`, `steps` in `issue_show`, `closed_steps` from `issue_close`, placeholder embedding, imported without embedding or relink); `kg doctor` row: launchers, runners, non-default settings; Settings: F4; templates: T7.
- [ ] **Step 3: `docs/*.md`** per the doc map, at least `docs/tools.md` (`include_steps`, `steps`, `closed_steps`), `docs/tool-handlers.md` (`handleIssueStepsSync`, the close sweep), `docs/storage.md` / `docs/engine.md` (the placeholder embedding of a step), `docs/mcp-server.md` (`kg pr validate`, `todo sync`, `abandon`, doctor lines, `issue_steps_sync` over `/rpc` only).
- [ ] **Step 4: check** — `for s in 'kg pr validate' 'todo sync' 'kg pr abandon' 'issue_steps_sync' 'include_steps' 'pr-step' 'src/pr/runner.ts' 'src/pr/verdict.ts' 'src/pr/validate.ts' 'src/pr/steps.ts' 'src/tools/step-ref.ts' 'src/tools/issue-steps.ts' 'fake-runner.mjs' 'step-beads-test' 'pr-validate' 'pr-runner' 'F4' 'T7'; do grep -q -- "$s" CLAUDE.md || echo "CLAUDE.md lacks: $s"; done; grep -q issue_steps_sync docs/tool-handlers.md || echo 'tool-handlers.md lacks issue_steps_sync'; grep -q 'kg pr validate' docs/mcp-server.md || echo 'mcp-server.md lacks kg pr validate'` — expected no output. Then `touch /tmp/kg-sub4/C5.done`.

**Done when:** step 4 prints nothing.

---

### Task C6: Final run: suite, rule index, acceptance, the real runs

Spec 15 item 4 "Done when": tests 14.6 and the launcher part of 14.8 green; "one real run per shipped runner is recorded (launcher, command, runner version, whether subagents were used, duration), including one through `ccs claude`, and the built-in `args` of any runner that needed a change are corrected". Decision 6c0e065f end to end.

**Depends on:** every other task. Wait: `( until for t in A1 A2 A3 A4 A5 A6 B1 B2 B3 B4 B5 C1 C2 C3 C4 C5; do [ -f /tmp/kg-sub4/$t.done ] || exit 1; done; do sleep 30; done )`.

- [ ] **Step 1: The full suite** — `bash /tmp/kg-suite.sh /tmp/kg-sub4-final.log; cat /tmp/kg-sub4-final.log`. Expected: `tsc exit=0`, `build exit=0`, every `*-test` `exit=0`, `archdocs: ... 0 violation(s) ...`, `DONE`. Ollama-only parts are listed as not run when `curl -s localhost:11434/api/tags` does not answer.
- [ ] **Step 2: Rule index** — the proof of the index file prints `missing: none`; then `grep -q "rule: 'F4'" src/pr/settings.ts && grep -q "'T7'" src/pr/templates.ts && echo code-ok` prints `code-ok`.
- [ ] **Step 3: Acceptance through the built CLI** (scratch project, temp daemon, fake runner; never a live KG):

```bash
REPO=$PWD; T=$(mktemp -d /tmp/kg-accept4-XXXX)
cat > $T/run.ts <<EOF
import { makeGoodPacket } from '$REPO/scripts/fixtures/pr-fixture.ts';
import { startTempDaemon } from '$REPO/scripts/fixtures/pr-daemon.ts';
import { spawnSync } from 'child_process';
import { writeFileSync } from 'fs';
const g = await makeGoodPacket({ prefix: 'kg-accept4-' });
const d = await startTempDaemon(g.root);
const kg = (args: string[], env: Record<string, string> = {}) => { const r = spawnSync('node', ['$REPO/dist/cli.js', ...args], { cwd: g.root, env: { ...g.env, CLAUDE_CODE_SESSION_ID: d.sessionId, ...env }, encoding: 'utf-8' }); return \`\${args.join(' ')} -> exit \${r.status}\n\${r.stdout}\${r.stderr}\`; };
console.log(kg(['pr', 'todo', 'sync']));
console.log(JSON.stringify(await d.rpc('issue_show', { issue_ref: g.beadRef })).slice(0, 600));
writeFileSync(g.home + '/.knowledge-graph/knowledge.json', JSON.stringify({ agents: { launchers: { claude: [process.execPath, '$REPO/scripts/fixtures/fake-runner.mjs'] } } }));
writeFileSync('$T/answers.json', JSON.stringify([(await import('$REPO/scripts/fixtures/validation-answer.ts')).answer()]));
console.log(kg(['pr', 'validate'], { FAKE_RUNNER_ANSWERS: '$T/answers.json' }));
console.log(kg(['pr', 'status']));
console.log(kg(['doctor']));
console.log(kg(['pr', 'abandon', '--reason', 'acceptance']));
await d.stop(); g.cleanup();
EOF
npx tsx $T/run.ts
```

  Expected, recorded for the report: `todo sync` exit 0 `7 created`; `issue_show` lists seven steps; `validate` exit 0 `validation pass`; `status` shows `validation: pass (model said pass)`; `doctor` shows `Launcher claude` and `Runner validate`; `abandon` exit 0 and the moved folder.
- [ ] **Step 4: (owner's machine only) the real runs** — only the coordinator decides to run them; they cost model money (`budget_usd` 3 each). In a scratch project, with the real HOME (the agent's own login), outside any Claude Code variables:

```bash
REPO=$PWD; T=$(mktemp -d /tmp/kg-sub4-real-XXXX)
cat > $T/make.ts <<EOF
import { makeGoodPacket } from '$REPO/scripts/fixtures/pr-fixture.ts';
const g = await makeGoodPacket({ prefix: 'kg-sub4-real-', shared: { runners: { claude: { budget_usd: 3 } } } });
process.stdout.write(g.root);
EOF
R=$(npx tsx $T/make.ts); cd $R
clean() { env -u CLAUDE_CODE_SESSION_ID -u CLAUDE_PROJECT_DIR -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT "$@"; }
claude --version; command -v ccs && ccs --version
clean node $REPO/dist/cli.js doctor | grep -E 'Launcher|Runner'
clean node $REPO/dist/cli.js pr validate > $T/runA.out 2>&1; echo "A exit=$?"; cp .knowledge-graph/state/pr/bulk-export/verdict.json $T/verdictA.json
command -v ccs && { KG_SETTINGS='{"agents":{"launchers":{"claude":["ccs","claude"]}}}' clean node $REPO/dist/cli.js pr validate > $T/runB.out 2>&1; echo "B exit=$?"; cp .knowledge-graph/state/pr/bulk-export/verdict.json $T/verdictB.json; }
```

  Record per run: launcher (`verdict.launcher`), command (the `Runner validate` doctor line), runner version, duration (`finished_at - started_at`), exit and status. Exit 0, 1 or 3 = the shipped args work; exit 4 with `malformed_output` = read `runA.out` and the answer, fix the parser or the preamble; exit 4 `runner_failed` = a flag the program rejects: correct `BUILTIN_RUNNERS.claude.args` (through the coordinator; spec 15 "the built-in args of any runner that needed a change are corrected"). Optional observation of subagents (one more run): `clean node $REPO/dist/cli.js pr validate --print-prompt $T/p.md && clean claude -p --model opus --output-format stream-json --verbose --permission-mode dontAsk --allowedTools "Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *) Bash(git grep *)" --no-session-persistence --max-budget-usd 3 < $T/p.md > $T/runC.jsonl; grep -cE '"name":"(Agent|Task)"' $T/runC.jsonl` — a count above 0 = subagents used; otherwise record "not observed".
- [ ] **Step 5: Report** — suite log, proof outputs, acceptance output, the real-run record (or "not run" and why); `touch /tmp/kg-sub4/C6.done`.

**Done when:** steps 1-3 are green, step 4 recorded or reported as not run, and the coordinator has the report.

---

## Self-review findings (2026-12-10), fixed in the parts above

1. `writeBead` names a sync file by ref; a step ref holds `/`, so A5's test writes its step file directly.
2. `runStep`'s fake runner argv excludes `node` and the script: the first runner argument is `-p` (B4).
3. The spec's fix line `kg settings set ... --user` names a deferred command; `missingLauncher` says to edit `~/.knowledge-graph/knowledge.json` instead (B3), as sub-project 2 did for F1.
4. `pr-setup-test.ts` asserted the old `info: runners` line and depends on `claude` being on `PATH`; B5 makes it hermetic with a `["node"]` launcher.
5. `issue_close` returns internal chunk ids for the export queue; the daemon strips them from the agent's answer (A3).
6. Not covered here, on purpose: `kg pr feedback` (sub-project 5) reuses `parseValidation` with no required ids; C1 tests that form.
