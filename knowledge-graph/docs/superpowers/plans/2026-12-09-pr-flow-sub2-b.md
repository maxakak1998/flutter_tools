# PR flow sub-project 2, part b: templates as data

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The shipped template set (`assets/pr/templates/`) and its build copy, the loader with the K1 lookup rule and checks T1-T5 and T8, the roles parser, the renderer, `kg pr templates init | check | show`, and the no-literal test that keeps template words out of the code (principle PR5).

**Architecture:** Templates are data: each `NAME.md` has a sibling `NAME.roles.json`, the folder has a `set.json` (spec 6.1-6.4). `src/pr/templates.ts` loads and checks a set; `src/pr/roles-parse.ts` turns text plus roles into items, parts and table rows; `src/pr/render.ts` turns roles plus items into text. Code reads roles, never a heading, a column name or a status word.

**Tech Stack:** TypeScript (NodeNext ESM), `npx tsx` tests, the `typescript` compiler API (devDependency) in the no-literal test.

Index, lanes and rule table: `docs/superpowers/plans/2026-12-09-pr-flow-sub2.md`. The "Rules for every task" of part a (`2026-12-09-pr-flow-sub2-a.md`) apply to every task here; read them first.

Part b depends on part a only through the "Depends on" lines (B3 needs A3, B7 needs A6); run serially, finish part a first (B7 uses `requireAdopted` from A6, whose `project` is the `ProjectInfo` of `discoverProject`, so the project root is `project.projectDir`; B3 uses `git`, `sha256Hex`, `canonicalJson` from A3).

---

### Task B1: The shipped template set `assets/pr/templates/`

Spec 6.2, 6.4. The texts are the company's (`~/Downloads/All Templates.md`, read 2026-12-09), with the only additions spec 6.4 allows: every example list item carries an id and its references, the evidence summary has one more bullet `- Related:`, and the sample branch and repository of the validation prompt's "GitHub PR" line (`aaaa`, `@render-crm-base-1395`) become `{{branch}}` and `{{repo}}`. No example item is added or removed. The texts keep the company's non-ASCII characters (`→`, `—`) verbatim.

**Files (create all 11):**
`assets/pr/templates/set.json`, `EPIC.md`, `EPIC.roles.json`, `OUTPUT.md`, `OUTPUT.roles.json`, `TODO.md`, `TODO.roles.json`, `EVIDENCE.md`, `EVIDENCE.roles.json`, `VALIDATION_PROMPT.md`, `VALIDATION_PROMPT.roles.json`

**Depends on:** A1. **Parallel:** yes (lane templates); data files only.

- [ ] **Step 1: Write `set.json`**

```json
{
  "name": "company-2026-12",
  "version": 1,
  "files": ["EPIC", "OUTPUT", "TODO", "EVIDENCE"],
  "step_prompts": { "validate": "VALIDATION_PROMPT" },
  "validation_file": "VALIDATION",
  "modes": { "full": ["EPIC", "OUTPUT", "TODO", "EVIDENCE"], "hotfix": ["EVIDENCE"] },
  "bead": "EPIC"
}
```

- [ ] **Step 2: Write the five `*.roles.json` files exactly as spec 6.4 prints them** (copy each JSON block of spec 6.4, `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` section 6.4, lines 645-769 as of commit 4c870be: `EPIC.roles.json` 645-664, `OUTPUT.roles.json` 666-683, `TODO.roles.json` 685-702, `EVIDENCE.roles.json` 704-733, `VALIDATION_PROMPT.roles.json` 735-769; if the lines moved, take each block under its file-name label in 6.4). Then check each parses:

Run: `for f in assets/pr/templates/*.json; do node -e "JSON.parse(require('fs').readFileSync('$f','utf-8'))" && echo "ok $f"; done`
Expected: six `ok` lines.

- [ ] **Step 3: Write `EPIC.md`**

```markdown
EPIC: Bulk Invoice Export
# Problem
Customers managing many invoices must currently download each invoice individually.
# Goal
Allow users to export multiple invoices together.
# Users
- Finance administrators
- Account owners
# User journey
1. User selects invoices.
2. User requests export.
3. System prepares export.
4. User downloads the result.
# Business rules
- [BR-1] Only accessible invoices can be exported.
- [BR-2] Maximum 500 invoices per export.
- [BR-3] Audit trail must be preserved.
# Assumptions & Constraints
Assumptions (including external dependencies):
- Invoice storage API supports batch reads.
- File storage for export results is provisioned before build starts.
Constraints:
- Export must not bypass existing invoice permissions.
- Audit log entries are append-only.
# Out of scope
- Scheduled exports
- Email delivery
- Cross-workspace export
# Acceptance criteria
Business-level criteria the client signs off on. Reference SOW items where applicable; testable detail belongs in OUTPUT.md.
- [AC-1] A customer can export selected invoices without manually downloading them one at a time.
- [AC-2] An export of up to 500 invoices completes and is recorded in the audit trail.
```

- [ ] **Step 4: Write `OUTPUT.md`**

```markdown
# Output
## Expected Behavior
- User can export multiple invoices in one request.
- Export runs asynchronously.
- User can check export status and download the completed file.
- Existing single-invoice download continues working.
## Expected Development Workflow
- Always do Plan first
- Wait for human approval
- Spawn adversarial subagent to find edge cases.
## Acceptance Criteria
- [ ] [R-1] User can export up to 500 invoices. (AC-2, BR-2)
- [ ] [R-2] User can only export invoices they have permission to access. (AC-1, BR-1)
- [ ] [R-3] Export returns an export ID. (AC-1)
- [ ] [R-4] Completed export provides a downloadable file. (AC-1)
- [ ] [R-5] Export activity is recorded in the audit log. (AC-2, BR-3)
## Edge Cases / Failure Cases
- [E-1] More than 500 invoices → request is rejected. (R-1)
- [E-2] Unauthorized invoice → invoice is not exported. (R-2)
- [E-3] Export job fails → status shows failure. (R-4)
## Evidence Required
- [ ] [EV-1] Happy-path test (R-3, R-4)
- [ ] [EV-2] Authorization test (R-2, E-2)
- [ ] [EV-3] 500-invoice boundary test (R-1, E-1)
- [ ] [EV-4] Regression test for existing download (R-4)
```

- [ ] **Step 5: Write `TODO.md`**

```markdown
# TODO: Bulk Invoice Export
## Phase 1: Data Model & Export Request
Goal: Define the shape of an export request and its result before wiring any UI.
- [ ] [T-1.1] Define `ExportRequest` (invoice IDs, requester, scope) and `ExportJob` (id, status, file URL) types. (R-3)
- [ ] [T-1.2] Decide how permission-checked invoice IDs are resolved from the request. (R-2)
- [ ] [T-1.3] Stub an endpoint that accepts a request and returns an `export_id`. (R-3)
**Definition of Done:** Posting a request with valid invoice IDs returns an `export_id`; no file generation yet.
## Phase 2: Authorization & Validation
Goal: Reject invalid or unauthorized requests before any work starts.
- [ ] [T-2.1] Enforce the 500-invoice maximum per export. (R-1, E-1)
- [ ] [T-2.2] Filter out invoices the requester cannot access; reject the request if any are unauthorized. (R-2, E-2)
- [ ] [T-2.3] Return a clear error listing which invoice IDs failed validation. (R-2)
**Definition of Done:** A request with 501 invoices, or any invoice outside the requester's access, is rejected with a specific error — no job is created.
## Phase 3: Async Job Execution & Status
Goal: Run the export in the background and let the user poll for completion.
- [ ] [T-3.1] Implement the background job that generates the export file. (R-4)
- [ ] [T-3.2] Persist job status (`pending` / `running` / `completed` / `failed`). (R-4, E-3)
- [ ] [T-3.3] Expose a status endpoint keyed by `export_id`. (R-4)
- [ ] [T-3.4] Record the export in the audit log on completion. (R-5)
**Definition of Done:** A submitted export transitions from `pending` to `completed` (or `failed`) without blocking the request thread, and the audit log has one entry per export.
## Phase 4: Download & Regression Check
Goal: Deliver the finished file and confirm the existing single-invoice download still works.
- [ ] [T-4.1] Expose a download endpoint for a `completed` job's file. (R-4)
- [ ] [T-4.2] Handle `failed` jobs with a status message instead of a broken download link. (E-3)
- [ ] [T-4.3] Run the existing single-invoice download flow end-to-end to confirm no regression. (EV-4)
**Definition of Done:** A completed job's file downloads successfully; a failed job surfaces its failure reason; single-invoice download is unaffected.
```

- [ ] **Step 6: Write `EVIDENCE.md`** (the company text; one added line `- Related:`)

````markdown
# Evidence
## 1. Summary
Briefly describe what was implemented.
- PR: `<PR URL>`
- Commit: `<commit SHA>`
- Related: `<related changes>`
## 2. Output Validation
| Requirement | Evidence | Status |
| ------------------------- | ---------------------------------- | ------------------------ |
| `<OUTPUT.md requirement>` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |
| `<OUTPUT.md requirement>` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |
## 3. Test Result
```text
<Test command>
<Test result>
```
Example:
```text
npm test
32 passed
0 failed
```
## 4. Reproduce Failure
For each known failure, provide the exact steps or command to reproduce it, then state the expected and actual behavior.
### `<failure title>`
```text
<reproduction steps or command>
```
- Expected: `<expected behavior>`
- Actual: `<actual behavior>`
If no failures were found:
```text
None.
```
## 5. Notes
Deviations, known issues, or missing evidence.
If none:
```text
None.
```
````

- [ ] **Step 7: Write `VALIDATION_PROMPT.md`** (verbatim; only `aaaa` and `@render-crm-base-1395` replaced)

```markdown
You are an independent Software Validation Agent.
Your job is to verify whether the implementation in the GitHub PR correctly satisfies the project requirements.
You will receive:
* EPIC.md — business context and overall goal
* TODO.md — implementation tasks
* OUTPUT.md — expected final behavior / acceptance criteria
* EVIDENCE.md — evidence provided by the implementer
* GitHub PR — actual code changes on branch {{branch}} at repos {{repo}}
## Validation Rules
1. Treat OUTPUT.md as the primary validation contract.
2. Use EPIC.md to understand the original business intent.
3. Use TODO.md to check whether expected implementation work was completed.
4. Treat EVIDENCE.md only as claims and references.
5. DO NOT trust a PASS status in EVIDENCE.md without independently verifying it against:
   * PR code changes
   * tests
   * logs
   * API behavior
   * other available evidence
6. Check for:
   * missing requirements
   * incomplete implementation
   * incorrect behavior
   * edge cases
   * regressions
   * mismatch between documentation and implementation
   * tests that exist but do not actually prove the requirement
7. Do not fail the PR because of personal coding-style preferences unless they create a real correctness, security, maintainability, or requirement issue.
8. Spawn adversarial subagents to find more bugs and edge cases
## Required Output
### Validation Result
Status: PASS / FAIL / NEEDS_REVIEW
### Requirement Validation
| Requirement | Result | Evidence / Reason |
| --------------- | ------------------------ | --------------------- |
| <requirement> | PASS / FAIL / NOT_PROVEN | <short explanation> |
### Issues Found
List only meaningful issues.
* [BLOCKER/HIGH/MEDIUM/LOW] <issue>
* Evidence: <file / code / test / behavior>
* Expected: <expected behavior>
* Actual: <actual behavior>
If none:
None.
### Missing Evidence
List requirements that cannot be verified with the available evidence.
If none:
None.
### Final Summary
Briefly explain whether the PR satisfies OUTPUT.md and whether it is ready to proceed to QA.
Do not approve based only on EVIDENCE.md.
```

- [ ] **Step 8: Check the diff against the company text**

Run: `diff <(sed -n '/^# TEMPLATE_OUTPUT/,/^---/p' ~/Downloads/"All Templates.md" | sed '1,2d;$d') <(sed -E 's/\[[A-Z]+-[0-9.]+\] //; s/ \(([A-Z]+-[0-9.]+(, )?)+\)$//' assets/pr/templates/OUTPUT.md)`
Expected: no output, or only blank-line differences. (Same check for EPIC and TODO with their section names. When `~/Downloads/All Templates.md` is absent, skip this step and say so.)

**Done when:** the 11 files exist, every JSON file parses (step 2), and step 8 shows no textual difference besides the id tags and references.

---

### Task B2: Copy the template set into `dist/` and teach the build-artifact test about it

Spec 3.2 (two "none" rows): `package.json` `build` is today `rimraf dist && tsc && cp src/dashboard/index.html dist/dashboard/index.html`; `scripts/build-artifact-test.ts` expects exactly `tsSourceCount * 4 + 1` files (`scripts/build-artifact-test.ts:47-62`, `:80-85`) and fails on any other file ("No orphaned files remain in dist"). `install.sh:69` rsyncs the whole source folder except `node_modules` and `dist`, so `assets/` reaches the install without change.

**Files:**
- Modify: `package.json` (`scripts.build`)
- Modify: `scripts/build-artifact-test.ts` (`expectedBuildArtifacts`, the count assertion, `newCriticalOutputs`)

**Depends on:** B1. **Parallel:** with B3-B6 (disjoint files). Needs the build lock.

- [ ] **Step 1: Make the test expect the templates** in `scripts/build-artifact-test.ts`:

After `const distDir = join(projectRoot, 'dist');` add:

```ts
const templatesDir = join(projectRoot, 'assets', 'pr', 'templates');
const templateFiles = existsSync(templatesDir) ? readdirSync(templatesDir).filter(f => statSync(join(templatesDir, f)).isFile()).sort() : [];
```

In `expectedBuildArtifacts`, after `expected.add('dashboard/index.html');` add:

```ts
  for (const f of templateFiles) expected.add(`pr/assets/templates/${f}`);
```

Change the count assertion to:

```ts
  assert(
    expectedFiles.size === tsSourceCount * 4 + 1 + templateFiles.length,
    'Expected artifact count matches source file count',
    `expected=${tsSourceCount * 4 + 1 + templateFiles.length}, actual=${expectedFiles.size}`,
  );
  assert(templateFiles.length === 11, 'The shipped template set has 11 files', String(templateFiles.length));
```

Change `const newCriticalOutputs = ['http-utils.js', 'version.js', 'dashboard/index.html'];` to:

```ts
  const newCriticalOutputs = ['http-utils.js', 'version.js', 'dashboard/index.html', 'pr/assets/templates/set.json'];
```

- [ ] **Step 2: Build with the old script and see the test fail**

Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build >/dev/null; rc=$?; rmdir /tmp/kg-build.lock; npx tsx scripts/build-artifact-test.ts 2>&1 | tail -4`
Expected: FAIL `All expected dist artifacts exist — pr/assets/templates/...`.

- [ ] **Step 3: Change `package.json` `scripts.build`** to:

```json
"build": "rimraf dist && tsc && cp src/dashboard/index.html dist/dashboard/index.html && mkdir -p dist/pr/assets && cp -r assets/pr/templates dist/pr/assets/templates",
```

- [ ] **Step 4: Build and run the test**

Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build >/dev/null; rc=$?; rmdir /tmp/kg-build.lock; npx tsx scripts/build-artifact-test.ts 2>&1 | tail -2`
Expected: `📊 Results: N passed, 0 failed`.

**Done when:** step 4 shows `0 failed` and `ls dist/pr/assets/templates | wc -l` prints `11`.

---

### Task B3: `src/pr/templates.ts`: types, loading, the lookup rule (K1), T1, roles hash, effective modes

Spec 6.1 (lookup: a project folder `.knowledge-graph/pr-templates/` is the set only when every file in it is tracked and unmodified; otherwise K1 names the folder and the shipped defaults do NOT replace it; no folder: the shipped defaults), 6.2, 6.3, 6.6 (T1), 6.7 (roles hash), 5.0 (`gate.modes`, default from `set.json`). The shipped folder is `dist/pr/assets/templates/` when running from `dist/`, `assets/pr/templates/` when running from source.

**Files:**
- Create: `src/pr/templates.ts`
- Test: `scripts/pr-templates-test.ts`

**Depends on:** B1, A3. **Parallel:** with B2.

- [ ] **Step 1: Write the failing test** `scripts/pr-templates-test.ts` (B4, B7 and C12 append to it)

```ts
#!/usr/bin/env npx tsx
/** Templates (spec 6.1-6.7, tests 14.2). Temp copies of the shipped set and scratch repos only. */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, cpSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { makeRepo, gitc, commitAll } from './fixtures/pr-git.js';
import {
  shippedTemplatesDir, loadTemplateSet, activeTemplateSet, rolesHash, effectiveModes, checkTemplateSet, formatProblem,
  type TemplateSet,
} from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-templates-')));
let n = 0;
/** A temp copy of the shipped set, changed by `edit(dir)`. */
function copy(edit: (dir: string) => void = () => {}): string {
  const dir = join(tmp, `set${n++}`);
  cpSync(shippedTemplatesDir(), dir, { recursive: true });
  edit(dir);
  return dir;
}
const rd = (dir: string, f: string) => readFileSync(join(dir, f), 'utf-8');
const wr = (dir: string, f: string, s: string) => writeFileSync(join(dir, f), s);
const json = (dir: string, f: string) => JSON.parse(rd(dir, f));
const wjson = (dir: string, f: string, v: unknown) => wr(dir, f, JSON.stringify(v, null, 2));
/** The rule ids a set produces (load + check). */
function rules(dir: string): string[] {
  const loaded = loadTemplateSet(dir, 'project');
  const probs = [...loaded.problems];
  if (loaded.set) probs.push(...checkTemplateSet(loaded.set, loaded.set.set.modes).problems);
  return [...new Set(probs.map(p => p.rule))].sort();
}

try {
  // --- B3: loading, T1, roles hash, effective modes
  const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped');
  assert(shipped.problems.length === 0 && shipped.set !== null, 'the shipped set loads with no T1 problem', shipped.problems.map(formatProblem).join('; '));
  const set = shipped.set as TemplateSet;
  assert(set.set.name === 'company-2026-12' && set.set.files.join() === 'EPIC,OUTPUT,TODO,EVIDENCE', 'set.json read');
  assert(Object.keys(set.roles).sort().join() === 'EPIC,EVIDENCE,OUTPUT,TODO,VALIDATION_PROMPT', 'roles of every file and step prompt');
  assert(set.texts.EPIC.startsWith('EPIC: Bulk Invoice Export'), 'template texts read');

  const full = rolesHash(set, ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE']);
  assert(/^sha256:[0-9a-f]{64}$/.test(full), 'roles hash format');
  const renamed = loadTemplateSet(copy(d => { const r = json(d, 'EPIC.roles.json'); r.sections[6].heading = '# Non-goals'; wjson(d, 'EPIC.roles.json', r); }), 'project').set as TemplateSet;
  assert(rolesHash(renamed, ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE']) !== full, 'renaming an Epic heading changes the full-mode roles hash');
  assert(rolesHash(renamed, ['EVIDENCE']) === rolesHash(set, ['EVIDENCE']), 'and leaves the hotfix-mode roles hash alone');
  const reworded = loadTemplateSet(copy(d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('independent', 'careful'))), 'project').set as TemplateSet;
  assert(rolesHash(reworded, set.set.files) === rolesHash(set, set.set.files), 'rewording a template text leaves the roles hash alone');

  assert(effectiveModes(set, undefined).hotfix.join() === 'EVIDENCE', 'effective modes default to set.json modes');
  assert(effectiveModes(set, { full: ['EPIC', 'EVIDENCE'], hotfix: ['TODO', 'EVIDENCE'] }).hotfix.join() === 'TODO,EVIDENCE', 'the gate.modes setting wins');

  assert(rules(copy(d => unlinkSync(join(d, 'OUTPUT.roles.json')))).join() === 'T1', 'T1: a missing roles file');
  assert(rules(copy(d => wr(d, 'NOTES.md', 'x'))).join() === 'T1', 'T1: a file that is not part of the set');
  assert(rules(copy(d => wr(d, 'set.json', '{ nope'))).join() === 'T1', 'T1: set.json does not parse');

  // --- K1 lookup (spec 6.1)
  const r = makeRepo('kg-pr-k1-');
  try {
    const a1 = activeTemplateSet(r.root, undefined);
    assert(a1.source === 'shipped' && a1.set !== null && a1.k1.length === 0, 'no project folder: the shipped set');
    const proj = join(r.root, '.knowledge-graph', 'pr-templates');
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    cpSync(shippedTemplatesDir(), proj, { recursive: true });
    const a2 = activeTemplateSet(r.root, undefined);
    assert(a2.set === null && a2.k1.some(l => l.startsWith('K1 template: .knowledge-graph/pr-templates/') && l.includes('is not committed')), 'untracked project folder: K1 naming the folder, no fallback to the shipped set', a2.k1.join('; '));
    commitAll(r.root, 'templates');
    const a3 = activeTemplateSet(r.root, undefined);
    assert(a3.source === 'project' && a3.set !== null && a3.k1.length === 0, 'committed project folder: it is the set');
    writeFileSync(join(proj, 'EPIC.md'), `${readFileSync(join(proj, 'EPIC.md'), 'utf-8')}\nextra\n`);
    const a4 = activeTemplateSet(r.root, undefined);
    assert(a4.set === null && a4.k1.some(l => l === 'K1 template: .knowledge-graph/pr-templates/EPIC.md has uncommitted edits | fix: commit or revert the template edit'), 'an uncommitted edit: K1 with the spec 6.1 line', a4.k1.join('; '));
    gitc(r.root, 'checkout', '--', '.');
  } finally { r.cleanup(); }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-templates-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/templates.js'`.

- [ ] **Step 3: Implement `src/pr/templates.ts`**

```ts
/**
 * Template sets as data (spec 6): load a set folder, the declaration vocabulary, the
 * lookup rule K1 and the template checks (T1 here; T2-T5, T8 in checkTemplateSet;
 * T6 is added with the linter). Neutral seam module (spec 1B): no template text here.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { canonicalJson, git, sha256Hex } from './diff-hash.js';

export interface ListDecl { marker: 'bullet' | 'checkbox'; id_prefix: string; serves?: string[]; id_scope?: 'phase' }
export interface PartDecl { role: string; line_prefix?: string; required?: boolean; list?: ListDecl }
export interface ColumnDecl { role: string; header: string }
export interface TableDecl { columns: ColumnDecl[]; status_words: Record<string, string>; rows_for?: string[]; claim_id_prefix?: string }
export interface RoleSection {
  role: string; key?: string; heading: string; required: boolean;
  list?: ListDecl; repeat?: boolean; min?: number; parts?: PartDecl[]; table?: TableDecl; none_text?: string;
}
export interface OutputDecl {
  verdict?: { heading: string; line_prefix: string; words: Record<string, string> };
  requirement_table?: { heading: string; columns: ColumnDecl[]; result_words: Record<string, string> };
  issues?: { heading: string; severities: { key: string; word: string; blocking: boolean }[]; fields: { role: string; line_prefix: string }[]; none_text?: string };
  missing_evidence?: { heading: string; none_text?: string };
  summary?: { heading: string };
}
export interface RolesFile {
  file: string; title?: { line: string }; section_order?: 'declared' | 'any';
  sections?: RoleSection[]; slots?: Record<string, string>; output?: OutputDecl;
}
export interface SetJson {
  name: string; version: number; files: string[]; step_prompts: Record<string, string>;
  validation_file: string; modes: Record<string, string[]>; bead: string;
}
export interface TemplateSet {
  dir: string; source: 'project' | 'shipped'; set: SetJson;
  roles: Record<string, RolesFile>; texts: Record<string, string>;
}
export interface TemplateProblem { rule: string; file: string; reason: string }

export const formatProblem = (p: TemplateProblem): string => `${p.rule} ${p.file}: ${p.reason}`;

export const PROJECT_TEMPLATES_REL = '.knowledge-graph/pr-templates';
const SET_FILE = 'set.json';
const ROLES_SUFFIX = '.roles.json';
const TEXT_SUFFIX = '.md';

export function shippedTemplatesDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'assets', 'templates'), join(here, '..', '..', 'assets', 'pr', 'templates')];
  return candidates.find(c => existsSync(c)) ?? candidates[1];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Load a set folder as it is. T1 problems make `set` null. */
export function loadTemplateSet(dir: string, source: 'project' | 'shipped'): { set: TemplateSet | null; problems: TemplateProblem[] } {
  const problems: TemplateProblem[] = [];
  const t1 = (file: string, reason: string) => problems.push({ rule: 'T1', file, reason });
  if (!existsSync(join(dir, SET_FILE))) { t1(SET_FILE, `does not exist in ${dir}`); return { set: null, problems }; }
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(join(dir, SET_FILE), 'utf-8')); } catch (e) { t1(SET_FILE, `does not parse: ${(e as Error).message}`); return { set: null, problems }; }
  if (!isObj(raw)) { t1(SET_FILE, 'is not a JSON object'); return { set: null, problems }; }
  for (const k of ['name', 'version', 'files', 'step_prompts', 'validation_file', 'modes', 'bead']) {
    if (!(k in raw)) t1(SET_FILE, `key ${k} is missing`);
  }
  if (problems.length) return { set: null, problems };
  const set = raw as unknown as SetJson;
  const names = [...set.files, ...Object.values(set.step_prompts)];
  const roles: Record<string, RolesFile> = {};
  const texts: Record<string, string> = {};
  for (const name of names) {
    const md = `${name}${TEXT_SUFFIX}`;
    const rj = `${name}${ROLES_SUFFIX}`;
    if (!existsSync(join(dir, md))) t1(SET_FILE, `${md} is missing`);
    else texts[name] = readFileSync(join(dir, md), 'utf-8').replace(/\r\n/g, '\n');
    if (!existsSync(join(dir, rj))) { t1(SET_FILE, `${rj} is missing`); continue; }
    try {
      const r = JSON.parse(readFileSync(join(dir, rj), 'utf-8')) as RolesFile;
      if (r.file !== name) t1(rj, `"file" is ${JSON.stringify(r.file)}, expected ${JSON.stringify(name)}`);
      roles[name] = r;
    } catch (e) { t1(rj, `does not parse: ${(e as Error).message}`); }
  }
  const expected = new Set([SET_FILE, ...names.flatMap(nm => [`${nm}${TEXT_SUFFIX}`, `${nm}${ROLES_SUFFIX}`])]);
  for (const f of readdirSync(dir)) {
    if (statSync(join(dir, f)).isFile() && !expected.has(f)) t1(SET_FILE, `${f} is not part of the set`);
  }
  if (problems.length) return { set: null, problems };
  return { set: { dir, source, set, roles, texts }, problems };
}

/** T2-T5, T8 (task B4) and T6 (task C6). `modes` = the effective gate.modes. */
export function checkTemplateSet(set: TemplateSet, modes: Record<string, string[]>): { problems: TemplateProblem[]; info: string[] } {
  void set; void modes;
  return { problems: [], info: [] };
}

export interface ActiveSet {
  set: TemplateSet | null;
  dir: string;
  source: 'project' | 'shipped';
  /** Lookup problems and template-check problems, written as K1 lines (empty = usable). */
  k1: string[];
  /** The raw T problems (for `kg pr templates check`). */
  problems: TemplateProblem[];
  info: string[];
}

export type SetCheck = (set: TemplateSet, modes: Record<string, string[]>) => { problems: TemplateProblem[]; info: string[] };

/**
 * Spec 6.1: the project folder when it exists (and is wholly committed), else the shipped set.
 * `check` defaults to checkTemplateSet; the linter passes its fuller check (T6, task C6), which
 * keeps templates.ts free of an import of lint.ts (no module cycle).
 */
export function activeTemplateSet(root: string, modesSetting: unknown, check: SetCheck = checkTemplateSet): ActiveSet {
  const projDir = join(root, PROJECT_TEMPLATES_REL);
  if (!existsSync(projDir)) return finish(shippedTemplatesDir(), 'shipped', modesSetting, [], check);
  const lookup: string[] = [];
  const ls = git(root, ['ls-files', '--', PROJECT_TEMPLATES_REL]);
  if (ls.status !== 0) {
    lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/ is not in a git repository | fix: commit the template folder in the project's repository`);
  } else {
    const tracked = new Set(ls.stdout.split('\n').filter(Boolean).map(p => basename(p)));
    const changed = new Set(git(root, ['status', '--porcelain', '--', PROJECT_TEMPLATES_REL]).stdout.split('\n').filter(Boolean).map(l => basename(l.slice(3).trim())));
    for (const f of readdirSync(projDir).filter(f => statSync(join(projDir, f)).isFile()).sort()) {
      if (!tracked.has(f)) lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/${f} is not committed | fix: commit the template folder (git add ${PROJECT_TEMPLATES_REL}) or delete it`);
      else if (changed.has(f)) lookup.push(`K1 template: ${PROJECT_TEMPLATES_REL}/${f} has uncommitted edits | fix: commit or revert the template edit`);
    }
  }
  return finish(projDir, 'project', modesSetting, lookup, check);
}

function finish(dir: string, source: 'project' | 'shipped', modesSetting: unknown, lookup: string[], check: SetCheck): ActiveSet {
  if (lookup.length) return { set: null, dir, source, k1: lookup, problems: [], info: [] };
  const loaded = loadTemplateSet(dir, source);
  if (!loaded.set) return { set: null, dir, source, k1: loaded.problems.map(p => `K1 template: ${formatProblem(p)}`), problems: loaded.problems, info: [] };
  const checked = check(loaded.set, effectiveModes(loaded.set, modesSetting));
  const usable = checked.problems.length === 0;
  return {
    set: usable ? loaded.set : null, dir, source,
    k1: checked.problems.map(p => `K1 template: ${formatProblem(p)}`),
    problems: checked.problems, info: checked.info,
  };
}

/** The locked gate.modes setting when the shared file sets it, else set.json `modes` (spec 5.0). */
export function effectiveModes(set: TemplateSet, modesSetting: unknown): Record<string, string[]> {
  if (isObj(modesSetting)) return modesSetting as Record<string, string[]>;
  return set.set.modes;
}

/** Spec 6.7: sha256 of the canonical JSON of the roles of `files`, in that order. */
export function rolesHash(set: TemplateSet, files: string[]): string {
  return `sha256:${sha256Hex(canonicalJson(files.map(f => set.roles[f])))}`;
}

/** The name of the file whose roles declare `role` (a section or a part), or null. */
export function fileDeclaring(set: TemplateSet, role: string): string | null {
  for (const name of set.set.files) {
    for (const s of set.roles[name]?.sections ?? []) {
      if (s.role === role || (s.parts ?? []).some(p => p.role === role)) return name;
    }
  }
  return null;
}
```

Note: `git status --porcelain` prints paths relative to the repository top, `ls-files` relative to `-C root`; both are reduced to the file name, which is safe because the folder is flat (T1 forbids other files and the loader reads no subfolder).

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-templates-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 17 passed, 0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task B4: Template checks T2, T3, T4, T5, T8

Spec 6.6 table. Output line `<RULE> <file>: <reason>`. T6 is task C6 (it needs the parser and the linter's P2/I1/I2); T7 is sub-project 4 (spec 16.2). Each broken copy must make exactly its rule fire (spec 14.2). Details pinned here: a heading counts when a line outside a fenced block equals it after trimming (that is "at the declared level", the `#` marks are part of it); a repeating heading is a pattern (`{n}` digits, `{title}` any text) and must occur at least `min` times (default 1); a line prefix counts when a line outside fences starts with it after trimming the start, and must occur once in a non-repeating section's declaration, at least as often as the heading repeats in a repeating one; a table header must be a cell of the first table row after its heading; order is the order of first occurrences. The validation prompt's `output` block has its headings and line prefixes checked the same way (each exactly once) and its table headers in the first table after its heading.

**Files:**
- Modify: `src/pr/templates.ts` (replace the `checkTemplateSet` stub)
- Modify (test): `scripts/pr-templates-test.ts` (append inside the outer `try`, before the K1 block)

**Depends on:** B3. **Parallel:** no (same files).

- [ ] **Step 1: Append the failing tests**

```ts
  // --- B4: T2-T5, T8; one broken copy per rule makes exactly that rule fire
  assert(rules(shippedTemplatesDir()).length === 0, 'the shipped set passes T1-T5 and T8', rules(shippedTemplatesDir()).join());
  const broken: Array<[string, (d: string) => void]> = [
    ['T2', d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope\n', ''))],
    ['T2', d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Goal\n', '').replace('# Users\n', '# Users\n# Goal\n'))],
    ['T2', d => wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace('| Requirement | Evidence | Status |', '| Requirement | Proof | Status |'))],
    ['T2', d => wr(d, 'TODO.md', rd(d, 'TODO.md').replace(/^Goal: .*\n/m, ''))],
    ['T2', d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('### Missing Evidence\n', ''))],
    ['T3', d => { const r = json(d, 'EPIC.roles.json'); r.sections[0].role = 'sectoin'; wjson(d, 'EPIC.roles.json', r); }],
    ['T3', d => { const r = json(d, 'EVIDENCE.roles.json'); r.sections[1].table.columns[2].role = 'statuss'; wjson(d, 'EVIDENCE.roles.json', r); }],
    ['T4', d => { const r = json(d, 'TODO.roles.json'); r.sections[0].parts[1].list.serves.push('risks'); wjson(d, 'TODO.roles.json', r); }],
    ['T4', d => { const r = json(d, 'OUTPUT.roles.json'); r.sections[3].list.id_prefix = 'R'; wjson(d, 'OUTPUT.roles.json', r); }],
    ['T5', d => { const r = json(d, 'EVIDENCE.roles.json'); delete r.sections[1].table.status_words.not_proven; wjson(d, 'EVIDENCE.roles.json', r); }],
    ['T5', d => { const r = json(d, 'VALIDATION_PROMPT.roles.json'); r.output.verdict.words.fail = 'PASS'; wjson(d, 'VALIDATION_PROMPT.roles.json', r); }],
    ['T8', d => { const s = json(d, 'set.json'); s.modes.hotfix = ['TODO']; wjson(d, 'set.json', s); }],
  ];
  for (const [rule, edit] of broken) {
    const got = rules(copy(edit));
    assert(got.join() === rule, `${rule} fires alone for its broken copy`, got.join());
  }
  const t8 = checkTemplateSet(set, { full: ['EPIC', 'OUTPUT'], hotfix: ['EVIDENCE'] }).problems;
  assert(t8.some(p => p.rule === 'T8' && p.reason.includes('"full"')), 'T8 is applied to the effective gate.modes setting too', t8.map(formatProblem).join('; '));
  const msg = checkTemplateSet(loadTemplateSet(copy(d => wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope\n', ''))), 'project').set as TemplateSet, set.set.modes).problems[0];
  assert(formatProblem(msg) === 'T2 EPIC.md: heading "# Out of scope" is declared but not in the text', 'T2 message as spec 6.6', formatProblem(msg));
```

Note on the T4 prefix case: OUTPUT `edge_cases` gets prefix `R`, so two lists share `R`; the text still parses (T2 does not read ids), and T6 does not exist yet; when C6 adds T6 it runs only when T1-T5 and T8 found nothing, so this stays T4 alone.

- [ ] **Step 2: Run, see the new assertions fail**

Run: `npx tsx scripts/pr-templates-test.ts`
Expected: the `fires alone` assertions FAIL (the stub returns nothing).

- [ ] **Step 3: Replace the `checkTemplateSet` stub in `src/pr/templates.ts`**

```ts
export const NAMED_ROLES = [
  'business_rules', 'acceptance_criteria', 'requirements', 'edge_cases', 'evidence_required', 'phases', 'phase_goal',
  'tasks', 'definition_of_done', 'summary', 'change_ref', 'commit_ref', 'related', 'evidence_table', 'test_result',
  'reproduce_failure', 'notes',
];
export const COLUMN_ROLES = ['requirement', 'evidence', 'status', 'result', 'reason', 'text'];
export const FIELD_ROLES = ['evidence', 'expected', 'actual'];
export const STATUS_KEYS = ['pass', 'fail', 'not_proven'];
export const VERDICT_KEYS = ['pass', 'fail', 'needs_review'];

const FENCE = /^\s*```/;

/** Lines outside fenced blocks, 1-based numbers. */
export function unfencedLines(text: string): { n: number; text: string }[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const keep: { n: number; text: string }[] = [];
  let inFence = false;
  lines.forEach((l, i) => {
    if (FENCE.test(l)) { inFence = !inFence; return; }
    if (!inFence) keep.push({ n: i + 1, text: l });
  });
  return keep;
}

/** `## Phase {n}: {title}` -> /^## Phase (?<n>\d+): (?<title>.+)$/ */
export function headingPattern(heading: string): RegExp {
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace('\\{n\\}', '(?<n>\\d+)').replace('\\{title\\}', '(?<title>.+)');
  return new RegExp(`^${esc}$`);
}

function headingHits(lines: { n: number; text: string }[], heading: string, repeat: boolean): number[] {
  const re = repeat ? headingPattern(heading) : null;
  return lines.filter(l => (re ? re.test(l.text.trim()) : l.text.trim() === heading)).map(l => l.n);
}
function prefixCount(lines: { n: number; text: string }[], prefix: string): number {
  return lines.filter(l => l.text.trimStart().startsWith(prefix)).length;
}
function headerCellsAfter(lines: { n: number; text: string }[], afterLine: number): string[] {
  const row = lines.find(l => l.n > afterLine && l.text.trimStart().startsWith('|'));
  if (!row) return [];
  return row.text.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

function checkT2(name: string, roles: RolesFile, text: string, push: (r: string, f: string, why: string) => void): void {
  const file = `${name}.md`;
  const lines = unfencedLines(text);
  const firsts: { heading: string; at: number }[] = [];
  for (const s of roles.sections ?? []) {
    const hits = headingHits(lines, s.heading, !!s.repeat);
    const min = s.min ?? 1;
    if (s.repeat ? hits.length < min : hits.length !== 1) {
      push('T2', file, hits.length === 0
        ? `heading "${s.heading}" is declared but not in the text`
        : `heading "${s.heading}" occurs ${hits.length} times, declared ${s.repeat ? `at least ${min}` : 'once'}`);
    }
    if (hits.length) firsts.push({ heading: s.heading, at: hits[0] });
    for (const p of s.parts ?? []) {
      if (!p.line_prefix) continue;
      const c = prefixCount(lines, p.line_prefix);
      const want = s.repeat ? Math.max(hits.length, 1) : 1;
      if (s.repeat ? c < want : c !== 1) push('T2', file, c === 0 ? `line prefix "${p.line_prefix}" is declared but not in the text` : `line prefix "${p.line_prefix}" occurs ${c} times, expected ${s.repeat ? `at least ${want}` : 'once'}`);
    }
    if (s.table && hits.length) {
      const cells = headerCellsAfter(lines, hits[0]);
      for (const c of s.table.columns) if (!cells.includes(c.header)) push('T2', file, `table header "${c.header}" is declared but not in the text`);
    }
  }
  if ((roles.section_order ?? 'declared') === 'declared') {
    for (let i = 1; i < firsts.length; i++) {
      if (firsts[i].at < firsts[i - 1].at) push('T2', file, `heading "${firsts[i].heading}" is out of the declared order`);
    }
  }
  const o = roles.output;
  if (o) {
    const once = (what: string, v: string, count: number) => {
      if (count !== 1) push('T2', file, count === 0 ? `${what} "${v}" is declared but not in the text` : `${what} "${v}" occurs ${count} times, declared once`);
    };
    for (const h of [o.verdict?.heading, o.requirement_table?.heading, o.issues?.heading, o.missing_evidence?.heading, o.summary?.heading]) {
      if (h) once('heading', h, headingHits(lines, h, false).length);
    }
    for (const pfx of [o.verdict?.line_prefix, ...(o.issues?.fields ?? []).map(f => f.line_prefix)]) {
      if (pfx) once('line prefix', pfx, prefixCount(lines, pfx));
    }
    if (o.requirement_table) {
      const at = headingHits(lines, o.requirement_table.heading, false)[0];
      const cells = at ? headerCellsAfter(lines, at) : [];
      for (const c of o.requirement_table.columns) if (!cells.includes(c.header)) push('T2', file, `table header "${c.header}" is declared but not in the text`);
    }
  }
}

function checkWords(file: string, what: string, words: Record<string, string> | undefined, keys: string[], push: (r: string, f: string, why: string) => void): void {
  if (!words) return;
  for (const k of keys) if (!words[k]) push('T5', file, `${what} has no word for ${k}`);
  const vals = Object.values(words);
  if (new Set(vals).size !== vals.length) push('T5', file, `${what} has a word used twice`);
}

/** T2-T5 and T8 (spec 6.6). T6 is added by task C6. */
export function checkTemplateSet(set: TemplateSet, modes: Record<string, string[]>): { problems: TemplateProblem[]; info: string[] } {
  const problems: TemplateProblem[] = [];
  const push = (rule: string, file: string, reason: string) => problems.push({ rule, file, reason });
  const names = Object.keys(set.roles);
  const declaredRoles = new Map<string, string>(); // role -> file that declares it
  const prefixes = new Map<string, string>();
  const lists: { file: string; owner: string; list: ListDecl }[] = [];

  for (const name of names) {
    const roles = set.roles[name];
    const rf = `${name}.roles.json`;
    checkT2(name, roles, set.texts[name] ?? '', push);
    const keys = new Set<string>();
    for (const s of roles.sections ?? []) {
      if (s.role === 'section') {
        if (!s.key) push('T3', rf, `a plain section has no key (heading "${s.heading}")`);
        else if (keys.has(s.key)) push('T3', rf, `section key "${s.key}" is declared twice`);
        else keys.add(s.key);
      } else if (!NAMED_ROLES.includes(s.role)) push('T3', rf, `role "${s.role}" is unknown`);
      else if (declaredRoles.has(s.role)) push('T3', rf, `role "${s.role}" is declared twice in the set`);
      else declaredRoles.set(s.role, name);
      if (s.list) lists.push({ file: rf, owner: s.role, list: s.list });
      for (const p of s.parts ?? []) {
        if (!NAMED_ROLES.includes(p.role)) push('T3', rf, `role "${p.role}" is unknown`);
        else if (declaredRoles.has(p.role)) push('T3', rf, `role "${p.role}" is declared twice in the set`);
        else declaredRoles.set(p.role, name);
        if (p.list) lists.push({ file: rf, owner: p.role, list: p.list });
      }
      if (s.table) {
        for (const c of s.table.columns) if (!COLUMN_ROLES.includes(c.role)) push('T3', rf, `column role "${c.role}" is unknown`);
        checkWords(rf, 'status_words', s.table.status_words, STATUS_KEYS, push);
      }
    }
    const o = roles.output;
    if (o) {
      for (const c of o.requirement_table?.columns ?? []) if (!COLUMN_ROLES.includes(c.role)) push('T3', rf, `column role "${c.role}" is unknown`);
      for (const f of o.issues?.fields ?? []) if (!FIELD_ROLES.includes(f.role)) push('T3', rf, `field role "${f.role}" is unknown`);
      checkWords(rf, 'verdict words', o.verdict?.words, VERDICT_KEYS, push);
      checkWords(rf, 'result_words', o.requirement_table?.result_words, STATUS_KEYS, push);
      const sev = o.issues?.severities ?? [];
      if (o.issues && sev.length === 0) push('T5', rf, 'severities is empty');
      if (sev.some(x => !x.key || !x.word)) push('T5', rf, 'a severity has an empty key or word');
      if (new Set(sev.map(x => x.word)).size !== sev.length || new Set(sev.map(x => x.key)).size !== sev.length) push('T5', rf, 'severities repeat a key or a word');
    }
  }
  if (!declaredRoles.has('evidence_table')) push('T3', 'set.json', 'no file declares evidence_table');

  for (const l of lists) {
    const other = prefixes.get(l.list.id_prefix);
    if (other) push('T4', l.file, `id prefix ${l.list.id_prefix} is also used by ${other}`);
    else prefixes.set(l.list.id_prefix, l.owner);
    for (const r of l.list.serves ?? []) if (!declaredRoles.has(r)) push('T4', l.file, `${l.owner}.serves names "${r}", declared nowhere`);
  }
  for (const name of names) {
    for (const s of set.roles[name].sections ?? []) {
      for (const r of s.table?.rows_for ?? []) if (!declaredRoles.has(r)) push('T4', `${name}.roles.json`, `rows_for names "${r}", declared nowhere`);
    }
  }
  const files = new Set(set.set.files);
  for (const [mode, list] of Object.entries(set.set.modes)) for (const f of list) if (!files.has(f)) push('T4', 'set.json', `mode "${mode}" names ${f}, which is not a file of the set`);
  if (!files.has(set.set.bead)) push('T4', 'set.json', `bead names ${set.set.bead}, which is not a file of the set`);

  const evidenceFile = declaredRoles.get('evidence_table');
  const t8 = (source: string, m: Record<string, string[]>) => {
    for (const [mode, list] of Object.entries(m)) {
      if (evidenceFile && !list.includes(evidenceFile)) push('T8', source, `mode "${mode}" has no evidence file`);
      if (source !== 'set.json') for (const f of list) if (!files.has(f)) push('T4', source, `mode "${mode}" names ${f}, which is not a file of the set`);
    }
  };
  t8('set.json', set.set.modes);
  if (modes !== set.set.modes) t8('settings pr.gate.modes', modes);
  return { problems, info: [] };
}
```

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-templates-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed`, tsc silent. If a broken copy fires a second rule, fix the check (not the test) so each rule judges only its own concern.

**Done when:** step 4 succeeds.

---

### Task B5: `src/pr/roles-parse.ts`: text + roles -> items, parts, table rows, citations

Spec 6.3 (named roles; fixed notation: an item's id `[AC-1]` at the start of its text, the items it serves in parentheses at its end `(AC-1, BR-2)`, proofs `run:<id>`, `manual:<id>`, `test:<path>::<name>`, `file:<path>[:line]`), 7.2 (id forms; `T-p.n` for phase-scoped tasks). Pinned here (index, assumption 3): only lines that start with `- ` at column 0 and lie outside fenced blocks are list items; only declared headings split sections (an undeclared `###` heading stays in its section's body); a `test:` citation's name runs to the next backtick, `|`, `,`, `)` or the end of the line; a `file:` citation's path stops at whitespace, a backtick, `|`, `,` or `)`, with an optional `:<line>`.

**Files:**
- Create: `src/pr/roles-parse.ts`
- Test: `scripts/pr-parse-test.ts` (spec 14.3 places parser tests with the linter's; a separate file lets this task finish before the linter exists)

**Depends on:** B4 (`unfencedLines`, `headingPattern`, types). **Parallel:** no (lane templates).

- [ ] **Step 1: Write the failing test** `scripts/pr-parse-test.ts`

```ts
#!/usr/bin/env npx tsx
/** roles-parse over the shipped template texts and hand-made texts (spec 6.3, 7.2). Pure. */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { parseFile, sectionName, splitRow } from '../src/pr/roles-parse.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
const P = (name: string, text?: string) => parseFile(name, text ?? set.texts[name], set.roles[name]);

const epic = P('EPIC');
assert(epic.sections.map(s => sectionName(s.decl)).join() === 'problem,goal,users,user_journey,business_rules,assumptions_constraints,out_of_scope,acceptance_criteria', 'EPIC: every declared section found in order');
assert(epic.items.map(i => i.id).join() === 'BR-1,BR-2,BR-3,AC-1,AC-2', 'EPIC: items of the declared lists only (the Users bullets are prose)');
assert(epic.items[3].role === 'acceptance_criteria' && epic.items[3].text.startsWith('A customer can export'), 'item role and text');

const output = P('OUTPUT');
const r1 = output.items.find(i => i.id === 'R-1');
assert(r1?.refs.join() === 'AC-2,BR-2' && r1.checked === false && r1.text === 'User can export up to 500 invoices.', 'checkbox item: refs, unchecked, text without tag and refs', JSON.stringify(r1));
assert(output.items.filter(i => i.role === 'edge_cases').length === 3 && output.badItems.length === 0, 'OUTPUT: three edge cases, no bad item');

const todo = P('TODO');
assert(todo.sections.filter(s => s.decl.role === 'phases').length === 4, 'TODO: four phase sections');
assert(todo.items.find(i => i.id === 'T-2.1')?.phase === 2, 'a task knows its phase');
assert(todo.parts.filter(p => p.role === 'phase_goal').length === 4 && todo.parts.every(p => p.value.length > 0), 'parts: four goals and definitions of done, none empty');
const t13 = todo.items.find(i => i.id === 'T-1.1');
assert(t13?.text.includes('(invoice IDs, requester, scope)') === true && t13.refs.join() === 'R-3', 'parentheses inside the text are text; only the trailing id list is refs');

const ev = P('EVIDENCE');
const table = ev.tables[0];
assert(table?.headers.join('|') === 'Requirement|Evidence|Status' && table.rows.length === 2, 'EVIDENCE: the table header and its two example rows');
assert(ev.sections.find(s => s.decl.role === 'reproduce_failure')?.body.some(b => b.text.startsWith('### ')) === true, 'an undeclared ### heading stays in its section');
assert(ev.parts.find(p => p.role === 'change_ref')?.value === '`<PR URL>`', 'summary part value');

// hand-made mistakes
const bad = P('OUTPUT', set.texts.OUTPUT.replace('- [ ] [R-3] Export returns an export ID. (AC-1)', '- [ ] Export returns an export ID. (AC-1)').replace('- [E-2]', '- [X-2]'));
assert(bad.badItems.length === 2 && bad.badItems[0].reason === 'item has no id (expected prefix R)', 'no id and wrong prefix are bad items', JSON.stringify(bad.badItems));
const badPhase = P('TODO', set.texts.TODO.replace('[T-2.1]', '[T-3.9]'));
assert(badPhase.badItems.some(b => b.reason.includes('T-2.<n>')), 'a task id in the wrong phase is a bad item');
const unchecked = P('OUTPUT', set.texts.OUTPUT.replace('- [ ] [R-2]', '- [R-2]'));
assert(unchecked.badItems.some(b => b.reason.startsWith('expected a checkbox item')), 'a bullet in a checkbox list is a bad item');
const ticked = P('TODO', set.texts.TODO.replace('- [ ] [T-1.1]', '- [x] [T-1.1]'));
assert(ticked.items.find(i => i.id === 'T-1.1')?.checked === true, 'a ticked task');

const fenced = P('EVIDENCE', set.texts.EVIDENCE.replace('## 5. Notes', '```\n## 5. Notes\n```\n## 5. Notes'));
assert(fenced.sections.filter(s => s.decl.role === 'notes').length === 1, 'a heading inside a fenced block is not a heading');

assert(splitRow('| [R-1] a \\| b | run:r-1 | PASS |').join('#') === '[R-1] a | b#run:r-1#PASS', 'splitRow honours \\|');

const cited = P('OUTPUT', set.texts.OUTPUT.replace('Happy-path test', 'Happy-path test `test:test/export_test.dart::exports selected invoices` and `file:lib/export.dart:12`'));
const c = cited.citations;
assert(c.some(x => x.kind === 'test' && x.path === 'test/export_test.dart' && x.name === 'exports selected invoices' && x.item === 'EV-1'), 'test citation with a name holding spaces, attributed to its item', JSON.stringify(c));
assert(c.some(x => x.kind === 'file' && x.path === 'lib/export.dart' && x.line === 12), 'file citation with a line');

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-parse-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/roles-parse.js'`.

- [ ] **Step 3: Implement `src/pr/roles-parse.ts`**

```ts
/**
 * Text + roles -> items with ids, references, parts, table rows and citations
 * (spec 6.3, 7.2). Neutral seam module: no template word appears here.
 */
import { headingPattern, type ListDecl, type RoleSection, type RolesFile } from './templates.js';

export interface Item {
  id: string; prefix: string; role: string; file: string; line: number;
  text: string; refs: string[]; checked: boolean | null; phase: number | null;
}
export interface BadItem { file: string; line: number; role: string; raw: string; reason: string }
export interface TableRow { line: number; cells: string[]; byRole: Record<string, string>; id: string | null }
export interface ParsedTable { role: string; headerLine: number; separatorLine: number | null; endLine: number; headers: string[]; rows: TableRow[] }
export interface BodyLine { line: number; text: string; fenced: boolean }
export interface ParsedSection { decl: RoleSection; headingLine: number; repeatIndex: number; phase: number | null; title: string | null; body: BodyLine[] }
export interface ParsedPart { role: string; section: string; line: number; prefix: string; value: string }
export interface Citation { kind: 'file' | 'test'; path: string; line?: number; name?: string; at: number; item: string | null }
export interface ParsedFile {
  name: string; label: string; lines: string[];
  sections: ParsedSection[]; items: Item[]; badItems: BadItem[]; parts: ParsedPart[]; tables: ParsedTable[]; citations: Citation[];
}

export const ID_TAG = /^\[([A-Z]+)-(\d+(?:\.\d+)?)\]\s*(.*)$/;
const CHECKBOX = /^\[( |x|X)\]\s+(.*)$/;
const REFS_AT_END = /\s*\(([A-Z]+-\d+(?:\.\d+)?(?:\s*,\s*[A-Z]+-\d+(?:\.\d+)?)*)\)\s*$/;
const ROW_ID = /^\[([A-Z]+-\d+(?:\.\d+)?)\]/;
const FENCE = /^\s*```/;
const TEST_CITE = /\btest:([^\s`|,)]+?)::([^`|,)\n]+)/g;
const FILE_CITE = /\bfile:([^\s`|,):]+)(?::(\d+))?/g;

export function sectionName(decl: RoleSection): string {
  return decl.role === 'section' ? (decl.key ?? '') : decl.role;
}

export function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
}

export function parseItemLine(raw: string, list: ListDecl, role: string, file: string, line: number, phase: number | null): Item | BadItem {
  const bad = (reason: string): BadItem => ({ file, line, role, raw, reason });
  let rest = raw.slice(2);
  let checked: boolean | null = null;
  if (list.marker === 'checkbox') {
    const cb = CHECKBOX.exec(rest);
    if (!cb) return bad('expected a checkbox item "- [ ] ..."');
    checked = cb[1] !== ' ';
    rest = cb[2];
  }
  const idm = ID_TAG.exec(rest);
  if (!idm) return bad(`item has no id (expected prefix ${list.id_prefix})`);
  const [, prefix, num, after] = idm;
  if (prefix !== list.id_prefix) return bad(`id ${prefix}-${num} has the wrong prefix (expected ${list.id_prefix})`);
  if (list.id_scope === 'phase') {
    if (!/^\d+\.\d+$/.test(num) || (phase !== null && Number(num.split('.')[0]) !== phase)) return bad(`id ${prefix}-${num} must be ${prefix}-${phase ?? 'p'}.<n> in this phase`);
  } else if (!/^\d+$/.test(num)) return bad(`id ${prefix}-${num} must be ${prefix}-<n>`);
  const refm = REFS_AT_END.exec(after);
  const refs = refm ? refm[1].split(',').map(s => s.trim()) : [];
  const text = refm ? after.slice(0, refm.index).trim() : after.trim();
  return { id: `${prefix}-${num}`, prefix, role, file, line, text, refs, checked, phase };
}

export function parseFile(name: string, text: string, roles: RolesFile): ParsedFile {
  const label = `${name}.md`;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const fenced: boolean[] = [];
  let inFence = false;
  for (const l of lines) { const f = FENCE.test(l); fenced.push(inFence || f); if (f) inFence = !inFence; }

  const decls = roles.sections ?? [];
  const starts: { idx: number; decl: RoleSection; phase: number | null; title: string | null }[] = [];
  lines.forEach((l, i) => {
    if (fenced[i]) return;
    const t = l.trim();
    for (const d of decls) {
      if (d.repeat) {
        const m = headingPattern(d.heading).exec(t);
        if (m) { starts.push({ idx: i, decl: d, phase: m.groups?.n ? Number(m.groups.n) : null, title: m.groups?.title ?? null }); return; }
      } else if (t === d.heading) { starts.push({ idx: i, decl: d, phase: null, title: null }); return; }
    }
  });

  const sections: ParsedSection[] = [];
  const items: Item[] = [];
  const badItems: BadItem[] = [];
  const parts: ParsedPart[] = [];
  const tables: ParsedTable[] = [];
  const repeatCount = new Map<RoleSection, number>();
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].idx : lines.length;
    const body: BodyLine[] = [];
    for (let i = s.idx + 1; i < end; i++) body.push({ line: i + 1, text: lines[i], fenced: fenced[i] });
    const repeatIndex = repeatCount.get(s.decl) ?? 0;
    repeatCount.set(s.decl, repeatIndex + 1);
    sections.push({ decl: s.decl, headingLine: s.idx + 1, repeatIndex, phase: s.phase, title: s.title, body });
    const sec = sectionName(s.decl);

    const takeList = (list: ListDecl, role: string) => {
      for (const b of body) {
        if (b.fenced || !b.text.startsWith('- ')) continue;
        const r = parseItemLine(b.text, list, role, label, b.line, s.phase);
        if ('reason' in r) badItems.push(r); else items.push(r);
      }
    };
    if (s.decl.list) takeList(s.decl.list, s.decl.role);
    for (const p of s.decl.parts ?? []) {
      if (p.list) takeList(p.list, p.role);
      if (p.line_prefix) {
        for (const b of body) {
          if (b.fenced) continue;
          const t = b.text.trimStart();
          if (t.startsWith(p.line_prefix)) parts.push({ role: p.role, section: sec, line: b.line, prefix: p.line_prefix, value: t.slice(p.line_prefix.length).trim() });
        }
      }
    }
    if (s.decl.table) {
      const tbl = s.decl.table;
      const rowsAt = body.filter(b => !b.fenced);
      const hi = rowsAt.findIndex(b => b.text.trimStart().startsWith('|'));
      if (hi !== -1) {
        const headers = splitRow(rowsAt[hi].text);
        let j = hi + 1;
        let separatorLine: number | null = null;
        if (rowsAt[j] && /^\|?\s*:?-{3,}/.test(rowsAt[j].text.trim())) { separatorLine = rowsAt[j].line; j++; }
        const rows: TableRow[] = [];
        let endLine = separatorLine ?? rowsAt[hi].line;
        for (; j < rowsAt.length && rowsAt[j].text.trimStart().startsWith('|'); j++) {
          const cells = splitRow(rowsAt[j].text);
          const byRole: Record<string, string> = {};
          tbl.columns.forEach((c, ci) => { const at = headers.indexOf(c.header); byRole[c.role] = cells[at === -1 ? ci : at] ?? ''; });
          const idm = ROW_ID.exec(byRole.requirement ?? '');
          rows.push({ line: rowsAt[j].line, cells, byRole, id: idm ? idm[1] : null });
          endLine = rowsAt[j].line;
        }
        tables.push({ role: s.decl.role, headerLine: rowsAt[hi].line, separatorLine, endLine, headers, rows });
      }
    }
  });

  const itemAtLine = new Map(items.map(i => [i.line, i.id]));
  const citations: Citation[] = [];
  lines.forEach((l, i) => {
    if (fenced[i]) return;
    for (const m of l.matchAll(TEST_CITE)) citations.push({ kind: 'test', path: m[1], name: m[2].trim(), at: i + 1, item: itemAtLine.get(i + 1) ?? null });
    for (const m of l.matchAll(FILE_CITE)) citations.push({ kind: 'file', path: m[1], ...(m[2] ? { line: Number(m[2]) } : {}), at: i + 1, item: itemAtLine.get(i + 1) ?? null });
  });

  return { name, label, lines, sections, items, badItems, parts, tables, citations };
}
```

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-parse-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 20 passed, 0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task B6: `src/pr/render.ts`: roles + items -> text (skeletons, items, table rows, the Epic text of a bead)

Spec 6.5 (`kg pr new`: "a skeleton with the headings, the table header and no example text"), 3.1 (`render.ts`). Pinned here: a skeleton writes the title line, every declared heading (a repeating one once, `{n}` = 1 and `{title}` = the packet title), each part's line prefix with nothing after it, a table's header and separator rows, and a section's `none_text` when it has one; nothing else. `renderDocument` takes a `fill` callback so tests and the evidence sync can render any content in the declared shape (the change-table tests of C12 depend on this: their packets must follow edited roles without source changes).

**Files:**
- Create: `src/pr/render.ts`
- Modify (test): `scripts/pr-parse-test.ts` (append before the results line)

**Depends on:** B5. **Parallel:** no (lane templates).

- [ ] **Step 1: Append the failing tests** to `scripts/pr-parse-test.ts` (add `import { renderSkeleton, renderDocument, formatItem, epicText, tableRow } from '../src/pr/render.js';` to the imports):

```ts
// --- render.ts: skeletons parse back with every section found and nothing filled
for (const name of set.set.files) {
  const skel = renderSkeleton(set.roles[name], 'Racing deeplink');
  const back = P(name, skel);
  const declared = (set.roles[name].sections ?? []).length;
  assert(back.sections.length === declared && back.items.length === 0 && back.badItems.length === 0, `skeleton of ${name}: ${declared} sections, no items`, skel);
}
const skelEv = renderSkeleton(set.roles.EVIDENCE, 'x');
assert(skelEv.includes('| Requirement | Evidence | Status |') && skelEv.includes('| --- | --- | --- |'), 'skeleton writes the table header and separator');
assert(!skelEv.includes('Briefly describe') && !skelEv.includes('<PR URL>'), 'skeleton has no example text');
assert(renderSkeleton(set.roles.TODO, 'Racing deeplink').includes('## Phase 1: Racing deeplink'), 'a repeating heading is written once with n=1 and the title');

// round trip: render items, parse them back
const out2 = renderDocument(set.roles.OUTPUT, 'x', d => {
  if (d.role === 'requirements') return { items: [{ id: 'R-1', text: 'A | b.', refs: ['AC-1'], checked: true }] };
  if (d.role === 'edge_cases') return { items: [{ id: 'E-1', text: 'Edge.', refs: ['R-1'] }] };
  if (d.role === 'evidence_required') return { items: [{ id: 'EV-1', text: 'Test.', refs: ['R-1', 'E-1'] }] };
  return { lines: ['Prose.'] };
});
const back2 = P('OUTPUT', out2);
assert(back2.items.map(i => `${i.id}:${i.refs.join('+')}:${i.checked}`).join() === 'R-1:AC-1:true,E-1:R-1:null,EV-1:R-1+E-1:false', 'items render and parse back', out2);
assert(formatItem({ marker: 'checkbox', id_prefix: 'R' }, { id: 'R-2', text: 'T.' }) === '- [ ] [R-2] T.', 'formatItem: an unchecked item without refs');
assert(tableRow(['[R-1] a | b', 'x']) === '| [R-1] a \\| b | x |', 'tableRow escapes |');
const todo2 = renderDocument(set.roles.TODO, 'x', (d, i) => ({ title: `P${i + 1}`, parts: { phase_goal: `G${i + 1}`, tasks: [{ id: `T-${i + 1}.1`, text: 'Do.', refs: ['R-1'], checked: true }], definition_of_done: 'Done.' } }), { phases: 2 });
const back3 = P('TODO', todo2);
assert(back3.items.map(i => i.id).join() === 'T-1.1,T-2.1' && back3.parts.filter(p => p.role === 'phase_goal').map(p => p.value).join() === 'G1,G2', 'repeating sections render with their parts');
const et = epicText(set.roles.EPIC, 'Bulk export', '# Problem\nText.');
assert(et === 'EPIC: Bulk export\n\n# Problem\nText.\n', 'epicText: title line, blank line, description', JSON.stringify(et));
```

- [ ] **Step 2: Run, see it fail**

Run: `npx tsx scripts/pr-parse-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/render.js'`.

- [ ] **Step 3: Implement `src/pr/render.ts`**

```ts
/**
 * Roles + items -> text (spec 3.1, 6.5): skeletons, any content in the declared
 * shape, table rows, the Epic text of a bead. Neutral seam module.
 */
import { sectionName } from './roles-parse.js';
import type { ListDecl, RoleSection, RolesFile } from './templates.js';

export interface ItemSpec { id: string; text: string; refs?: string[]; checked?: boolean }
export interface FillValue {
  /** Heading title of a repeating section (`{title}`). */
  title?: string;
  /** Prose lines written right under the heading. */
  lines?: string[];
  /** Items of the section's own list. */
  items?: ItemSpec[];
  /** Per part role: a line value, or items of the part's list. */
  parts?: Record<string, string | ItemSpec[]>;
  /** Table data rows, already formatted (see tableRow). */
  rows?: string[];
}
export type Fill = (decl: RoleSection, index: number) => FillValue;

export function escapeCell(s: string): string {
  return s.replace(/\|/g, '\\|');
}

export function tableRow(cells: string[]): string {
  return `| ${cells.map(escapeCell).join(' | ')} |`;
}

export function formatItem(list: ListDecl, it: ItemSpec): string {
  const refs = it.refs && it.refs.length ? ` (${it.refs.join(', ')})` : '';
  const box = list.marker === 'checkbox' ? `[${it.checked ? 'x' : ' '}] ` : '';
  return `- ${box}[${it.id}] ${it.text}${refs}`;
}

/** `repeats[sectionName]` = how many times a repeating section is written (default `min`, else 1). */
export function renderDocument(roles: RolesFile, title: string, fill: Fill, repeats: Record<string, number> = {}): string {
  const lines: string[] = [];
  if (roles.title) lines.push(roles.title.line.replace('{name}', title));
  for (const decl of roles.sections ?? []) {
    const count = decl.repeat ? (repeats[sectionName(decl)] ?? decl.min ?? 1) : 1;
    for (let i = 0; i < count; i++) {
      const v = fill(decl, i);
      lines.push(decl.repeat ? decl.heading.replace('{n}', String(i + 1)).replace('{title}', v.title ?? title) : decl.heading);
      if (v.lines) lines.push(...v.lines);
      if (decl.list) for (const it of v.items ?? []) lines.push(formatItem(decl.list, it));
      for (const p of decl.parts ?? []) {
        const pv = v.parts?.[p.role];
        if (p.list) { for (const it of Array.isArray(pv) ? pv : []) lines.push(formatItem(p.list, it)); }
        else if (p.line_prefix) lines.push(`${p.line_prefix} ${typeof pv === 'string' ? pv : ''}`.trimEnd());
      }
      if (decl.table) {
        lines.push(tableRow(decl.table.columns.map(c => c.header)));
        lines.push(`| ${decl.table.columns.map(() => '---').join(' | ')} |`);
        lines.push(...(v.rows ?? []));
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Headings, empty part prefixes, table header, none-texts; no example text (spec 6.5). */
export function renderSkeleton(roles: RolesFile, title: string): string {
  return renderDocument(roles, title, d => ({ lines: d.none_text ? [d.none_text] : [] }));
}

/** The bead's Epic as text to parse: the title line, a blank line, the description. */
export function epicText(roles: RolesFile, title: string, description: string): string {
  const head = roles.title ? roles.title.line.replace('{name}', title) : title;
  return `${head}\n\n${description}\n`;
}
```

- [ ] **Step 4: Run test and type check**

Run: `npx tsx scripts/pr-parse-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task B7: `kg pr templates init | check [--dir D] | show [--json]`

Spec 4.1, 6.1 (`init` refuses when the folder exists; `--force` deferred by 16.2), 6.6 (check: exit 4 on any problem, lines `<RULE> <file>: <reason>`; `info:` lines), 6.7 (`show --json` prints the value a packet's `template` takes). Every `kg pr` command except `setup` needs adoption (exit 2, A6 `requireAdopted`). The `info:` lines for linter rules skipped by missing roles are added in task C6 once the linter's role table exists.

**Files:**
- Modify: `src/pr/cli.ts` (handler `templates`) under the CLI lock
- Modify (test): `scripts/pr-templates-test.ts` (append a CLI block after the outer `finally`, before the results line)

**Depends on:** B6, A6. **Parallel:** no (lane templates; CLI lock).

- [ ] **Step 1: Append the failing CLI tests** (add `import { spawnSync } from 'child_process';` and `import { existsSync, readdirSync } from 'fs';` to the imports):

```ts
// --- B7: kg pr templates init / check / show (spawned from source through tsx)
{
  const REPO = new URL('..', import.meta.url).pathname;
  const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
  const CLI = join(REPO, 'src', 'cli.ts');
  const r = makeRepo('kg-pr-tcli-');
  const env = { ...process.env, HOME: join(r.tmp, 'home'), KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '' };
  mkdirSync(join(r.tmp, 'home'), { recursive: true });
  const kgc = (args: string[]) => { const x = spawnSync(TSX, [CLI, ...args], { cwd: r.root, env, encoding: 'utf-8' }); return { status: x.status, out: x.stdout ?? '', errOut: x.stderr ?? '' }; };
  try {
    mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p', project_name: 'p' }));
    assert(kgc(['pr', 'templates', 'show']).status === 2, 'not adopted: kg pr templates show exits 2');
    kgc(['pr', 'setup']);
    const show = kgc(['pr', 'templates', 'show', '--json']);
    const sj = JSON.parse(show.out);
    assert(show.status === 0 && sj.source === 'shipped' && sj.name === 'company-2026-12', 'show --json: the shipped set is active', show.errOut);
    assert(/^sha256:[0-9a-f]{64}$/.test(sj.packet_template.full.roles_hash) && sj.packet_template.hotfix.files.join() === 'EVIDENCE', 'show --json prints the template value of each mode');
    assert(kgc(['pr', 'templates', 'check']).status === 0, 'check: the shipped set passes');
    const init = kgc(['pr', 'templates', 'init']);
    assert(init.status === 0 && readdirSync(join(r.root, '.knowledge-graph', 'pr-templates')).length === 11, 'init copies the 11 files');
    assert(kgc(['pr', 'templates', 'init']).status === 2, 'init refuses when the folder exists');
    const k1 = kgc(['pr', 'templates', 'check']);
    assert(k1.status === 4 && k1.out.includes('K1 template: .knowledge-graph/pr-templates/'), 'check on the uncommitted folder: K1, exit 4', k1.out + k1.errOut);
    const dir = kgc(['pr', 'templates', 'check', '--dir', '.knowledge-graph/pr-templates']);
    assert(dir.status === 0, 'check --dir checks the folder as it is (no git rule)', dir.out + dir.errOut);
    writeFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'EPIC.md'), readFileSync(join(r.root, '.knowledge-graph', 'pr-templates', 'EPIC.md'), 'utf-8').replace('# Out of scope\n', ''));
    const t2 = kgc(['pr', 'templates', 'check', '--dir', '.knowledge-graph/pr-templates']);
    assert(t2.status === 4 && t2.out.includes('T2 EPIC.md: heading "# Out of scope" is declared but not in the text'), 'check --dir prints T lines, exit 4');
    assert(existsSync(join(r.root, '.knowledge-graph', 'pr-templates', 'set.json')), 'the folder stays');
  } finally { r.cleanup(); }
}
```

- [ ] **Step 2: Run, see it fail**

Run: `npx tsx scripts/pr-templates-test.ts`
Expected: FAIL from `show --json: the shipped set is active` (unknown subcommand).

- [ ] **Step 3: Add the handler to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`)

Imports:

```ts
import { cpSync, existsSync } from 'fs';
import { join, resolve } from 'path';
import { activeTemplateSet, checkTemplateSet, effectiveModes, formatProblem, loadTemplateSet, rolesHash, shippedTemplatesDir, PROJECT_TEMPLATES_REL } from './templates.js';
import { getSetting } from './settings.js';
```

Inside `// <pr-commands>`:

```ts
  templates: async (args) => {
    const [sub, ...rest] = args;
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    if (sub === 'init') {
      parseFlags(rest, {});
      const dest = join(project.projectDir, PROJECT_TEMPLATES_REL);
      if (existsSync(dest)) throw new UsageError(`${PROJECT_TEMPLATES_REL}/ exists (init --force is deferred, spec 16.2) | fix: edit it, or delete it first`);
      cpSync(shippedTemplatesDir(), dest, { recursive: true });
      out(`copied the shipped template set to ${PROJECT_TEMPLATES_REL}/`);
      out(`next: commit it (git add ${PROJECT_TEMPLATES_REL}); until then it is not used (K1)`);
      return EXIT.OK;
    }
    if (sub === 'check') {
      const { flags } = parseFlags(rest, { dir: 'string' });
      if (typeof flags.dir === 'string') {
        const loaded = loadTemplateSet(resolve(process.cwd(), flags.dir), 'project');
        const probs = [...loaded.problems, ...(loaded.set ? checkTemplateSet(loaded.set, effectiveModes(loaded.set, modesSetting)).problems : [])];
        for (const p of probs) out(formatProblem(p));
        if (probs.length) return EXIT.TOOL;
        out(`ok: ${flags.dir}`);
        return EXIT.OK;
      }
      const a = activeTemplateSet(project.projectDir, modesSetting);
      const lines = a.problems.length ? a.problems.map(formatProblem) : a.k1;
      for (const l of lines) out(l);
      for (const l of a.info) err(l);
      if (!a.set) return EXIT.TOOL;
      out(`ok: ${a.set.set.name} v${a.set.set.version} (${a.source}, ${a.dir})`);
      return EXIT.OK;
    }
    if (sub === 'show') {
      const { flags } = parseFlags(rest, { json: 'bool' });
      const a = activeTemplateSet(project.projectDir, modesSetting);
      if (!a.set) { for (const l of a.k1) out(l); return EXIT.TOOL; }
      const s = a.set;
      const modes = effectiveModes(s, modesSetting);
      const packet_template = Object.fromEntries(Object.entries(modes).map(([m, files]) => [m, { name: s.set.name, version: s.set.version, files, roles_hash: rolesHash(s, files) }]));
      if (flags.json) {
        out(JSON.stringify({ name: s.set.name, version: s.set.version, source: a.source, dir: a.dir, files: s.set.files, modes, bead: s.set.bead, step_prompts: s.set.step_prompts, roles: s.roles, packet_template }, null, 2));
        return EXIT.OK;
      }
      out(`${s.set.name} v${s.set.version} (${a.source}: ${a.dir})`);
      out(`files: ${s.set.files.join(', ')}; bead: ${s.set.bead}`);
      for (const [m, files] of Object.entries(modes)) out(`mode ${m}: ${files.join(', ')}`);
      return EXIT.OK;
    }
    throw new UsageError('usage: kg pr templates init | check [--dir D] | show [--json]');
  },
```

- [ ] **Step 4: Run tests and type check**

Run: `npx tsx scripts/pr-templates-test.ts && npx tsx scripts/pr-cli-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed` twice, tsc silent.

**Done when:** step 4 succeeds.

---

### Task B8: The no-literal test (principle PR5)

Spec 6.5 last paragraph, 3 (architecture-doc work: `guidebook/principles.yaml` gains `PR5` "no template literal in code", enforced by this test; the principles entry is written in task C13). The test loads the shipped set, collects every declared heading (with and without its `#` marks; for a pattern heading each fixed fragment that holds a letter), line prefix, column header, status / verdict / result / severity word, none-text and file name (`files`, `step_prompts` values, `validation_file`, `bead`), then scans `src/pr/**/*.ts` and `skills/kg-pr-flow/SKILL.md` (when it exists; sub-project 5 writes it). A token is found when it occurs, case-sensitive, inside a string literal, a template literal part or a regular expression, with no letter, digit or `_` right before or after it. It prints file and line.

**Files:**
- Create: `scripts/pr-no-literal-test.ts`

**Depends on:** B7 (all `src/pr` files of part b exist). **Parallel:** no. Re-run it in C14.

- [ ] **Step 1: Write the test** `scripts/pr-no-literal-test.ts`

```ts
#!/usr/bin/env npx tsx
/** PR5: no template heading, prefix, header, word, none-text or file name inside a string or regex of src/pr (spec 6.5). */
import { existsSync, readdirSync, readFileSync, statSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import ts from 'typescript';
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;

function collectTokens(s: TemplateSet): string[] {
  const t = new Set<string>();
  const heading = (h: string) => {
    const bare = h.replace(/^#+\s*/, '');
    if (/\{(n|title)\}/.test(h)) { for (const frag of bare.split(/\{[^}]+\}/)) { const f = frag.trim(); if (/[A-Za-z]/.test(f)) t.add(f.replace(/:$/, '').trim()); } return; }
    t.add(h); t.add(bare);
  };
  for (const r of Object.values(s.roles)) {
    for (const sec of r.sections ?? []) {
      heading(sec.heading);
      if (sec.none_text) t.add(sec.none_text);
      for (const p of sec.parts ?? []) if (p.line_prefix) t.add(p.line_prefix);
      if (sec.table) { for (const c of sec.table.columns) t.add(c.header); for (const w of Object.values(sec.table.status_words)) t.add(w); }
    }
    const o = r.output;
    if (o) {
      for (const h of [o.verdict?.heading, o.requirement_table?.heading, o.issues?.heading, o.missing_evidence?.heading, o.summary?.heading]) if (h) heading(h);
      if (o.verdict) { t.add(o.verdict.line_prefix); for (const w of Object.values(o.verdict.words)) t.add(w); }
      if (o.requirement_table) { for (const c of o.requirement_table.columns) t.add(c.header); for (const w of Object.values(o.requirement_table.result_words)) t.add(w); }
      for (const sv of o.issues?.severities ?? []) t.add(sv.word);
      for (const f of o.issues?.fields ?? []) t.add(f.line_prefix);
      for (const nt of [o.issues?.none_text, o.missing_evidence?.none_text]) if (nt) t.add(nt);
    }
  }
  for (const f of [...s.set.files, ...Object.values(s.set.step_prompts), s.set.validation_file, s.set.bead]) t.add(f);
  return [...t].filter(x => x.trim().length > 0);
}

const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function finder(tokens: string[]): (text: string) => string | null {
  const res = tokens.map(tok => ({ tok, re: new RegExp(`(?<![A-Za-z0-9_])${esc(tok)}(?![A-Za-z0-9_])`) }));
  return (text) => res.find(r => r.re.test(text))?.tok ?? null;
}

/** Every string-literal-like node of a TS file: [line, text]. */
function literals(path: string): Array<[number, string]> {
  const src = ts.createSourceFile(path, readFileSync(path, 'utf-8'), ts.ScriptTarget.ES2022, true);
  const found: Array<[number, string]> = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || n.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = n.kind === ts.SyntaxKind.RegularExpressionLiteral ? n.getText(src) : (n as ts.LiteralLikeNode).text;
      found.push([src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1, text]);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return found;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []; });
}

const tokens = collectTokens(set);
const find = finder(tokens);
assert(tokens.includes('# Out of scope') && tokens.includes('Out of scope') && tokens.includes('NOT_PROVEN') && tokens.includes('EVIDENCE') && tokens.includes('Phase') && tokens.includes('None.'), 'tokens collected from the shipped set', tokens.join(' | '));

// self-check: a planted literal is found
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-nolit-')));
try {
  writeFileSync(join(tmp, 'x.ts'), "export const a = 'see EVIDENCE.md';\nexport const b = /NOT_PROVEN/;\nexport const c = 'evidence_table';\n");
  const hits = literals(join(tmp, 'x.ts')).filter(([, t]) => find(t));
  assert(hits.length === 2, 'the scanner finds a planted file name and a planted word in a regex, and not a canonical key', JSON.stringify(hits));
} finally { rmSync(tmp, { recursive: true, force: true }); }

const violations: string[] = [];
for (const f of walk(join(REPO, 'src', 'pr'))) {
  for (const [line, text] of literals(f)) { const tok = find(text); if (tok) violations.push(`${relative(REPO, f)}:${line}: "${tok}" in ${JSON.stringify(text.slice(0, 60))}`); }
}
const skill = join(REPO, 'skills', 'kg-pr-flow', 'SKILL.md');
if (existsSync(skill)) {
  readFileSync(skill, 'utf-8').split('\n').forEach((l, i) => { const tok = find(l); if (tok) violations.push(`skills/kg-pr-flow/SKILL.md:${i + 1}: "${tok}"`); });
}
assert(violations.length === 0, 'no template literal in src/pr (and the skill)', `\n    ${violations.join('\n    ')}`);

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it**

Run: `npx tsx scripts/pr-no-literal-test.ts`
Expected: `📊 Results: 3 passed, 0 failed`. If the third assertion fails, the listed `src/pr` lines hold a template word: change the code to read it from the roles (or to a lower-case canonical key), never change the test. (This test is written after the code it guards, so it may pass on first run; step 3 proves it can fail.)

- [ ] **Step 3: Prove it fails on a planted literal, then remove it**

Run: `echo "export const planted = 'EVIDENCE';" > src/pr/planted.ts && npx tsx scripts/pr-no-literal-test.ts 2>&1 | grep -c 'src/pr/planted.ts:1'; rm src/pr/planted.ts`
Expected: `1`.

**Done when:** step 2 prints `0 failed` and step 3 printed `1` (and `src/pr/planted.ts` is gone).

---

## End of part b

Run from REPO; every line must end in `0 failed`, then `tsc-ok`:

```bash
for t in pr-templates pr-parse pr-no-literal pr-cli; do printf '%s: ' $t; npx tsx scripts/$t-test.ts 2>&1 | tail -1; done
npx tsc --noEmit -p . && echo tsc-ok
```
