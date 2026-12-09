# PR flow sub-project 6, part a: settings, the `ci/` part of the export, the Epic-file reader, B5 and KG data commits

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, file owners, rule index, deviations and assumptions: `docs/superpowers/plans/2026-12-09-pr-flow-sub6.md`. Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` (cited "spec N.N"). KG decision `05566306` (the `ci/` transport is the repository itself; read it: `kg query 'ci transport hand-over'`).

## Rules for every task (all three parts)

1. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code (avoid overcomplication, make surgical changes, state assumptions, define verifiable success criteria). Without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`.
2. Work in `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph` (called REPO). Use absolute paths.
3. Consult gate: a PreToolUse hook blocks Edit/Write until the KG was consulted. Right before each edit cycle run, from REPO, UNPIPED (no `| head`, no `2>&1 |`): `kg query '<topic of the task>'`, and say in one line what it returned and whether it conflicts with the task.
4. Tests first. Write the test, run it, see it FAIL for the reason the task states, then implement, then see it PASS. Test style: the repo's `scripts/*-test.ts` (an `assert(condition, name, detail)` helper printing to stderr, `console.error('\n📊 Results: ...')`, `process.exit(failed > 0 ? 1 : 0)`), temporary folders from `mkdtempSync` + `realpathSync`, scratch repositories (`scripts/fixtures/pr-git.ts`, `pr-fixture.ts`), never live data.
5. Type check with `npx tsc --noEmit -p .` (expected: no output, exit 0).
6. `npm run build` wipes `dist/`. Run it only where a task says so, under the build lock:
   `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; exit $rc`
7. Shared files take a lock around each edit (take it, re-read the file, edit, release). The sub-project 5 plan uses the same lock names, so the two plans can build side by side:
   - `src/pr/cli.ts`: `until mkdir /tmp/kg-prcli.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-prcli.lock`. Edit only the handler the task names (`gate`, `lint`); never move the `// <pr-commands>` block.
   - `src/pr/packet-store.ts`, `scripts/fixtures/pr-fixture.ts` (sub-project 5 edits `NewPacketInput` / `createPacket`): `until mkdir /tmp/kg-pkstore.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-pkstore.lock`.
   - `CLAUDE.md`, `docs/*.md`, `docs/architect/**`, `docs/superpowers/specs/*.md`: `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 2; done` ... `rmdir /tmp/kg-docs.lock`.
8. Lanes coordinate ONLY by marker files, never by messages. A task whose "Depends on" names other tasks starts with a wait in a subshell, for example `( until [ -f /tmp/kg-sub6/A1.done ]; do sleep 30; done )` (run it in the foreground, repeat the call if the tool times out; macOS has no `timeout` command). A wait on many markers: `( until for t in A1 A2; do [ -f /tmp/kg-sub6/$t.done ] || exit 1; done; do sleep 30; done )`. Its last step is `mkdir -p /tmp/kg-sub6 && touch /tmp/kg-sub6/<TASK>.done`. Never edit a file another lane owns (the index lists the owner of every file).
9. Never `console.log` in `src/pr/` (it corrupts the MCP stdio). Command output goes through `out()` / `err()` of `src/pr/cli.ts`; other modules return data.
10. PR5 (no template literal in code): no string literal or regular expression in `src/pr/**/*.ts` may contain a template heading (also without its `#` marks: `Goal`, `Problem`, `Users`, `Phase`, ...), line prefix of a template (`Status:`, `* Evidence:`, ...), column header (`Requirement`, `Evidence`, `Status`, `Result`, ...), status / verdict / severity word (`PASS`, `NOT_PROVEN`, `NEEDS_REVIEW`, `BLOCKER`, `HIGH`, ...), none-text (`None.`) or template file name (`EPIC`, `OUTPUT`, `TODO`, `EVIDENCE`, `VALIDATION_PROMPT`, `VALIDATION`). The match is case-sensitive and word-bounded: write prose in lower case. The Epic file's footer keys (`Bead: `, `Source: `, `Approved: `, `Version: `, `This change delivers: `, `Related beads: `) are this tool's own keys (`renderEpicFile`), not template text, and may appear. Read file names from `set.json` (`o.set.set.bead`, `validation_file`). `scripts/pr-no-literal-test.ts` enforces it.
11. No commit, no `bash install.sh`, no deploy: the coordinator does those. Never read or write anything of `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside REPO (in particular its live KG `.knowledge-graph/`). Tests use temp folders only. No test and no task starts a real `claude` or `ccs` (decisions `701f604d`, `66ffe421`): nothing in this sub-project starts a runner.
12. D12: no code under `src/` calls a git host, reads a host variable (`CI_*`, `GITHUB_*`), writes a CI file or holds a token. The example CI job lives only as documentation text in `docs/pr-ci-gate.md` (task C2).
13. Every new `src/**/*.ts` file must be in the `owns` list of its architecture module (task C3 step 2 writes it first: `src/pr/handover.ts` in M10).
14. A task is done when its "Done when" line holds; report the exact command output that shows it.
15. Line numbers are as of commit 4c5601d and drift as tasks land: find each spot by the quoted text, not by the number.

---

### Task A1: `sharedOnly` settings and the key `pr.handover.dir`

Spec 9.5 "no settings but the checkout's shared file"; decision `05566306` (a tracked hand-over folder under `.knowledge-graph/reports/`). Index deviations 1, 2.

**Files:**
- Modify: `src/pr/settings.ts` (`LoadOptions`, `readLayers`)
- Modify: `src/pr/config.ts` (`PR_DEFAULTS`, `LOCKED_KEYS`)
- Test: `scripts/pr-settings-test.ts`

**Depends on:** nothing. **Parallel:** lane `core` (b1); beside lanes `pure` and `docs`.

- [ ] **Step 1: Write the failing test.** In `scripts/pr-settings-test.ts`, right after the line `assert(s.adopted === true, 'a pr section in the shared file: adopted');`, insert:

```ts
  // sub-project 6: kg pr gate --packet-dir reads the checkout's shared file alone (spec 9.5)
  files({ user: T(1), shared: { pr: { validator: { timeout_seconds: 2 } } }, local: T(3) });
  s = load({ env: { KG_SETTINGS: JSON.stringify(T(4)) }, sharedOnly: true });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 2 && s.layerOf['pr.validator.timeout_seconds'] === 'shared', 'sharedOnly: user, local and KG_SETTINGS are not read');
  files({ user: T(1), local: T(3) });
  s = load({ sharedOnly: true });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 1500, 'sharedOnly with no shared value: the built-in default');
  // pr.handover.dir (decision 05566306): default empty, locked (a local file cannot move the folder CI reads)
  files({ shared: { pr: {} }, local: { pr: { handover: { dir: '.knowledge-graph/reports/mine' } } } });
  s = load();
  assert(getSetting(s, 'pr.handover.dir') === '' && s.findings.some(f => f.rule === 'F2' && f.key === 'pr.handover.dir'), 'pr.handover.dir: default empty, locked (F2 for a local value)', JSON.stringify(s.findings));
  files({ shared: { pr: { handover: { dir: '.knowledge-graph/reports/pr' } } } });
  assert(getSetting(load(), 'pr.handover.dir') === '.knowledge-graph/reports/pr', 'pr.handover.dir from the shared file');
```

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-settings-test.ts`: the `sharedOnly` assertion fails (the env value 4 wins), and the `pr.handover.dir` default assertion fails (`undefined`).

- [ ] **Step 3: Implement.** `src/pr/settings.ts`, in `interface LoadOptions`, after the `flags?` member:

```ts
  /** The project's shared file and the built-in defaults only: no user file, no local file, no KG_SETTINGS (kg pr gate --packet-dir, spec 9.5). */
  sharedOnly?: boolean;
```

  In `readLayers`, replace the `raw` object's `user:` and `local:` entries and the `if (env.KG_SETTINGS) {` guard:

```ts
  const only = opts.sharedOnly === true;
  const raw: Record<Layer, Obj> = {
    default: { pr: PR_DEFAULTS },
    user: only ? {} : sections(readLayerFile(userFile, SOURCE_OF.user)),
    shared: opts.projectRoot ? sections(readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.json'), SOURCE_OF.shared)) : {},
    local: !only && opts.projectRoot ? sections(readLayerFile(join(opts.projectRoot, '.knowledge-graph', 'settings.local.json'), SOURCE_OF.local)) : {},
    env: {},
    flag: sections(opts.flags ?? null),
  };
  if (!only && env.KG_SETTINGS) {
```

  (the body of the `if` is unchanged). `src/pr/config.ts`: in `PR_DEFAULTS`, after `evidence: { tail_lines: 20 },` add `handover: { dir: '' },`; in `LOCKED_KEYS` append `'pr.handover.dir'`.

- [ ] **Step 4: Run it; expected PASS** — `npx tsx scripts/pr-settings-test.ts` ends `📊 Results: N passed, 0 failed`; `npx tsc --noEmit -p .` prints nothing.

- [ ] **Step 5:** `mkdir -p /tmp/kg-sub6 && touch /tmp/kg-sub6/A1.done`

**Done when:** the settings test is green with the five new assertions, and tsc is clean.

---

### Task A2: The `ci/` part of `kg pr export` and the tracked hand-over folder

Spec 7.8 step 5 (written after step 6 here, index deviation 3), decision `05566306`, decision `28d4e8a8` (the export empties only folders it wrote: unchanged, and it is why a committed folder can be re-exported: it holds the mark file).

**Files:**
- Modify: `src/pr/packet-store.ts` (one constant: `CI_DIR`)
- Modify: `src/pr/export.ts` (`handoverFolder`, `writeCi`, `runExport`)
- Modify: `scripts/fixtures/pr-fixture.ts` (`writeCurrentVerdict`)
- Test: `scripts/pr-export-test.ts`

**Depends on:** A1 (the key). **Parallel:** lane `core` (b1).

- [ ] **Step 1: The fixture helper.** In `scripts/fixtures/pr-fixture.ts` add the imports `import { packetHash } from '../../src/pr/gate.js';` and `import { diffHash } from '../../src/pr/diff-hash.js';` (skip one that is already there) and, at the end of the file:

```ts
/** A current local verdict (spec 7.7) and its Validation file in the packet, so V1-V3 pass locally; `extra` overrides fields (e.g. overrides). */
export async function writeCurrentVerdict(g: GoodPacket, extra: Record<string, unknown> = {}): Promise<void> {
  const o = await openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  const bead = (await readBead(o.project, g.beadRef, '')).bead;
  const remote = String(getSetting(o.settings, 'pr.remote'));
  writeFileSync(join(g.dir, `${o.set.set.validation_file}.md`), 'validation text written by the fixture\n');
  writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({
    schema: 'kg-pr-verdict/1', status: 'pass', model_status: 'pass', mode: o.packet.mode,
    diff_hash: diffHash(g.root, remote, g.target).hash, packet_hash: packetHash(o, o.packet.mode === 'full' ? bead?.contentSha256 ?? null : null),
    producer: 'runner', runner: 'claude', overrides: [], requirements: [], issues: [], missing_evidence: [], error: null, ...extra,
  }, null, 2));
}
```

- [ ] **Step 2: Write the failing test.** In `scripts/pr-export-test.ts` add `writeCurrentVerdict` and `withRefs` to the import from `./fixtures/pr-fixture.js`, add `import { gitc } from './fixtures/pr-git.js';` where missing (tsc checks `src/` only; scripts run through tsx), and append before the final `console.error(\`\n📊 Results` line:

```ts
console.error('\n📋 ci/ (sub-project 6, spec 7.8 step 5)');
{
  const g = await makeGoodPacket();
  try {
    const r = exportCli(g, ['--url', URL]);
    const ci = join(hoDir(g), 'ci');
    assert(r.status === 0 && existsSync(join(ci, 'packet.json')), 'a ready export writes ci/packet.json', r.out + r.err);
    const cp = JSON.parse(readFileSync(join(ci, 'packet.json'), 'utf-8'));
    const local = readPacket(g.dir);
    assert(cp.handed_over.ready.at !== '' && cp.handed_over.ready.diff_hash === local.handed_over.ready.diff_hash && cp.change.url === URL, 'ci/packet.json is written after the hashes and the address are recorded', JSON.stringify(cp.handed_over));
    const runs = readdirSync(join(g.dir, 'runs')).filter(n => n.endsWith('.json')).sort();
    assert(runs.length > 0 && JSON.stringify(readdirSync(join(ci, 'runs')).sort()) === JSON.stringify(runs), 'ci/runs holds one record per ledger entry and no .log file', readdirSync(join(ci, 'runs')).join(','));
    assert(!existsSync(join(ci, 'verdict.json')), 'no ci/verdict.json while gate.require_validation is off');
    assert(r.out.includes('ci/'), 'the output names the ci/ folder', r.out);
  } finally { g.cleanup(); }
}
{
  const gate = { require_validation: true, accepted_status: ['pass'], require_bead_ref: true };
  const g = await makeGoodPacket({ shared: { gate } });
  try {
    await writeCurrentVerdict(g);
    const r = exportCli(g, ['--url', URL]);
    assert(r.status === 0 && existsSync(join(hoDir(g), 'ci', 'verdict.json')), 'with gate.require_validation on, ci/verdict.json is written', r.out + r.err);
  } finally { g.cleanup(); }
}
console.error('\n📋 pr.handover.dir: the tracked folder (decision 05566306)');
{
  const g = await makeGoodPacket({ shared: { handover: { dir: '.knowledge-graph/reports/pr' } } });
  try {
    const before = diffHash(g.root, 'origin', g.target).hash;
    const r = exportCli(g, ['--url', URL]);
    const dir = join(g.root, '.knowledge-graph', 'reports', 'pr', g.id);
    assert(r.status === 0 && existsSync(join(dir, 'ci', 'packet.json')) && existsSync(join(dir, 'EVIDENCE.md')) && !existsSync(hoDir(g)), 'the export writes <pr.handover.dir>/<packet id>/', r.out + r.err);
    gitc(g.root, 'add', '.knowledge-graph/reports');
    gitc(g.root, 'commit', '-q', '-m', withRefs('hand-over', g.beadRef));
    assert(diffHash(g.root, 'origin', g.target).hash === before, 'committing the hand-over leaves the diff hash unchanged');
    const again = exportCli(g, ['--url', URL]);
    assert(again.status === 0, 'a second export may empty the committed folder (it holds the mark)', again.out + again.err);
    const out = exportCli(g, ['--url', URL, '--out', join(g.repo.tmp, 'elsewhere')]);
    assert(out.status === 0 && existsSync(join(g.repo.tmp, 'elsewhere', 'ci', 'packet.json')), '--out still wins over the setting', out.out + out.err);
  } finally { g.cleanup(); }
  const bad = await makeGoodPacket({ shared: { handover: { dir: 'docs/handover' } } });
  try {
    const r = exportCli(bad, ['--url', URL]);
    assert(r.status === 2 && (r.out + r.err).includes('pr.handover.dir') && !existsSync(join(bad.root, 'docs', 'handover')), 'a pr.handover.dir outside .knowledge-graph/reports/: exit 2, nothing written', r.out + r.err);
    assert(readPacket(bad.dir).change.url === '', 'and nothing is recorded in packet.json');
  } finally { bad.cleanup(); }
}
```

- [ ] **Step 3: Run it; expected FAIL** — `npx tsx scripts/pr-export-test.ts`: `a ready export writes ci/packet.json` fails (no `ci/`), and the `pr.handover.dir` cases fail (the folder is `<packet>/handover`).

- [ ] **Step 4: Implement.** `src/pr/packet-store.ts`, after `export const PACKET_FILE = 'packet.json';`:

```ts
/** The hand-over's machine part for a project's CI (spec 7.8 step 5, 9.5). */
export const CI_DIR = 'ci';
```

  `src/pr/export.ts`: the `path` import becomes `import { join, resolve, sep } from 'path';`; add `CI_DIR, PACKET_FILE` to the import from `./packet-store.js`, `RUNS_DIR` to the import from `./evidence.js`, and `import { getSetting } from './settings.js';`. In the file's header comment replace `The \`ci/\` part is sub-project 6 (spec 16.2).` by `Beside the Markdown files it writes \`ci/\` for a project's own CI gate (sub-project 6, spec 9.5); with \`pr.handover.dir\` the folder is a tracked one under \`.knowledge-graph/reports/\` (spec 16.1).`. Add, after `handOverCallLine`:

```ts
/**
 * The export's folder (spec 16.1, decision 05566306): `<pr.handover.dir>/<packet id>` when the team set the
 * key, which must lie under `.knowledge-graph/reports/` (outside the diff hash, so the folder can be
 * committed in the change), else `<packet>/handover`.
 */
export function handoverFolder(o: Pick<Opened, 'project' | 'settings' | 'dir' | 'packet'>): { dir: string; error: string } {
  const base = String(getSetting(o.settings, 'pr.handover.dir') ?? '').trim();
  if (!base) return { dir: join(o.dir, HANDOVER_DIR), error: '' };
  const dir = resolve(o.project.projectDir, base, o.packet.id);
  const reports = join(o.project.projectDir, '.knowledge-graph', 'reports');
  if (!dir.startsWith(reports + sep)) {
    return { dir, error: `export: pr.handover.dir "${base}" is not under .knowledge-graph/reports/, so committing the hand-over would change the diff hash | fix: set pr.handover.dir in .knowledge-graph/settings.json to a folder under .knowledge-graph/reports/` };
  }
  return { dir, error: '' };
}

/** Spec 7.8 step 5: `ci/packet.json`, `ci/runs/<id>.json` per ledger record (no .log), `ci/verdict.json` when Validation is required. Returns what it wrote. */
export function writeCi(o: Pick<Opened, 'dir' | 'settings'>, dir: string): string {
  const ci = join(dir, CI_DIR);
  mkdirSync(join(ci, RUNS_DIR), { recursive: true });
  copyFileSync(join(o.dir, PACKET_FILE), join(ci, PACKET_FILE));
  const runs = join(o.dir, RUNS_DIR);
  const names = existsSync(runs) ? readdirSync(runs).filter(n => n.endsWith('.json')) : [];
  for (const n of names) copyFileSync(join(runs, n), join(ci, RUNS_DIR, n));
  const parts = [PACKET_FILE, `${names.length} run records`];
  const verdict = join(o.dir, 'verdict.json');
  if (getSetting(o.settings, 'pr.gate.require_validation') === true && existsSync(verdict)) {
    copyFileSync(verdict, join(ci, 'verdict.json'));
    parts.push('verdict.json');
  }
  return parts.join(', ');
}
```

  In `runExport`, replace `const dir = eo.out ?? join(o.dir, HANDOVER_DIR);` by

```ts
  const where = eo.out ? { dir: eo.out, error: '' } : handoverFolder(o);
  if (where.error) return { exitCode: 2, dir: where.dir, files: [], lines: [where.error], info };
  const dir = where.dir;
```

  and replace the three lines

```ts
  writePacket(o.dir, o.packet);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at, draft: eo.draft })}\n`);
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} written to ${dir}`, ...files.map(f => `  ${f}`)];
```

  by

```ts
  writePacket(o.dir, o.packet);
  // step 5, after step 6 so that ci/packet.json carries handed_over (index deviation 3)
  const ci = writeCi(o, dir);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at, draft: eo.draft })}\n`);
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} written to ${dir}`, ...files.map(f => `  ${f}`), `  ${CI_DIR}/: ${ci}`];
```

- [ ] **Step 5: Run it; expected PASS** — `npx tsx scripts/pr-export-test.ts` ends `0 failed`. If an OLDER assertion of this file lists every entry of the hand-over folder (not only `.md` files), it now also sees `ci`: change only that assertion to filter `.md` files (`mdIn`), and say so in the report. `npx tsx scripts/pr-gate-test.ts`, `npx tsx scripts/pr-no-literal-test.ts` and `npx tsx scripts/goal-epic-test.ts` still end `0 failed`; tsc clean.

- [ ] **Step 6:** `touch /tmp/kg-sub6/A2.done`

**Done when:** the export test is green with the new blocks; the gate, PR5 and goal-epic tests are green.

---

### Task A3: The Epic-file reader (pure): `parseEpicFile`, `footerMismatch`, `beadLine`

Spec 9.5 step 3 (B2 rebuilds the approved content from the Epic file: the title line, the description up to the last `---`, the content form of `issue_create`), B1 (footer / `Bead:` line), B3 and B4 (footer scope and carries). Index deviation 4.

**Files:**
- Create: `src/pr/handover.ts` (the pure part; task B1 adds `openHandover`, `runLintDir`)
- Modify: `src/pr/bead.ts` (the `via` union)
- Create: `scripts/pr-handover-test.ts` (Part A; B1 and B3 add Parts B, C, D)

**Depends on:** nothing. **Parallel:** lane `pure` (b2).

- [ ] **Step 1: Write the failing test** `scripts/pr-handover-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * PR flow sub-project 6: a hand-over folder judged with nothing from the author's machine (spec 9.5, 16.1).
 *   Part A (task A3): the Epic-file reader, pure.
 *   Part B (task B1): openHandover and kg pr lint --packet-dir on exported folders (scratch repos).
 *   Part C (task B3): kg pr gate --packet-dir, tests 14.5 row d (scratch repos).
 *   Part D (task B3): the built CLI in a fresh clone, no Ollama, no daemon, the hand-over committed
 *     in the change (amended into its one commit, or as a separate commit). Needs npm run build.
 * Usage: npx tsx scripts/pr-handover-test.ts [A|B|C|D]   (no argument: every part)
 */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { renderEpicFile } from '../src/pr/export.js';
import { parseEpicFile, footerMismatch, beadLine } from '../src/pr/handover.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import type { BeadRead } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function partA(): void {
  console.error('\n📋 Part A: the Epic-file reader (task A3)');
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  const roles = set.roles[set.set.bead];
  const title = 'Bulk invoice export';
  const description = '# Problem\nText for problem.\n\nA paragraph.\n---\nA rule inside the text.';
  const content = `${title}\n\n${description}`;
  const sha = sha256Hex(content);
  const bead: BeadRead = { ref: 'upcozm-fix0001', title, description, content, version: 3, contentSha256: sha, source: 'prompt', via: 'sync',
    approval: { by: 'Kiet Phi', at: '2026-12-09T03:10:00Z', content_sha256: sha } };
  const packet = { scope: ['AC-1', 'BR-1'], related: [{ ref: 'upcozm-next001', relation: 'follows' as const, carries: ['AC-2', 'BR-2'] }, { ref: 'upcozm-side001', relation: 'related' as const, carries: [] as string[] }] };
  const text = renderEpicFile(roles, bead, packet, 'Related beads: upcozm-old0001 (fixes, confirmed by Kiet)');
  const r = parseEpicFile(text, roles);
  assert(r.problem === '' && r.bead !== null, 'a rendered Epic file parses', r.problem);
  assert(r.bead?.title === title && r.bead?.description === description && r.bead?.contentSha256 === sha, 'round trip: title, description (a --- inside kept) and the content hash', JSON.stringify(r.bead));
  assert(r.bead?.ref === 'upcozm-fix0001' && r.bead?.version === 3 && r.bead?.via === 'handover', 'footer: ref, version; via handover');
  assert(JSON.stringify(r.bead?.approval) === JSON.stringify(bead.approval), 'footer: the approval (a name with a space)', JSON.stringify(r.bead?.approval));
  assert(JSON.stringify(r.scope) === '["AC-1","BR-1"]' && JSON.stringify(r.carries) === '[{"ids":["AC-2","BR-2"],"ref":"upcozm-next001","relation":"follows"}]', 'footer: scope and carries; the related-beads line is not a carries line', JSON.stringify(r));
  assert(footerMismatch(r, packet) === null, 'footer agrees with the packet');
  assert(footerMismatch(r, { ...packet, scope: ['AC-1'] }) !== null && footerMismatch(r, { ...packet, related: [] }) !== null, 'footer differs from the packet: a reason');
  const bare = parseEpicFile(renderEpicFile(roles, { ...bead, description: '', content: title, contentSha256: sha256Hex(title), approval: null }, { scope: [], related: [] }), roles);
  assert(bare.bead?.content === title && bare.bead?.approval === null && bare.scope.length === 0 && footerMismatch(bare, { scope: [], related: [] }) === null, 'no description, no approval, no scope');
  const voidA = parseEpicFile(text.replace(/^Approved: .*$/m, 'Approved: no (void: edited after Kiet approved it)'), roles);
  assert(voidA.bead !== null && voidA.bead.approval === null, 'a void approval reads as none');
  const edited = parseEpicFile(text.replace('Text for problem.', 'Text for problem, reworded.'), roles);
  assert(edited.bead !== null && edited.bead.contentSha256 !== edited.bead.approval?.content_sha256, 'an edited text no longer matches the approval hash');
  assert(parseEpicFile(text.replace(/^---$/gm, ''), roles).problem.includes('footer'), 'no --- line at all: a problem naming the footer');
  assert(parseEpicFile(`Wrong title\n\n${text.split('\n').slice(2).join('\n')}`, roles).problem.includes('title'), 'a first line that is not the title line: a problem');
  assert(parseEpicFile(text.replace(/^Bead: .*\n/m, ''), roles).problem.includes('Bead:'), 'a footer without its Bead: line: a problem');
  assert(parseEpicFile(text.replace(/\n/g, '\r\n'), roles).bead?.contentSha256 === sha, 'CRLF is read as LF');
  assert(beadLine(['Diff hash: sha256:x (base a b, head c)', 'Bead: upcozm-hot0001', '- run:r-1 exit 0']) === 'upcozm-hot0001' && beadLine(['Diff hash: x']) === null, 'beadLine reads the test result section');
}

const only = process.argv[2];
async function main(): Promise<void> {
  if (!only || only === 'A') partA();
  // <parts>
}
main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
```

  (A description may hold its own `---` line, as this one does: the footer is the LAST such line, so the description keeps it. A person who deletes the footer separator but keeps an inner `---` gets that inner line read as the separator and the footer keys still found: the content hash then differs from the approval and B2 reports it, which is the right outcome.)

  Run `npx tsx scripts/pr-handover-test.ts A`. Expected FAIL: `Cannot find module '../src/pr/handover.js'`.

- [ ] **Step 2: Implement.** `src/pr/bead.ts`: in `interface BeadRead` change `via: 'daemon' | 'sync';` to `via: 'daemon' | 'sync' | 'handover';` (the `make` helper keeps its narrower parameter; `cli.ts`'s `bead.via !== 'daemon'` check is unaffected). Create `src/pr/handover.ts`:

```ts
/**
 * A hand-over folder as `kg pr export` wrote it (spec 7.8, 9.5): the Markdown files and `ci/`.
 * This part is pure: it reads the Epic file back into the bead it shows (spec 9.5 step 3) and the
 * footer's scope and carries (B3, B4). Task B1 adds openHandover and runLintDir. Prints nothing.
 */
import { sha256Hex } from './diff-hash.js';
import type { BeadApproval, BeadRead } from './bead.js';
import type { PacketJson } from './packet-store.js';
import type { RolesFile } from './templates.js';

/** The footer keys renderEpicFile (export.ts) writes; this tool's own keys, not template text. */
const KEY = { bead: 'Bead: ', source: 'Source: ', approved: 'Approved: ', version: 'Version: ', delivers: 'This change delivers: ' };
const APPROVED = /^(.+) on (\S+) \(content ([0-9a-f]{64})\)$/;
const CARRIES = /^([A-Z]+-\d+(?:\.\d+)?(?:, [A-Z]+-\d+(?:\.\d+)?)*): (\S+) \((depends_on|follows|related)\)$/;

export interface Carries { ids: string[]; ref: string; relation: string }
export interface EpicFileRead { bead: BeadRead | null; scope: string[]; carries: Carries[]; problem: string }

/**
 * Spec 9.5 step 3: line 1 minus the fixed text of `title.line` is the title; the footer starts at the last
 * line that is exactly `---`; the description is lines 3.. before it, trimmed; the content is the title,
 * two LFs and the description (or the title alone), the form issue_create stores.
 */
export function parseEpicFile(text: string, roles: RolesFile): EpicFileRead {
  const none = (problem: string): EpicFileRead => ({ bead: null, scope: [], carries: [], problem });
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const at = lines.lastIndexOf('---');
  if (at < 2) return none('has no footer (no line --- after the title)');
  const [pre, post = ''] = (roles.title?.line ?? '{name}').split('{name}');
  const first = lines[0];
  if (!first.startsWith(pre) || !first.endsWith(post) || first.length <= pre.length + post.length) return none('line 1 is not the title line of the template');
  const title = first.slice(pre.length, first.length - post.length);
  const description = lines.slice(2, at).join('\n').trim();
  const content = description ? `${title}\n\n${description}` : title;
  const footer = lines.slice(at + 1).filter(l => l.length > 0);
  const value = (k: string): string | null => { const l = footer.find(x => x.startsWith(k)); return l === undefined ? null : l.slice(k.length); };
  const ref = value(KEY.bead);
  if (!ref) return none(`footer has no ${KEY.bead.trim()} line`);
  const m = APPROVED.exec(value(KEY.approved) ?? '');
  const approval: BeadApproval | null = m ? { by: m[1], at: m[2], content_sha256: m[3] } : null;
  const scope = (value(KEY.delivers) ?? '').split(', ').filter(Boolean);
  const carries: Carries[] = [];
  for (const l of footer) { const c = CARRIES.exec(l); if (c) carries.push({ ids: c[1].split(', '), ref: c[2], relation: c[3] }); }
  const bead: BeadRead = {
    ref, title, description, content, version: Number(value(KEY.version) ?? 0), contentSha256: sha256Hex(content),
    source: value(KEY.source) ?? '', approval, via: 'handover',
  };
  return { bead, scope, carries, problem: '' };
}

/** B3 / B4 read the footer: null when its scope and carries equal the packet's, else the reason. */
export function footerMismatch(r: Pick<EpicFileRead, 'scope' | 'carries'>, packet: Pick<PacketJson, 'scope' | 'related'>): string | null {
  const want = {
    scope: packet.scope,
    carries: packet.scope.length ? packet.related.filter(x => x.carries.length).map(x => ({ ids: x.carries, ref: x.ref, relation: x.relation })) : [],
  };
  return JSON.stringify(want) === JSON.stringify({ scope: r.scope, carries: r.carries }) ? null : 'footer scope or carries differ from ci/packet.json';
}

/** Hotfix mode (spec 9.5 step 3): the `Bead:` line of the evidence file's test result section, or null. */
export function beadLine(testResult: string[]): string | null {
  const l = testResult.find(x => x.startsWith(KEY.bead));
  return l ? l.slice(KEY.bead.length).trim() || null : null;
}
```

  The comparison in `footerMismatch` is by JSON text, so the key order `ids, ref, relation` must be the same on both sides (it is). `renderEpicFile` writes carries lines only when the scope is non-empty; `want.carries` mirrors that.

- [ ] **Step 3: Run it; expected PASS** — `npx tsx scripts/pr-handover-test.ts A` ends `0 failed`; `npx tsx scripts/pr-no-literal-test.ts` ends `0 failed`; tsc clean.

- [ ] **Step 4:** `touch /tmp/kg-sub6/A3.done`

**Done when:** Part A green, PR5 test green, tsc clean.

---

### Task A4: B5 does not judge a commit that changes only KG data paths

Decision `05566306` ("the gate must keep judging by diff hash, never by commit id"; the hand-over is committed in the change). A commit that holds only the tracked hand-over folder (or sync files) is outside the diff hash; without this, a separate hand-over commit without a `Refs:` trailer would fail B5 in CI although it is not part of the change's content. Index deviation 5.

**Files:**
- Modify: `src/pr/lint.ts` (`ruleB5`, one import)
- Test: `scripts/pr-lint-test.ts`

**Depends on:** nothing. **Parallel:** lane `pure` (b2). Task B1 edits `lint.ts` after this one (it waits for marker A4).

- [ ] **Step 1: Write the failing test.** In `scripts/pr-lint-test.ts`, after the block that starts with the comment `// B5: the fix line of links 6.1 makes it pass; the locked key set to false skips it` (after its closing `}`), insert (add `mkdirSync` to the `fs` import if missing):

```ts
// B5 (sub-project 6, decision 05566306): a commit of KG data paths only (a committed hand-over folder) is not judged
{
  const g = await makeGoodPacket();
  try {
    const ho = join(g.root, '.knowledge-graph', 'reports', 'pr', g.id);
    mkdirSync(ho, { recursive: true });
    writeFileSync(join(ho, 'EVIDENCE.md'), 'hand-over copy\n');
    commitAll(g.root, 'hand-over without a trailer');
    let r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => /^info: B5 commit [0-9a-f]+ changes only KG data paths; not judged$/.test(l)), 'B5: a KG-data-only commit without a trailer is an info line', r.lines.join('; ') + ' / ' + r.info.join('; '));
    writeFileSync(join(g.root, 'lib', 'extra.dart'), 'void extra() {}\n');
    writeFileSync(join(ho, 'EVIDENCE.md'), 'hand-over copy 2\n');
    commitAll(g.root, 'code and hand-over, no trailer'); await reprove(g);
    r = await lint(g);
    assert(r.violations.filter(v => v.rule === 'B5').length === 1, 'B5: a commit that also changes code is still judged', r.lines.join('; '));
  } finally { g.cleanup(); }
}
```

  (`commitAll` runs `git add -A`: the first commit also takes the fixture's untracked `state/` and `sync/` files, all KG data paths, which is the case under test.)

- [ ] **Step 2: Run it; expected FAIL** — `npx tsx scripts/pr-lint-test.ts`: the first new assertion fails (B5 violation for the hand-over commit).

- [ ] **Step 3: Implement.** `src/pr/lint.ts`: the first import becomes `import { diffHash, git, shortHash, KG_DATA_EXCLUDES, type DiffHash } from './diff-hash.js';`. In `ruleB5`'s doc comment replace `Both modes.` by `Both modes. A commit that changes only KG data paths (a committed hand-over, decision 05566306) is an info line.`, and replace the loop

```ts
  for (const rec of r.stdout.split('\x1e')) {
    const [sha, refs = ''] = rec.trim().split('\x1f');
    if (!sha) continue;
    if (!refs.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).some(w => w === ref || w.startsWith(`${ref}/`))) ctx.v.push({ rule: 'B5', file: `commit ${sha}`, reason: `no Refs: trailer names ${ref}`, fix });
  }
```

  by

```ts
  for (const rec of r.stdout.split('\x1e')) {
    const [sha, refs = ''] = rec.trim().split('\x1f');
    if (!sha) continue;
    if (refs.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).some(w => w === ref || w.startsWith(`${ref}/`))) continue;
    // outside the diff hash: the tracked hand-over folder, sync files (decision 05566306)
    const own = git(o.project.projectDir, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', sha, '--', '.', ...KG_DATA_EXCLUDES]);
    if (own.status === 0 && own.stdout.trim() === '') { ctx.info.push(`info: B5 commit ${sha} changes only KG data paths; not judged`); continue; }
    ctx.v.push({ rule: 'B5', file: `commit ${sha}`, reason: `no Refs: trailer names ${ref}`, fix });
  }
```

- [ ] **Step 4: Run it; expected PASS** — `npx tsx scripts/pr-lint-test.ts` ends `0 failed` (every older B5 case still gives exactly B5); `npx tsx scripts/step-links-test.ts` ends `0 failed`; tsc clean.

- [ ] **Step 5:** `touch /tmp/kg-sub6/A4.done`

**Done when:** the lint test is green with the new block, and the older B5 cases are unchanged.
