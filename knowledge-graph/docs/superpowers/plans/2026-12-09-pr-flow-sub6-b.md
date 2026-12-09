# PR flow sub-project 6, part b: a hand-over folder as a packet, S4, `kg pr lint|gate --packet-dir`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index: `docs/superpowers/plans/2026-12-09-pr-flow-sub6.md`. The "Rules for every task" are in part a (`2026-12-09-pr-flow-sub6-a.md`) and bind here. Spec 9.5, 9.4 (S4), 14.5 row d, 15 item 6.

**Design in one paragraph.** The linter and the gate already work on an `Opened` (`src/pr/packet-store.ts`): project, settings, template set, mode files, a folder of Markdown files, the packet, the parsed model. A hand-over folder is turned into the same `Opened` by `openHandover` (`src/pr/handover.ts`): `ci/packet.json` is the packet, the folder is `dir` (it holds `<NAME>.md` files exactly as a packet folder does), the bead comes from the Epic file (full mode) or from the `Bead:` line (hotfix), the settings are the checkout's shared file only. One optional field, `Opened.handover`, carries what differs: the ledger lives in `ci/runs/`, the verdict in `ci/verdict.json`, violations found while reading the folder, and why the bead could not be read. The lint rules change in five small spots that read that field; the gate adds S4 and the CI reading of a verdict's overrides. No daemon, no `state/`, no sync folder, no Ollama, no host.

---

### Task B1: `openHandover`, the lint hooks and `kg pr lint --packet-dir`

Spec 9.5 steps 1-3, 4.1 (`kg pr lint [--packet ID | --packet-dir DIR] [--complete] [--json]`). Index deviations 6, 7, 8.

**Files:**
- Modify: `src/pr/packet-store.ts` (`HandoverParts`, `HANDOVER_FIX`, `Opened.handover`, `loadPacketModel`)
- Modify: `src/pr/lint.ts` (`lintOpened`, `rulesX`, `rulesE`, `rulesG`, `rulesB`)
- Modify: `src/pr/handover.ts` (`openHandover`, `runLintDir`)
- Modify: `src/pr/cli.ts` (the `lint` handler; lock `/tmp/kg-prcli.lock`)
- Test: `scripts/pr-handover-test.ts` (Part B)

**Depends on:** A1 (`sharedOnly`), A2 (the export writes `ci/`), A3 (`handover.ts`, `via`), A4 (`lint.ts` edited first). Wait: `( until for t in A1 A2 A3 A4; do [ -f /tmp/kg-sub6/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `core` (b1).

- [ ] **Step 1: Write the failing test.** In `scripts/pr-handover-test.ts`, add to the imports at the top:

```ts
import { cpSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacket, approvalFor, type GoodPacket } from './fixtures/pr-fixture.js';
import { runExport } from '../src/pr/export.js';
import { openHandover, runLintDir } from '../src/pr/handover.js';
import { readBead } from '../src/pr/bead.js';
```

  (merge `runExport` into the existing `../src/pr/export.js` import line and `openHandover, runLintDir` into the `../src/pr/handover.js` line.) Above `const only = process.argv[2];` add:

```ts
const URL = 'https://gitlab.example/g/p/-/merge_requests/7';
const uf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
/** A ready (or draft) export of the fixture's packet; returns the hand-over folder. */
async function exportOk(g: GoodPacket, draft = false): Promise<string> {
  const ex = await runExport({ root: g.root, url: URL, draft, sessionId: '', userFile: uf(g), env: {} });
  if (ex.exitCode !== 0) throw new Error(`setup: export failed: ${ex.lines.join('; ')}`);
  return ex.dir;
}
const ids = (r: { violations: { rule: string }[] }) => r.violations.map(v => v.rule).join(',');
const editFile = (path: string, f: (s: string) => string) => writeFileSync(path, f(readFileSync(path, 'utf-8')));
let nVariant = 0;
/** A copy of a hand-over folder with one mutation, linted --complete. */
async function variant(g: GoodPacket, src: string, mutate: (dir: string) => void) {
  const dir = join(g.repo.tmp, `variant-${++nVariant}`);
  cpSync(src, dir, { recursive: true });
  mutate(dir);
  return runLintDir({ root: g.root, dir, complete: true });
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: openHandover and kg pr lint --packet-dir (task B1)');
  const g = await makeGoodPacket({ prefix: 'kg-pr-ho-b-' });
  try {
    const dir = await exportOk(g);
    const r = await runLintDir({ root: g.root, dir, complete: true });
    assert(r.exitCode === 0, 'a complete hand-over lints clean against its own diff', r.lines.join('; '));
    assert(r.info.some(l => l.includes('G2 G3 not judged')), 'G2 and G3: an info line', r.info.join('; '));
    const o = await openHandover({ root: g.root, dir });
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    assert(!!o.model?.bead && o.model.bead.contentSha256 === bead?.contentSha256 && o.model.bead.approval?.content_sha256 === bead?.approval?.content_sha256, 'the Epic file rebuilt (spec 9.5 step 3) gives the approved content hash');
    assert(o.handover?.ledgerDir === join(dir, 'ci') && o.model?.bead?.via === 'handover', 'runs come from ci/runs; the bead from the folder');
    const c = g.kg(['pr', 'lint', '--packet-dir', dir, '--complete']);
    assert(c.status === 0, 'kg pr lint --packet-dir DIR --complete: exit 0', c.out + c.errOut);
    const j = JSON.parse(g.kg(['pr', 'lint', '--packet-dir', dir, '--json']).out);
    assert(j.exit === 0 && Array.isArray(j.lines), '--json gives exit and lines');
    assert(g.kg(['pr', 'lint', '--packet-dir', dir, '--packet', g.id]).status === 2, '--packet with --packet-dir: exit 2');

    let v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => s.replace('Text for problem.', 'Text for problem, reworded.')));
    assert(ids(v) === 'B2', 'an Epic file edited after the hand-over: B2', v.lines.join('; '));
    const syncFile = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const original = readFileSync(syncFile, 'utf-8');
    try {
      const b = JSON.parse(original);
      b.issue_approval = approvalFor('some other text');
      writeFileSync(syncFile, JSON.stringify(b));
      v = await runLintDir({ root: g.root, dir, complete: true });
      assert(ids(v) === 'B2' && v.violations[0].reason.includes('sync file'), "the bead's sync file holds another approval: B2", v.lines.join('; '));
      b.issue_approval = '';
      writeFileSync(syncFile, JSON.stringify(b));
      v = await runLintDir({ root: g.root, dir, complete: true });
      assert(v.exitCode === 0 && v.info.some(l => l.includes('holds no approval yet')), 'a sync file without an approval: an info line, not a failure', v.lines.join('; '));
    } finally { writeFileSync(syncFile, original); }
    v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => s.replace(`Bead: ${g.beadRef}`, 'Bead: upcozm-else000')));
    assert(v.violations.some(x => x.rule === 'B1' && x.reason.includes('footer names bead upcozm-else000')), 'a footer naming another bead: B1', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => s.replace(/^---$/gm, '')));
    assert(v.violations.some(x => x.rule === 'B1' && x.reason.includes('footer')), 'an Epic file without its footer: B1', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => `${s}This change delivers: AC-1\n`));
    assert(ids(v) === 'B3' && v.violations[0].reason.includes('footer'), 'footer scope differs from ci/packet.json: B3', v.lines.join('; '));
    v = await variant(g, dir, d => { const f = readdirSync(join(d, 'ci', 'runs'))[0]; editFile(join(d, 'ci', 'runs', f), s => s.replace(/"exit_code":\s*0/, '"exit_code": 1')); });
    assert(v.violations.some(x => x.rule === 'X3'), 'an edited run record in ci/runs: X3', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'ci', 'packet.json'), s => s.replace(/"roles_hash": "sha256:[0-9a-f]+"/, `"roles_hash": "sha256:${'0'.repeat(64)}"`)));
    assert(v.exitCode === 4 && v.lines[0].startsWith('K2'), 'ci/packet.json written with other roles: K2, exit 4', v.lines.join('; '));
    v = await variant(g, dir, d => writeFileSync(join(d, 'ci', 'packet.json'), '{ not json'));
    assert(v.exitCode === 2, 'ci/packet.json does not parse: exit 2', v.lines.join('; '));
    v = await runLintDir({ root: g.root, dir: join(g.repo.tmp, 'no-such-folder'), complete: true });
    assert(v.exitCode === 1 && v.lines[0].startsWith('S0 packet: no hand-over'), 'no ci/packet.json: S0, exit 1', v.lines.join('; '));
  } finally { g.cleanup(); }
  const h = await makeGoodPacket({ mode: 'hotfix', prefix: 'kg-pr-ho-bh-' });
  try {
    const dir = await exportOk(h);
    let r = await runLintDir({ root: h.root, dir, complete: true });
    assert(r.exitCode === 0, 'a hotfix hand-over (no Epic file) lints clean; the bead comes from the Bead: line', r.lines.join('; '));
    r = await variant(h, dir, d => editFile(join(d, 'EVIDENCE.md'), s => s.replace(`Bead: ${h.beadRef}`, 'Bead: upcozm-else000')));
    assert(r.violations.some(x => x.rule === 'B1' && x.reason.includes('upcozm-else000')), 'a Bead: line that differs from ci/packet.json: B1', r.lines.join('; '));
  } finally { h.cleanup(); }
}
```

  and in `main()` replace `// <parts>` by `if (!only || only === 'B') await partB();` followed by a new `// <parts>` line. Run `npx tsx scripts/pr-handover-test.ts B`. Expected FAIL: `openHandover` / `runLintDir` are not exported.

- [ ] **Step 2: `packet-store.ts`.** Add at the top, after the existing imports: `import type { Violation } from './lint.js';` (a type-only import: no runtime cycle). After `export const CI_DIR = 'ci';` add:

```ts
/** The fix of every problem found in a hand-over folder: it is regenerated on the author's machine. */
export const HANDOVER_FIX = "on the author's machine: kg pr export --url <address>, then commit the hand-over folder";

/** Set only by openHandover (spec 9.5): what differs when the packet comes from a hand-over folder. */
export interface HandoverParts {
  /** Found while reading the folder (B2 sync approval, B3 footer), reported before the lint rules. */
  violations: Violation[];
  /** Why the bead could not be read from the folder; '' when it could. */
  beadProblem: string;
  /** The folder holding `runs/` (the hand-over's `ci/`). */
  ledgerDir: string;
  verdictPath: string;
}
```

  In `interface Opened`, after `notes: string[];` add `/** Only for a hand-over folder (kg pr lint|gate --packet-dir). */ handover?: HandoverParts;`. Change `loadPacketModel` to take the bead when the caller already has it:

```ts
export async function loadPacketModel(o: Pick<Opened, 'project' | 'set' | 'modeFiles' | 'dir' | 'packet'>, sessionId?: string, given?: BeadReadResult): Promise<PacketModel> {
  const info: string[] = [];
  let bead: BeadRead | null = null;
  if (given || o.packet.bead.ref) {
    const r = given ?? await readBead(o.project, o.packet.bead.ref, sessionId);
    bead = r.bead;
    info.push(...r.info);
    if (bead && bead.version !== o.packet.bead.version) info.push(`info: bead is v${bead.version}, the packet was written against v${o.packet.bead.version}`);
    else if (bead && bead.contentSha256 !== o.packet.bead.content_sha256) info.push('info: bead content changed since the packet was written');
  }
```

  (the rest of the function is unchanged; add `type BeadReadResult` to the existing `import { readBead, type BeadRead } from './bead.js';`).

- [ ] **Step 3: `lint.ts`, five spots.** Add `HANDOVER_FIX` to the import from `./packet-store.js`.
  1. `lintOpened`: the `Ctx` literal becomes `{ o, model: o.model as PacketModel, complete, diff, v: [...(o.handover?.violations ?? [])], info: [...(o.model?.info ?? [])], ledgerBroken: false, records: loadLedger(o.handover?.ledgerDir ?? o.dir).records }`.
  2. `rulesX`: `const ledger = loadLedger(o.dir);` becomes `const ledger = loadLedger(o.handover?.ledgerDir ?? o.dir);`; `headFile` takes the revision, and X1 / X2 read the diff's head (the same commit as `HEAD` locally; the change's head in CI with `--head`):

```ts
function headFile(root: string, path: string, rev: string): string | null {
  const r = git(root, ['show', `${rev}:./${path}`]);
  return r.status === 0 ? r.stdout : null;
}
```

     and in the citations loop `const text = headFile(root, c.path);` becomes `const text = headFile(root, c.path, ctx.diff?.range.head ?? 'HEAD');`.
  3. `rulesE`: `const records = loadLedger(o.dir).records;` becomes `const records = loadLedger(o.handover?.ledgerDir ?? o.dir).records;`.
  4. `rulesG`: right after `const { o, model } = ctx;` insert
     `if (o.handover) { ctx.info.push("info: G2 G3 not judged: sources.json stays on the author's machine (spec 9.5)"); return; }`
  5. `rulesB`: replace the first statement of the `if (!o.packet.bead.ref || !model.bead) {` block (the `ctx.v.push({ rule: 'B1', file: 'packet.json', ... })`) by

```ts
    if (o.handover) {
      const file = o.packet.mode === 'full' ? label(o.set.set.bead) : label(model.evidenceName ?? 'evidence');
      ctx.v.push({ rule: 'B1', file, reason: o.handover.beadProblem || `bead ${o.packet.bead.ref || '(none)'} is not in the hand-over`, fix: HANDOVER_FIX });
    } else ctx.v.push({ rule: 'B1', file: 'packet.json', reason: `bead ${o.packet.bead.ref || '(none)'} not found`, fix: 'create it with issue_create, or kg pr new --bead <ref>' });
```

  Run `npx tsx scripts/pr-lint-test.ts` and `npx tsx scripts/pr-gate-test.ts`: still `0 failed` (no behaviour change without `handover`).

- [ ] **Step 4: `handover.ts`.** Replace its imports by:

```ts
import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { sha256Hex, diffHash, shortHash, type DiffHash } from './diff-hash.js';
import { readBeadFromSync, type BeadApproval, type BeadRead } from './bead.js';
import { CI_DIR, PACKET_FILE, HANDOVER_FIX, OpenError, loadPacketModel, type HandoverParts, type Opened, type PacketJson } from './packet-store.js';
import { activeTemplateSet, effectiveModes, rolesHash, fileDeclaring, type RolesFile } from './templates.js';
import { loadSettings, getSetting, SettingsError, type LoadedSettings } from './settings.js';
import { fullTemplateCheck, lintOpened, formatViolation, type LintRun, type Violation } from './lint.js';
import { parseFile } from './roles-parse.js';
import { sectionOf } from './evidence.js';
import { discoverProject } from '../project.js';
```

  update the header comment's last sentences to `openHandover builds the Opened the linter and the gate read, from the folder and the checkout alone: no daemon, no state/, no sync folder needed, the checkout's shared settings only. Prints nothing.`, and append:

```ts
export interface HandoverOptions { root: string; dir: string; base?: string; head?: string }

/** Spec 9.5 steps 1 and 3: the Opened of a hand-over folder; the checkout gives the project, its shared settings and its template set. */
export async function openHandover(ho: HandoverOptions): Promise<Opened> {
  const project = discoverProject(ho.root);
  if (!project) throw new OpenError('no project', 2, ['no .knowledge-graph/ up to the git top level | fix: run the command in a checkout of the project']);
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, sharedOnly: true }); }
  catch (e) { if (e instanceof SettingsError) throw new OpenError(e.message, 2, [e.message]); throw e; }
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) throw new OpenError('settings refused', 2, fatal.map(f => f.message));
  if (!settings.adopted) throw new OpenError('not adopted', 2, ['this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg pr setup']);
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
  if (!active.set) throw new OpenError('template set unusable', 4, active.k1);
  const set = active.set;
  const dir = resolve(ho.dir);
  const pj = join(dir, CI_DIR, PACKET_FILE);
  if (!existsSync(pj)) throw new OpenError(`no hand-over in ${ho.dir} (no ${CI_DIR}/${PACKET_FILE}) | fix: ${HANDOVER_FIX}`, 1, [], 'none');
  let packet: PacketJson;
  try { packet = JSON.parse(readFileSync(pj, 'utf-8')) as PacketJson; }
  catch (e) { throw new OpenError('unreadable', 2, [`packet: ${CI_DIR}/${PACKET_FILE} does not parse: ${(e as Error).message}`], 'unreadable'); }
  const now = rolesHash(set, packet.template?.files ?? []);
  if (now !== packet.template?.roles_hash) {
    throw new OpenError('K2', 4, [`K2 ${CI_DIR}/${PACKET_FILE}: written with roles ${shortHash(packet.template?.roles_hash ?? '')}, the checkout's set is ${shortHash(now)} | fix: edit the files to the active templates, then ${HANDOVER_FIX}`]);
  }
  const modes = effectiveModes(set, modesSetting);
  const handover: HandoverParts = { violations: [], beadProblem: '', ledgerDir: join(dir, CI_DIR), verdictPath: join(dir, CI_DIR, 'verdict.json') };
  const info: string[] = [];
  const names = `${CI_DIR}/${PACKET_FILE} names ${packet.bead.ref}`;
  let bead: BeadRead | null = null;
  if (packet.mode === 'full') {
    const name = set.set.bead;
    const path = join(dir, `${name}.md`);
    const read = existsSync(path) ? parseEpicFile(readFileSync(path, 'utf-8'), set.roles[name]) : null;
    if (!read) handover.beadProblem = 'is not in the hand-over';
    else if (!read.bead) handover.beadProblem = read.problem;
    else if (read.bead.ref !== packet.bead.ref) handover.beadProblem = `footer names bead ${read.bead.ref}, ${names}`;
    else {
      bead = read.bead;
      const why = footerMismatch(read, packet);
      if (why) handover.violations.push({ rule: 'B3', file: `${name}.md`, reason: why, fix: HANDOVER_FIX });
      // spec 9.5 step 3.4: the bead's sync file, when the checkout has it, must hold the same approval
      const synced = readBeadFromSync(project.kgDir, bead.ref);
      if (synced?.approval && synced.approval.content_sha256 !== bead.approval?.content_sha256) {
        handover.violations.push({ rule: 'B2', file: `bead ${bead.ref}`, reason: `the approval in ${name}.md (content ${shortHash(bead.approval?.content_sha256 ?? '') || 'none'}) differs from the bead's sync file (content ${shortHash(synced.approval.content_sha256)})`, fix: HANDOVER_FIX });
      } else if (synced && !synced.approval) {
        info.push(`info: B2 bead ${bead.ref}: its sync file in this checkout holds no approval yet; the approval in ${name}.md is judged alone`);
      }
    }
  } else {
    const ev = fileDeclaring(set, 'evidence_table');
    const path = ev ? join(dir, `${ev}.md`) : '';
    const text = path && existsSync(path) ? readFileSync(path, 'utf-8') : '';
    const tr = ev && text ? sectionOf(parseFile(ev, text, set.roles[ev]), 'test_result') : undefined;
    const ref = tr ? beadLine(tr.body.map(b => b.text)) : null;
    if (!text) handover.beadProblem = 'is not in the hand-over';
    else if (!ref) handover.beadProblem = 'has no Bead: line in its test result section';
    else if (ref !== packet.bead.ref) handover.beadProblem = `names bead ${ref}, ${names}`;
    else bead = { ref, title: packet.title, description: '', content: packet.title, version: packet.bead.version, contentSha256: packet.bead.content_sha256, source: '', approval: null, via: 'handover' };
  }
  const o: Opened = { project, settings, set, modes, modeFiles: modes[packet.mode] ?? [], dir, packet, model: null, notes: settings.findings.map(f => f.message), handover };
  o.model = await loadPacketModel(o, '', { bead, info });
  return o;
}

export interface DirLintRun extends LintRun { opened: Opened | null; diff: DiffHash | null }

/** `kg pr lint --packet-dir` (spec 4.1, 9.5 step 2-3): the lint rules on a hand-over folder against base..head of this checkout. */
export async function runLintDir(ho: HandoverOptions & { complete: boolean }): Promise<DirLintRun> {
  let o: Opened;
  try { o = await openHandover(ho); }
  catch (e) {
    if (!(e instanceof OpenError)) throw e;
    if (e.lookup === 'none') {
      const [reason, fix] = e.message.split(' | fix: ');
      const v: Violation = { rule: 'S0', file: 'packet', reason, fix };
      return { exitCode: 1, violations: [v], info: [], lines: [formatViolation(v)], opened: null, diff: null };
    }
    return { exitCode: e.exitCode, violations: [], info: [], lines: e.lines, opened: null, diff: null };
  }
  let diff: DiffHash | null = null;
  let hashError = '';
  try { diff = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target, { base: ho.base, head: ho.head }); }
  catch (e) { hashError = (e as Error).message.split('\n')[0]; }
  const info = [...o.notes];
  if (hashError && !ho.complete) info.push(`info: no diff hash (${hashError}); X0 and E2 skipped`);
  const r = lintOpened(o, ho.complete, diff);
  if (hashError && ho.complete) r.violations.unshift({ rule: 'X0', file: 'change', reason: `cannot compute the diff hash: ${hashError}` });
  return { exitCode: r.violations.length ? 1 : 0, violations: r.violations, info: [...info, ...r.info], lines: r.violations.map(formatViolation), opened: o, diff };
}
```

  (`sha256Hex`, `BeadApproval`, `RolesFile`, `PacketJson` stay used by Part A's functions. If tsc reports an unused import, remove only that one.)

- [ ] **Step 5: `cli.ts` `lint` handler** (lock `/tmp/kg-prcli.lock`). Add `import { runLintDir } from './handover.js';`. In `lint: async (args) => {`, replace `if (flags['packet-dir'] !== undefined) throw new UsageError('--packet-dir is deferred to sub-project 6 (spec 16.2)');` by

```ts
    if (flags['packet-dir'] !== undefined) {
      if (typeof flags['packet-dir'] !== 'string') throw new UsageError('usage: kg pr lint --packet-dir DIR [--complete] [--json]');
      if (flags.packet !== undefined) throw new UsageError('--packet and --packet-dir exclude each other');
      const d = await runLintDir({ root: startDir(), dir: flags['packet-dir'], complete: !!flags.complete });
      if (flags.json) out(JSON.stringify({ exit: d.exitCode, violations: d.violations, info: d.info, lines: d.lines }, null, 2));
      else { for (const l of d.lines) out(l); for (const l of d.info) err(l); }
      return d.exitCode; // a hand-over syncs no step beads
    }
```

- [ ] **Step 6: Run; expected PASS** — `npx tsx scripts/pr-handover-test.ts` (Parts A and B) ends `0 failed`; `npx tsx scripts/pr-lint-test.ts`, `pr-gate-test.ts`, `pr-export-test.ts`, `pr-status-test.ts` if present, `pr-no-literal-test.ts`, `pr-validate-test.ts` end `0 failed`; tsc clean.

- [ ] **Step 7:** `touch /tmp/kg-sub6/B1.done`

**Done when:** Part B and the listed PR tests are green; tsc clean.

---

### Task B2: S4 and the CI reading of a verdict's overrides (pure)

Spec 9.4 S4 row (both message forms), 9.5 step 5 (V3 in CI: a `runners.*` / `steps.*` override or a `--runner` flag fails; a launcher is `info:`).

**Files:**
- Modify: `src/pr/gate.ts` (`ruleS4`, `overridesInCi`)
- Test: `scripts/pr-gate-test.ts`

**Depends on:** nothing. **Parallel:** lane `pure` (b2). Task B3 edits `gate.ts` and `pr-gate-test.ts` after this one (marker B2).

- [ ] **Step 1: Write the failing test.** In `scripts/pr-gate-test.ts` add `ruleS4, overridesInCi` to the import from `../src/pr/gate.js` and `import { formatViolation } from '../src/pr/lint.js';`, and insert before the final `console.error(\`\n📊 Results` line:

```ts
console.error('\n📋 S4 and the CI reading of verdict overrides (sub-project 6, task B2)');
{
  const P = (kinds: string[]) => ({ gate_bypass: kinds.map((kind, i) => ({ at: `2026-12-0${i + 1}T10:00:00Z`, kind, reason: `r${i}`, command: 'x', diff_hash: '' })) });
  let s = ruleS4(P([]));
  assert(s.violations.length === 0 && s.info.length === 0, 'S4: no bypass, nothing');
  s = ruleS4(P(['hook']));
  assert(s.violations.length === 0 && s.info[0] === 'info: S4 packet.json: the hook was bypassed on 2026-12-01 ("r0"); the full gate above judged the change', 'S4: a hook bypass is an info line', s.info.join(' / '));
  s = ruleS4(P(['hook', 'rebind']));
  assert(s.violations.length === 1 && formatViolation(s.violations[0]) === 'S4 packet.json: hotfix mode was kept by a bypass on 2026-12-02 ("r1") | fix: none in CI; rebind with --full and capture again, or the project decides whether such a change may merge', 'S4: a rebind bypass fails with the spec line', s.violations.map(formatViolation).join(' / '));
  let o = overridesInCi([{ key: 'pr.runners.claude', layer: 'local' }]);
  assert(o.violations.length === 1 && o.violations[0].rule === 'V3' && o.violations[0].file === 'verdict.json' && o.info.length === 0, 'V3 in CI: a local runner fails');
  o = overridesInCi([{ key: 'pr.steps.validate.runner', layer: 'flag' }]);
  assert(o.violations.length === 1 && o.violations[0].reason.includes('flag'), 'V3 in CI: a --runner flag fails');
  o = overridesInCi([{ key: 'agents.launchers.claude', layer: 'user' }]);
  assert(o.violations.length === 0 && o.info.length === 1 && o.info[0].startsWith('info: V3 verdict.json: launcher agents.launchers.claude'), 'V3 in CI: a launcher is an info line only', o.info.join(' / '));
}
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-gate-test.ts`: `ruleS4` is not exported.

- [ ] **Step 3: Implement.** `src/pr/gate.ts`: add `type PacketJson` to the import from `./packet-store.js`, and after `ruleS1` add:

```ts
/** S4 (spec 9.4, 9.5): from a hand-over, a bypass that kept hotfix mode fails; a hook bypass is an info line, because the full gate has just judged the change. */
export function ruleS4(p: Pick<PacketJson, 'gate_bypass'>): { violations: Violation[]; info: string[] } {
  const violations: Violation[] = [];
  const info: string[] = [];
  for (const b of p.gate_bypass ?? []) {
    const day = b.at.slice(0, 10);
    if (b.kind === 'rebind') violations.push({ rule: 'S4', file: 'packet.json', reason: `hotfix mode was kept by a bypass on ${day} ("${b.reason}")`, fix: 'none in CI; rebind with --full and capture again, or the project decides whether such a change may merge' });
    else if (b.kind === 'hook') info.push(`info: S4 packet.json: the hook was bypassed on ${day} ("${b.reason}"); the full gate above judged the change`);
  }
  return { violations, info };
}

/** V3 from a hand-over (spec 9.5 step 5): only the team's shared runners and steps count; a launcher is per machine (D18), so an info line. */
export function overridesInCi(overrides: { key: string; layer: string }[]): { violations: Violation[]; info: string[] } {
  const violations: Violation[] = [];
  const info: string[] = [];
  for (const x of overrides) {
    if (x.key.startsWith('pr.runners.') || x.key.startsWith('pr.steps.')) {
      violations.push({ rule: 'V3', file: 'verdict.json', reason: `made with ${x.key} from the ${x.layer} settings; in CI only the team's shared runners and steps count`, fix: `remove ${x.key} from the ${x.layer} settings, then kg pr validate` });
    } else if (x.key.startsWith('agents.launchers.')) info.push(`info: V3 verdict.json: launcher ${x.key} from the ${x.layer} settings (a launcher is per machine, never shared)`);
  }
  return { violations, info };
}
```

- [ ] **Step 4: Run it; expected PASS** — `npx tsx scripts/pr-gate-test.ts` ends `0 failed`; `npx tsx scripts/pr-no-literal-test.ts` ends `0 failed`; tsc clean.

- [ ] **Step 5:** `touch /tmp/kg-sub6/B2.done`

**Done when:** the gate test is green with the new block; PR5 green; tsc clean.

---

### Task B3: `runGateDir`, `kg pr gate --packet-dir`, tests 14.5 row d, the fresh clone

Spec 9.5 (all steps), 14.5 row d, 15 item 6 "Done when: test 14.5 row d is green and `kg pr gate --packet-dir` passes on an exported folder in a fresh clone with no Ollama installed"; decision `05566306` (judge by diff hash, never by commit id; one-commit-per-change projects amend the hand-over in). Index deviations 9, 10.

**Files:**
- Modify: `src/pr/gate.ts` (`rulesV` verdict path, `HANDOVER_SKIPPED`, `runGateDir`)
- Modify: `src/pr/cli.ts` (the `gate` handler; the `validate` handler's message; lock `/tmp/kg-prcli.lock`)
- Test: `scripts/pr-gate-test.ts` (the old "deferred" assertion), `scripts/pr-handover-test.ts` (Parts C, D)

**Depends on:** B1, B2. Wait: `( until for t in B1 B2; do [ -f /tmp/kg-sub6/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `core` (b1).

- [ ] **Step 1: Write the failing tests.** In `scripts/pr-gate-test.ts` replace

```ts
    assert(gate(g, ['--packet-dir', '/tmp/x']).status === 2, '--packet-dir is deferred to sub-project 6: exit 2');
```

  by

```ts
    const pd = gate(g, ['--packet-dir', join(g.repo.tmp, 'no-such-handover')]);
    assert(pd.status === 1 && pd.out.startsWith('S0 packet: no hand-over'), '--packet-dir on a folder without ci/packet.json: S0, exit 1', pd.out + pd.err);
    assert(gate(g, ['--packet-dir', join(g.repo.tmp, 'x'), '--hook']).status === 2, '--packet-dir with --hook: exit 2');
```

  In `scripts/pr-handover-test.ts` add to the imports at the top: `existsSync, mkdirSync` (to the `fs` line); `import { spawnSync } from 'child_process';`, `import { fileURLToPath } from 'url';`, `import { gitc, commitAll, GIT_ENV } from './fixtures/pr-git.js';`; `withRefs, writeCurrentVerdict` (to the `./fixtures/pr-fixture.js` line); `import { readPacket, writePacket } from '../src/pr/packet-store.js';`, `import { runGateDir } from '../src/pr/gate.js';`; `diffHash, shortHash` (to the `../src/pr/diff-hash.js` line). Above `const only = process.argv[2];` add:

```ts
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr gate --packet-dir (task B3, tests 14.5 row d)');
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c1-' });
    try {
      const dir = await exportOk(g);
      let r = await runGateDir({ root: g.root, dir });
      assert(r.exitCode === 0 && r.lines.length === 0, 'a complete hand-over against its own diff: exit 0', r.lines.join('; '));
      assert(r.info.some(l => l.startsWith('info: not judged from a hand-over')), 'the checks CI cannot make are named in one info line', r.info.join(' / '));
      const before = shortHash(diffHash(g.root, 'origin', g.target).hash);
      writeFileSync(join(g.root, 'lib', 'late.dart'), 'void late() {}\n');
      commitAll(g.root, withRefs('late change', g.beadRef));
      const after = shortHash(diffHash(g.root, 'origin', g.target).hash);
      r = await runGateDir({ root: g.root, dir });
      const e2 = r.lines.filter(l => l.startsWith('E2 '));
      assert(r.exitCode === 1 && e2.length > 0 && e2.every(l => l.includes(before) && l.includes(after)), 'a commit after the hand-over: E2 with both hashes', r.lines.join('\n'));
      r = await runGateDir({ root: g.root, dir, head: 'HEAD~1' });
      assert(r.exitCode === 0, '--head names the change head: the hand-over matches it again', r.lines.join('; '));
      const c = g.kg(['pr', 'gate', '--packet-dir', dir, '--head', 'HEAD~1', '--json']);
      const j = JSON.parse(c.out);
      assert(c.status === 0 && j.exit === 0, 'the CLI with --head and --json', c.out + c.errOut);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c2-' });
    try {
      const p = readPacket(g.dir);
      p.gate_bypass.push({ at: '2026-12-09T10:00:00Z', kind: 'hook', reason: 'hook misread a heredoc', command: 'gh pr create', diff_hash: diffHash(g.root, 'origin', g.target).hash });
      writePacket(g.dir, p);
      await g.resync();
      const r = await runGateDir({ root: g.root, dir: await exportOk(g) });
      assert(r.exitCode === 0 && r.info.includes('info: S4 packet.json: the hook was bypassed on 2026-12-09 ("hook misread a heredoc"); the full gate above judged the change'), 'a recorded hook bypass on a complete packet: exit 0 with the S4 info line', r.lines.join('; ') + ' / ' + r.info.join(' / '));
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ mode: 'hotfix', prefix: 'kg-pr-ho-c3-' });
    try {
      gitc(g.root, 'checkout', '-q', '-b', 'fix/login');
      writeFileSync(join(g.root, 'lib', 'return.dart'), 'void back() {}\n');
      commitAll(g.root, withRefs('bring the fix back', g.beadRef));
      const rb = g.kg(['pr', 'rebind', '--branch', 'fix/login', '--bypass', 'squash merge conflicted']);
      assert(rb.status === 0, 'setup: rebind with a bypass', rb.out + rb.errOut);
      await g.capture(['H-1'], ['make', 'gate']);
      await g.resync();
      const r = await runGateDir({ root: g.root, dir: await exportOk(g) });
      assert(r.exitCode === 1 && r.lines.length === 1 && /^S4 packet\.json: hotfix mode was kept by a bypass on \d{4}-\d\d-\d\d \("squash merge conflicted"\) \| fix: none in CI/.test(r.lines[0]), 'a hotfix packet rebound onto another branch with a bypass: S4 alone', r.lines.join('\n'));
    } finally { g.cleanup(); }
  }
  {
    const gate = { require_validation: true, accepted_status: ['pass'], require_bead_ref: true };
    const cases: Array<[{ key: string; layer: string }, string]> = [[{ key: 'pr.runners.claude', layer: 'local' }, 'V3'], [{ key: 'agents.launchers.claude', layer: 'user' }, '']];
    for (const [ov, want] of cases) {
      const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c4-', shared: { gate } });
      try {
        await writeCurrentVerdict(g, { overrides: [ov] });
        const dir = await exportOk(g);
        assert(existsSync(join(dir, 'ci', 'verdict.json')), `setup (${ov.key}): ci/verdict.json written`);
        const r = await runGateDir({ root: g.root, dir });
        if (want) assert(r.exitCode === 1 && ids(r) === 'V3', 'a verdict made with a local runner: V3 in CI', r.lines.join('; '));
        else assert(r.exitCode === 0 && r.info.some(l => l.startsWith('info: V3 verdict.json: launcher agents.launchers.claude')), 'a verdict with a user launcher: an info line only', r.lines.join('; ') + ' / ' + r.info.join(' / '));
      } finally { g.cleanup(); }
    }
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c5-', shared: { gate } });
    try {
      const r = await runGateDir({ root: g.root, dir: await exportOk(g, true) });
      assert(r.violations.some(v => v.rule === 'V1'), 'Validation required and no verdict handed over: V1', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c6-', scope: ['AC-1', 'BR-1'] });
    try {
      const r = await runGateDir({ root: g.root, dir: await exportOk(g, true) });
      assert(r.violations.some(v => v.rule === 'B4'), 'a scoped packet without carries: B4', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: a fresh clone, no Ollama, no daemon, the hand-over committed in the change (task B3)');
  const dist = join(REPO_ROOT, 'dist', 'cli.js');
  if (!existsSync(dist)) { assert(false, 'dist/cli.js exists (run npm run build first)'); return; }
  for (const style of ['amend', 'separate'] as const) {
    const g = await makeGoodPacket({ prefix: `kg-pr-ho-d-${style}-`, shared: { handover: { dir: '.knowledge-graph/reports/pr' } } });
    try {
      const featureSha = gitc(g.root, 'rev-parse', 'HEAD');
      const rel = `.knowledge-graph/reports/pr/${g.id}`;
      const dir = await exportOk(g);
      assert(dir === join(g.root, rel), `${style}: the export wrote the tracked folder`, dir);
      gitc(g.root, 'add', rel);
      if (style === 'amend') gitc(g.root, 'commit', '-q', '--amend', '--no-edit');
      else gitc(g.root, 'commit', '-q', '-m', 'hand-over');
      gitc(g.root, 'push', '-q', '-f', 'origin', g.branch);
      const clone = join(g.repo.tmp, `clone-${style}`);
      gitc(g.repo.tmp, 'clone', '-q', '--branch', g.branch, g.repo.origin, clone);
      const home = join(g.repo.tmp, `ci-home-${style}`);
      mkdirSync(home, { recursive: true });
      const env = { PATH: process.env.PATH ?? '', HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', KG_SETTINGS: '', ...GIT_ENV };
      const run = (d: string) => spawnSync('node', [dist, 'pr', 'gate', '--packet-dir', d], { cwd: clone, encoding: 'utf-8', env });
      const r = run(rel);
      assert(r.status === 0, `${style}: kg pr gate --packet-dir passes in a fresh clone with Ollama's URL on a closed port`, (r.stdout ?? '') + (r.stderr ?? ''));
      assert(!existsSync(join(clone, '.knowledge-graph', 'daemon.port')) && !existsSync(join(clone, '.knowledge-graph', 'daemon.pid')) && !existsSync(join(clone, '.knowledge-graph', 'state')), `${style}: no daemon started, no state/ written`);
      if (style === 'amend') {
        const ev = readFileSync(join(clone, rel, 'EVIDENCE.md'), 'utf-8');
        assert(ev.includes(featureSha) && gitc(clone, 'rev-parse', 'HEAD') !== featureSha, 'amend: the evidence names the pre-amend commit and the gate still passes (diff hash, never commit id)');
      } else {
        assert((r.stderr ?? '').includes('changes only KG data paths'), 'separate: the hand-over commit without a trailer is a B5 info line', r.stderr ?? '');
      }
      const none = run('.knowledge-graph/reports/pr/none');
      assert(none.status === 1 && (none.stdout ?? '').startsWith('S0 packet: no hand-over'), `${style}: no hand-over folder: S0, exit 1`, (none.stdout ?? '') + (none.stderr ?? ''));
    } finally { g.cleanup(); }
  }
}
```

  and in `main()` replace `// <parts>` by

```ts
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
```

  Run `npx tsx scripts/pr-handover-test.ts C` and `npx tsx scripts/pr-gate-test.ts`. Expected FAIL: `runGateDir` is not exported; the CLI still answers "deferred" (exit 2).

- [ ] **Step 2: Implement `gate.ts`.** Add `import { runLintDir, type HandoverOptions } from './handover.js';` and `readFileSync` is already imported. In `rulesV` replace `const verdictPath = join(o.dir, 'verdict.json');` by `const verdictPath = o.handover?.verdictPath ?? join(o.dir, 'verdict.json');`. After `runGate` add:

```ts
/** What a CI run cannot judge from a hand-over (spec 9.5). */
export const HANDOVER_SKIPPED = "info: not judged from a hand-over (spec 9.5): the dirty state (read from the run records), S2 and S3 (they need the author's push), whether a person made the approval or a manual check";

/**
 * `kg pr gate --packet-dir` (spec 9.5): lint --complete on the folder against base..head of this
 * checkout, S1, S4, V1-V3 (V3 also reads the verdict's overrides). No daemon, no state/, no host.
 */
export async function runGateDir(go: HandoverOptions): Promise<GateRun> {
  const lint = await runLintDir({ ...go, complete: true });
  const o = lint.opened;
  if (!o || lint.exitCode === 2 || lint.exitCode === 4) return { exitCode: lint.exitCode, violations: lint.violations, lines: lint.lines, info: lint.info, opened: o, diff: lint.diff };
  const s4 = ruleS4(o.packet);
  const v: Violation[] = [...lint.violations, ...ruleS1(o, lint.diff), ...s4.violations];
  const info = [...lint.info, ...s4.info];
  const rv = rulesV(o, lint.diff, o.packet.mode === 'full' ? o.model?.bead?.contentSha256 ?? null : null);
  v.push(...rv);
  if (rv.length === 0 && getSetting(o.settings, 'pr.gate.require_validation') === true && o.handover) {
    try {
      const verdict = JSON.parse(readFileSync(o.handover.verdictPath, 'utf-8')) as { overrides?: { key: string; layer: string }[] };
      const ov = overridesInCi(verdict.overrides ?? []);
      v.push(...ov.violations);
      info.push(...ov.info);
    } catch { /* V1 reported a missing or broken verdict */ }
  }
  info.push(HANDOVER_SKIPPED);
  return { exitCode: v.length ? 1 : 0, violations: v, lines: v.map(x => gateLine(x, o)), info, opened: o, diff: lint.diff };
}
```

  (Import cycle check: `handover.ts` imports `lint.ts` and `packet-store.ts`, never `gate.ts` or `export.ts`; `export.ts` imports `gate.ts`. No cycle through `handover.ts`.)

- [ ] **Step 3: `cli.ts`** (lock `/tmp/kg-prcli.lock`). Add `runGateDir` to the import from `./gate.js`. In `gate: async (args) => {`, replace `if (flags['packet-dir'] !== undefined) throw new UsageError('--packet-dir is deferred to sub-project 6 (spec 16.2)');` by

```ts
    if (flags['packet-dir'] !== undefined) {
      if (typeof flags['packet-dir'] !== 'string') throw new UsageError('usage: kg pr gate --packet-dir DIR [--base REF] [--head REF] [--json]');
      if (flags.hook || flags.packet !== undefined || flags.branch !== undefined) throw new UsageError('--packet-dir excludes --hook, --packet and --branch');
      const d = await runGateDir({ root: startDir(), dir: flags['packet-dir'], base: typeof flags.base === 'string' ? flags.base : undefined, head: typeof flags.head === 'string' ? flags.head : undefined });
      if (flags.json) out(JSON.stringify({ exit: d.exitCode, violations: d.violations, info: d.info, lines: d.lines }, null, 2));
      else { for (const l of d.lines) out(l); for (const l of d.info) err(l); }
      return d.exitCode;
    }
```

  In the `validate` handler change the message `'--packet-dir is deferred to sub-project 6 (spec 16.2)'` to `'--packet-dir is deferred for kg pr validate (spec 16.2): validation in CI is the project\'s job'` (the validate test checks only for `deferred`).

- [ ] **Step 4: Run Parts C and the gate test; expected PASS** — `npx tsx scripts/pr-handover-test.ts C` and `npx tsx scripts/pr-gate-test.ts` end `0 failed`; tsc clean.

- [ ] **Step 5: Build and Part D.** Build under the lock (rule 6), then `npx tsx scripts/pr-handover-test.ts D` ends `0 failed`, then the whole file `npx tsx scripts/pr-handover-test.ts` ends `0 failed`. Also `npx tsx scripts/build-artifact-test.ts` ends `0 failed` (no new asset).

- [ ] **Step 6:** `touch /tmp/kg-sub6/B3.done`

**Done when:** `pr-handover-test.ts` (A-D), `pr-gate-test.ts`, `pr-lint-test.ts`, `pr-export-test.ts`, `pr-validate-test.ts`, `pr-no-literal-test.ts` are green; tsc clean; the build is current.
