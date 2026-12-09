# PR flow sub-project 5, part a: `kg pr feedback` (A1-A4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index: `2026-12-09-pr-flow-sub5.md`. This part holds the "Rules for every task" of all three parts.

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`): `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `console.error('\n📊 Results: ...')`, `process.exit(failed > 0 ? 1 : 0)`), temporary folders and scratch repositories from `scripts/fixtures/pr-git.ts` / `pr-fixture.ts`, never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0).
6. `npm run build` wipes `dist/`. Run it only where a task says so, under the build lock (the same lock as sub-project 6's builders, who may run at the same time):
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. Shared files take a lock around each edit (take it, re-read the file, edit, release). Sub-project 6's builders use the same lock names:
   - `src/pr/cli.ts`: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-prcli.lock`. New handlers go inside the `// <pr-commands>` block.
   - `CLAUDE.md`, `docs/*.md`, `docs/architect/**`: `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... `rmdir /tmp/kg-docs.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait in a subshell, for example `( until [ -f /tmp/kg-sub5/A2.done ]; do sleep 30; done )` (run it in the foreground, repeat the call if the tool times out; macOS has no `timeout` command), and its last step is `mkdir -p /tmp/kg-sub5 && touch /tmp/kg-sub5/<TASK>.done`. A wait on many markers: `( until for t in A1 A2; do [ -f /tmp/kg-sub5/$t.done ] || exit 1; done; do sleep 30; done )`. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/pr/`, `src/tools/`, `src/links/` (it corrupts the MCP stdio). Command output goes through `out()` / `err()` of `src/pr/cli.ts`; other modules return data.
10. PR5 (no template literal in code): no string literal or regular expression in `src/pr/**/*.ts` may contain a template heading (also without its `#` marks: `Goal`, `Problem`, `Users`, `Phase`, ...), line prefix (`Status:`, `* Evidence:`, ...), column header (`Requirement`, `Evidence`, `Status`, `Result`, ...), status / verdict / severity word (`PASS`, `NOT_PROVEN`, `NEEDS_REVIEW`, `BLOCKER`, `HIGH`, ...), none-text (`None.`) or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, `VALIDATION_PROMPT`, `VALIDATION`). The match is case-sensitive and word-bounded: write prose in lower case. From task B2 on the same check covers the whole text of `skills/kg-pr-flow/SKILL.md` (D10: a template change needs no skill edit). `scripts/pr-no-literal-test.ts` enforces both.
11. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write anything under `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside `flutter_tools/knowledge-graph` (the owner's live KG and app). Tests use temp folders only.
12. No test and no task starts a real `claude` or `ccs` or calls a model (KG decision 701f604d). Nothing in this sub-project needs a runner; CLI tests use the fixture environment (`HOME` in a temp folder). The model-dependent half of spec 15 item 5 (a real feature, a person approving) is the owner checklist of task C3.
13. Every new `src/**/*.ts` file must be in the `owns` list of its architecture module: task C1 step 2 adds `src/pr/feedback.ts` to M10 before A1 creates it.
14. A task is done when its "Done when" line holds; report the exact command output that shows it.
15. Line numbers are as of commit 4c5601d and drift as tasks land: find each spot by the quoted text, not by the number.

---

### Task A1: Findings, their keys and the ready `life_store` call (pure)

Spec 11.3 steps 3-5 and workflow-tools design 7 (W4): every row that is not pass, every issue and every missing-evidence line is a finding; each has a key (a hash of its text, stable across runs and machines); the text output ends with one ready `life_store` call per unmarked finding, shaped `life_store {content, metadata: {summary, keywords, domain, category: "insight", importance, tags: ["life:gotcha", "pr-finding"], source: <the change's address>}}`.

**Files:**
- Create: `src/pr/feedback.ts`
- Create: `scripts/pr-feedback-test.ts` (Part A)

**Depends on:** nothing (C1 step 2 is a plain YAML line and runs in the other lane at once; A1 does not wait for it). **Parallel:** lane `feedback`, builder b1.

- [ ] **Step 1: Write the failing test** — create `scripts/pr-feedback-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * kg pr feedback (spec 11.3, 13, 14.6; workflow-tools W4). Fixture packets, no model, no runner.
 *   Part A (task A1): findings, keys, the ready life_store call (pure).
 *   Part B (task A2): runFeedback: copy, listing, marks, JSON, a file that does not parse.
 *   Part C (task A3): the CLI dispatch.
 *   Part D (task A4): the printed calls, stored through a temp daemon, are what the next Output step retrieves (needs npm run build).
 * Usage: npx tsx scripts/pr-feedback-test.ts [A|B|C|D]
 */
import { findingKey, findingsOf, lifeStoreCall, type Finding } from '../src/pr/feedback.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

async function partA(): Promise<void> {
  console.error('\n📋 Part A: findings, keys, the ready call (task A1)');
  const parsed = {
    requirements: [
      { id: 'R-1', text: '[R-1] requirement R-1', result: 'pass', reason: 'proved' },
      { id: 'R-2', text: '[R-2] requirement R-2', result: 'fail', reason: 'no test at exactly 500' },
      { id: null, text: 'the export keeps the order', result: 'not_proven', reason: 'no run shows it' },
    ],
    issues: [
      { severity: 'high', title: 'Export accepts 501 invoices', evidence: 'lib/export.dart', expected: 'rejected', actual: 'accepted' },
      { severity: 'low', title: 'Log line is noisy', evidence: '', expected: '', actual: '' },
    ],
    missing_evidence: ['boundary test at 500'],
  };
  const f = findingsOf(parsed);
  assert(f.length === 5 && !f.some(x => x.text.includes('R-1')), 'every non-pass row, every issue, every missing line; the pass row is not a finding', JSON.stringify(f.map(x => x.text)));
  assert(f.map(x => x.kind).join() === 'row,row,issue,issue,missing', 'in file order: rows, issues, missing evidence');
  assert(f.every(x => /^f-[0-9a-f]{10}$/.test(x.key)) && new Set(f.map(x => x.key)).size === 5, 'each finding has its own key f-<10 hex>');
  assert(findingKey('row', 'fail', '[R-2]  requirement\nR-2') === f[0].key, 'the key folds whitespace (a re-wrapped line keeps its key)');
  assert(findingKey('row', 'not_proven', '[R-2] requirement R-2') !== f[0].key, 'the key changes with the result');
  assert(f[2].detail.includes('expected rejected') && f[2].detail.includes('actual accepted'), 'an issue keeps its expected and actual text as detail', f[2].detail);
  assert(findingsOf({ ...parsed, missing_evidence: ['boundary test at 500', 'boundary test at 500'] }).length === 5, 'two identical findings are one');
  const blocking = new Set(['blocker', 'high']);
  const calls = f.map(x => lifeStoreCall(x, 'https://git.example/mr/7', blocking));
  const c = calls[0];
  assert(c.metadata.category === 'insight' && JSON.stringify(c.metadata.tags) === '["life:gotcha","pr-finding"]', 'category insight, tags life:gotcha and pr-finding (11.3)');
  assert(c.metadata.source === 'https://git.example/mr/7' && c.metadata.domain === 'pr-findings', 'source is the change address; one domain for findings');
  assert(calls.every(x => x.metadata.summary.length >= 1 && x.metadata.summary.length <= 200), 'summary 1..200 characters');
  assert(calls.every(x => x.metadata.keywords.length >= 1 && x.metadata.keywords.length <= 15 && x.metadata.keywords.every(k => k.length >= 2 && k.length <= 40)), 'keywords pass the life_store schema (1..15, each 2..40 characters)');
  assert(calls.every(x => x.content.length >= 1 && x.content.length <= 5000) && c.content.includes('no test at exactly 500'), 'content holds the finding and its reason, within 5000 characters');
  assert(calls.map(x => x.metadata.importance).join() === 'high,medium,high,medium,medium', 'importance: high for a failed row or a blocking issue, else medium', calls.map(x => x.metadata.importance).join());
  const long: Finding = { key: 'f-0', kind: 'missing', result: 'missing', text: 'x'.repeat(6000), detail: '' };
  const lc = lifeStoreCall(long, 'packet:p', blocking);
  assert(lc.content.length <= 5000 && lc.metadata.summary.length === 200 && lc.metadata.keywords.every(k => k.length <= 40), 'a very long finding is cut to the schema limits');
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-feedback-test.ts A`
Expected: FAIL — `Cannot find module '../src/pr/feedback.js'` (or `ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement** — create `src/pr/feedback.ts`:

```ts
/**
 * `kg pr feedback <file>` (spec 11.3; workflow-tools design 7, W4): a Validation file that came back from
 * the host is read through the validate step prompt's `output` roles (verdict.ts), copied into the
 * packet's `validations/` folder with the packet's hashes, and turned into findings (each keyed by a hash
 * of its text) and one ready life_store call per finding not yet marked. It stores no learning itself:
 * the agent runs the calls (D3: learnings stay local). No host, no model (D12). Prints nothing.
 */
import { createHash } from 'crypto';
import type { ParsedValidation } from './verdict.js';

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
export function findingKey(kind: Finding['kind'], result: string, text: string): string {
  return `f-${sha256([kind, result, text.replace(/\s+/g, ' ').trim()].join('\n')).slice(0, 10)}`;
}

/** Spec 11.3 step 3: the rows that are not pass, the issues and the missing evidence, in file order, each once. */
export function findingsOf(p: Pick<ParsedValidation, 'requirements' | 'issues' | 'missing_evidence'>): Finding[] {
  const all: Finding[] = [];
  for (const r of p.requirements) {
    if (r.result !== 'pass') all.push({ key: findingKey('row', r.result, r.text), kind: 'row', result: r.result, text: r.text, detail: r.reason });
  }
  for (const i of p.issues) {
    const detail = [i.expected && `expected ${i.expected}`, i.actual && `actual ${i.actual}`, i.evidence && `seen in ${i.evidence}`].filter(Boolean).join('; ');
    all.push({ key: findingKey('issue', i.severity, i.title), kind: 'issue', result: i.severity, text: i.title, detail });
  }
  for (const m of p.missing_evidence) all.push({ key: findingKey('missing', 'missing', m), kind: 'missing', result: 'missing', text: m, detail: '' });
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
```

- [ ] **Step 4: Run the test and see it pass**

Run: `npx tsx scripts/pr-feedback-test.ts A && npx tsc --noEmit -p . && npx tsx scripts/pr-no-literal-test.ts`
Expected: `📊 Results: 14 passed, 0 failed`; tsc prints nothing; the no-literal test ends `0 failed`.

- [ ] **Step 5:** `mkdir -p /tmp/kg-sub5 && touch /tmp/kg-sub5/A1.done`

**Done when:** Part A is green, tsc is clean, `pr-no-literal-test` is green.

---

### Task A2: `runFeedback`: parse, copy into `validations/`, list, mark, JSON

Spec 11.3 steps 1-5 and its last paragraph (a host's file may have no ids: no row is required); 7.1 (`validations/` in the packet, `feedback_marked` in `packet.json`); 13 ("A returned Validation file does not parse: `kg pr feedback` lists what is missing by role; nothing is stored", exit 4); 14.6 ("`kg pr feedback` on a canned Validation file lists its fail and not_proven findings with stable keys, `--mark` removes them from the next listing, and a file with a missing heading exits 4").

**Files:**
- Modify: `src/pr/feedback.ts` (imports, append)
- Modify: `scripts/pr-feedback-test.ts` (Part B)

**Depends on:** A1. **Parallel:** lane `feedback`, b1.

Decisions taken here (index, "Where the spec cannot be built as written", items 2-4): one copy per distinct content (a re-run, or `--mark`, copies nothing again); the copy's sidecar `<name>.json` records `{schema, sha256, copied_at, from, diff_hash, packet_hash, status, model_status}`; a missing `<remote>/<target>` ref records `diff_hash: ""` with an `info:` line instead of refusing (reading a review needs no diff); exit 0 whatever the file's status (the KG never blocks on a validation verdict, D6 as amended by D11 and D12); an unknown key in `--mark` exits 2 and writes nothing.

- [ ] **Step 1: Write the failing test** — in `scripts/pr-feedback-test.ts` replace the single import line by:

```ts
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { findingKey, findingsOf, lifeStoreCall, runFeedback, type Finding } from '../src/pr/feedback.js';
import { makeGoodPacket, type GoodPacket } from './fixtures/pr-fixture.js';
import { answer } from './fixtures/validation-answer.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
```

and add, above `async function main`:

```ts
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** A returned file as a host's reviewer writes it: a launcher notice in front, a row with no id. */
const RETURNED = '[i] Joined existing CLIProxy on port 8317 (http)\n' + answer({
  status: 'FAIL',
  rows: [['[R-1] requirement R-1', 'PASS', 'proved'], ['[R-2] requirement R-2', 'FAIL', 'no test at exactly 500'], ['the export keeps the order', 'NOT_PROVEN', 'no run shows it']],
  issues: ['* [HIGH] Export accepts 501 invoices', '* Expected: rejected', '* Actual: accepted', '* [LOW] Log line is noisy'],
  missing: ['boundary test at 500'],
});
const copies = (g: GoodPacket) => { const d = join(g.dir, 'validations'); return existsSync(d) ? readdirSync(d).filter(n => n.endsWith('.md')) : []; };
const callsOf = (lines: string[]) => lines.filter(l => l.startsWith('life_store ')).map(l => JSON.parse(l.slice('life_store '.length)));

async function partB(): Promise<void> {
  console.error('\n📋 Part B: runFeedback (task A2)');
  const g = await makeGoodPacket({ prefix: 'kg-fb-b-' });
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    const base = { root: g.root, file, sessionId: '', userFile: userFileOf(g), env: {}, now: () => new Date('2026-12-10T08:00:00Z') };
    let r = await runFeedback(base);
    assert(r.exitCode === 0, 'exit 0 on a file that parses, whatever its status (local never blocks on a verdict)', r.lines.join(' / '));
    assert(r.lines[0] === 'feedback: fail (the file said fail), 5 finding(s), 0 marked', 'first line: tightened status, the file\'s status, counts', r.lines[0]);
    const listed = r.lines.filter(l => /^ {2}f-[0-9a-f]{10} /.test(l));
    assert(listed.length === 5 && listed.some(l => l.includes('row fail: [R-2]')) && listed.some(l => l.includes('row not_proven: the export keeps the order')), 'lists the fail and not_proven rows (the second has no id) with keys (14.6)', listed.join(' / '));
    assert(!listed.some(l => l.includes('[R-1]')), 'a pass row is not listed');
    const tail = r.lines.slice(-5);
    assert(tail.every(l => l.startsWith('life_store {')), 'the text output ends with one ready life_store call per unmarked finding (W4)', tail.join(' / '));
    assert(callsOf(r.lines).every(c => c.metadata.source === 'packet:bulk-export'), 'source is packet:<id> while the change has no address');
    const md = copies(g);
    assert(md.length === 1 && md[0] === `2026-12-10T08-00-00-000Z-${sha(RETURNED).slice(0, 8)}.md` && readFileSync(join(g.dir, 'validations', md[0]), 'utf-8') === RETURNED, 'the file is copied byte for byte into validations/ (7.1)', md.join());
    const side = JSON.parse(readFileSync(join(g.dir, 'validations', md[0].replace(/\.md$/, '.json')), 'utf-8'));
    assert(side.schema === 'kg-pr-feedback/1' && side.diff_hash === diffHash(g.root, 'origin', 'main').hash && /^sha256:/.test(side.packet_hash) && side.status === 'fail' && side.from === file, 'the sidecar holds the packet\'s hashes at that moment', JSON.stringify(side));
    const keys = listed.map(l => l.trim().split(' ')[0]);
    r = await runFeedback({ ...base, now: () => new Date('2026-12-10T09:00:00Z') });
    assert(JSON.stringify(r.lines.filter(l => /^ {2}f-/.test(l)).map(l => l.trim().split(' ')[0])) === JSON.stringify(keys) && copies(g).length === 1 && r.lines[1].startsWith('already in '), 'a second run: the same keys, no second copy');
    r = await runFeedback({ ...base, mark: ['f-0000000000'] });
    assert(r.exitCode === 2 && readPacket(g.dir).feedback_marked.length === 0, 'an unknown key exits 2 and marks nothing', r.lines.join(' / '));
    r = await runFeedback({ ...base, mark: keys.slice(0, 2) });
    assert(r.exitCode === 0 && JSON.stringify(readPacket(g.dir).feedback_marked) === JSON.stringify(keys.slice(0, 2)), '--mark records the keys in packet.json feedback_marked');
    assert(r.lines[0].endsWith('5 finding(s), 2 marked') && r.lines.filter(l => /^ {2}f-/.test(l)).length === 3 && callsOf(r.lines).length === 3, 'marked findings leave the listing and the calls (14.6)', r.lines.join(' / '));
    r = await runFeedback({ ...base, json: true });
    const j = JSON.parse(r.lines[0]);
    assert(r.exitCode === 0 && j.status === 'fail' && j.findings.length === 3 && j.findings.every((x: { key: string }) => /^f-[0-9a-f]{10}$/.test(x.key)) && j.life_store.length === 3, '--json: the unmarked findings with keys, and their calls (11.3 step 4)');
    const p = readPacket(g.dir); p.change.url = 'https://git.example/mr/7'; writePacket(g.dir, p);
    r = await runFeedback(base);
    assert(callsOf(r.lines).every(c => c.metadata.source === 'https://git.example/mr/7'), 'source is the change address once the export recorded it');
    const bad = join(g.repo.tmp, 'bad.md');
    writeFileSync(bad, RETURNED.replace('### Missing Evidence', '### Something else'));
    r = await runFeedback({ ...base, file: bad });
    assert(r.exitCode === 4 && r.lines.join('\n').includes('"### Missing Evidence" is missing') && copies(g).length === 1 && readPacket(g.dir).feedback_marked.length === 2, 'a missing heading exits 4, names it, copies and stores nothing (13, 14.6)', r.lines.join(' / '));
    r = await runFeedback({ ...base, file: join(g.repo.tmp, 'absent.md') });
    assert(r.exitCode === 2, 'a file that does not exist exits 2');
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({ prefix: 'kg-fb-h-', mode: 'hotfix' });
  try {
    const file = join(h.repo.tmp, 'returned.md');
    writeFileSync(file, answer({ status: 'NEEDS_REVIEW', rows: [['Login no longer crashes', 'NOT_PROVEN', 'no run on the device']] }));
    const r = await runFeedback({ root: h.root, file, sessionId: '', userFile: userFileOf(h), env: {} });
    assert(r.exitCode === 0 && r.lines[0].startsWith('feedback: needs_review') && callsOf(r.lines).length === 1, 'a hotfix packet reads a returned file the same way', r.lines.join(' / '));
  } finally { h.cleanup(); }
}
```

In `main`, after the Part A line add `if (!only || only === 'B') await partB();`.

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-feedback-test.ts B`
Expected: FAIL — `does not provide an export named 'runFeedback'`.

- [ ] **Step 3: Implement** — in `src/pr/feedback.ts` replace the line `import type { ParsedValidation } from './verdict.js';` by:

```ts
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { diffHash } from './diff-hash.js';
import { fullTemplateCheck } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened } from './packet-store.js';
import { getSetting } from './settings.js';
import { packetHash } from './gate.js';
import { parseValidation, tighten, type ParsedValidation } from './verdict.js';
```

and append to the file:

```ts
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
  const calls = open.map(f => lifeStoreCall(f, o.packet.change.url || `packet:${o.packet.id}`, blocking));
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
      `after storing them: kg pr feedback ${v.file} --mark ${open.map(f => f.key).join(',')}`,
      'one learning per finding: rewrite content and summary as the class of gap to cover next time, then run:',
      ...calls.map(c => `life_store ${JSON.stringify(c)}`),
    );
  }
  return { exitCode: 0, lines, info };
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-feedback-test.ts A && npx tsx scripts/pr-feedback-test.ts B && npx tsc --noEmit -p . && npx tsx scripts/pr-no-literal-test.ts`
Expected: Part A `14 passed, 0 failed`; Part B `17 passed, 0 failed`; tsc silent; no-literal `0 failed`.

- [ ] **Step 5:** `touch /tmp/kg-sub5/A2.done`

**Done when:** Parts A and B are green, tsc and `pr-no-literal-test` are clean.

---

### Task A3: The command `kg pr feedback <file> [--mark KEYS] [--json] [--packet ID]`

Spec 4.1 row "`kg pr feedback <file> [--mark KEYS] [--json]`" (`--packet ID` as every packet command has). The handler goes into `src/pr/cli.ts`, which sub-project 6 also edits: take `/tmp/kg-prcli.lock`.

**Files:**
- Modify: `src/pr/cli.ts` (one import line; one handler directly above `// </pr-commands>`)
- Modify: `scripts/pr-feedback-test.ts` (Part C)

**Depends on:** A2. **Parallel:** lane `feedback`, b1.

- [ ] **Step 1: Write the failing test** — add to `scripts/pr-feedback-test.ts`, above `main`:

```ts
async function partC(): Promise<void> {
  console.error('\n📋 Part C: the CLI (task A3)');
  const g = await makeGoodPacket({ prefix: 'kg-fb-c-' });
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    let r = g.kg(['pr', 'feedback', file]);
    const outLines = r.out.trimEnd().split('\n');
    assert(r.status === 0 && outLines[0].startsWith('feedback: fail') && outLines[outLines.length - 1].startsWith('life_store {'), 'kg pr feedback <file>: exit 0, stdout ends with a ready call', r.out + r.errOut);
    r = g.kg(['pr', 'feedback', file, '--json']);
    let doc: { findings: Array<{ key: string }> } | null = null;
    try { doc = JSON.parse(r.out); } catch { /* not JSON */ }
    assert(r.status === 0 && doc?.findings.length === 5, '--json prints one JSON document on stdout', r.out);
    const key = doc?.findings[0].key ?? '';
    r = g.kg(['pr', 'feedback', file, '--mark', key]);
    assert(r.status === 0 && readPacket(g.dir).feedback_marked.includes(key), '--mark KEYS through the CLI', r.errOut);
    r = g.kg(['pr', 'feedback']);
    assert(r.status === 2 && r.errOut.includes('usage: kg pr feedback <file>'), 'no file: exit 2 with the usage line', r.errOut);
    r = g.kg(['pr', '--help']);
    assert(/subcommands: .*\bfeedback\b/.test(r.errOut), 'kg pr --help lists feedback', r.errOut);
  } finally { g.cleanup(); }
}
```

In `main`, add `if (!only || only === 'C') await partC();`.

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-feedback-test.ts C`
Expected: FAIL — the first assert fails with stderr `kg pr: unknown or not yet available subcommand "feedback"` (exit 2).

- [ ] **Step 3: Implement** — take the lock: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done`. Re-read `src/pr/cli.ts`. Below `import { runValidate, verdictLine } from './validate.js';` add:

```ts
import { runFeedback } from './feedback.js';
```

Directly above the line `  // </pr-commands>` add:

```ts
  feedback: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', mark: 'string', json: 'bool' });
    const file = positional[0];
    if (!file) throw new UsageError('usage: kg pr feedback <file> [--mark KEYS] [--json] [--packet ID]');
    const r = await runFeedback({
      root: startDir(), file: resolve(process.cwd(), file),
      packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      mark: typeof flags.mark === 'string' ? flags.mark.split(',').map(s => s.trim()).filter(Boolean) : [],
      json: !!flags.json, sessionId: cliSessionId(),
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
```

Release the lock: `rmdir /tmp/kg-prcli.lock`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-feedback-test.ts A && npx tsx scripts/pr-feedback-test.ts B && npx tsx scripts/pr-feedback-test.ts C && npx tsc --noEmit -p . && npx tsx scripts/pr-no-literal-test.ts`
Expected: A `14 passed`, B `17 passed`, C `5 passed`, each `0 failed`; tsc silent; no-literal `0 failed`.

- [ ] **Step 5:** `touch /tmp/kg-sub5/A3.done`

**Done when:** Parts A-C are green.

---

### Task A4: The loop closes: a stored finding is what the next Output step retrieves

Spec 15 item 5 "Done when", the half that needs no model: "a finding from a returned Validation file became a learning that a second packet's Output step retrieved (a query with `layer: "operational"`, 11.1)"; 11.1 "Learnings need the layer filter" (without it the query returns nothing); 11.3 (learnings are local: layer `operational` is never exported). It runs the printed calls against a temp daemon from `dist/` with `scripts/fake-ollama.ts` (`scripts/fixtures/pr-daemon.ts`), never the real Ollama. No code change is expected; a failure here is fixed in `src/pr/feedback.ts` (A1's call shape), never in the daemon.

**Files:**
- Modify: `scripts/pr-feedback-test.ts` (Part D)

**Depends on:** A3. **Parallel:** lane `feedback`, b1.

- [ ] **Step 1: Write the test** — add `import { startTempDaemon } from './fixtures/pr-daemon.js';` to the imports and, above `main`:

```ts
async function partD(): Promise<void> {
  console.error('\n📋 Part D: the learning loop through a temp daemon (task A4; needs npm run build)');
  const g = await makeGoodPacket({ prefix: 'kg-fb-d-' });
  const d = await startTempDaemon(g.root);
  try {
    const file = join(g.repo.tmp, 'returned.md');
    writeFileSync(file, RETURNED);
    const j = JSON.parse((await runFeedback({ root: g.root, file, json: true, sessionId: '', userFile: userFileOf(g), env: {} })).lines[0]);
    const ids: string[] = [];
    for (const call of j.life_store) {
      const res = await d.rpc('life_store', call) as { id: string; duplicate_of?: string };
      ids.push(res.duplicate_of ?? res.id);
    }
    assert(ids.length === 5 && ids.every(Boolean), 'every printed call is accepted by life_store as printed (schema, life: tag)', JSON.stringify(ids));
    const q = await d.rpc('knowledge_query', { query: j.life_store[1].content, filters: { layer: 'operational', tags: ['pr-finding'] } }) as { chunks: Array<{ id: string }> };
    assert(q.chunks.some(c => c.id === ids[1]), 'the next Output step\'s query (layer operational, tag pr-finding) retrieves the learning (15 item 5)', JSON.stringify(q.chunks.map(c => c.id)));
    const plain = await d.rpc('knowledge_query', { query: j.life_store[1].content }) as { chunks: Array<{ id: string }> };
    assert(!plain.chunks.some(c => ids.includes(c.id)), 'without the layer filter the query returns none of them (11.1)');
    await new Promise(res => setTimeout(res, 3000)); // let a debounced export run, if one were queued
    const syncChunks = join(g.kgDir, 'sync', 'chunks');
    const exported = existsSync(syncChunks) ? readdirSync(syncChunks).map(n => readFileSync(join(syncChunks, n), 'utf-8')).filter(t => t.includes('pr-finding')) : [];
    assert(exported.length === 0, 'the learnings stay local: none reaches .knowledge-graph/sync/ (11.3, EXCLUDED_LAYERS)');
  } finally { await d.stop(); g.cleanup(); }
}
```

In `main`, add `if (!only || only === 'D') await partD();`.

- [ ] **Step 2: Build under the lock and run it**

Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; [ $rc -eq 0 ] && npx tsx scripts/pr-feedback-test.ts D`
Expected: `4 passed, 0 failed`.

- [ ] **Step 3: Run the whole file:** `npx tsx scripts/pr-feedback-test.ts` — expected `40 passed, 0 failed`.

- [ ] **Step 4:** `touch /tmp/kg-sub5/A4.done`

**Done when:** `npx tsx scripts/pr-feedback-test.ts` prints `40 passed, 0 failed`.

## End of part a
