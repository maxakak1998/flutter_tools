# PR flow sub-project 3, part c: hand-over, setup, prime block, architecture docs, docs, final run

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, lanes, file owners, rule index and assumptions: `docs/superpowers/plans/2026-12-09-pr-flow-sub3.md`. Spec: `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` (cited "spec N.N").

**The "Rules for every task" section of part a (`2026-12-09-pr-flow-sub3-a.md`) applies to every task below**: the karpathy-guidelines skill, the consult gate (`kg query` unpiped before each edit cycle), tests first, `npx tsc --noEmit -p .`, the build lock, the CLI locks (`/tmp/kg-prcli.lock` for `src/pr/cli.ts`, `/tmp/kg-maincli.lock` for `src/cli.ts`), marker files `/tmp/kg-sub3/<TASK>.done`, no `console.log` in `src/pr/`, PR5 (no template text in `src/pr` literals), no commit / install / live KG, every new `src/pr/*.ts` in M10's `owns`, line numbers as of 1ecf6a2.

Tasks: C1 `kg pr export`, C2 `kg pr setup` skill copy / `--check` / `kg pr remove`, C3 prime block + approve line + P4 drift, C4 architecture docs, C5 docs sync, C6 final run.

---

### Task C1: `kg pr export [--url URL] [--out DIR] [--draft]` (the hand-over folder)

Spec 7.8 (steps 1-4 and 6; step 5, the `ci/` part, is sub-project 6 by 16.2), 8.6 (the Epic file and its footer), 7.6 / 7.7 (which verdict is exported), 14.5 row a (every point except "`ci/` holds `packet.json` and one record per ledger entry", which is sub-project 6).

Decided here (index, "Assumptions" 1-3):
- The folder is `<packet>/handover/` unless `--out`. It is emptied first, but only when it is empty or holds the mark file `.kg-pr-handover` that every export writes; any other non-empty folder is refused with exit 2 and nothing is deleted (`--out ~/Documents` must never wipe a folder).
- `--url` is recorded before the gate runs (7.8 step 1), so a failing ready export still keeps the address.
- `kg pr export` takes the packet of the current branch (spec 4.1 gives it no `--packet`).
- No line `Related beads:` in the Epic footer: it needs links between beads (links L2, `bead_links`), index "where the spec cannot be built" 4.
- The W4 hand-over row in session state (workflow-tools design 7) is not here: it lands with the W4 plan.

**Files:**
- Create: `src/pr/export.ts`
- Modify: `src/pr/cli.ts` (import; handler `export` inside `// <pr-commands>`; CLI lock)
- Modify: `scripts/pr-cli-test.ts` (one assertion name: `kg pr export` is built now)
- Create: `scripts/pr-export-test.ts`

**Depends on:** B5 (`gate.ts` with `runGate`, `packetHash`; B5 implies B4, A6, A7). **Parallel:** lane `handover`, builder b2, after C3. Wait first: `until [ -f /tmp/kg-sub3/B5.done ] && [ -f /tmp/kg-sub3/C3.done ]; do sleep 30; done` (C3 only for lane order: both edit `src/pr/cli.ts`).

- [ ] **Step 1: Write the failing test** `scripts/pr-export-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * `kg pr export` (spec 7.8, 8.6; tests 14.5 row a). The `ci/` point of row a is sub-project 6
 * (spec 16.2). Scratch repos from the fixture; no daemon, no network.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, TSX, CLI, FIX_TITLE, type GoodPacket } from './fixtures/pr-fixture.js';
import { readPacket, writePacket, openPacket } from '../src/pr/packet-store.js';
import { packetHash } from '../src/pr/gate.js';
import { diffHash } from '../src/pr/diff-hash.js';
import { readBead } from '../src/pr/bead.js';
import { runLint } from '../src/pr/lint.js';
import { runExport, HANDOVER_DIR, HANDOVER_MARK } from '../src/pr/export.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const exportCli = (g: GoodPacket, args: string[] = []) => {
  const r = spawnSync(TSX, [CLI, 'pr', 'export', ...args], { cwd: g.root, env: g.env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const hoDir = (g: GoodPacket) => join(g.dir, HANDOVER_DIR);
const mdIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md')).sort() : []);
const beadFile = (g: GoodPacket) => join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
const prefixOf = (g: GoodPacket, role: string): string => {
  for (const r of Object.values(g.set().roles)) for (const s of r.sections ?? []) for (const p of s.parts ?? []) if (p.role === role && p.line_prefix) return p.line_prefix;
  return '';
};
const URL = 'https://gitlab.example/g/p/-/merge_requests/7';

console.error('\n📋 incomplete, then --draft (task C1)');
{
  const g = await makeGoodPacket();
  try {
    unlinkSync(join(g.dir, 'TODO.md'));
    let r = exportCli(g);
    assert(r.status === 1 && /^P1 slot 3 TODO\.md: missing/m.test(r.out), 'incomplete: exit 1 with the gate lines', r.out + r.err);
    assert(existsSync(hoDir(g)) && readdirSync(hoDir(g)).length === 0, 'incomplete: the folder is empty');
    assert(readPacket(g.dir).handed_over.at === '', 'incomplete: nothing recorded in handed_over');
    r = exportCli(g, ['--draft']);
    assert(r.status === 0 && r.out.includes('draft'), '--draft: exit 0 and the output says it is a draft', r.out + r.err);
    assert(JSON.stringify(mdIn(hoDir(g))) === JSON.stringify(['EPIC.md', 'EVIDENCE.md', 'OUTPUT.md']), '--draft writes what exists', mdIn(hoDir(g)).join(','));
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === true && h.at !== '' && h.ready.at === '', 'a draft export alone records draft and leaves handed_over.ready empty', JSON.stringify(h));
  } finally { g.cleanup(); }
}

console.error('\n📋 complete, the Epic file, --url, draft after ready (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const changePrefix = prefixOf(g, 'change_ref');
    let r = exportCli(g);
    assert(r.status === 0, 'complete: exit 0', r.out + r.err);
    assert(JSON.stringify(mdIn(hoDir(g))) === JSON.stringify(['EPIC.md', 'EVIDENCE.md', 'OUTPUT.md', 'TODO.md']), 'one file per slot', mdIn(hoDir(g)).join(','));
    assert(r.out.includes(hoDir(g)) && r.out.includes('  TODO.md'), 'prints the folder and the file names', r.out);
    let ev = readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${g.branch}`), 'without --url the change line holds the branch name', ev);
    assert(readFileSync(join(hoDir(g), 'OUTPUT.md'), 'utf-8') === readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8'), 'the other files are copies');
    const bead = (await readBead(g.project(), g.beadRef, '')).bead!;
    const set = g.set();
    const head = set.roles[set.set.bead].title!.line.replace('{name}', FIX_TITLE);
    const epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(epic.startsWith(`${head}\n\n${bead.description}\n\n---\n`), 'Epic file: title line, blank, the description as stored, blank, ---', epic.slice(0, 200));
    assert(epic.endsWith(`---\nBead: ${g.beadRef}\nSource: prompt\nApproved: Kiet on 2026-12-09T03:10:00Z (content ${bead.contentSha256})\nVersion: 1\n`), 'Epic footer: bead, source, approval with the content hash, version', epic.slice(-300));
    assert(existsSync(join(hoDir(g), HANDOVER_MARK)), 'the folder carries the export mark');
    const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    const dh = diffHash(g.root, 'origin', 'main').hash;
    const h = readPacket(g.dir).handed_over;
    assert(h.draft === false && h.diff_hash === dh && h.ready.diff_hash === dh && h.ready.packet_hash === packetHash(o, bead.contentSha256) && h.ready.at !== '', 'a ready export records the hashes in handed_over and handed_over.ready', JSON.stringify(h));

    r = exportCli(g, ['--url', URL]);
    assert(r.status === 0, '--url: exit 0', r.out + r.err);
    const p = readPacket(g.dir);
    assert(p.change.url === URL && p.change.opened_at !== '', '--url records the address in packet.json');
    ev = readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8');
    assert(ev.split('\n').includes(`${changePrefix} ${URL}`), 'with --url the change line holds the address', ev);
    const ready = JSON.stringify(p.handed_over.ready);
    r = exportCli(g, ['--draft']);
    const q = readPacket(g.dir);
    assert(r.status === 0 && q.handed_over.draft === true && JSON.stringify(q.handed_over.ready) === ready, '--draft after a ready export leaves handed_over.ready unchanged', JSON.stringify(q.handed_over));
    const evPath = join(g.dir, 'EVIDENCE.md');
    writeFileSync(evPath, readFileSync(evPath, 'utf-8').replace(`${changePrefix} ${URL}`, `${changePrefix} ${g.branch}`));
    const lint = await runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
    assert(lint.violations.some(v => v.rule === 'E6'), 'once an address is recorded, E6 rejects the branch name in the change line', lint.lines.join('; '));
  } finally { g.cleanup(); }
}

console.error('\n📋 the local verdict (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const vName = `${g.set().set.validation_file}.md`;
    const o = await openPacket({ root: g.root, sessionId: '', userFile: userFileOf(g), env: {} });
    const bead = (await readBead(o.project, g.beadRef, '')).bead!;
    const now = { diff_hash: diffHash(g.root, 'origin', 'main').hash, packet_hash: packetHash(o, bead.contentSha256) };
    const verdict = (v: Record<string, unknown>) => {
      writeFileSync(join(g.dir, vName), '# Validation\nanswer\n');
      writeFileSync(join(g.dir, 'verdict.json'), JSON.stringify({ schema: 'kg-pr-verdict/1', mode: 'full', status: 'pass', model_status: 'pass', ...now, ...v }, null, 2));
    };
    verdict({});
    let r = exportCli(g);
    assert(r.status === 0 && mdIn(hoDir(g)).includes(vName), 'a current verdict: its Validation file is exported', r.out + r.err);
    verdict({ diff_hash: `sha256:${'0'.repeat(64)}` });
    r = exportCli(g);
    assert(r.status === 0 && !mdIn(hoDir(g)).includes(vName) && r.err.includes(`${vName} not exported`), 'a stale verdict is not exported (one info line)', r.err);
    verdict({ model_status: 'needs_review' });
    r = exportCli(g);
    assert(r.status === 0 && !mdIn(hoDir(g)).includes(vName), 'a verdict whose status differs from its model status is not exported', r.err);
  } finally { g.cleanup(); }
}

console.error('\n📋 bypass, scope, hotfix, approval footers, --out (task C1)');
{
  const g = await makeGoodPacket();
  try {
    const p = readPacket(g.dir);
    p.gate_bypass.push({ at: '2026-12-09T05:00:00Z', kind: 'hook', reason: 'host down', command: 'gh pr create', diff_hash: '' });
    writePacket(g.dir, p);
    const r = exportCli(g);
    const ev = existsSync(join(hoDir(g), 'EVIDENCE.md')) ? readFileSync(join(hoDir(g), 'EVIDENCE.md'), 'utf-8') : '';
    assert(r.status === 0 && ev.includes('- Gate bypassed 2026-12-09T05:00:00Z: host down (gh pr create)'), 'a recorded bypass appears in the notes of the exported evidence file', r.out + r.err);
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
  try {
    const r = await runExport({ root: g.root, draft: false, sessionId: '', userFile: userFileOf(g), env: {} });
    const epic = existsSync(join(hoDir(g), 'EPIC.md')) ? readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8') : '';
    assert(r.exitCode === 0 && epic.includes('\nThis change delivers: AC-1, BR-1, BR-2, BR-3\nAC-2: feat/bulk-later (follows)\n'), "a scoped packet's Epic file names the scope and what each related change carries", `${r.lines.join('; ')}\n${epic.slice(-300)}`);
  } finally { g.cleanup(); }
}
{
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    const r = exportCli(h);
    const ev = existsSync(join(hoDir(h), 'EVIDENCE.md')) ? readFileSync(join(hoDir(h), 'EVIDENCE.md'), 'utf-8') : '';
    assert(r.status === 0 && JSON.stringify(mdIn(hoDir(h))) === JSON.stringify(['EVIDENCE.md']) && ev.includes(`Bead: ${h.beadRef}`), 'hotfix: no Epic slot; the bead ref is in the test result section', r.out + r.err);
  } finally { h.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const f = beadFile(g);
    const b = JSON.parse(readFileSync(f, 'utf-8'));
    b.content += '\nOne more line.';
    writeFileSync(f, JSON.stringify(b));
    let r = exportCli(g, ['--draft']);
    let epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(r.status === 0 && epic.includes('\nApproved: no (void: edited after Kiet approved it)\n'), 'an approval of older content: void in the footer', epic.slice(-300));
    b.issue_approval = '';
    writeFileSync(f, JSON.stringify(b));
    r = exportCli(g, ['--draft']);
    epic = readFileSync(join(hoDir(g), 'EPIC.md'), 'utf-8');
    assert(epic.includes('\nApproved: no\n'), 'no approval: Approved: no', epic.slice(-300));
    assert(exportCli(g).status === 1, 'an unapproved bead stops a ready export (B2)');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    const mine = join(g.repo.tmp, 'mine');
    mkdirSync(mine);
    writeFileSync(join(mine, 'keep.txt'), 'mine\n');
    let r = exportCli(g, ['--out', mine]);
    assert(r.status === 2 && existsSync(join(mine, 'keep.txt')), '--out on a folder no export wrote: refused, nothing deleted', r.out + r.err);
    const fresh = join(g.repo.tmp, 'ho');
    r = exportCli(g, ['--out', fresh]);
    assert(r.status === 0 && mdIn(fresh).length === 4, '--out to a new folder writes there', r.out + r.err);
    r = exportCli(g, ['--out', fresh]);
    assert(r.status === 0 && mdIn(fresh).length === 4, 'an export may empty a folder an export wrote', r.out + r.err);
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-export-test.ts`
Expected: `Cannot find module '../src/pr/export.js'`.

- [ ] **Step 3: Implement** `src/pr/export.ts`

```ts
/**
 * `kg pr export` (spec 7.8, 8.6): the hand-over folder. Records the change's address, syncs the
 * evidence file, runs the gate, writes one Markdown file per slot and records the hashes in
 * `handed_over`. The `ci/` part is sub-project 6 (spec 16.2). Calls no host: the agent attaches the
 * files itself (D12, D14). Prints nothing.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { approvalValid, type BeadRead } from './bead.js';
import { syncEvidence } from './evidence.js';
import { fullTemplateCheck } from './lint.js';
import { openPacket, OpenError, writePacket, type Opened, type PacketJson } from './packet-store.js';
import { packetHash, runGate } from './gate.js';
import type { RolesFile } from './templates.js';

export const HANDOVER_DIR = 'handover';
/** Written into every folder an export fills, so a later export may empty it, and no other folder. */
export const HANDOVER_MARK = '.kg-pr-handover';

export interface ExportOptions {
  root: string; url?: string; out?: string; draft: boolean;
  sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv; now?: Date;
}
export interface ExportRun { exitCode: number; dir: string; files: string[]; lines: string[]; info: string[] }

/** Spec 8.6: title line, blank, the description as stored, blank, `---`, the footer (this tool's fixed keys). */
export function renderEpicFile(roles: RolesFile, bead: BeadRead, packet: Pick<PacketJson, 'scope' | 'related'>): string {
  const head = roles.title ? roles.title.line.replace('{name}', bead.title) : bead.title;
  const a = bead.approval;
  const approved = !a ? 'no' : approvalValid(bead) ? `${a.by} on ${a.at} (content ${a.content_sha256})` : `no (void: edited after ${a.by} approved it)`;
  const lines = [head, ''];
  if (bead.description) lines.push(bead.description, '');
  lines.push('---', `Bead: ${bead.ref}`, `Source: ${bead.source || 'none'}`, `Approved: ${approved}`, `Version: ${bead.version}`);
  if (packet.scope.length) {
    lines.push(`This change delivers: ${packet.scope.join(', ')}`);
    for (const r of packet.related) if (r.carries.length) lines.push(`${r.carries.join(', ')}: ${r.ref} (${r.relation})`);
  }
  return `${lines.join('\n')}\n`;
}

export async function runExport(eo: ExportOptions): Promise<ExportRun> {
  let o: Opened;
  try { o = await openPacket({ root: eo.root, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env, parse: true, check: fullTemplateCheck }); }
  catch (e) { if (e instanceof OpenError) return { exitCode: e.exitCode, dir: '', files: [], lines: e.lines, info: [] }; throw e; }
  const info: string[] = [...o.notes];
  const dir = eo.out ?? join(o.dir, HANDOVER_DIR);
  if (existsSync(dir) && readdirSync(dir).length > 0 && !existsSync(join(dir, HANDOVER_MARK))) {
    return { exitCode: 2, dir, files: [], lines: [`export: ${dir} is not empty and no export wrote it | fix: pass a new or empty folder to --out`], info };
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const at = (eo.now ?? new Date()).toISOString();
  // 7.8 step 1: record the address first (E6 then accepts only it)
  if (eo.url && eo.url !== o.packet.change.url) { o.packet.change = { url: eo.url, opened_at: at }; writePacket(o.dir, o.packet); }
  // step 2: the computed parts of the evidence file
  try { await syncEvidence(o, eo.sessionId); }
  catch (e) { info.push(`info: evidence sync failed: ${(e as Error).message.split('\n')[0]}`); }
  // step 3: the gate; a violation stops a ready export
  const gate = await runGate({ root: o.project.projectDir, packetId: o.packet.id, sessionId: eo.sessionId, userFile: eo.userFile, env: eo.env });
  info.push(...gate.info);
  if (gate.exitCode === 2 || gate.exitCode === 4 || (gate.exitCode !== 0 && !eo.draft)) return { exitCode: gate.exitCode, dir, files: [], lines: gate.lines, info };
  // step 4: one file per slot
  const files: string[] = [];
  const bead = o.model?.bead ?? null;
  for (const name of o.modeFiles) {
    const file = `${name}.md`;
    if (name === o.set.set.bead) {
      if (o.packet.mode !== 'full') continue;
      if (!bead) { info.push(`info: ${file} not written: bead ${o.packet.bead.ref} not found`); continue; }
      writeFileSync(join(dir, file), renderEpicFile(o.set.roles[name], bead, o.packet));
      files.push(file);
      continue;
    }
    if (!existsSync(join(o.dir, file))) { info.push(`info: ${file} not written: it does not exist`); continue; }
    copyFileSync(join(o.dir, file), join(dir, file));
    files.push(file);
  }
  const ph = packetHash(o, o.packet.mode === 'full' ? bead?.contentSha256 ?? null : null);
  const dh = gate.diff?.hash ?? '';
  // the Validation file only when its verdict is current and status equals model_status (7.7)
  const vFile = `${o.set.set.validation_file}.md`;
  const verdictPath = join(o.dir, 'verdict.json');
  if (existsSync(join(o.dir, vFile)) && existsSync(verdictPath)) {
    let v: { diff_hash?: string; packet_hash?: string; mode?: string; status?: string; model_status?: string } = {};
    try { v = JSON.parse(readFileSync(verdictPath, 'utf-8')); } catch { /* unreadable: treated as stale below */ }
    if (v.diff_hash !== dh || v.packet_hash !== ph || v.mode !== o.packet.mode) info.push(`info: ${vFile} not exported: its verdict is stale (kg pr validate)`);
    else if (v.status !== v.model_status) info.push(`info: ${vFile} not exported: status ${v.status} differs from the model's ${v.model_status}`);
    else { copyFileSync(join(o.dir, vFile), join(dir, vFile)); files.push(vFile); }
  }
  // step 6: record the hashes; a draft never touches handed_over.ready (S3 compares against it)
  const ready = eo.draft ? o.packet.handed_over.ready : { at, diff_hash: dh, packet_hash: ph };
  o.packet.handed_over = { at, diff_hash: dh, packet_hash: ph, draft: eo.draft, ready };
  writePacket(o.dir, o.packet);
  writeFileSync(join(dir, HANDOVER_MARK), `${JSON.stringify({ packet: o.packet.id, at, draft: eo.draft })}\n`);
  const lines = [`${eo.draft ? 'draft hand-over' : 'hand-over'} written to ${dir}`, ...files.map(f => `  ${f}`)];
  if (gate.exitCode !== 0) lines.push(`draft: the gate is not passed (${gate.lines.length} problems); the files hold what exists`, ...gate.lines);
  return { exitCode: 0, dir, files, lines, info };
}
```

`src/pr/cli.ts` (CLI lock): add `import { runExport } from './export.js';` and inside `// <pr-commands>`:

```ts
  export: async (args) => {
    const { flags } = parseFlags(args, { url: 'string', out: 'string', draft: 'bool' });
    const r = await runExport({
      root: startDir(), draft: !!flags.draft,
      url: typeof flags.url === 'string' ? flags.url : undefined,
      out: typeof flags.out === 'string' ? resolve(process.cwd(), flags.out) : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
```

`scripts/pr-cli-test.ts`: the assertion `assert(exp.status === 2, 'a kg pr subcommand that is not built exits 2', ...)` keeps its condition (the test project has no `pr` section, so `export` exits 2 "not adopted"); change only its name to `'kg pr export in a project that has not adopted the flow exits 2'`.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-export-test.ts` — expected: every case ✅, `0 failed`, exit 0.
Run: `npx tsx scripts/pr-cli-test.ts && npx tsx scripts/pr-gate-test.ts` — expected: exit 0.
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C1.done`

**Done when:** `pr-export-test.ts`, `pr-cli-test.ts`, `pr-gate-test.ts`, `pr-no-literal-test.ts` exit 0; `tsc` clean.

---

### Task C2: `kg pr setup` (skill copy, next step), `kg pr setup --check`, `kg pr remove [--purge]`

Spec 4.2 steps 2-3, `--check`, `remove`; 14.5 row "setup" ("writes config and skill, and the ignore line once (a second run changes nothing); `--check` passes, and fails after the skill is edited or when the template folder is untracked; `remove` deletes the skill folder and keeps the settings").

Decided here (index, "where the spec cannot be built" 2 and 10): the skill `kg-pr-flow` ships with sub-project 5, so setup copies `~/.knowledge-graph/skills/kg-pr-flow/SKILL.md` when it exists and otherwise prints one `info:` line (no failure). `--check` reports the runner / launcher item as `info:` until sub-project 4 builds runners, and F4 does not exist yet. `--check` prints one line per item, `ok: ...`, `FAIL: ...` or `info: ...`, and exits 1 when any line is `FAIL`.

**Files:**
- Modify: `src/pr/setup.ts` (new `skillSource`, `skillTarget`, `setupSkill`, `setupCheck`, `removePr`)
- Modify: `src/pr/cli.ts` (handler `setup` gains `--check` and the skill step; new handler `remove`; CLI lock)
- Create: `scripts/pr-setup-test.ts`

**Depends on:** B2 (the test installs the gate hook with `scripts/setup-hooks.sh`). **Parallel:** lane `handover`, builder b1, after A4. Wait first: `until [ -f /tmp/kg-sub3/B2.done ] && [ -f /tmp/kg-sub3/A4.done ]; do sleep 30; done`.

- [ ] **Step 1: Write the failing test** `scripts/pr-setup-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * `kg pr setup` (skill copy, --check) and `kg pr remove [--purge]` (spec 4.2, tests 14.5 "setup").
 * A scratch repo; HOME is a temp folder holding a fake kg-pr-flow skill; setup-hooks.sh needs jq.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, commitAll, gitc, GIT_ENV } from './fixtures/pr-git.js';
import { TSX, CLI } from './fixtures/pr-fixture.js';

const ROOT = new URL('..', import.meta.url).pathname;
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const repo = makeRepo('kg-pr-setup-');
const root = repo.root;
const kgDir = join(root, '.knowledge-graph');
mkdirSync(kgDir, { recursive: true });
writeFileSync(join(kgDir, 'config.json'), JSON.stringify({ project_id: 'setup-test', project_name: 'setup-test' }));
commitAll(root, 'kg init');
const home = join(repo.tmp, 'home');
const skillSrc = join(home, '.knowledge-graph', 'skills', 'kg-pr-flow', 'SKILL.md');
mkdirSync(join(home, '.knowledge-graph', 'skills', 'kg-pr-flow'), { recursive: true });
writeFileSync(skillSrc, '---\nname: kg-pr-flow\ndescription: test copy\n---\nWrite the packet.\n');
const env = { ...process.env, ...GIT_ENV, HOME: home, KG_SETTINGS: '', CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: '' };
const kg = (args: string[]) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: root, env, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
};
const skillDst = join(root, '.claude', 'skills', 'kg-pr-flow', 'SKILL.md');
const read = (p: string) => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
const watched = [join(kgDir, 'settings.json'), join(root, '.gitignore'), skillDst];
const check = () => { const r = kg(['pr', 'setup', '--check']); return { ...r, fails: r.out.split('\n').filter(l => l.startsWith('FAIL: ')) }; };

try {
  console.error('\n📋 setup writes config and skill (task C2)');
  let r = kg(['pr', 'setup']);
  assert(r.status === 0, 'setup: exit 0', r.err);
  assert(JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr?.version === 1, 'setup writes the pr section');
  assert(read(skillDst) === read(skillSrc), 'setup copies the kg-pr-flow skill to .claude/skills/kg-pr-flow/SKILL.md');
  assert(r.out.includes('next: run kg setup-hooks'), 'setup tells the author to run kg setup-hooks', r.out);
  const snap = JSON.stringify(watched.map(read));
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && JSON.stringify(watched.map(read)) === snap, 'a second run changes nothing');
  assert((read(join(root, '.gitignore')) ?? '').split('.knowledge-graph/settings.local.json').length === 2, 'the ignore line is written once');
  assert(!existsSync(join(kgDir, 'settings.local.json')), 'no local settings file is created');

  console.error('\n📋 --check (task C2)');
  let c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('kg-pr-gate.sh')), '--check before kg setup-hooks: FAIL on the hook', c.out);
  if (spawnSync('jq', ['--version']).status !== 0) assert(false, 'jq is installed (setup-hooks.sh needs it)');
  const sh = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: root, env, encoding: 'utf-8' });
  assert(sh.status === 0, 'setup-hooks.sh installs the hooks', sh.stderr);
  c = check();
  assert(c.status === 0 && c.fails.length === 0, '--check passes after setup and setup-hooks', c.out);
  assert(/^ok: .*settings/m.test(c.out) && /^ok: .*kg-pr-gate\.sh/m.test(c.out) && /^ok: .*settings\.local\.json/m.test(c.out)
    && /^ok: template set /m.test(c.out) && /^ok: .*SKILL\.md is current/m.test(c.out) && /^info: runners/m.test(c.out), '--check prints one line per item', c.out);
  writeFileSync(skillDst, `${read(skillDst)}edited\n`);
  c = check();
  assert(c.status === 1 && c.fails.some(l => l.includes('SKILL.md differs')), '--check fails after the skill is edited', c.out);
  kg(['pr', 'setup']);
  assert(check().status === 0, 'setup brings the edited skill back to its source');
  r = kg(['pr', 'templates', 'init']);
  c = check();
  assert(r.status === 0 && c.status === 1 && c.fails.some(l => l.includes('K1 template')), '--check fails when the template folder is untracked', c.out);
  gitc(root, 'add', '.knowledge-graph/pr-templates');
  gitc(root, 'commit', '-q', '-m', 'templates');
  c = check();
  assert(c.status === 0, '--check passes once the template folder is committed', c.out);

  console.error('\n📋 remove (task C2)');
  mkdirSync(join(kgDir, 'state', 'pr', 'x'), { recursive: true });
  writeFileSync(join(kgDir, 'state', 'pr', 'x', 'packet.json'), '{}');
  r = kg(['pr', 'remove']);
  assert(r.status === 0 && !existsSync(join(root, '.claude', 'skills', 'kg-pr-flow')), 'remove deletes the skill folder', r.err);
  assert(JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr !== undefined && existsSync(join(kgDir, 'pr-templates')) && existsSync(join(kgDir, 'state', 'pr', 'x')), 'remove keeps the settings, the templates and the packets');
  writeFileSync(join(kgDir, 'settings.local.json'), JSON.stringify({ pr: { evidence: { tail_lines: 5 } }, other: 1 }));
  r = kg(['pr', 'remove', '--purge']);
  const local = JSON.parse(readFileSync(join(kgDir, 'settings.local.json'), 'utf-8'));
  assert(r.status === 0 && JSON.parse(readFileSync(join(kgDir, 'settings.json'), 'utf-8')).pr === undefined && local.pr === undefined && local.other === 1, '--purge drops the pr sections and keeps other keys', r.err);
  assert(!existsSync(join(kgDir, 'pr-templates')) && !existsSync(join(kgDir, 'state', 'pr')), '--purge removes the templates and the packets');

  console.error('\n📋 no skill on this machine yet (task C2)');
  rmSync(skillSrc);
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not installed on this machine') && !existsSync(skillDst), 'no skill source: setup says so and copies nothing', r.out);
  c = check();
  assert(/^info: skill kg-pr-flow is not installed/m.test(c.out), '--check: an info line, not a FAIL, while the skill does not exist', c.out);
} finally { repo.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-setup-test.ts`
Expected: `❌ setup copies the kg-pr-flow skill ...`, `❌ setup tells the author to run kg setup-hooks`, and the `--check` cases fail (`unknown flag --check`, exit 2).

- [ ] **Step 3: Implement**

`src/pr/setup.ts`: replace the header comment's last sentence ("Sub-project 3 adds ...") with `Sub-project 3: the skill copy (step 2), --check and kg pr remove.`, extend the imports and append:

```ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { homedir } from 'os';
import { ensureGitignoreEntries } from '../project.js';
import { PR_DEFAULTS } from './config.js';
import { git } from './diff-hash.js';
import { loadSettings, getSetting, type LoadedSettings } from './settings.js';
import { activeTemplateSet, PROJECT_TEMPLATES_REL } from './templates.js';
import { fullTemplateCheck } from './lint.js';
```

(the first two lines replace today's `fs` and `path` imports; `setupSettings` stays as it is)

```ts
export const SKILL_NAME = 'kg-pr-flow';
export const GATE_HOOK_REL = '.claude/hooks/kg-pr-gate.sh';
const LOCAL_SETTINGS_REL = '.knowledge-graph/settings.local.json';

/** Where the installer puts the skill (team-readiness 7.1). */
export function skillSource(home = homedir()): string { return join(home, '.knowledge-graph', 'skills', SKILL_NAME, 'SKILL.md'); }
/** Flat: the only layout Claude Code discovers (spec 4.2 step 2). */
export function skillTarget(projectRoot: string): string { return join(projectRoot, '.claude', 'skills', SKILL_NAME, 'SKILL.md'); }

/** Step 2: copy the skill when this machine has it (it ships with sub-project 5). */
export function setupSkill(projectRoot: string, home = homedir()): 'copied' | 'current' | 'no-source' {
  const src = skillSource(home);
  if (!existsSync(src)) return 'no-source';
  const dst = skillTarget(projectRoot);
  const text = readFileSync(src, 'utf-8');
  if (existsSync(dst) && readFileSync(dst, 'utf-8') === text) return 'current';
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, text);
  return 'copied';
}

export interface CheckLine { status: 'ok' | 'FAIL' | 'info'; text: string }

function skillCheck(projectRoot: string, home: string): CheckLine {
  const src = skillSource(home);
  const dst = skillTarget(projectRoot);
  const rel = relative(projectRoot, dst);
  if (!existsSync(src)) {
    return existsSync(dst)
      ? { status: 'info', text: `${rel} is present; its source ${src} is not installed, so currency is not checked` }
      : { status: 'info', text: `skill ${SKILL_NAME} is not installed on this machine yet (it ships with sub-project 5)` };
  }
  if (!existsSync(dst)) return { status: 'FAIL', text: `${rel} is missing | fix: kg pr setup` };
  return readFileSync(src, 'utf-8') === readFileSync(dst, 'utf-8')
    ? { status: 'ok', text: `${rel} is current` }
    : { status: 'FAIL', text: `${rel} differs from ${src} | fix: kg pr setup` };
}

function hookCheck(projectRoot: string): CheckLine {
  if (!existsSync(join(projectRoot, GATE_HOOK_REL))) return { status: 'FAIL', text: `${GATE_HOOK_REL} is missing | fix: kg setup-hooks` };
  const registered = ['settings.local.json', 'settings.json'].some(f => {
    try {
      const s = JSON.parse(readFileSync(join(projectRoot, '.claude', f), 'utf-8')) as { hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] } };
      return (s.hooks?.PreToolUse ?? []).some(e => e.matcher === 'Bash' && (e.hooks ?? []).some(h => String(h.command ?? '').includes(GATE_HOOK_REL)));
    } catch { return false; }
  });
  return registered
    ? { status: 'ok', text: `${GATE_HOOK_REL} is installed and registered` }
    : { status: 'FAIL', text: `${GATE_HOOK_REL} is not registered for Bash in .claude/settings.local.json | fix: kg setup-hooks` };
}

/** `kg pr setup --check` (spec 4.2): verify without writing. */
export function setupCheck(projectRoot: string, o: { home?: string; userFile?: string; env?: NodeJS.ProcessEnv } = {}): CheckLine[] {
  const lines: CheckLine[] = [];
  let settings: LoadedSettings | null = null;
  try { settings = loadSettings({ projectRoot, userFile: o.userFile, env: o.env }); }
  catch (e) { lines.push({ status: 'FAIL', text: `settings: ${(e as Error).message}` }); }
  if (settings) {
    for (const f of settings.findings) lines.push({ status: f.fatal ? 'FAIL' : 'info', text: f.message });
    if (!settings.findings.some(f => f.fatal)) lines.push({ status: 'ok', text: 'settings parse; F1 and F3 pass' });
    lines.push(settings.adopted
      ? { status: 'ok', text: 'the pr section is in .knowledge-graph/settings.json' }
      : { status: 'FAIL', text: 'no pr section in .knowledge-graph/settings.json | fix: kg pr setup' });
  }
  lines.push({ status: 'info', text: 'runners and launchers: checked from sub-project 4 on' });
  lines.push(skillCheck(projectRoot, o.home ?? homedir()));
  lines.push(hookCheck(projectRoot));
  lines.push(git(projectRoot, ['check-ignore', '-q', LOCAL_SETTINGS_REL]).status === 0
    ? { status: 'ok', text: `${LOCAL_SETTINGS_REL} is ignored by git` }
    : { status: 'FAIL', text: `${LOCAL_SETTINGS_REL} is not ignored by git | fix: kg pr setup` });
  if (settings) {
    const a = activeTemplateSet(projectRoot, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    if (a.set) lines.push({ status: 'ok', text: `template set ${a.set.set.name} v${a.set.set.version} (${a.source}) is valid and tracked` });
    else for (const l of a.k1) lines.push({ status: 'FAIL', text: l });
  }
  return lines;
}

/** `kg pr remove [--purge]` (spec 4.2): the skill folder; with purge also the pr sections, templates and packets. */
export function removePr(projectRoot: string, purge: boolean): string[] {
  const done: string[] = [];
  const skillDir = dirname(skillTarget(projectRoot));
  if (existsSync(skillDir)) { rmSync(skillDir, { recursive: true, force: true }); done.push(`removed ${relative(projectRoot, skillDir)}/`); }
  if (!purge) {
    done.push('kept: the pr settings, .knowledge-graph/pr-templates/ and the packets (pass --purge to remove them)');
    return done;
  }
  for (const f of ['settings.json', 'settings.local.json']) {
    const p = join(projectRoot, '.knowledge-graph', f);
    if (!existsSync(p)) continue;
    const obj = JSON.parse(readFileSync(p, 'utf-8')) as Record<string, unknown>;
    if (!('pr' in obj)) continue;
    delete obj.pr;
    writeFileSync(p, `${JSON.stringify(obj, null, 2)}\n`);
    done.push(`removed the pr section of .knowledge-graph/${f}`);
  }
  for (const rel of [PROJECT_TEMPLATES_REL, '.knowledge-graph/state/pr']) {
    const p = join(projectRoot, rel);
    if (existsSync(p)) { rmSync(p, { recursive: true, force: true }); done.push(`removed ${rel}/`); }
  }
  done.push('the gate hook stays installed and is silent without a pr section (kg remove-hooks removes it)');
  return done;
}
```

`src/pr/cli.ts` (CLI lock): change the import to `import { setupSettings, setupSkill, setupCheck, removePr } from './setup.js';` and replace the `setup` handler with these two handlers:

```ts
  setup: async (args) => {
    const { flags } = parseFlags(args, { check: 'bool' });
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init first');
    if (flags.check) {
      const lines = setupCheck(project.projectDir);
      for (const l of lines) out(`${l.status}: ${l.text}`);
      return lines.some(l => l.status === 'FAIL') ? EXIT.NEGATIVE : EXIT.OK;
    }
    const r = setupSettings(project.projectDir);
    out(r.wroteSection ? `wrote the pr section of ${r.settingsPath}` : `${r.settingsPath} already has a pr section; left as it is`);
    out('ignored: .knowledge-graph/settings.local.json');
    const s = setupSkill(project.projectDir);
    out(s === 'copied' ? 'copied the kg-pr-flow skill to .claude/skills/kg-pr-flow/SKILL.md'
      : s === 'current' ? '.claude/skills/kg-pr-flow/SKILL.md is current'
      : 'info: the kg-pr-flow skill is not installed on this machine yet (it ships with sub-project 5); run kg pr setup again once it is');
    out('next: run kg setup-hooks (installs the gate hook; every teammate runs it on their own machine)');
    return EXIT.OK;
  },
  remove: async (args) => {
    const { flags } = parseFlags(args, { purge: 'bool' });
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level');
    for (const l of removePr(project.projectDir, !!flags.purge)) out(l);
    return EXIT.OK;
  },
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-setup-test.ts` — expected: every case ✅, exit 0.
Run: `npx tsx scripts/pr-settings-test.ts && npx tsx scripts/pr-templates-test.ts && npx tsx scripts/init-gitignore-test.ts` — expected: exit 0 (they run `kg pr setup` with a temp HOME: the new step prints the `info:` line and copies nothing).
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C2.done`

**Done when:** the four scripts above and the no-literal test exit 0; `tsc` clean.

---

### Task C3: The prime block, the approve line of `kg pr status`, and P4 "edited since stamped"

Spec 4.3 (a) (the block: built by `status.ts` without the daemon, only with a `pr` section, at most about ten lines after the short KG rules; slot names are the set's file names, never text in code; a branch without a packet gets the rule and `Branch <name> has no packet. Start with the kg-pr-flow skill.`; the default branch gets the rule line only), 4.1 (`kg pr status` prints `kg pr approve <ref> --session <id>` with the id of the project's most recent session from the session dictionary), 5.3 / 9.1 / 16.2 (P4 is `info:` only; "edited since stamped"), 14.5 row "prime block" ("with a `pr` section and a packet, `kg prime` output holds the rule and one line per slot with its state; without one it holds nothing of this; it is produced with no daemon running").

Decided here: the rule line is built from the active modes, `Rule: full: EPIC (an approved KG bead), OUTPUT, TODO, EVIDENCE; hotfix: a bead and EVIDENCE.` with the shipped set (spec 4.3's example wording names the slots in prose, which PR5 forbids in code). "The default branch" is `pr.target_branch`. The bead's slot line adds `approvalLabel` after its state. When no bead is anchored, prime's `Refs:` line (links L1) names the packet's bead.

**Files:**
- Modify: `src/pr/status.ts` (new `PRIME_HEADING`, `ruleLine`, `primeBlock`, `approveLine`)
- Modify: `src/pr/lint.ts` (`rulesK2P`: the drift lines of `stampDrift`; import)
- Modify: `src/pr/cli.ts` (`status` handler: the approve line; imports; CLI lock)
- Modify: `src/cli.ts` (`runPrime`: the block and the `Refs:` fallback; import; main-CLI lock)
- Create: `scripts/pr-prime-test.ts`

**Depends on:** A9 (lane `bead` owns `status.ts` and `lint.ts`; A6 changed `slotStates`), B3 (`stampDrift` in `src/pr/stamp.ts`). **Parallel:** lane `handover`, builder b2, right after A9. Wait first: `until [ -f /tmp/kg-sub3/A9.done ] && [ -f /tmp/kg-sub3/B3.done ]; do sleep 30; done`.

- [ ] **Step 1: Write the failing test** `scripts/pr-prime-test.ts`

```ts
#!/usr/bin/env npx tsx
/**
 * The prime block (spec 4.3a, 14.5 "prime block"), the approve line of kg pr status (spec 4.1),
 * P4 "edited since stamped" (spec 5.3, 9.1). Part A in-process; Part B `kg prime` and `kg pr status`
 * from source with no daemon; Part C the lint info line.
 */
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, TSX, CLI, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import { runLint } from '../src/pr/lint.js';
import { primeBlock, approveLine } from '../src/pr/status.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const HEADING = '## PR packet (needed before a ready MR/PR)';
const RULE = 'Rule: full: EPIC (an approved KG bead), OUTPUT, TODO, EVIDENCE; hotfix: a bead and EVIDENCE.';
const NEXT = 'Next: kg pr gate (lists each problem with its fix). Skill: kg-pr-flow.';
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
const block = (g: GoodPacket) => primeBlock(g.root, { userFile: userFileOf(g), env: {} });
const unapprove = (g: GoodPacket) => {
  const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
  const b = JSON.parse(readFileSync(f, 'utf-8')); b.issue_approval = ''; writeFileSync(f, JSON.stringify(b));
};
const dropPrSection = (g: GoodPacket) => {
  const p = join(g.kgDir, 'settings.json');
  const s = JSON.parse(readFileSync(p, 'utf-8')); delete s.pr; writeFileSync(p, JSON.stringify(s));
};
function prime(g: GoodPacket, sessions: string): string {
  const r = spawnSync(TSX, [CLI, 'prime'], { cwd: g.root, input: JSON.stringify({ session_id: 'P1', source: 'startup' }), encoding: 'utf-8', env: { ...g.env, KG_SESSIONS_DIR: sessions } });
  const json = (r.stdout ?? '').trim().split('\n').filter(l => l.startsWith('{')).pop() ?? '{}';
  return (JSON.parse(json).hookSpecificOutput?.additionalContext ?? '') as string;
}

console.error('\n📋 Part A: primeBlock (task C3)');
{
  const g = await makeGoodPacket();
  try {
    let b = await block(g);
    const all = () => b.lines.join('\n');
    assert(b.lines[0] === HEADING && b.lines[1] === RULE, 'the heading and the rule line built from the modes', all());
    assert(b.lines.includes(`Branch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}`), 'the branch, packet and bead line', all());
    assert(b.lines.some(l => /^ {2}1 EPIC +ok, approved by Kiet 2026-12-09$/.test(l)) && b.lines.some(l => /^ {2}2 OUTPUT +ok$/.test(l)) && b.lines.some(l => /^ {2}4 EVIDENCE +ok$/.test(l)), 'one line per slot with its state; the bead slot shows the approval', all());
    assert(b.lines[b.lines.length - 1] === NEXT && b.lines.length <= 10 && b.beadRef === g.beadRef, 'ends with the next step, at most ten lines, returns the bead ref', all());
    unapprove(g);
    b = await block(g);
    assert(b.lines.some(l => /^ {2}1 EPIC +1 problems, not approved$/.test(l)), 'an unapproved bead: its slot says so', all());
    unlinkSync(join(g.dir, 'TODO.md'));
    b = await block(g);
    assert(b.lines.some(l => /^ {2}3 TODO +missing$/.test(l)), 'a missing file: missing', all());
    gitc(g.root, 'checkout', '-q', '-b', 'feat/none');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE, 'Branch feat/none has no packet. Start with the kg-pr-flow skill.']) && b.beadRef === null, 'a branch without a packet', all());
    gitc(g.root, 'checkout', '-q', 'main');
    b = await block(g);
    assert(JSON.stringify(b.lines) === JSON.stringify([HEADING, RULE]), 'the default branch: the rule only', all());
    dropPrSection(g);
    b = await block(g);
    assert(b.lines.length === 0 && b.beadRef === null, 'no pr section: nothing', all());
  } finally { g.cleanup(); }
}

console.error('\n📋 Part B: kg prime and kg pr status (task C3)');
{
  const g = await makeGoodPacket();
  try {
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.includes(`${HEADING}\n${RULE}\nBranch ${g.branch} -> packet ${g.id}, bead ${g.beadRef}\n`), 'kg prime holds the rule and the packet line', ctx.slice(-900));
    assert(/^ {2}3 TODO +ok$/m.test(ctx) && ctx.includes(NEXT), 'kg prime holds one line per slot', ctx.slice(-900));
    assert(ctx.includes(`Commits on this branch end with: Refs: ${g.beadRef}`), "with no anchored bead the packet's bead gives the Refs line", ctx.slice(-400));
    assert(!existsSync(join(g.kgDir, 'daemon.port')), 'produced with no daemon running (none was started)');
    const s2 = join(g.repo.tmp, 'sessions2');
    mkdirSync(s2, { recursive: true });
    const rec = (id: string, dir: string, seen: string) => writeFileSync(join(s2, `${id}.json`), JSON.stringify({ id, project_dir: dir, last_seen: seen }));
    rec('S-old', g.root, '2026-12-08T00:00:00Z'); rec('S-new', g.root, '2026-12-09T00:00:00Z'); rec('S-other', '/elsewhere', '2026-12-10T00:00:00Z');
    const status = () => spawnSync(TSX, [CLI, 'pr', 'status'], { cwd: g.root, env: { ...g.env, KG_SESSIONS_DIR: s2 }, encoding: 'utf-8' }).stdout ?? '';
    assert(!status().includes('To approve'), 'an approved bead: no approve line');
    unapprove(g);
    const out = status();
    assert(out.includes(`To approve, at a terminal: kg pr approve ${g.beadRef} --session S-new`), 'kg pr status prints the approve line with the newest session of this project', out);
    assert(approveLine('upcozm-x', '/p', []) === 'To approve, at a terminal: kg pr approve upcozm-x --session <session id>', 'no session of this project: a placeholder');
  } finally { g.cleanup(); }
}
{
  const g = await makeGoodPacket();
  try {
    dropPrSection(g);
    const ctx = prime(g, join(g.repo.tmp, 'sessions'));
    assert(ctx.length > 0 && !ctx.includes(HEADING) && !ctx.includes('Rule: full'), 'kg prime without a pr section holds nothing of this', ctx.slice(-400));
  } finally { g.cleanup(); }
}

console.error('\n📋 Part C: P4 edited since stamped (task C3)');
{
  const g = await makeGoodPacket();
  try {
    const lint = () => runLint({ root: g.root, complete: true, sessionId: '', userFile: userFileOf(g), env: {} });
    const p = readPacket(g.dir);
    const entry = { producer: 'person', runner: '', model: 'unknown', model_source: 'none', session_id: '', at: '2026-12-09T04:00:00Z', sha256: sha256Hex(readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')) };
    p.provenance.OUTPUT = entry;
    writePacket(g.dir, p);
    let r = await lint();
    assert(r.exitCode === 0 && !r.info.some(l => l.includes('edited since stamped')), 'a stamp of the current content: no drift line', r.info.join('\n'));
    p.provenance.OUTPUT = { ...entry, sha256: 'f'.repeat(64) };
    writePacket(g.dir, p);
    r = await lint();
    assert(r.exitCode === 0 && r.info.includes('info: P4 OUTPUT.md: edited since stamped'), 'a stamp of other content: one info line, never a violation', r.info.join('\n'));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-prime-test.ts`
Expected: `SyntaxError: The requested module '../src/pr/status.js' does not provide an export named 'primeBlock'`.

- [ ] **Step 3: Implement**

`src/pr/status.ts`: replace the two `import type` lines with the imports below (keep `slotStates` and `SlotState` as task A6 left them) and append the rest:

```ts
import type { Opened } from './packet-store.js';
import { currentBranch, findPacket, openPacket, PacketLookupError } from './packet-store.js';
import { runLint, fullTemplateCheck, type Violation } from './lint.js';
import { discoverProject } from '../project.js';
import { loadSettings, getSetting, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type TemplateSet } from './templates.js';
import { readBead, approvalLabel } from './bead.js';
import { listSessions, type SessionRecord } from '../session-store.js';
```

```ts
export const PRIME_HEADING = '## PR packet (needed before a ready MR/PR)';

/** Spec 4.3a: the rule, from the modes and the set's bead name (no slot name in code, PR5). */
export function ruleLine(set: TemplateSet, modes: Record<string, string[]>): string {
  const bead = set.set.bead;
  const parts = Object.entries(modes).map(([m, files]) => (files.includes(bead)
    ? `${m}: ${files.map(f => (f === bead ? `${f} (an approved KG bead)` : f)).join(', ')}`
    : `${m}: a bead and ${files.join(', ')}`));
  return `Rule: ${parts.join('; ')}.`;
}

export interface PrimeBlock { lines: string[]; beadRef: string | null }

/** The `kg prime` block (spec 4.3a): no daemon, silent unless the shared settings have a pr section. */
export async function primeBlock(root: string, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): Promise<PrimeBlock> {
  const project = discoverProject(root);
  if (!project) return { lines: [], beadRef: null };
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env }); }
  catch { return { lines: [], beadRef: null }; }
  if (!settings.adopted) return { lines: [], beadRef: null };
  const lines = [PRIME_HEADING];
  if (settings.findings.some(f => f.fatal)) { lines.push('settings refused | fix: kg pr setup --check'); return { lines, beadRef: null }; }
  const dir = project.projectDir;
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(dir, modesSetting, fullTemplateCheck);
  if (!active.set) { lines.push(...active.k1.slice(0, 1)); return { lines, beadRef: null }; }
  lines.push(ruleLine(active.set, effectiveModes(active.set, modesSetting)));
  const branch = currentBranch(dir);
  if (!branch || branch === String(getSetting(settings, 'pr.target_branch'))) return { lines, beadRef: null };
  let packet;
  try { packet = findPacket(project.kgDir, dir, { branch }).packet; }
  catch (e) {
    lines.push(e instanceof PacketLookupError && e.kind === 'none' ? `Branch ${branch} has no packet. Start with the kg-pr-flow skill.` : `packet: ${(e as Error).message}`);
    return { lines, beadRef: null };
  }
  lines.push(`Branch ${branch} -> packet ${packet.id}, bead ${packet.bead.ref}`);
  const lint = await runLint({ root: dir, branch, complete: true, sessionId: '', userFile: o.userFile, env: o.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) lines.push(...lint.lines.slice(0, 1));
  else {
    const opened = await openPacket({ root: dir, branch, sessionId: '', userFile: o.userFile, env: o.env, check: fullTemplateCheck });
    const { slots } = slotStates(opened, lint.violations);
    const bead = packet.mode === 'full' ? (await readBead(project, packet.bead.ref, '')).bead : null;
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) {
      const state = s.name === opened.set.set.bead && bead ? `${s.state}, ${approvalLabel(bead)}` : s.state;
      lines.push(`  ${s.n} ${s.name.padEnd(width)}${state}`);
    }
  }
  lines.push('Next: kg pr gate (lists each problem with its fix). Skill: kg-pr-flow.');
  return { lines, beadRef: packet.bead.ref };
}

/** Spec 4.1: the line a person copies; the session is this project's newest in the session dictionary. */
export function approveLine(ref: string, projectDir: string, sessions: SessionRecord[] = listSessions()): string {
  const s = sessions.find(r => r.project_dir === projectDir);
  return `To approve, at a terminal: kg pr approve ${ref} --session ${s?.id ?? '<session id>'}`;
}
```

(`Violation` was a type-only import before; it now comes with the `./lint.js` import. `listSessions()` sorts newest first.)

`src/pr/lint.ts`: add `import { stampDrift } from './stamp.js';` and, in `rulesK2P`, change the last block

```ts
  if (ctx.complete) {
    for (const name of o.modeFiles) if (!(name in o.packet.provenance)) ctx.info.push(`info: P4 ${label(name)}: nobody is recorded as its writer | fix: kg pr stamp ${name}`);
  }
```

to

```ts
  if (ctx.complete) {
    for (const name of o.modeFiles) if (!(name in o.packet.provenance)) ctx.info.push(`info: P4 ${label(name)}: nobody is recorded as its writer | fix: kg pr stamp ${name}`);
    ctx.info.push(...stampDrift(o, model.bead?.contentSha256 ?? null));
  }
```

`src/pr/cli.ts` (CLI lock): import `approveLine` with `slotStates` from `./status.js` and `approvalValid` with `readBead` from `./bead.js`; in the `status` handler, right before `out('Next: kg pr lint --complete (lists each problem with its fix).');`, add:

```ts
    if (o.packet.mode === 'full') {
      const { bead } = await readBead(o.project, o.packet.bead.ref);
      if (bead && !approvalValid(bead)) out(approveLine(bead.ref, o.project.projectDir));
    }
```

`src/cli.ts` (main-CLI lock): add `import { primeBlock } from './pr/status.js';` next to `import { refsPrimeLine } from './links/format.js';`. In `runPrime`, replace

```ts
  const refsText = anchorOpen ? refsPrimeLine(anchorRef!) : '';
```

with

```ts
  let refsText = anchorOpen ? refsPrimeLine(anchorRef!) : '';
  // PR packet block (PR spec 4.3a): no daemon; silent unless the project adopted the flow; never breaks prime.
  let prText = '';
  if (project) {
    try {
      const pr = await primeBlock(project.projectDir);
      prText = pr.lines.join('\n');
      if (!refsText && pr.beadRef) refsText = refsPrimeLine(pr.beadRef);
    } catch { /* best effort */ }
  }
```

and in BOTH branches that assemble `parts`, add `if (prText) parts.push(prText);` right before `if (refsText) parts.push(refsText);` (in the first branch that is after `parts.push(skillContent);`, in the fallback after the `parts.push('Use knowledge_list ...')` line).

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-prime-test.ts` — expected: every case ✅, exit 0.
Run: `npx tsx scripts/pr-lint-test.ts && npx tsx scripts/pr-stamp-test.ts && npx tsx scripts/pr-change-table-test.ts` — expected: exit 0. (`goal-test.ts` and `links-format-test.ts` also run `kg prime`, but from `dist/`; C6 runs them after the build.)
Run: `npx tsc --noEmit -p .` and `npx tsx scripts/pr-no-literal-test.ts` — expected: clean / exit 0.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C3.done`

**Done when:** `pr-prime-test.ts`, `pr-lint-test.ts`, `pr-stamp-test.ts`, `pr-change-table-test.ts`, `pr-no-literal-test.ts` exit 0; `tsc` clean.

---

### Task C4: Architecture docs: M10 owns and does, two decisions, two outputs; M05 approval; M07 column

Spec 3.1 (M10), 3.2 (the M05, M06, M07, M09 rows), 15 preamble ("every sub-project that adds a TypeScript file adds it to M10's `owns`"). Gates O1/O2: every `src/pr/*.ts` file is owned by exactly one module, and a PROPOSED module's `owns` may name files that do not exist yet, so step 2 runs FIRST and at once (the checker already reports `src/pr/gate-hook.ts` and `src/pr/hook-commands.ts` as unowned while lane `hook` builds them). The hook's caller is the existing `claude_code` element: no `agent_cli` is added. The M10 sequence diagram is generated from the contract outputs (`"generated": true`), so `archdocs gen` redraws it.

**Files:**
- Modify: `docs/architect/M10-pr-packet/module.yaml`, `contract.yaml`
- Create: `docs/architect/M10-pr-packet/decisions/D002-hook-blocks-own-gaps.yaml`, `D003-approval-is-a-hashed-mark.yaml`, `docs/architect/M10-pr-packet/examples/gate.schema.yaml`
- Modify: `docs/architect/M05-work-tracking/module.yaml`, `examples/issue.schema.yaml`; `docs/architect/M07-*/examples/chunk_row.schema.yaml`; `docs/architect/M09-hooks-goal-and-sessions/module.yaml`
- Generated: `README.md` files, diagram specs and PNGs that `gen` / `render --stale` rewrite

**Depends on:** nothing (step 2 at once). **Parallel:** lane `docs`, builder b3 (do it while B4 waits for A6/A7). Must be green before C6.

- [ ] **Step 1: Load the skill `architect-docs`** and read `~/.claude/skills/architect-docs/references/gates.md`. Commands, from REPO: `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check`. Expected now: `ALL O2 src/pr/gate-hook.ts: no module owns this file ...` (and the same for `hook-commands.ts`), or 0 if a builder already fixed it.

- [ ] **Step 2: M10 `module.yaml`** (do this first, then run `node $A check`; expected: no O2 line)

- `build_note:` becomes `"sub-projects 2 and 3: settings, templates, linter, evidence capture, bead approval, gate, hook, hand-over"`.
- `responsibilities.does` gains, after the last entry:
  ```yaml
    - "Gate a change before it opens, readies or is pushed: the local gate and the Bash hook"
    - "Write the hand-over folder from the packet"
    - "Record who wrote each slot (provenance)"
  ```
- `owns` gains, after `"src/pr/status.ts"`:
  ```yaml
    - "src/pr/gate.ts"
    - "src/pr/gate-hook.ts"
    - "src/pr/hook-commands.ts"
    - "src/pr/stamp.ts"
    - "src/pr/export.ts"
  ```

- [ ] **Step 3: M10 `contract.yaml` outputs and their schema**

Append to `outputs:` (the `to:` element matches the existing `lint_report`; if the checker names another valid value, use the one its message names):

```yaml
  - id: gate_decision
    label: "gate decision"
    to: M09
    stage: 6
    step: 50
    format: file
    schema: examples/gate.schema.yaml
    trigger: "the Bash hook runs kg pr gate --hook before a command that opens, readies or pushes a change"
  - id: handover_folder
    label: "hand-over folder"
    to: M09
    stage: 6
    step: 51
    format: file
    schema: examples/gate.schema.yaml
    trigger: "an agent or a person runs kg pr export"
```

`docs/architect/M10-pr-packet/examples/gate.schema.yaml`:

```yaml
# Example record shapes of the gate and the hand-over (spec 9.4, 7.8).
gate_run:
  exit_code: {type: "integer", key: true, description: "0 complete, 1 incomplete, 2 usage or unreadable packet, 4 template set unusable; the hook returns only 0 or 2"}
  lines: {type: "list<string>", description: "one line per problem: rule, slot, file, reason, then | fix: ..."}
  info: {type: "list<string>"}
handover:
  dir: {type: "string", key: true, description: "default <packet>/handover/, emptied first; holds the mark file .kg-pr-handover"}
  files: {type: "list<string>", description: "one Markdown file per slot; the Validation file only with a current verdict"}
  draft: {type: "boolean", description: "a draft export never changes handed_over.ready"}
```

- [ ] **Step 4: Decisions** (the style of `D001-templates-are-data.yaml`)

`docs/architect/M10-pr-packet/decisions/D002-hook-blocks-own-gaps.yaml`:

```yaml
id: D002
title: "The hook blocks the author's own gaps and opens what it cannot judge"
status: DECIDED
date: "2026-12-09"
decided_by: "owner (decision D11, PR spec 9.4)"
global_ref: null
context: "A Bash hook sees a command line, not the host; blocking what it cannot judge stops honest work, and a crash of the hook must never block."
options:
  - {id: A, summary: "Block every command the hook does not understand", pros: ["nothing slips through"], cons: ["blocks other repositories, unknown flags and every internal error"]}
  - {id: B, summary: "Block an incomplete packet, S2 and S3; let the rest run, with one line for what it cannot judge", pros: ["each block names its fix", "no false stop"], cons: ["known holes; the CI gate of sub-project 6 is the hard gate"]}
chosen: B
consequences: ["Exit 2 only for the author's own gap; any other exit code lets the command run", "A bypass (KG_PR_GATE_SKIP) is recorded in packet.json and in activity.log", "The hook is silent in a project without a pr section"]
evidence: ["scripts/pr-hook-test.ts", "scripts/pr-gate-test.ts"]
supersedes: null
superseded_by: null
```

`docs/architect/M10-pr-packet/decisions/D003-approval-is-a-hashed-mark.yaml`:

```yaml
id: D003
title: "An approval is a hashed mark that only the daemon writes"
status: DECIDED
date: "2026-12-09"
decided_by: "owner (PR spec 8.4, approved 2026-12-09)"
global_ref: null
context: "An approval must hold only for the text a person read, and an agent must not be able to write one."
options:
  - {id: A, summary: "An approved flag on the bead", pros: ["simple"], cons: ["survives any later edit", "any tool can set it"]}
  - {id: B, summary: "{by, at, content_sha256} written by issue_approve, a daemon method that is not an MCP tool, called by kg pr approve at a terminal", pros: ["an edit voids it (B2)", "no MCP tool can approve"], cons: ["a person needs a session id and a running daemon"]}
chosen: B
consequences: ["Rule B2 fails a bead edited after approval", "The approval travels in the bead's sync file", "kg pr status prints the approve line to copy"]
evidence: ["scripts/issue-approval-test.ts", "scripts/pr-bead-test.ts", "scripts/pr-lint-test.ts"]
supersedes: null
superseded_by: null
```

- [ ] **Step 5: The modules the approval touches**

- `docs/architect/M05-work-tracking/module.yaml`, `responsibilities.does`, append `- "Record a person's approval of a bead (issue_approve, a daemon method, not an MCP tool)"`.
- `docs/architect/M05-work-tracking/examples/issue.schema.yaml`, under `issue:` after `version:`:
  ```yaml
    source: {type: "string", description: "where the bead's text came from (issue_create source)"}
    issue_approval: {type: "string", description: "JSON {by, at, content_sha256} written only by issue_approve; empty when not approved; valid while content_sha256 is the hash of the content"}
  ```
- `docs/architect/M07-*/examples/chunk_row.schema.yaml`: add the column `issue_approval: {type: "string", description: "approval of a bead as JSON; empty when none"}` in the shape of the file's other columns (open it first; if it lists only a few columns and none of the issue columns, leave it).
- `docs/architect/M09-hooks-goal-and-sessions/module.yaml`, `responsibilities.does`: the entry `"Log activity and install or remove the hooks"` becomes `"Log activity and install or remove the hooks, the PR gate hook included"`.

- [ ] **Step 6: Generate, render, check**

Run: `node $A gen && node $A render --stale && node $A check`
Expected: `archdocs check: 0 violation(s) in docs/architect`. Fix every violation the checker names in the files of this task (glossary terms such as `MR` go into `docs/architect/glossary.yaml` in sorted position, gate N6). If `render` fails for a tooling reason, stop and report it to the coordinator (never hand-stamp a `source_sha256`).

- [ ] **Step 7: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C4.done`

**Done when:** `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` prints `0 violation(s)` and `grep -c 'src/pr/' docs/architect/M10-pr-packet/module.yaml` prints `19`.

---

### Task C5: Docs sync (`CLAUDE.md`, `docs/*.md`)

Spec 15 preamble ("updates `CLAUDE.md` and `docs/`"). Write the facts the code has after parts a, b and c, nothing later sub-projects add.

**Files:**
- Modify: `CLAUDE.md`, `docs/tools.md`, `docs/tool-handlers.md`, `docs/storage.md`, `docs/mcp-server.md`, `docs/hooks-deep-dive.md`, `docs/engine.md`, other `docs/*.md` the doc map names
- No source change

**Depends on:** every code task (A1-A9, B1-B7, C1-C3). **Parallel:** lane `docs`, builder b1 (after C2). Wait first: `until for t in A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3 B4 B5 B6 B7 C1 C2 C3; do [ -f /tmp/kg-sub3/$t.done ] || exit 1; done; do sleep 30; done` (bash: the inner `for` returns 1 while a marker is missing).

- [ ] **Step 1: Load the repo skill `sync-docs`** (`.claude/skills/sync-docs/SKILL.md`) and its doc map (`.claude/skills/sync-docs/references/doc-map.md`). Read the real code for every fact below before writing it (part a/b/c code may differ from the plan in small ways; the code wins).

- [ ] **Step 2: `CLAUDE.md`**

1. CLI Commands, row `pr <sub>`: the command list becomes `setup [--check]`, `remove [--purge]`, `templates init|check|show`, `epic check <ref> | --file F`, `approve <ref> [--by NAME] [--session ID]` (terminal only, through a running daemon), `new <slug> --bead REF`, `status`, `lint [--complete] [--packet ID] [--json]`, `gate [--packet ID | --branch B] [--hook] [--json]`, `stamp <SLOT>`, `rebind --branch B`, `export [--url URL] [--out DIR] [--draft]`, `diff-hash`, `evidence run|manual|claim|sync`, `modules`; keep the exit-code sentence and "Nothing calls a git host, a model or the network".
2. Testing: add to the PR-flow `for` loop `pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime`, and one line `npx tsx scripts/issue-approval-test.ts` with its comment (approval column, sync file, `issue_create` source, the 20,000 cap, `MAX_EMBED_CHARS`, `issue_approve`; temp KuzuDB, fake embedder).
3. Key Files: rows for `src/pr/gate.ts` (S0, S1, V1-V3, the packet hash, the hook decision S2/S3 and the bypass), `src/pr/gate-hook.ts` and `src/pr/hook-commands.ts` (split a Bash command, recognise open / ready / push), `src/pr/stamp.ts` (provenance, "edited since stamped"), `src/pr/export.ts` (hand-over folder, Epic file with footer); update `src/pr/setup.ts` (skill copy, `--check`, `remove`), `src/pr/bead.ts` (approval read, approve through the daemon), `src/pr/lint.ts` (B2, B5, `kg pr epic check`), `src/pr/status.ts` (prime block, approve line); add `scripts/fixtures/pr-daemon.ts` and each new test.
4. kg beads / tools: `issue_create` takes `source`; issue descriptions are capped at 20,000 characters (`ISSUE_DESCRIPTION_MAX`, `issue_create` and `issue_update`); `issue_show` and `issue_list` return `approval` (`{by, at, content_sha256, valid}` or null) and `issue_show` returns `source`; `issue_approve` is a daemon RPC method only (not an MCP tool, so "MCP tools exposed 45" stays), written by `kg pr approve`.
5. Chunk fields / Graph Schema: the `issue_approval` column (JSON `{by, at, content_sha256}`, `''` when none; synced in the chunk sync file; imported by the metadata-only path; an approval does not raise `version`).
6. Engine / constraints table: `MAX_EMBED_CHARS` = 5,000 in `src/engine/embedder.ts` (only the first 5,000 characters of a text are embedded); the 20,000 issue-description cap.
7. Hooks: `kg-pr-gate.sh` (PreToolUse, matcher Bash) installed by `kg setup-hooks`, removed by `kg remove-hooks`, listed by `kg doctor`; silent without a `pr` section; exit 2 blocks, any other code runs.
8. `kg prime` row: with a `pr` section it adds the PR packet block (rule, branch, slot lines); with no anchored bead the packet's bead gives the `Refs:` line.

- [ ] **Step 3: `docs/*.md`** per the doc map, at least:

- `docs/tools.md`: `issue_create` `source`, the 20,000 cap; `approval` in `issue_show` / `issue_list`.
- `docs/tool-handlers.md`: `handleIssueApprove` (validation: `by`, `expected_version`; writes `issue_approval`; queues the export); `approvalView`.
- `docs/storage.md`: the `issue_approval` column in KuzuDB and SurrealDB, its migration and the re-insert of a re-embed.
- `docs/engine.md`: `MAX_EMBED_CHARS`.
- `docs/mcp-server.md`: the `kg pr` commands of step 2.1; the prime block; `issue_approve` reachable over `/rpc` only.
- `docs/hooks-deep-dive.md`: `kg-pr-gate.sh`: the shell `case` on the raw JSON (no Node for a command without a trigger word), `kg pr gate --hook`, block / open / pass, `KG_PR_GATE_SKIP`.

- [ ] **Step 4: Check that every fact landed**

Run:
```bash
for s in 'kg pr gate' 'kg pr export' 'kg pr approve' 'kg pr stamp' 'kg pr rebind' 'epic check' 'kg pr remove' 'setup --check' \
         'issue_approval' 'issue_approve' 'MAX_EMBED_CHARS' '20,000' 'kg-pr-gate.sh' 'src/pr/gate.ts' 'src/pr/export.ts' 'src/pr/stamp.ts' \
         'src/pr/gate-hook.ts' 'src/pr/hook-commands.ts' 'pr-export' 'pr-prime' 'pr-setup' 'pr-gate' 'pr-hook' 'pr-stamp' 'issue-approval-test' 'pr-daemon.ts'; do
  grep -q -- "$s" CLAUDE.md || echo "CLAUDE.md lacks: $s"; done
grep -q issue_approval docs/storage.md || echo 'storage.md lacks issue_approval'
grep -q MAX_EMBED_CHARS docs/engine.md || echo 'engine.md lacks MAX_EMBED_CHARS'
grep -q kg-pr-gate.sh docs/hooks-deep-dive.md || echo 'hooks-deep-dive.md lacks kg-pr-gate.sh'
grep -q 'kg pr export' docs/mcp-server.md || echo 'mcp-server.md lacks kg pr export'
grep -q 'issue_approve' docs/tool-handlers.md || echo 'tool-handlers.md lacks issue_approve'
```
Expected: no output.

- [ ] **Step 5: Mark done** — `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C5.done`

**Done when:** step 4 prints nothing.

---

### Task C6: Final run: the full suite, the rule index, acceptance on a scratch project

Spec 15 item 3 "Done when": tests 14.4 and 14.5 are green (row d is sub-project 6); in a real project an agent's `glab mr create` on a branch with an incomplete packet is refused with the fix lines, the same command with `--draft` runs, a push that changes a change handed over as ready is refused, and a new session's prime output shows the packet slot by slot. Spec 14.4's "a query on words of that first part finds it" needs real embeddings and is checked here.

**Files:** none (a fix found here goes back to the task that owns the file, through the coordinator).

**Depends on:** every other task. **Parallel:** no; builder b1 (or the coordinator). Wait first: `until for t in A1 A2 A3 A4 A5 A6 A7 A8 A9 B1 B2 B3 B4 B5 B6 B7 C1 C2 C3 C4 C5; do [ -f /tmp/kg-sub3/$t.done ] || exit 1; done; do sleep 30; done`.

- [ ] **Step 1: The full suite**

Run: `bash /tmp/kg-suite.sh /tmp/kg-sub3-final.log; cat /tmp/kg-sub3-final.log`
Expected: `tsc exit=0`, `build exit=0`, every `*-test` line `exit=0`, `archdocs: archdocs check: 0 violation(s) in docs/architect`, `DONE`. Tests that need Ollama (`regression-test`, `issue-ghost-test` Part B, `chunk-id-test` Part B) count only when `curl -s localhost:11434/api/tags` answers; otherwise list them in the report as not run. A failing line: read `/tmp/kg-suite-<name>.out`, report it with the failing assertion.

- [ ] **Step 2: The rule index has every rule, and code produces each**

Run the proof of the index file (`docs/superpowers/plans/2026-12-09-pr-flow-sub3.md`, section "Rule index"). Expected: `missing: none`. Then:
```bash
for id in B2 B5 S0 S1 V1 V2 V3; do grep -rqE "rule: '$id'" src/pr || echo "no code: $id"; done
for id in S2 S3; do grep -rqE "\`$id " src/pr/gate.ts || echo "no code: $id"; done
```
Expected: no output.

- [ ] **Step 3: Acceptance on a scratch project, through the built CLI and the installed hook**

A fixture-built scratch project (a git work tree with a bare `origin`, the KG, the `pr` section, a complete approved packet) driven by the BUILT CLI on `PATH` and the INSTALLED hook script, fed the JSON Claude Code sends for a Bash call. Never the live repositories or a live KG. From REPO:

```bash
REPO=$PWD; T=$(mktemp -d /tmp/kg-accept3-XXXX); mkdir -p $T/bin
printf '#!/bin/bash\nexec node %s/dist/cli.js "$@"\n' "$REPO" > $T/bin/kg; chmod +x $T/bin/kg
cat > $T/make.ts <<EOF
import { makeGoodPacket } from '$REPO/scripts/fixtures/pr-fixture.ts';
const g = await makeGoodPacket({ prefix: 'kg-accept3-' });
process.stdout.write(JSON.stringify({ root: g.root, home: g.home, dir: g.dir, bead: g.beadRef, branch: g.branch }));
EOF
J=$(npx tsx $T/make.ts); echo "$J"
val() { echo "$J" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf-8")); process.stdout.write(j[process.argv[1]])' "$1"; }
R=$(val root); D=$(val dir); B=$(val bead); BR=$(val branch)
export HOME=$(val home) PATH=$T/bin:$PATH CLAUDE_CODE_SESSION_ID= CLAUDE_PROJECT_DIR= OLLAMA_URL=http://127.0.0.1:9
export GIT_AUTHOR_NAME='KG Test' GIT_AUTHOR_EMAIL=kg@test.local GIT_COMMITTER_NAME='KG Test' GIT_COMMITTER_EMAIL=kg@test.local
cd $R && bash $REPO/scripts/setup-hooks.sh >/dev/null && git push -q -u origin $BR
hook() { node -e 'process.stdout.write(JSON.stringify({session_id:"ACC",hook_event_name:"PreToolUse",tool_name:"Bash",cwd:process.argv[1],tool_input:{command:process.argv[2]}}))' "$R" "$1" | bash .claude/hooks/kg-pr-gate.sh; echo "exit=$?"; }
```

Then, recording each output for the report:

1. `kg doctor | grep -E 'Hooks|Gate hooks'` — expected: the gate hooks line counts every hook registered (the PR gate included).
2. `kg pr setup --check` — expected: no `FAIL:` line except, at most, the skill `info:` line (no skill source in this HOME).
3. `mv $D/TODO.md $T/TODO.md; hook 'glab mr create --fill'` — expected: `P1 slot 3 TODO.md: missing ... | fix: ...` on stderr, `exit=2`.
4. `hook 'glab mr create --fill --draft'` — expected: `exit=0`.
5. `mv $T/TODO.md $D/TODO.md; hook 'glab mr create --fill'` — expected: `exit=0`.
6. `kg pr export --url https://gitlab.example/g/p/-/merge_requests/7` — expected: exit 0, the folder and four file names; `head -1 $D/handover/EPIC.md` is the Epic title line; `tail -5 $D/handover/EPIC.md` holds `Bead:`, `Source:`, `Approved: Kiet on ...`, `Version:`.
7. `echo 'void more() {}' > lib/more.dart && git add lib/more.dart && git commit -qm "more" -m "Refs: $B"; hook 'git push'` — expected: `S3 push: ... was handed over for diff ...` on stderr, `exit=2`.
8. `hook 'git status'` — expected: `exit=0`.
9. `printf '{"session_id":"ACC2","source":"startup"}' | KG_SESSIONS_DIR=$T/sessions kg prime | grep '^{' | tail -1 | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0,"utf-8")).hookSpecificOutput.additionalContext)' | grep -A7 '^## PR packet'` — expected: the rule line, `Branch feat/bulk-export -> packet bulk-export, bead upcozm-fix0001`, four slot lines (the bead slot `ok, approved by Kiet 2026-12-09`; after step 7 the evidence slot may show problems: the new commit is not yet proven), and the `Next:` line.
10. `cd / && rm -rf $T $(dirname $R)`.

- [ ] **Step 4: A long Epic is found by words of its first part (spec 14.4; only with a real Ollama)**

Only if `curl -s localhost:11434/api/tags | grep -q bge-m3`; otherwise report "not run: no Ollama". In a new scratch project with its own daemon:

```bash
REPO=/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph
S=$(mktemp -d /tmp/kg-accept3q-XXXX); cd $S && git init -q && node $REPO/dist/cli.js init >/dev/null
node $REPO/dist/cli.js serve-standalone > $S/daemon.log 2>&1 &
until [ -f .knowledge-graph/daemon.port ]; do sleep 1; done; P=$(cat .knowledge-graph/daemon.port)
rpc() { curl -s -X POST http://127.0.0.1:$P/rpc -H 'Content-Type: application/json' -d "$1"; }
BODY=$(node -e 'const d="# Problem\nThe zebra lantern export stalls on large batches.\n"+"Filler sentence about nothing in particular. ".repeat(260); console.log(JSON.stringify({jsonrpc:"2.0",id:1,method:"issue_create",params:{title:"Long epic",description:d,source:"acceptance",client_session_id:"accept"}}))')
rpc "$BODY" | head -c 300; echo
rpc '{"jsonrpc":"2.0","id":2,"method":"knowledge_query","params":{"query":"zebra lantern export stalls","client_session_id":"accept"}}' | grep -c 'Long epic'
node $REPO/dist/cli.js stop; cd / && rm -rf $S
```

Expected: `issue_create` succeeds (the description is about 11,800 characters: under the 20,000 cap, over `MAX_EMBED_CHARS`); the query count is at least `1`.

- [ ] **Step 5: Report** — the suite log, the proof outputs, each acceptance step's output, what was not run and why; then `mkdir -p /tmp/kg-sub3 && touch /tmp/kg-sub3/C6.done`.

**Done when:** steps 1-3 are green (step 4 green or reported as not run), and the coordinator has the report.

---

## End of part c

Part c delivers `kg pr export` (the hand-over without `ci/`), the rest of `kg pr setup` (skill copy, `--check`) and `kg pr remove`, the prime block, the approve line of `kg pr status`, P4 "edited since stamped", the architecture docs and the docs of sub-project 3, and its final run. Spec tests 14.5 rows a (without `ci/`), "prime block", "setup" are covered here; row "command line" is held by sub-project 2's `pr-cli-test.ts`; row d is sub-project 6.
