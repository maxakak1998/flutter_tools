# PR flow sub-project 2, part c: packets, evidence capture, the linter, status, architecture docs, done

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `kg pr new`, `kg pr diff-hash`, `kg pr modules`, `kg pr evidence run | manual | claim | sync`, `kg pr lint` with every rule sub-project 2 owns (K2, P1-P4, I1-I2, C1-C6, G2-G3, X0-X5, E1-E7, B1, B3, B4) and T6, `kg pr status`, the change-table tests of spec 6.8, the M10 architecture module, docs sync, and the sub-project's own "Done when".

**Architecture:** `packet-store.ts` owns the packet folder (`.knowledge-graph/state/pr/<id>/`), lookup, and `openPacket` (settings + template set + packet + parsed model, with K1/K2 enforcement) used by every command that reads a packet. `evidence.ts` owns the run ledger and the computed parts of the evidence file. `lint.ts` is a list of pure rule functions over the opened packet. `status.ts` folds lint results per slot. Nothing calls a daemon except the bead read of A7, and nothing calls a host or a model.

**Tech Stack:** TypeScript (NodeNext ESM), `git` and `make` in scratch repos, `npx tsx` tests.

Index, lanes and rule table: `docs/superpowers/plans/2026-12-09-pr-flow-sub2.md`. The "Rules for every task" of part a (`2026-12-09-pr-flow-sub2-a.md`) apply here; read them first. Parts a and b must be done before C1 (C13 may run at any time after A1).

Test fixture shared by this part: `scripts/fixtures/pr-fixture.ts` (C1 creates it, C4 completes it). Tests call the module APIs in-process (fast) and the CLI only where the command itself is under test.

---

### Task C1: `src/pr/packet-store.ts`, the test fixture, and `kg pr new`

Spec 7.1 (`packet.json` fields and meaning; a packet lives in `.knowledge-graph/state/pr/<id>/`, which `kg init` already ignores; found by `--packet ID`, else by the current branch; `kg pr new` refuses a second packet for a branch), 4.1 (`kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix]`), 5.0 (hotfix mode only when the branch matches `hotfix.branch_patterns` AND `<remote>/<target>` matches `hotfix.target_patterns`; otherwise full mode and the command says why, exit 0), 8.5 (the packet records the bead's version and content hash), 6.7 (`template` with the roles hash of the mode's files), 13 (two packets claim one branch, or `packet.json` does not parse: lookups stop, exit 2). Skeleton files: every file of the mode except the set's `bead` (`renderSkeleton`, B6). The packet's title is the bead's title. `grounding.kg` is `"used"` (index, assumption 1); `grounding.architect_docs` is `architectDocFolders` (A8).

**Files:**
- Create: `src/pr/packet-store.ts`
- Create: `scripts/fixtures/pr-fixture.ts`
- Modify: `src/pr/cli.ts` (handler `new`) under the CLI lock
- Test: `scripts/pr-packet-test.ts`

**Depends on:** all of parts a and b (and so sub-project TR1). **Parallel:** no (start of the packets lane).

- [ ] **Step 1: Create the fixture `scripts/fixtures/pr-fixture.ts`** (C4 appends `makeGoodPacket`)

```ts
/**
 * A scratch project that adopted the PR flow: git repo with a bare origin, KG config,
 * shared settings with a pr section, a Makefile and test files, an architecture module.
 * HOME is a temp folder and CLAUDE_CODE_SESSION_ID is empty, so beads are read from the
 * sync folder and no real settings or daemon are touched.
 */
import { mkdirSync, writeFileSync, readFileSync, cpSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeRepo, gitc, commitAll, GIT_ENV, type ScratchRepo } from './pr-git.js';
import { setupSettings } from '../../src/pr/setup.js';
import { discoverProject, type ProjectInfo } from '../../src/project.js';
import { loadSettings, getSetting, type LoadedSettings } from '../../src/pr/settings.js';
import { activeTemplateSet, shippedTemplatesDir, type TemplateSet } from '../../src/pr/templates.js';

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
  if (opts.shared) {
    const path = join(kgDir, 'settings.json');
    const s = JSON.parse(readFileSync(path, 'utf-8'));
    Object.assign(s.pr, opts.shared);
    writeFileSync(path, JSON.stringify(s, null, 2));
  }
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

/** A bead as the daemon exports it: `.knowledge-graph/sync/chunks/<ref>.json`. */
export function writeBead(kgDir: string, ref: string, title: string, description: string, version = 1): void {
  mkdirSync(join(kgDir, 'sync', 'chunks'), { recursive: true });
  const content = description.trim() ? `${title}\n\n${description.trim()}` : title;
  writeFileSync(join(kgDir, 'sync', 'chunks', `${ref}.json`), JSON.stringify({
    sync_id: ref, version, content_hash: '', content, summary: title, domain: 'issues', category: 'issue',
    importance: 'medium', layer: 'core-knowledge', keywords: [], entities: [], tags: [], lifecycle: 'active',
    source: 'prompt', created_at: '2026-12-09T00:00:00Z', updated_at: '2026-12-09T00:00:00Z',
    issue_ref: ref, issue_status: 'open', issue_priority: 'p2', blocked_by: [],
  }, null, 2));
}
```

- [ ] **Step 2: Write the failing test** `scripts/pr-packet-test.ts`

```ts
#!/usr/bin/env npx tsx
/** kg pr new and packet lookup (spec 7.1, 4.1, 5.0, 8.5, 13). Scratch repos; no daemon. */
import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync } from 'fs';
import { join } from 'path';
import { gitc } from './fixtures/pr-git.js';
import { makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { findPacket, listPackets, PacketLookupError, packetsDir } from '../src/pr/packet-store.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ shared: { hotfix: { branch_patterns: ['hotfix/*'], target_patterns: ['origin/env/*'] } } });
try {
  writeBead(fx.kgDir, 'upcozm-aaa0001', 'Bulk export', '# Problem\nSlow.', 4);
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/bulk');

  const nb = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-nope000']);
  assert(nb.status === 1 && nb.out.includes('B1 packet.json: bead upcozm-nope000 not found'), 'an unknown bead is refused with the B1 line', nb.out + nb.errOut);

  const n1 = fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--scope', 'AC-1,BR-1']);
  assert(n1.status === 0, 'kg pr new exits 0', n1.errOut);
  const dir = join(packetsDir(fx.kgDir), 'bulk');
  const p = JSON.parse(readFileSync(join(dir, 'packet.json'), 'utf-8'));
  assert(p.schema === 'kg-pr-packet/1' && p.id === 'bulk' && p.mode === 'full' && p.title === 'Bulk export', 'packet.json: schema, id, mode, title from the bead');
  assert(p.branch === 'feat/bulk' && p.origin_branch === 'feat/bulk' && p.target === 'main' && p.origin_target === 'main', 'branch and target, origin copies');
  assert(p.bead.ref === 'upcozm-aaa0001' && p.bead.version === 4 && /^[0-9a-f]{64}$/.test(p.bead.content_sha256), 'bead ref, version and content hash recorded');
  assert(p.scope.join() === 'AC-1,BR-1' && p.related.length === 0 && p.claims.length === 0, 'scope from --scope');
  assert(p.template.name === 'company-2026-12' && p.template.files.join() === 'EPIC,OUTPUT,TODO,EVIDENCE' && /^sha256:/.test(p.template.roles_hash), 'template recorded with the mode files and roles hash');
  assert(p.grounding.kg === 'used' && p.grounding.architect_docs.join() === 'docs/architect', 'grounding');
  assert(['OUTPUT.md', 'TODO.md', 'EVIDENCE.md'].every(f => existsSync(join(dir, f))) && !existsSync(join(dir, 'EPIC.md')), 'skeletons for every mode file except the bead');
  assert(readFileSync(join(dir, 'TODO.md'), 'utf-8').startsWith('# TODO: Bulk export'), 'skeleton title from the packet title');

  assert(fx.kg(['pr', 'new', 'bulk2', '--bead', 'upcozm-aaa0001']).status === 2, 'a second packet for the same branch is refused (exit 2)');
  assert(fx.kg(['pr', 'new', 'bulk', '--bead', 'upcozm-aaa0001', '--branch', 'other']).status === 2, 'an existing packet id is refused');
  assert(fx.kg(['pr', 'new', 'Bad Slug', '--bead', 'upcozm-aaa0001', '--branch', 'x']).status === 2, 'a slug that is not lower-case kebab is refused');

  // lookup
  assert(findPacket(fx.kgDir, fx.root, {}).packet.id === 'bulk', 'found by the current branch');
  assert(findPacket(fx.kgDir, fx.root, { id: 'bulk' }).packet.id === 'bulk', 'found by id');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/none');
  let kind = '';
  try { findPacket(fx.kgDir, fx.root, {}); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'none', 'a branch without a packet: lookup error kind none');
  cpSync(dir, join(packetsDir(fx.kgDir), 'twin'), { recursive: true });
  const twin = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), 'utf-8')); twin.id = 'twin';
  writeFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), JSON.stringify(twin));
  kind = '';
  try { findPacket(fx.kgDir, fx.root, { branch: 'feat/bulk' }); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'ambiguous', 'two packets claim one branch: ambiguous');
  writeFileSync(join(packetsDir(fx.kgDir), 'twin', 'packet.json'), '{ broken');
  kind = '';
  try { findPacket(fx.kgDir, fx.root, { branch: 'feat/bulk' }); } catch (e) { kind = e instanceof PacketLookupError ? e.kind : 'other'; }
  assert(kind === 'unreadable', 'an unreadable packet.json stops lookup by branch');
  assert(listPackets(fx.kgDir).some(e => e.id === 'twin' && e.error !== null), 'listPackets reports the parse error');

  // hotfix mode
  gitc(fx.root, 'branch', 'env/prod', 'main'); gitc(fx.root, 'push', '-q', 'origin', 'env/prod');
  gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/login', 'env/prod');
  writeBead(fx.kgDir, 'upcozm-hot0001', 'Login crash', 'Crashes on an expired token.');
  const h = fx.kg(['pr', 'new', 'login', '--bead', 'upcozm-hot0001', '--hotfix', '--target', 'env/prod']);
  const hp = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'login', 'packet.json'), 'utf-8'));
  assert(h.status === 0 && hp.mode === 'hotfix' && hp.template.files.join() === 'EVIDENCE', 'hotfix branch + matching target: hotfix mode, evidence only', h.errOut);
  assert(existsSync(join(packetsDir(fx.kgDir), 'login', 'EVIDENCE.md')) && !existsSync(join(packetsDir(fx.kgDir), 'login', 'OUTPUT.md')), 'a hotfix packet has the evidence file only');
  gitc(fx.root, 'checkout', '-q', '-b', 'hotfix/x', 'main');
  const hx = fx.kg(['pr', 'new', 'hx', '--bead', 'upcozm-hot0001', '--hotfix']);
  const hxp = JSON.parse(readFileSync(join(packetsDir(fx.kgDir), 'hx', 'packet.json'), 'utf-8'));
  assert(hx.status === 0 && hxp.mode === 'full' && hx.out.includes('origin/main matches no hotfix.target_patterns'), 'hotfix/x against main: a full packet, and the command says why', hx.out);
} finally {
  fx.cleanup();
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 3: Run it, see it fail**

Run: `npx tsx scripts/pr-packet-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/packet-store.js'`.

- [ ] **Step 4: Implement `src/pr/packet-store.ts`**

```ts
/**
 * The packet on disk (spec 7.1): `.knowledge-graph/state/pr/<id>/packet.json` plus one
 * file per mode file (the bead's excepted). Lookup by id or by branch; creation; and
 * openPacket, which every packet-reading command uses (C4 adds the parsed model, C5 K2).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { git } from './diff-hash.js';
import { renderSkeleton } from './render.js';
import { rolesHash, type TemplateSet } from './templates.js';
import type { BeadRead } from './bead.js';

export interface RelatedEntry { ref: string; relation: 'depends_on' | 'follows' | 'related'; carries: string[] }
export interface Bypass { at: string; kind: string; reason: string; command: string; diff_hash: string }
export interface PacketJson {
  schema: 'kg-pr-packet/1';
  id: string; title: string; mode: 'full' | 'hotfix';
  branch: string; origin_branch: string; origin_diff_hashes: string[]; origin_target: string; target: string;
  bead: { ref: string; version: number; content_sha256: string };
  scope: string[]; related: RelatedEntry[]; claims: { id: string; text: string }[];
  template: { name: string; version: number; files: string[]; roles_hash: string };
  grounding: { kg: 'used' | 'empty' | 'unavailable'; architect_docs: string[] };
  provenance: Record<string, unknown>;
  change: { url: string; opened_at: string };
  handed_over: { at: string; diff_hash: string; packet_hash: string; draft: boolean; ready: { at: string; diff_hash: string; packet_hash: string } };
  rebinds: unknown[]; feedback_marked: string[]; gate_bypass: Bypass[];
  created_at: string; updated_at: string;
}

export const PACKET_FILE = 'packet.json';
export const SLUG = /^[a-z0-9][a-z0-9._-]*$/;

export function packetsDir(kgDir: string): string { return join(kgDir, 'state', 'pr'); }

export class PacketLookupError extends Error {
  constructor(message: string, public kind: 'none' | 'ambiguous' | 'unreadable') { super(message); }
}

export function readPacket(dir: string): PacketJson {
  try { return JSON.parse(readFileSync(join(dir, PACKET_FILE), 'utf-8')) as PacketJson; }
  catch (e) { throw new PacketLookupError(`${join(dir, PACKET_FILE)} does not parse: ${(e as Error).message}`, 'unreadable'); }
}

export function writePacket(dir: string, p: PacketJson): void {
  p.updated_at = new Date().toISOString();
  writeFileSync(join(dir, PACKET_FILE), `${JSON.stringify(p, null, 2)}\n`);
}

export interface PacketEntry { id: string; dir: string; packet: PacketJson | null; error: string | null }

export function listPackets(kgDir: string): PacketEntry[] {
  const base = packetsDir(kgDir);
  if (!existsSync(base)) return [];
  return readdirSync(base).filter(n => statSync(join(base, n)).isDirectory()).sort().map(id => {
    const dir = join(base, id);
    try { return { id, dir, packet: readPacket(dir), error: null }; }
    catch (e) { return { id, dir, packet: null, error: (e as Error).message }; }
  });
}

export function currentBranch(root: string): string | null {
  const r = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return r.status === 0 ? r.stdout.trim() : null;
}

/** By id, else by branch (given, else current). Errors: none / ambiguous / unreadable (exit 2). */
export function findPacket(kgDir: string, root: string, o: { id?: string; branch?: string }): { dir: string; packet: PacketJson } {
  if (o.id) {
    const dir = join(packetsDir(kgDir), o.id);
    if (!existsSync(join(dir, PACKET_FILE))) throw new PacketLookupError(`no packet ${o.id}`, 'none');
    return { dir, packet: readPacket(dir) };
  }
  const branch = o.branch ?? currentBranch(root);
  if (!branch) throw new PacketLookupError('HEAD is detached; pass --packet ID', 'none');
  const entries = listPackets(kgDir);
  const broken = entries.filter(e => e.error);
  if (broken.length) throw new PacketLookupError(broken.map(e => e.error).join('; '), 'unreadable');
  const hits = entries.filter(e => e.packet?.branch === branch);
  if (hits.length === 0) throw new PacketLookupError(`branch ${branch} has no packet | fix: kg pr new <slug> --bead <ref>`, 'none');
  if (hits.length > 1) throw new PacketLookupError(`branch ${branch} is claimed by packets ${hits.map(h => h.id).join(', ')} | fix: pass --packet ID, or delete one folder`, 'ambiguous');
  return { dir: hits[0].dir, packet: hits[0].packet as PacketJson };
}

export interface NewPacketInput {
  id: string; mode: 'full' | 'hotfix'; branch: string; target: string;
  bead: BeadRead; scope: string[]; set: TemplateSet; modeFiles: string[]; architectDocs: string[];
}

export function createPacket(kgDir: string, input: NewPacketInput): { dir: string; packet: PacketJson; files: string[] } {
  if (!SLUG.test(input.id)) throw new PacketLookupError(`packet id "${input.id}" must be lower-case letters, digits, "-", "." or "_"`, 'none');
  const dir = join(packetsDir(kgDir), input.id);
  if (existsSync(dir)) throw new PacketLookupError(`packet ${input.id} exists`, 'ambiguous');
  const claim = listPackets(kgDir).find(e => e.packet?.branch === input.branch);
  if (claim) throw new PacketLookupError(`branch ${input.branch} already has packet ${claim.id}`, 'ambiguous');
  const now = new Date().toISOString();
  const packet: PacketJson = {
    schema: 'kg-pr-packet/1', id: input.id, title: input.bead.title, mode: input.mode,
    branch: input.branch, origin_branch: input.branch, origin_diff_hashes: [], origin_target: input.target, target: input.target,
    bead: { ref: input.bead.ref, version: input.bead.version, content_sha256: input.bead.contentSha256 },
    scope: input.scope, related: [], claims: [],
    template: { name: input.set.set.name, version: input.set.set.version, files: input.modeFiles, roles_hash: rolesHash(input.set, input.modeFiles) },
    grounding: { kg: 'used', architect_docs: input.architectDocs },
    provenance: {}, change: { url: '', opened_at: '' },
    handed_over: { at: '', diff_hash: '', packet_hash: '', draft: false, ready: { at: '', diff_hash: '', packet_hash: '' } },
    rebinds: [], feedback_marked: [], gate_bypass: [], created_at: now, updated_at: now,
  };
  mkdirSync(dir, { recursive: true });
  writePacket(dir, packet);
  const files: string[] = [];
  for (const name of input.modeFiles) {
    if (name === input.set.set.bead) continue;
    writeFileSync(join(dir, `${name}.md`), renderSkeleton(input.set.roles[name], packet.title));
    files.push(`${name}.md`);
  }
  return { dir, packet, files };
}
```

- [ ] **Step 5: Add `kg pr new` to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`)

Imports:

```ts
import { createPacket, currentBranch, PacketLookupError } from './packet-store.js';
import { readBead } from './bead.js';
import { architectDocFolders, globMatch } from './modules.js';
```

Inside `// <pr-commands>`:

```ts
  new: async (args) => {
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', hotfix: 'bool' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix]');
    const { project, settings } = requireAdopted();
    for (const f of settings.findings) void f; // already printed by requireAdopted
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    const active = activeTemplateSet(project.projectDir, modesSetting);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    const branch = typeof flags.branch === 'string' ? flags.branch : currentBranch(project.projectDir);
    if (!branch) throw new UsageError('HEAD is detached; pass --branch B');
    const target = typeof flags.target === 'string' ? flags.target : String(getSetting(settings, 'pr.target_branch'));
    const remote = String(getSetting(settings, 'pr.remote'));
    let mode: 'full' | 'hotfix' = 'full';
    if (flags.hotfix) {
      const bp = (getSetting(settings, 'pr.hotfix.branch_patterns') as string[]) ?? [];
      const tp = (getSetting(settings, 'pr.hotfix.target_patterns') as string[]) ?? [];
      const t = `${remote}/${target}`;
      if (!bp.some(g => globMatch(g, branch))) out(`hotfix mode refused: branch ${branch} matches no hotfix.branch_patterns (${bp.join(', ')}); the packet is created in full mode`);
      else if (!tp.some(g => globMatch(g, t))) out(`hotfix mode refused: ${t} matches no hotfix.target_patterns (${tp.length ? tp.join(', ') : 'empty: name the branches hotfixes are cut from in .knowledge-graph/settings.json'}); the packet is created in full mode`);
      else mode = 'hotfix';
    }
    const { bead, info } = await readBead(project, flags.bead);
    for (const l of info) err(l);
    if (!bead) { out(`B1 packet.json: bead ${flags.bead} not found | fix: create it with issue_create, or kg pr new --bead <ref>`); return EXIT.NEGATIVE; }
    const modeFiles = effectiveModes(active.set, modesSetting)[mode];
    try {
      const r = createPacket(project.kgDir, {
        id, mode, branch, target, bead, set: active.set, modeFiles,
        scope: typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [],
        architectDocs: architectDocFolders(project.projectDir, (getSetting(settings, 'pr.grounding.architect_docs') as string[]) ?? []),
      });
      out(`created packet ${id} (${mode}) for ${branch} -> ${remote}/${target}, bead ${bead.ref} v${bead.version}`);
      out(`folder: ${r.dir}`);
      for (const f of r.files) out(`  ${f}`);
      return EXIT.OK;
    } catch (e) {
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
```

(Remove the no-op `for (const f of settings.findings) void f;` line if you prefer; `requireAdopted` already printed the F lines.)

- [ ] **Step 6: Run test and type check**

Run: `npx tsx scripts/pr-packet-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 22 passed, 0 failed`, tsc silent.

**Done when:** step 6 succeeds.

---

### Task C2: `kg pr diff-hash` and `kg pr modules`

Spec 4.1, 7.5, 11.1. `kg pr diff-hash [--base REF] [--head REF]` prints the full diff hash on stdout and `base <targetRef> <merge base> head <head>` on stderr; the target is the current branch's packet's `target` when one exists, else `pr.target_branch`; `--base` names T (the ref whose merge base with H is B), as for the validator. `kg pr modules [--diff | --paths P...] [--json]`: per module its id and name, the paths of `module.yaml`, `contract.yaml` and `decisions/`, the matched paths; then the paths no module owns.

**Files:**
- Modify: `src/pr/cli.ts` (handlers `diff-hash`, `modules`) under the CLI lock
- Modify (test): `scripts/pr-packet-test.ts` (append inside the `try`, before the `finally`)

**Depends on:** C1. **Parallel:** yes, beside C3-C12 (only `src/pr/cli.ts` under the lock, and `scripts/pr-packet-test.ts`, which C11 later extends).

- [ ] **Step 1: Append the failing tests**

```ts
  // --- C2: kg pr diff-hash, kg pr modules
  rmSync(join(packetsDir(fx.kgDir), 'twin'), { recursive: true, force: true }); // the broken twin above would stop every lookup
  gitc(fx.root, 'checkout', '-q', 'feat/bulk');
  writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* 500 max */ }\n');
  gitc(fx.root, 'add', '-A'); gitc(fx.root, 'commit', '-q', '-m', 'feature');
  const dh = fx.kg(['pr', 'diff-hash']);
  assert(dh.status === 0 && /^sha256:[0-9a-f]{64}\n$/.test(dh.out) && dh.errOut.includes('base origin/main'), 'diff-hash prints the hash; base and head on stderr', dh.out + dh.errOut);
  const sub = spawnSync(TSX, [CLI, 'pr', 'diff-hash'], { cwd: join(fx.root, 'lib'), env: fx.env, encoding: 'utf-8' });
  assert(sub.stdout === dh.out, 'the same hash from the lib/ subfolder');
  const mods = fx.kg(['pr', 'modules', '--diff', '--json']);
  const mj = JSON.parse(mods.out);
  assert(mods.status === 0 && mj.modules[0]?.id === 'M01' && mj.modules[0].paths.join() === 'lib/export.dart', 'modules --diff maps the changed path to its module', mods.out + mods.errOut);
  const mp = fx.kg(['pr', 'modules', '--paths', 'lib/a.dart', 'README.md']);
  assert(mp.status === 0 && mp.out.includes('M01 Export') && mp.out.includes('docs/architect/M01-export/contract.yaml') && mp.out.includes('unowned: README.md'), 'modules --paths text output', mp.out);
```

Add `import { spawnSync } from 'child_process';`, add `rmSync` to the `fs` import, and extend the fixture import to `import { makePrProject, writeBead, TSX, CLI } from './fixtures/pr-fixture.js';`.

Run: `npx tsx scripts/pr-packet-test.ts`
Expected: FAIL on the four new assertions (unknown subcommands).

- [ ] **Step 2: Add the handlers to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`)

Imports: `import { diffHash, changedPaths } from './diff-hash.js';`, `import { findPacket } from './packet-store.js';` (merge with the existing import line), `import { readModules, mapPaths } from './modules.js';` (merge).

Helper above `type Handler`:

```ts
/** The packet's target when the current branch has one packet, else pr.target_branch. */
function targetOf(ctx: ProjectContext): string {
  try { return findPacket(ctx.project.kgDir, ctx.project.projectDir, {}).packet.target; }
  catch (e) {
    if (e instanceof PacketLookupError && e.kind === 'none') return String(getSetting(ctx.settings, 'pr.target_branch'));
    throw new UsageError((e as Error).message);
  }
}
```

Inside `// <pr-commands>`:

```ts
  'diff-hash': async (args) => {
    const { flags } = parseFlags(args, { base: 'string', head: 'string' });
    const ctx = requireAdopted();
    const d = diffHash(ctx.project.projectDir, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx), {
      base: typeof flags.base === 'string' ? flags.base : undefined, head: typeof flags.head === 'string' ? flags.head : undefined,
    });
    out(d.hash);
    err(`base ${d.range.targetRef} ${d.range.base} head ${d.range.head}`);
    return EXIT.OK;
  },
  modules: async (args) => {
    const { flags, positional } = parseFlags(args, { diff: 'bool', paths: 'bool', json: 'bool' });
    const ctx = requireAdopted();
    let paths: string[];
    if (flags.diff) {
      const d = diffHash(ctx.project.projectDir, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx));
      paths = changedPaths(ctx.project.projectDir, d.range.base, d.range.head);
    } else if (flags.paths) paths = positional;
    else throw new UsageError('usage: kg pr modules --diff | --paths P... [--json]');
    const folders = architectDocFolders(ctx.project.projectDir, (getSetting(ctx.settings, 'pr.grounding.architect_docs') as string[]) ?? []);
    const m = mapPaths(readModules(ctx.project.projectDir, folders), paths);
    if (flags.json) {
      out(JSON.stringify({ modules: m.modules.map(x => ({ id: x.module.id, name: x.module.name, module_yaml: x.module.moduleYaml, contract_yaml: x.module.contractYaml, decisions: x.module.decisionsDir, paths: x.paths })), unowned: m.unowned }, null, 2));
      return EXIT.OK;
    }
    for (const x of m.modules) {
      out(`${x.module.id} ${x.module.name}`);
      out(`  ${x.module.moduleYaml}`); out(`  ${x.module.contractYaml}`); out(`  ${x.module.decisionsDir}`);
      out(`  paths: ${x.paths.join(', ')}`);
    }
    if (m.unowned.length) out(`unowned: ${m.unowned.join(', ')}`);
    return EXIT.OK;
  },
```

- [ ] **Step 3: Run test and type check**

Run: `npx tsx scripts/pr-packet-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed`, tsc silent.

**Done when:** step 3 succeeds.

---

### Task C3: `src/pr/evidence.ts` part 1: capture a run, record a manual check, add a hotfix claim

Spec 7.4 (run record; id = `r-` + first 8 hex of the SHA-256 of the canonical JSON of the record without `id`; a manual check has `steps`, `observed`, `by` instead of `command`, `output_*`, `tail`, and `exit_code` 0 held / 1 not held), 9.2 (`kg pr evidence run [--row IDS] [--allow-dirty] -- CMD...`: refuse a dirty tree outside the KG data paths unless `--allow-dirty`, which marks the run `dirty: true`; compute the diff hash; run the command with the terminal's own stdout and stderr copied to `runs/<id>.log`; write `runs/<id>.json` with the last `evidence.tail_lines` lines; while the packet sits on its origin branch add the diff hash to `origin_diff_hashes`; exit with the command's exit code), `manual --row IDS` (refused when stdin is not a terminal), `claim "<text>"` (next `H-n`, the prefix read from the evidence table's `claim_id_prefix`). `kg_version` = `getRuntimeVersion()` (`src/version.ts`). The tee to the terminal is a callback, so `evidence.ts` itself prints nothing (rule 8).

Pinned (index, assumption 3): the record's `command` is the argv joined by spaces, each argument quoted with `JSON.stringify` when it holds anything but letters, digits and `_/.=:,+@%-`; a program that cannot start is recorded with exit code 127 and its error as output.

**Files:**
- Create: `src/pr/evidence.ts`
- Modify: `src/pr/packet-store.ts` (add `OpenError`, `openPacket`)
- Modify: `src/pr/cli.ts` (handler `evidence` with `run`, `manual`, `claim`) under the CLI lock
- Test: `scripts/pr-evidence-test.ts`

**Depends on:** C1. **Parallel:** with C2 only.

- [ ] **Step 1: Write the failing test** `scripts/pr-evidence-test.ts` (C4 appends the sync part)

```ts
#!/usr/bin/env npx tsx
/** Evidence capture (spec 7.4, 9.2; tests 14.3 "Evidence"). Scratch repos; real `make`, `true`, `false`. */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync } from 'fs';
import { join } from 'path';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { loadLedger, recordId } from '../src/pr/evidence.js';
import { packetsDir } from '../src/pr/packet-store.js';
import { canonicalJson } from '../src/pr/diff-hash.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ shared: { evidence: { tail_lines: 2 } } });
try {
  writeBead(fx.kgDir, 'upcozm-ev00001', 'Bulk export', '# Problem\nSlow.');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/ev');
  writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void x() {}\n'); commitAll(fx.root, 'feature');
  fx.kg(['pr', 'new', 'ev', '--bead', 'upcozm-ev00001']);
  const dir = join(packetsDir(fx.kgDir), 'ev');
  const packet = () => JSON.parse(readFileSync(join(dir, 'packet.json'), 'utf-8'));

  const ok = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1,EV-3', '--', 'true']);
  assert(ok.status === 0, 'a passing command: exit 0', ok.errOut);
  const bad = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'false']);
  assert(bad.status === 1, 'kg exits with the command exit code (1)');
  let ledger = loadLedger(dir);
  assert(ledger.records.length === 2 && ledger.bad.length === 0, 'two records, none bad');
  const rTrue = ledger.records.find(r => r.command === 'true');
  const rFalse = ledger.records.find(r => r.command === 'false');
  assert(rTrue?.exit_code === 0 && rFalse?.exit_code === 1, 'exit codes 0 and 1 recorded');
  assert(rTrue?.rows.join() === 'EV-1,EV-3' && /^r-[0-9a-f]{8}$/.test(rTrue.id) && rTrue.dirty === false && /^sha256:/.test(rTrue.diff_hash), 'rows, id form, clean, diff hash');
  assert(rTrue?.schema === 'kg-pr-run/1' && rTrue.kind === 'run' && typeof rTrue.kg_version === 'string' && rTrue.head_sha.length === 40, 'schema, kind, kg_version, head sha');
  assert(packet().origin_diff_hashes.includes(rTrue?.diff_hash), 'on the origin branch the diff hash joins origin_diff_hashes');

  // tail and log
  fx.kg(['pr', 'evidence', 'run', '--', 'sh', '-c', 'echo one; echo two; echo three']);
  const rEcho = loadLedger(dir).records.find(r => r.command.startsWith('sh'));
  assert(rEcho?.tail === 'two\nthree' && rEcho.rows.length === 0, 'tail keeps evidence.tail_lines lines; no --row proves nothing', JSON.stringify(rEcho));
  assert(readFileSync(join(dir, 'runs', `${rEcho?.id}.log`), 'utf-8') === 'one\ntwo\nthree\n', 'the .log file holds the whole output');
  assert(rEcho?.command === 'sh -c "echo one; echo two; echo three"', 'command quoting', rEcho?.command);

  // dirty tree
  writeFileSync(join(fx.root, 'scratch.txt'), 'x\n');
  const dirty = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'true']);
  assert(dirty.status === 2 && dirty.errOut.includes('--allow-dirty'), 'a dirty tree is refused (exit 2)');
  const allowed = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--allow-dirty', '--', 'true']);
  assert(allowed.status === 0 && loadLedger(dir).records.some(r => r.dirty), '--allow-dirty runs and records dirty: true');
  unlinkSync(join(fx.root, 'scratch.txt'));
  mkdirSync(join(fx.kgDir, 'sync'), { recursive: true });
  writeFileSync(join(fx.kgDir, 'sync', 'x.json'), '{}');
  assert(fx.kg(['pr', 'evidence', 'run', '--', 'true']).status === 0, 'a change only under .knowledge-graph/sync/ is not dirty');

  // record ids: canonical JSON, tamper evidence
  ledger = loadLedger(dir);
  const f = join(dir, 'runs', `${rTrue?.id}.json`);
  const rec = JSON.parse(readFileSync(f, 'utf-8'));
  const reordered = Object.fromEntries(Object.entries(rec).reverse());
  writeFileSync(f, JSON.stringify(reordered, null, 4));
  assert(loadLedger(dir).bad.length === 0 && recordId(reordered) === rec.id, 'the id does not depend on key order or spacing');
  assert(canonicalJson(reordered) === canonicalJson(rec), 'canonical JSON equal');
  writeFileSync(f, JSON.stringify({ ...rec, exit_code: 1 }, null, 2));
  assert(loadLedger(dir).bad.some(b => b.reason.includes('does not match its id')), 'an exit code edited by hand breaks the id');
  writeFileSync(f, JSON.stringify(rec, null, 2));

  // manual needs a terminal; claims
  const man = fx.kg(['pr', 'evidence', 'manual', '--row', 'EV-4'], 'steps\nseen\ny\nKiet\n');
  assert(man.status === 2 && man.errOut.includes('terminal'), 'manual with stdin not a terminal is refused (exit 2)');
  assert(readdirSync(join(dir, 'runs')).filter(n => n.endsWith('.json')).length === loadLedger(dir).records.length, 'and wrote no record');
  const c1 = fx.kg(['pr', 'evidence', 'claim', 'Login no longer crashes']);
  const c2 = fx.kg(['pr', 'evidence', 'claim', 'Token refresh retried once']);
  assert(c1.out.trim() === 'H-1' && c2.out.trim() === 'H-2' && packet().claims.map((c: { id: string }) => c.id).join() === 'H-1,H-2', 'claims get H-1, H-2 and are stored');
} finally {
  fx.cleanup();
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-evidence-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/evidence.js'`.

- [ ] **Step 3: Add `OpenError` and `openPacket` to `src/pr/packet-store.ts`** (C4 adds the model, C5 adds K2)

```ts
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, getSetting, SettingsError, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type SetCheck } from './templates.js';

/** A command cannot go on: print `lines`, exit with `exitCode` (2 usage/config, 4 template). */
export class OpenError extends Error {
  constructor(message: string, public exitCode: number, public lines: string[]) { super(message); }
}

export interface OpenOptions {
  root: string; packetId?: string; branch?: string; sessionId?: string;
  userFile?: string; env?: NodeJS.ProcessEnv; check?: SetCheck;
}

export interface Opened {
  project: ProjectInfo; settings: LoadedSettings; set: TemplateSet; modes: Record<string, string[]>;
  modeFiles: string[]; dir: string; packet: PacketJson;
  /** F2 lines and info lines for stderr. */
  notes: string[];
}

export async function openPacket(o: OpenOptions): Promise<Opened> {
  const project = discoverProject(o.root);
  if (!project) throw new OpenError('no project', 2, ['no .knowledge-graph/ up to the git top level | fix: kg init, then kg pr setup']);
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env }); }
  catch (e) { if (e instanceof SettingsError) throw new OpenError(e.message, 2, [e.message]); throw e; }
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) throw new OpenError('settings refused', 2, fatal.map(f => f.message));
  if (!settings.adopted) throw new OpenError('not adopted', 2, ['this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg pr setup']);
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(project.projectDir, modesSetting, o.check);
  if (!active.set) throw new OpenError('template set unusable', 4, active.k1);
  let found: { dir: string; packet: PacketJson };
  try { found = findPacket(project.kgDir, project.projectDir, { id: o.packetId, branch: o.branch }); }
  catch (e) { if (e instanceof PacketLookupError) throw new OpenError(e.message, 2, [`packet: ${e.message}`]); throw e; }
  const modes = effectiveModes(active.set, modesSetting);
  return {
    project, settings, set: active.set, modes, modeFiles: modes[found.packet.mode] ?? [],
    dir: found.dir, packet: found.packet,
    notes: [...settings.findings.map(f => f.message), ...active.info],
  };
}
```

("No packet" is rule S0 of the gate (spec 9.4), which is sub-project 3; here it is a plain lookup error, exit 2.)

- [ ] **Step 4: Implement `src/pr/evidence.ts` (part 1)**

```ts
/**
 * Captured evidence (spec 7.4, 9.2): the run ledger `runs/<id>.json` + `.log`, manual
 * checks, hotfix claims. Part 2 (task C4) adds statuses and the evidence-file sync.
 * Prints nothing: the caller passes `onOutput` to tee a run to the terminal.
 */
import { spawn } from 'child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { canonicalJson, diffHash, isDirty, sha256Hex } from './diff-hash.js';
import { getRuntimeVersion } from '../version.js';
import { writePacket, type PacketJson } from './packet-store.js';

export interface RunRecord {
  schema: 'kg-pr-run/1';
  id: string;
  kind: 'run' | 'manual';
  rows: string[];
  command?: string;
  steps?: string;
  observed?: string;
  by?: string;
  exit_code: number;
  started_at: string;
  duration_ms: number;
  output_sha256?: string;
  output_bytes?: number;
  tail?: string;
  diff_hash: string;
  head_sha: string;
  dirty: boolean;
  kg_version: string;
}

export const RUNS_DIR = 'runs';

export function recordId(rec: Partial<RunRecord> | Record<string, unknown>): string {
  const { id: _drop, ...rest } = rec as Record<string, unknown>;
  void _drop;
  return `r-${sha256Hex(canonicalJson(rest)).slice(0, 8)}`;
}

export interface Ledger { records: RunRecord[]; bad: { file: string; reason: string }[] }

export function loadLedger(packetDir: string): Ledger {
  const dir = join(packetDir, RUNS_DIR);
  const records: RunRecord[] = [];
  const bad: { file: string; reason: string }[] = [];
  if (!existsSync(dir)) return { records, bad };
  for (const name of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    const file = `${RUNS_DIR}/${name}`;
    let rec: RunRecord;
    try { rec = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as RunRecord; }
    catch (e) { bad.push({ file, reason: `does not parse: ${(e as Error).message}` }); continue; }
    if (recordId(rec) !== rec.id || name !== `${rec.id}.json`) { bad.push({ file, reason: 'the record does not match its id (edited after capture)' }); continue; }
    records.push(rec);
  }
  records.sort((a, b) => (a.started_at === b.started_at ? a.id.localeCompare(b.id) : a.started_at.localeCompare(b.started_at)));
  return { records, bad };
}

export function quoteArg(a: string): string {
  return /^[A-Za-z0-9_/.=:,+@%-]+$/.test(a) ? a : JSON.stringify(a);
}

export class DirtyTreeError extends Error {}

export interface CaptureOptions {
  root: string; packetDir: string; packet: PacketJson; remote: string;
  rows: string[]; argv: string[]; allowDirty: boolean; tailLines: number;
  onOutput?: (chunk: Buffer, stream: 'out' | 'err') => void;
}

function saveRecord(packetDir: string, rec: Omit<RunRecord, 'id'>, output?: Buffer): RunRecord {
  const full = { ...rec, id: recordId(rec) } as RunRecord;
  mkdirSync(join(packetDir, RUNS_DIR), { recursive: true });
  writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.json`), `${JSON.stringify(full, null, 2)}\n`);
  if (output) writeFileSync(join(packetDir, RUNS_DIR, `${full.id}.log`), output);
  return full;
}

function noteOriginHash(packetDir: string, packet: PacketJson, hash: string): void {
  if (packet.branch === packet.origin_branch && !packet.origin_diff_hashes.includes(hash)) {
    packet.origin_diff_hashes.push(hash);
    writePacket(packetDir, packet);
  }
}

export async function captureRun(o: CaptureOptions): Promise<{ record: RunRecord; exitCode: number }> {
  if (o.argv.length === 0) throw new Error('no command after --');
  const dirty = isDirty(o.root);
  if (dirty && !o.allowDirty) throw new DirtyTreeError('the working tree has changes outside the KG data folders; commit them, or pass --allow-dirty (such a run never proves a row)');
  const d = diffHash(o.root, o.remote, o.packet.target);
  const started = new Date();
  const chunks: Buffer[] = [];
  const exitCode = await new Promise<number>((resolveExit) => {
    const child = spawn(o.argv[0], o.argv.slice(1), { cwd: o.root, stdio: ['inherit', 'pipe', 'pipe'] });
    child.stdout.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'out'); });
    child.stderr.on('data', (c: Buffer) => { chunks.push(c); o.onOutput?.(c, 'err'); });
    child.on('error', (e) => { const b = Buffer.from(`${e.message}\n`); chunks.push(b); o.onOutput?.(b, 'err'); resolveExit(127); });
    child.on('close', (code, signal) => resolveExit(code ?? (signal ? 128 : 1)));
  });
  const output = Buffer.concat(chunks);
  const lines = output.toString('utf-8').replace(/\n$/, '').split('\n');
  const tail = o.tailLines > 0 && output.length > 0 ? lines.slice(-o.tailLines).join('\n') : '';
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'run', rows: o.rows, command: o.argv.map(quoteArg).join(' '),
    exit_code: exitCode, started_at: started.toISOString(), duration_ms: Math.round(Date.now() - started.getTime()),
    output_sha256: sha256Hex(output), output_bytes: output.length, tail,
    diff_hash: d.hash, head_sha: d.range.head, dirty, kg_version: getRuntimeVersion(),
  }, output);
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return { record, exitCode };
}

export function recordManual(o: { root: string; packetDir: string; packet: PacketJson; remote: string; rows: string[]; steps: string; observed: string; held: boolean; by: string }): RunRecord {
  const d = diffHash(o.root, o.remote, o.packet.target);
  const record = saveRecord(o.packetDir, {
    schema: 'kg-pr-run/1', kind: 'manual', rows: o.rows, steps: o.steps, observed: o.observed, by: o.by,
    exit_code: o.held ? 0 : 1, started_at: new Date().toISOString(), duration_ms: 0,
    diff_hash: d.hash, head_sha: d.range.head, dirty: isDirty(o.root), kg_version: getRuntimeVersion(),
  });
  noteOriginHash(o.packetDir, o.packet, d.hash);
  return record;
}

/** Next `<prefix>-n` claim (spec 12.2); the prefix is the evidence table's `claim_id_prefix`. */
export function addClaim(packetDir: string, packet: PacketJson, text: string, prefix: string): string {
  const max = packet.claims.reduce((m, c) => Math.max(m, Number(c.id.split('-')[1]) || 0), 0);
  const id = `${prefix}-${max + 1}`;
  packet.claims.push({ id, text });
  writePacket(packetDir, packet);
  return id;
}
```

- [ ] **Step 5: Add the `evidence` handler to `src/pr/cli.ts`** (take `/tmp/kg-prcli.lock`)

Imports: `import { createInterface } from 'readline/promises';`, `import { captureRun, recordManual, addClaim, DirtyTreeError } from './evidence.js';`, `import { openPacket, OpenError, type Opened } from './packet-store.js';` (merge), `import { fileDeclaring } from './templates.js';` (merge), `import { git } from './diff-hash.js';` (merge).

Helper above `type Handler`:

```ts
/** openPacket for the cwd; prints notes; OpenError -> its lines and exit code. */
async function open(flags: Record<string, string | boolean>): Promise<Opened | number> {
  try {
    const o = await openPacket({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}
```

Inside `// <pr-commands>`:

```ts
  evidence: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'run') {
      const { flags, rest: argv } = parseFlags(rest, { row: 'string', 'allow-dirty': 'bool', packet: 'string' });
      if (argv.length === 0) throw new UsageError('usage: kg pr evidence run [--row IDS] [--allow-dirty] -- CMD...');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const r = await captureRun({
          root: o.project.projectDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [],
          argv, allowDirty: !!flags['allow-dirty'], tailLines: Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20),
          onOutput: (c, s) => (s === 'out' ? process.stdout : process.stderr).write(c),
        });
        err(`kg pr evidence: recorded ${r.record.id} (exit ${r.exitCode})`);
        return r.exitCode;
      } catch (e) { if (e instanceof DirtyTreeError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'manual') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      if (!process.stdin.isTTY) throw new UsageError('kg pr evidence manual needs a terminal: a person records a manual check');
      if (typeof flags.row !== 'string') throw new UsageError('usage: kg pr evidence manual --row IDS');
      const o = await open(flags); if (typeof o === 'number') return o;
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const steps = (await rl.question('Steps you followed: ')).trim();
      const observed = (await rl.question('What you saw: ')).trim();
      const held = /^y/i.test((await rl.question('Did it hold? [y/n] ')).trim());
      const defaultBy = git(o.project.projectDir, ['config', 'user.name']).stdout.trim();
      const by = (await rl.question(`Your name [${defaultBy}]: `)).trim() || defaultBy;
      rl.close();
      const rec = recordManual({ root: o.project.projectDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')), rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), steps, observed, held, by });
      out(rec.id);
      return EXIT.OK;
    }
    if (sub === 'claim') {
      const { flags, positional } = parseFlags(rest, { packet: 'string' });
      const text = positional.join(' ').trim();
      if (!text) throw new UsageError('usage: kg pr evidence claim "<text>"');
      const o = await open(flags); if (typeof o === 'number') return o;
      const evName = fileDeclaring(o.set, 'evidence_table');
      const table = evName ? (o.set.roles[evName].sections ?? []).find(s => s.table)?.table : undefined;
      if (!table?.claim_id_prefix) throw new UsageError('the evidence table declares no claim_id_prefix');
      out(addClaim(o.dir, o.packet, text, table.claim_id_prefix));
      return EXIT.OK;
    }
    throw new UsageError('usage: kg pr evidence run | manual | claim | sync');
  },
```

- [ ] **Step 6: Run test and type check**

Run: `npx tsx scripts/pr-evidence-test.ts && npx tsc --noEmit -p .`
Expected: `📊 Results: 19 passed, 0 failed`, tsc silent.

**Done when:** step 6 succeeds.

---

### Task C4: `evidence.ts` part 2: row statuses and `kg pr evidence sync`; the parsed packet model; the good-packet fixture

Spec 9.2 ("What counts as proof"; what sync rewrites and what stays the author's), 7.2 (evidence row = the id of an R or EV item, or a claim), 6.4 (`rows_for`, `claim_id_prefix`), 8.6/9.5 (fixed forms). Status of an EV or claim row: the latest record per command (a manual check: per its `steps`) whose `rows` names it; **pass** = at least one and every one has exit 0, a clean tree and the current diff hash; **fail** = one of them, for the current diff hash, has a non-zero exit; else **not_proven**. Status of an R row: from the EV items that serve it directly or through one of its edge cases: pass when all pass (and there is at least one), fail when one fails, else not_proven. Rows: one per item of the `rows_for` roles in document order; when no `rows_for` role is in the mode's files (hotfix), one per claim.

Fixed forms pinned here (index, assumption 3; code-owned, not template text):
- requirement cell `[<id>] <item text or claim text>`; evidence cell of an EV/claim row `run:<id> <command>, exit <n>` or `manual:<id> <by>, exit <n>`, joined by `; `; of an R row its EV ids joined by `, `; status cell the declared word.
- test result section body: line 1 `Diff hash: <hash> (base <remote>/<target> <merge base>, head <head>)`; in hotfix mode line 2 `Bead: <ref>`; then per ledger record (oldest first) `- run:<id> exit <n> at <started_at>: <command>` followed by each tail line indented four spaces, or `- manual:<id> exit <n> at <started_at> by <by>` followed by `    steps: <steps>` and `    seen: <observed>`.
- change line value: `change.url`, else the branch; commit line: the head commit; related line: `<ref> (<relation>)` joined by `, `, or `none`.
- bypass lines at the end of the notes: `- Gate bypassed <at>: <reason> (<command>)`.

**Files:**
- Modify: `src/pr/evidence.ts` (append part 2)
- Modify: `src/pr/packet-store.ts` (append `PacketModel`, `loadPacketModel`, `listDeclOf`)
- Modify: `src/pr/cli.ts` (`evidence sync`) under the CLI lock
- Modify: `scripts/fixtures/pr-fixture.ts` (append `makeGoodPacket`)
- Modify (test): `scripts/pr-evidence-test.ts` (append a second block after the `finally`)

**Depends on:** C3. **Parallel:** with C2 only.

- [ ] **Step 1: Append `loadPacketModel` to `src/pr/packet-store.ts`**

```ts
import { readBead, type BeadRead } from './bead.js';
import { parseFile, type Item, type ParsedFile } from './roles-parse.js';
import { epicText } from './render.js';
import { fileDeclaring, type ListDecl } from './templates.js';

export interface PacketModel {
  bead: BeadRead | null;
  /** By file name; the bead's file is parsed from the bead in full mode; null = absent or empty. */
  files: Record<string, ParsedFile | null>;
  items: Item[];
  byId: Map<string, Item>;
  byRole: Record<string, Item[]>;
  evidenceName: string | null;
  info: string[];
}

export function listDeclOf(set: TemplateSet, role: string): ListDecl | null {
  for (const r of Object.values(set.roles)) for (const s of r.sections ?? []) {
    if (s.role === role && s.list) return s.list;
    for (const p of s.parts ?? []) if (p.role === role && p.list) return p.list;
  }
  return null;
}

export async function loadPacketModel(o: Pick<Opened, 'project' | 'set' | 'modeFiles' | 'dir' | 'packet'>, sessionId?: string): Promise<PacketModel> {
  const info: string[] = [];
  let bead: BeadRead | null = null;
  if (o.packet.bead.ref) {
    const r = await readBead(o.project, o.packet.bead.ref, sessionId);
    bead = r.bead;
    info.push(...r.info);
    if (bead && bead.version !== o.packet.bead.version) info.push(`info: bead is v${bead.version}, the packet was written against v${o.packet.bead.version}`);
    else if (bead && bead.contentSha256 !== o.packet.bead.content_sha256) info.push('info: bead content changed since the packet was written');
  }
  const files: Record<string, ParsedFile | null> = {};
  for (const name of o.modeFiles) {
    const roles = o.set.roles[name];
    if (name === o.set.set.bead) {
      files[name] = o.packet.mode === 'full' && bead ? parseFile(name, epicText(roles, bead.title, bead.description), roles) : null;
      continue;
    }
    const path = join(o.dir, `${name}.md`);
    const text = existsSync(path) ? readFileSync(path, 'utf-8') : '';
    files[name] = text.trim() ? parseFile(name, text, roles) : null;
  }
  const items: Item[] = [];
  for (const name of o.modeFiles) items.push(...(files[name]?.items ?? []));
  const byId = new Map<string, Item>();
  for (const it of items) if (!byId.has(it.id)) byId.set(it.id, it);
  const byRole: Record<string, Item[]> = {};
  for (const it of byId.values()) (byRole[it.role] ??= []).push(it);
  const ev = fileDeclaring(o.set, 'evidence_table');
  return { bead, files, items, byId, byRole, evidenceName: ev && o.modeFiles.includes(ev) ? ev : null, info };
}
```

(`import { readBead, type BeadRead }` replaces the earlier type-only import of `BeadRead`.)

- [ ] **Step 2: Append part 2 to `src/pr/evidence.ts`**

```ts
import { existsSync as exists2 } from 'fs';
import { parseFile, type Item, type ParsedFile, type ParsedSection } from './roles-parse.js';
import { renderSkeleton, tableRow } from './render.js';
import { getSetting } from './settings.js';
import { loadPacketModel, type Opened, type PacketModel } from './packet-store.js';
import type { TableDecl, RoleSection } from './templates.js';

export type RowStatus = 'pass' | 'fail' | 'not_proven';
export interface ExpectedRow { id: string; text: string; derived: boolean; evIds: string[]; proofs: RunRecord[]; status: RowStatus; evidence: string }

export const BYPASS_PREFIX = '- Gate bypassed ';
export const DIFF_LINE = /^Diff hash: (sha256:[0-9a-f]{64}) /;

/** The latest record per command (manual: per steps) whose rows name `id`. */
export function latestProofs(id: string, records: RunRecord[]): RunRecord[] {
  const byKey = new Map<string, RunRecord>();
  for (const r of records) {
    if (!r.rows.includes(id)) continue;
    byKey.set(r.kind === 'run' ? `run:${r.command}` : `manual:${r.steps}`, r); // records are oldest first
  }
  return [...byKey.values()];
}

export function directStatus(proofs: RunRecord[], hash: string): RowStatus {
  if (proofs.some(p => p.diff_hash === hash && p.exit_code !== 0)) return 'fail';
  if (proofs.length > 0 && proofs.every(p => p.exit_code === 0 && !p.dirty && p.diff_hash === hash)) return 'pass';
  return 'not_proven';
}

/** EV items serving requirement `rid` directly or through one of its edge cases. */
export function evidenceFor(rid: string, model: PacketModel): Item[] {
  const edges = (model.byRole.edge_cases ?? []).filter(e => e.refs.includes(rid)).map(e => e.id);
  return (model.byRole.evidence_required ?? []).filter(ev => ev.refs.includes(rid) || ev.refs.some(r => edges.includes(r)));
}

function proofCell(p: RunRecord): string {
  return p.kind === 'run' ? `run:${p.id} ${p.command}, exit ${p.exit_code}` : `manual:${p.id} ${p.by}, exit ${p.exit_code}`;
}

export function evidenceTable(o: Pick<Opened, 'set'>, model: PacketModel): TableDecl | null {
  if (!model.evidenceName) return null;
  return (o.set.roles[model.evidenceName].sections ?? []).find(s => s.table)?.table ?? null;
}

export function computeRows(o: Pick<Opened, 'set' | 'packet'>, model: PacketModel, records: RunRecord[], hash: string): ExpectedRow[] {
  const table = evidenceTable(o, model);
  if (!table) return [];
  const present = (table.rows_for ?? []).filter(role => (model.byRole[role] ?? []).length > 0);
  const direct = (id: string, text: string): ExpectedRow => {
    const proofs = latestProofs(id, records);
    return { id, text, derived: false, evIds: [], proofs, status: directStatus(proofs, hash), evidence: proofs.map(proofCell).join('; ') };
  };
  if (present.length === 0) return o.packet.claims.map(c => direct(c.id, c.text));
  const rows: ExpectedRow[] = [];
  for (const role of table.rows_for ?? []) {
    for (const it of model.byRole[role] ?? []) {
      if (role !== 'requirements') { rows.push(direct(it.id, it.text)); continue; }
      const evs = evidenceFor(it.id, model);
      const st = evs.map(ev => directStatus(latestProofs(ev.id, records), hash));
      const status: RowStatus = st.includes('fail') ? 'fail' : st.length > 0 && st.every(s => s === 'pass') ? 'pass' : 'not_proven';
      rows.push({ id: it.id, text: it.text, derived: true, evIds: evs.map(e => e.id), proofs: evs.flatMap(ev => latestProofs(ev.id, records)), status, evidence: evs.map(e => e.id).join(', ') });
    }
  }
  return rows;
}

export function rowCells(table: TableDecl, row: ExpectedRow, textCells: Record<string, string> = {}): string[] {
  return table.columns.map(c => c.role === 'requirement' ? `[${row.id}] ${row.text}`
    : c.role === 'evidence' ? row.evidence
    : c.role === 'status' ? table.status_words[row.status]
    : textCells[c.header] ?? '');
}

export function renderTestResultBody(o: { hash: string; targetRef: string; base: string; head: string; mode: string; beadRef: string; records: RunRecord[] }): string[] {
  const lines = [`Diff hash: ${o.hash} (base ${o.targetRef} ${o.base}, head ${o.head})`];
  if (o.mode === 'hotfix') lines.push(`Bead: ${o.beadRef}`);
  for (const r of o.records) {
    if (r.kind === 'run') {
      lines.push(`- run:${r.id} exit ${r.exit_code} at ${r.started_at}: ${r.command}`);
      for (const t of (r.tail ?? '').split('\n').filter(x => x.length > 0)) lines.push(`    ${t}`);
    } else {
      lines.push(`- manual:${r.id} exit ${r.exit_code} at ${r.started_at} by ${r.by}`);
      lines.push(`    steps: ${r.steps}`);
      lines.push(`    seen: ${r.observed}`);
    }
  }
  return lines;
}

export function renderRelated(packet: { related: { ref: string; relation: string }[] }): string {
  return packet.related.length ? packet.related.map(r => `${r.ref} (${r.relation})`).join(', ') : 'none';
}

export function bypassLines(packet: { gate_bypass: { at: string; reason: string; command: string }[] }): string[] {
  return packet.gate_bypass.map(b => `${BYPASS_PREFIX}${b.at}: ${b.reason} (${b.command})`);
}

export function sectionOf(pf: ParsedFile, role: string): ParsedSection | undefined {
  return pf.sections.find(s => s.decl.role === role);
}

function trimEndBlank(lines: string[]): string[] {
  const c = [...lines];
  while (c.length && c[c.length - 1].trim() === '') c.pop();
  return c;
}

/** Rewrite the computed parts of the evidence file (spec 9.2) and nothing else. */
export async function syncEvidence(o: Opened, sessionId?: string): Promise<{ path: string; changed: boolean }> {
  const model = await loadPacketModel(o, sessionId);
  const name = model.evidenceName;
  if (!name) throw new Error('no file of this mode declares evidence_table');
  const roles = o.set.roles[name];
  const table = evidenceTable(o, model) as TableDecl;
  const path = join(o.dir, `${name}.md`);
  if (!exists2(path) || readFileSync(path, 'utf-8').trim() === '') writeFileSync(path, renderSkeleton(roles, o.packet.title));
  const before = readFileSync(path, 'utf-8');
  const pf = parseFile(name, before, roles);
  const lines = before.replace(/\r\n/g, '\n').split('\n');
  const d = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target);
  const records = loadLedger(o.dir).records;
  const rows = computeRows(o, model, records, d.hash);
  const edits: { start: number; end: number; lines: string[] }[] = [];

  const partValue: Record<string, string> = { change_ref: o.packet.change.url || o.packet.branch, commit_ref: d.range.head, related: renderRelated(o.packet) };
  for (const p of pf.parts) if (p.role in partValue) edits.push({ start: p.line, end: p.line, lines: [`${p.prefix} ${partValue[p.role]}`] });

  const pt = pf.tables[0];
  if (pt) {
    const textCells = new Map<string, Record<string, string>>();
    for (const r of pt.rows) if (r.id) {
      const keep: Record<string, string> = {};
      table.columns.forEach((c, i) => { if (c.role === 'text') keep[c.header] = r.cells[pt.headers.indexOf(c.header) === -1 ? i : pt.headers.indexOf(c.header)] ?? ''; });
      textCells.set(r.id, keep);
    }
    const start = (pt.separatorLine ?? pt.headerLine) + 1;
    edits.push({ start, end: pt.rows.length ? pt.endLine : start - 1, lines: rows.map(r => tableRow(rowCells(table, r, textCells.get(r.id)))) });
  }

  const tr = sectionOf(pf, 'test_result');
  if (tr) edits.push({ start: tr.headingLine + 1, end: tr.headingLine + tr.body.length, lines: renderTestResultBody({ hash: d.hash, targetRef: d.range.targetRef, base: d.range.base, head: d.range.head, mode: o.packet.mode, beadRef: o.packet.bead.ref, records }) });

  const notes = sectionOf(pf, 'notes');
  if (notes) {
    const kept = trimEndBlank(notes.body.filter(b => !b.text.startsWith(BYPASS_PREFIX)).map(b => b.text));
    edits.push({ start: notes.headingLine + 1, end: notes.headingLine + notes.body.length, lines: [...kept, ...bypassLines(o.packet)] });
  }

  for (const e of edits.sort((a, b) => b.start - a.start)) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines);
  let after = lines.join('\n');
  if (!after.endsWith('\n')) after += '\n';
  if (after !== before) writeFileSync(path, after);
  return { path, changed: after !== before };
}
```

Note: the `existsSync as exists2` alias avoids a duplicate import name if part 1 already imports `existsSync`; merge the two `fs` imports into one line instead if you prefer.

- [ ] **Step 3: Add `evidence sync`** to the `evidence` handler in `src/pr/cli.ts` (lock), before the final `throw`:

```ts
    if (sub === 'sync') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const r = await syncEvidence(o);
      out(r.changed ? `synced ${r.path}` : `unchanged ${r.path}`);
      return EXIT.OK;
    }
```

Import `syncEvidence` from `./evidence.js`.

- [ ] **Step 4: Append `makeGoodPacket` to `scripts/fixtures/pr-fixture.ts`**

```ts
import { createPacket, packetsDir, writePacket, readPacket, openPacket, type RelatedEntry } from '../../src/pr/packet-store.js';
import { readBead } from '../../src/pr/bead.js';
import { effectiveModes, type RoleSection } from '../../src/pr/templates.js';
import { renderDocument, type FillValue, type ItemSpec } from '../../src/pr/render.js';
import { captureRun, syncEvidence, addClaim } from '../../src/pr/evidence.js';

const it = (id: string, text: string, refs: string[] = [], checked?: boolean): ItemSpec => ({ id, text, refs, checked });
export const FIX_TITLE = 'Bulk invoice export';
export const BEAD_REF = 'upcozm-fix0001';
export const HOTFIX_REF = 'upcozm-hot0001';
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
  { title: 'Model', goal: 'Shape the request.', done: 'A request returns an id.', tasks: [it('T-1.1', 'Define the request type.', ['R-3'], true), it('T-1.2', 'Resolve permitted invoices.', ['R-2'], true)] },
  { title: 'Rules', goal: 'Reject bad requests.', done: 'Bad requests fail early.', tasks: [it('T-2.1', 'Enforce the 500 maximum.', ['R-1', 'E-1'], true), it('T-2.2', 'Reject unauthorized invoices.', ['R-2', 'E-2'], true)] },
  { title: 'Jobs', goal: 'Run in the background.', done: 'Jobs finish or fail visibly.', tasks: [it('T-3.1', 'Run the export job.', ['R-4', 'E-3'], true), it('T-3.2', 'Write the audit entry.', ['R-5'], true)] },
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

export interface GoodPacket extends PrProjectFixture { dir: string; id: string; branch: string; target: string; beadRef: string; resync(): Promise<void>; capture(rows: string[], argv: string[], allowDirty?: boolean): Promise<void> }

export interface GoodOptions extends ProjectOptions { mode?: 'full' | 'hotfix'; scope?: string[]; related?: RelatedEntry[]; emptyDiff?: boolean }

export async function makeGoodPacket(opts: GoodOptions = {}): Promise<GoodPacket> {
  const mode = opts.mode ?? 'full';
  const shared = mode === 'hotfix' ? { hotfix: { branch_patterns: ['hotfix/*'], target_patterns: ['origin/env/*'] }, ...(opts.shared ?? {}) } : opts.shared;
  const fx = makePrProject({ ...opts, shared });
  const target = mode === 'hotfix' ? 'env/prod' : 'main';
  const branch = mode === 'hotfix' ? 'hotfix/login' : 'feat/bulk-export';
  if (mode === 'hotfix') { gitc(fx.root, 'branch', target); gitc(fx.root, 'push', '-q', 'origin', target); gitc(fx.root, 'checkout', '-q', '-b', branch, target); }
  else gitc(fx.root, 'checkout', '-q', '-b', branch);
  if (!opts.emptyDiff) { writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* max 500 */ }\n'); commitAll(fx.root, 'feature'); }
  const set = fx.set();
  const beadRef = mode === 'hotfix' ? HOTFIX_REF : BEAD_REF;
  if (mode === 'hotfix') writeBead(fx.kgDir, beadRef, 'Login crash', 'Login crashed on an expired token.');
  else writeBead(fx.kgDir, beadRef, FIX_TITLE, epicDescription(set));
  const project = fx.project();
  const bead = (await readBead(project, beadRef, '')).bead;
  if (!bead) throw new Error('fixture bead not readable');
  const modeFiles = effectiveModes(set, getSetting(fx.settings(), 'pr.gate.modes'))[mode];
  const id = mode === 'hotfix' ? 'login' : 'bulk-export';
  const { dir } = createPacket(fx.kgDir, { id, mode, branch, target, bead, scope: opts.scope ?? [], set, modeFiles, architectDocs: ['docs/architect'] });
  const evName = Object.keys(set.roles).find(n => (set.roles[n].sections ?? []).some(s => s.table)) as string;
  for (const name of modeFiles) {
    if (name === set.set.bead || name === evName) continue;
    writeFileSync(join(dir, `${name}.md`), renderDocument(set.roles[name], bead.title, fixFill, { phases: FIX_PHASES.length }));
  }
  const packet = readPacket(dir);
  packet.related = opts.related ?? [];
  writePacket(dir, packet);
  if (mode === 'full') {
    writeFileSync(join(dir, 'sources.json'), JSON.stringify({
      'BR-2': [{ kind: 'kg', id: '3f2a9c1b', category: 'rule', lifecycle: 'promoted', confidence: 0.82, summary: 'Bulk operations are capped at 500 items' }],
      'AC-1': [{ kind: 'ticket', url: 'https://tracker.example/FT-1149' }],
      'E-2': [{ kind: 'arch', path: 'docs/architect/M01-export/contract.yaml', anchor: 'lifecycle.transitions' }],
      'BR-1': [{ kind: 'human', by: 'Kiet', at: '2026-12-09T03:10:00Z' }],
    }, null, 2));
  } else {
    const claimPrefix = (set.roles[evName].sections ?? []).find(s => s.table)?.table?.claim_id_prefix ?? 'H';
    addClaim(dir, readPacket(dir), 'Login no longer crashes on an expired token', claimPrefix);
  }
  const remote = String(getSetting(fx.settings(), 'pr.remote'));
  const capture = async (rows: string[], argv: string[], allowDirty = false) => {
    await captureRun({ root: fx.root, packetDir: dir, packet: readPacket(dir), remote, rows, argv, allowDirty, tailLines: 2 });
  };
  const resync = async () => {
    const o = await openPacket({ root: fx.root, packetId: id, sessionId: '', userFile: join(fx.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    await syncEvidence(o, '');
  };
  if (mode === 'full') {
    await capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
    await capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
  } else await capture(['H-1'], ['make', 'gate']);
  await resync();
  return { ...fx, dir, id, branch, target, beadRef, resync, capture };
}
```

`openPacket` needs a `sessionId` option only from C5 on (it loads the model); until then the extra property is ignored. (Pass `sessionId: ''` everywhere in tests so the sync folder is used.) Also make the fixture's earlier import of `templates.js` include `type RoleSection` only once; merge imports.

- [ ] **Step 5: Append the failing sync tests** to `scripts/pr-evidence-test.ts`, after the existing `finally` block and before the results line (add `import { makeGoodPacket } from './fixtures/pr-fixture.js';` to the imports, and extend the existing imports to `import { loadLedger, recordId, recordManual } from '../src/pr/evidence.js';` and `import { packetsDir, readPacket } from '../src/pr/packet-store.js';`):

```ts
// --- C4: statuses and sync
{
  const g = await makeGoodPacket();
  try {
    const ev = () => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    const text = ev();
    assert(text.includes('| [R-1] User can export up to 500 invoices. | EV-3 | PASS |'), 'an R row: its EV ids and PASS', text);
    assert(/\| \[EV-1\] Happy-path test `test:test\/export_test.dart::exports selected invoices` \| run:r-[0-9a-f]{8} make gate TEST=test\/export_test.dart, exit 0 \| PASS \|/.test(text), 'an EV row: its proof and PASS');
    assert(/^Diff hash: sha256:[0-9a-f]{64} \(base origin\/main [0-9a-f]{40}, head [0-9a-f]{40}\)$/m.test(text), 'the test result section starts with the Diff hash line');
    assert(text.includes('- PR: feat/bulk-export') && text.includes('- Related: none') && /- Commit: [0-9a-f]{40}/.test(text), 'change line = branch, related = none, commit = head');
    await g.resync();
    assert(ev() === text, 'sync twice changes nothing');

    // a requirement text with | renders one cell
    const out0 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0.replace('Export returns an export id.', 'Export returns an id | a link.'));
    await g.resync();
    assert(ev().includes('| [R-3] Export returns an id \\| a link. | EV-1 | PASS |'), 'a | in an item text is escaped, one cell');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0);
    await g.resync();

    // a commit after the run: rows become not_proven on the next sync
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void changed() {}\n'); commitAll(g.root, 'later');
    await g.resync();
    assert(ev().includes('| EV-3 | NOT_PROVEN |'), 'after a commit the R-1 row is NOT_PROVEN');
    // a failing run fails its row
    await g.capture(['EV-4'], ['make', 'fail']);
    await g.resync();
    assert(/\[EV-4\][^\n]*\| FAIL \|/.test(ev()) && /\[R-4\][^\n]*\| FAIL \|/.test(ev()), 'a failing run for the current diff: EV-4 and R-4 FAIL');
    assert(/- run:r-[0-9a-f]{8} exit 2 at [^:]+:\d\d:\d\d\.\d+Z: make fail/.test(ev()) || /- run:r-[0-9a-f]{8} exit \d+ at .*: make fail/.test(ev()), 'each run is written out in the test result section');
    // a manual check is written out in the test result section (spec 14.3); recorded in-process because the CLI needs a terminal
    recordManual({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], steps: 'Open the export page as a viewer', observed: 'The export button is hidden', held: true, by: 'Kiet' });
    await g.resync();
    assert(/^- manual:r-[0-9a-f]{8} exit 0 at \S+ by Kiet\n {4}steps: Open the export page as a viewer\n {4}seen: The export button is hidden$/m.test(ev()), 'a manual check is written out in the test result section', ev());
  } finally { g.cleanup(); }

  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    const t = readFileSync(join(h.dir, 'EVIDENCE.md'), 'utf-8');
    assert(/\| \[H-1\] Login no longer crashes on an expired token \| run:r-[0-9a-f]{8} make gate, exit 0 \| PASS \|/.test(t), 'hotfix: one row per claim', t);
    assert(/^Bead: upcozm-hot0001$/m.test(t) && /base origin\/env\/prod /.test(t), 'hotfix: the Bead line and the hotfix target');
    // claim adds H-2 and sync renders its row (spec 14.3)
    const c2 = h.kg(['pr', 'evidence', 'claim', 'Token refresh retried once']);
    await h.resync();
    assert(c2.out.trim() === 'H-2' && readFileSync(join(h.dir, 'EVIDENCE.md'), 'utf-8').includes('| [H-2] Token refresh retried once |  | NOT_PROVEN |'), 'hotfix: sync renders a row per claim, H-2 included', c2.out + c2.errOut);
  } finally { h.cleanup(); }
}
```

(`make fail` exits with make's own code 2; the regex accepts any code.)

- [ ] **Step 6: Run, see it fail, implement, run again**

Run: `npx tsx scripts/pr-evidence-test.ts`
Expected before steps 1-4 are in place: FAIL (`makeGoodPacket` / `syncEvidence` missing). After: `0 failed`. Then `npx tsc --noEmit -p .` silent.

**Done when:** `npx tsx scripts/pr-evidence-test.ts` prints `0 failed` and tsc is silent.

---

### Task C5: `src/pr/lint.ts`: the frame, K2, P1-P4, I1, I2, and `kg pr lint`

Spec 9.1 (output line `<RULE> <file>[:<line>] [<item id>]: <reason> | fix: <command or action>`; `info:` lines on stderr; exit 0 / 1 / 4; without `--complete` only what exists; a rule runs only when every role it needs is declared in the mode's files, otherwise an `info:` line), 6.7 (K2 = roles hash differs: exit 4, nothing parsed). Pinned by the index ("cannot be built as written" item 5): a rule whose roles live in a file of the mode that is absent is skipped with `info: <RULE> skipped: <NAME>.md is missing`; `--packet-dir` answers "deferred", exit 2; P4 is `info:` only (16.2) and only under `--complete`.

P2 details: for each declared section of a present file: missing (or fewer than `min` repetitions of a repeating one) -> `P2 <NAME>.md: required section (key <k>) is missing` / `(role <r>)`; a present required section whose body has no non-blank line, or a list section with no item, or a table section with no table -> `... is empty`; a required part with a line prefix that is absent or empty -> `P2 <NAME>.md:<line>: required part (role <r>) is empty` (or `is missing` with no line); a required list part with no item -> `is empty`; out of order (first heading lines not ascending, when `section_order` is `declared`) -> `section (role <r>) is out of the declared order`. A body equal to the declared `none_text` (after removing one surrounding fence) counts as filled. P3: every `<...>` token that occurs in the template's text of that file and also occurs in the packet's file -> `P3 <NAME>.md:<line>: placeholder <token> was not replaced`. I1: each bad item -> `I1 <NAME>.md:<line>: <reason>`; a duplicate id -> `I1 <NAME>.md:<line>: id <id> is used twice (also <file>:<line>)`. I2: each reference that names no item -> `I2 <NAME>.md:<line> <id>: serves <ref>, which does not exist` (not checked when the prefix's role lives in an absent file); a reference to an item of a role not in the list's `serves` -> `... serves <ref>, which a <role> item may not serve`.

**Files:**
- Create: `src/pr/lint.ts`
- Modify: `src/pr/packet-store.ts` (`openPacket`: optional `parse` that checks K2 and loads the model)
- Modify: `src/pr/cli.ts` (handler `lint`) under the CLI lock
- Test: `scripts/pr-lint-test.ts`

**Depends on:** C4. **Parallel:** no (lint lane: C5 -> C6 -> ... -> C10 all touch `lint.ts` / `pr-lint-test.ts`).

- [ ] **Step 1: Write the failing test** `scripts/pr-lint-test.ts` (C7-C10 append mutation cases to the `CASES` array)

```ts
#!/usr/bin/env npx tsx
/**
 * The linter (spec 9.1, tests 14.3): one good packet from the fixture, and one mutation per
 * rule; each mutation must produce its rule's id and no other. In-process (runLint).
 */
import { readFileSync, writeFileSync, unlinkSync, readdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacket, type GoodPacket, type GoodOptions } from './fixtures/pr-fixture.js';
import { runLint, type LintRun } from '../src/pr/lint.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const lint = (g: GoodPacket, complete = true): Promise<LintRun> =>
  runLint({ root: g.root, complete, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
const ids = (r: LintRun) => [...new Set(r.violations.map(v => v.rule))].sort().join(',');
const edit = (g: GoodPacket, file: string, f: (s: string) => string) => writeFileSync(join(g.dir, file), f(readFileSync(join(g.dir, file), 'utf-8')));
const editJson = (g: GoodPacket, file: string, f: (o: any) => void) => { const o = JSON.parse(readFileSync(join(g.dir, file), 'utf-8')); f(o); writeFileSync(join(g.dir, file), JSON.stringify(o, null, 2)); };

interface Case { rule: string; complete?: boolean; opts?: GoodOptions; mutate: (g: GoodPacket) => void | Promise<void>; also?: (r: LintRun) => boolean; note?: string }
const CASES: Case[] = [
  { rule: 'K2', mutate: g => editJson(g, 'packet.json', p => { p.template.roles_hash = 'sha256:' + '0'.repeat(64); }), also: r => r.exitCode === 4 },
  { rule: 'P1', mutate: g => unlinkSync(join(g.dir, 'TODO.md')), also: r => r.violations[0]?.reason.startsWith('missing (mode full requires') === true },
  { rule: 'P2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Text for expected_behavior.\n', '')) },
  { rule: 'P2', note: 'part', mutate: g => edit(g, 'TODO.md', s => s.replace('Goal: Shape the request.', 'Goal:')) },
  { rule: 'P3', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n/, '## 5. Notes\nSee <commit SHA>.\n')) },
  { rule: 'I1', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] An extra requirement. (AC-1)\n## Edge Cases / Failure Cases')), also: r => r.violations[0]?.reason === 'item has no id (expected prefix R)' },
  { rule: 'I1', note: 'duplicate', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('## Edge Cases / Failure Cases', '- [ ] [R-2] Twice. (AC-1)\n## Edge Cases / Failure Cases')) },
  { rule: 'I2', mutate: g => edit(g, 'TODO.md', s => s.replace('Enforce the 500 maximum. (R-1, E-1)', 'Enforce the 500 maximum. (R-1, E-9)')) },
  { rule: 'I2', note: 'role', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1)', 'Boundary test `test:test/export_test.dart::rejects 501 invoices` (R-1, E-1, BR-2)')) },
];

const good = await makeGoodPacket();
try {
  const r = await lint(good);
  assert(r.exitCode === 0 && r.violations.length === 0, 'the good packet lints clean with --complete', r.violations.map(v => v.rule + ' ' + v.reason).join('; '));
  assert(r.info.some(l => l.startsWith('info: bead read from the sync folder')), 'info: the bead came from the sync folder');
  assert(r.info.some(l => l.startsWith('info: P4 ')), 'info only: P4 for unstamped slots under --complete');
} finally { good.cleanup(); }

for (const c of CASES) {
  const g = await makeGoodPacket(c.opts);
  try {
    await c.mutate(g);
    const r = await lint(g, c.complete ?? true);
    const label = `${c.rule}${c.note ? ` (${c.note})` : ''}`;
    assert(ids(r) === c.rule && (c.also ? c.also(r) : true), `${label}: exactly ${c.rule}`, `got [${ids(r)}] ${r.violations.map(v => `${v.rule} ${v.file}:${v.line ?? ''} ${v.item ?? ''} ${v.reason}`).join(' / ')}`);
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it, see it fail**

Run: `npx tsx scripts/pr-lint-test.ts`
Expected: FAIL: `Cannot find module '../src/pr/lint.js'`.

- [ ] **Step 3: Extend `openPacket` in `src/pr/packet-store.ts`**

Add to `OpenOptions`: `parse?: boolean`. Add to `Opened`: `model: PacketModel | null`. At the end of `openPacket`, replace the `return { ... }` by:

```ts
  const opened: Opened = {
    project, settings, set: active.set, modes, modeFiles: modes[found.packet.mode] ?? [],
    dir: found.dir, packet: found.packet, model: null,
    notes: [...settings.findings.map(f => f.message), ...active.info],
  };
  if (o.parse) {
    const now = rolesHash(active.set, found.packet.template.files);
    if (now !== found.packet.template.roles_hash) {
      throw new OpenError('K2', 4, [`K2 packet.json: written with roles ${found.packet.template.roles_hash.replace(/^sha256:/, '').slice(0, 12)}, the active set is ${now.replace(/^sha256:/, '').slice(0, 12)} | fix: edit the files to the active templates, then set template to the output of kg pr templates show --json`]);
    }
    opened.model = await loadPacketModel(opened, o.sessionId);
  }
  return opened;
```

In `syncEvidence` (C4, `src/pr/evidence.ts`) replace `const model = await loadPacketModel(o, sessionId);` by `const model = o.model ?? await loadPacketModel(o, sessionId);` (the model is loaded once when the caller opened with `parse`). In `makeGoodPacket` (`scripts/fixtures/pr-fixture.ts`), make `resync` pass `parse: true` to `openPacket`. The `open` helper of `src/pr/cli.ts` stays without `parse` (its `model` is null, so `evidence sync` loads the model itself).

- [ ] **Step 4: Implement `src/pr/lint.ts` (frame and the rules of this task)**

```ts
/**
 * The linter (spec 9.1): deterministic, no model, no daemon. Pure rule functions over an
 * opened packet; runLint is what `kg pr lint`, `kg pr status` and the tests call.
 */
import { diffHash, type DiffHash } from './diff-hash.js';
import { getSetting } from './settings.js';
import { fileDeclaring, type RolesFile, type TemplateSet } from './templates.js';
import { sectionName, type Item, type ParsedFile } from './roles-parse.js';
import { openPacket, OpenError, listDeclOf, type Opened, type PacketModel } from './packet-store.js';

export interface Violation { rule: string; file: string; line?: number; item?: string; reason: string; fix?: string }

export function formatViolation(v: Violation): string {
  return `${v.rule} ${v.file}${v.line ? `:${v.line}` : ''}${v.item ? ` ${v.item}` : ''}: ${v.reason}${v.fix ? ` | fix: ${v.fix}` : ''}`;
}

export interface LintRun { exitCode: number; violations: Violation[]; info: string[]; lines: string[] }

/** Roles each rule needs; "a|b" = any of. Rules not listed need no role. */
export const RULE_NEEDS: Record<string, string[]> = {
  C1: ['acceptance_criteria', 'requirements'], C3: ['business_rules', 'requirements'], C4: ['requirements', 'evidence_required'],
  C5: ['tasks', 'requirements'], C6: ['evidence_table'], G3: ['business_rules|requirements'],
  X3: ['evidence_table'], X4: ['evidence_table'], X5: ['evidence_table'],
  E1: ['evidence_table'], E2: ['evidence_table'], E3: ['evidence_table', 'reproduce_failure'], E4: ['tasks', 'evidence_table'],
  E5: ['tasks'], E6: ['summary'], E7: ['evidence_table', 'notes'],
};

export interface Ctx {
  o: Opened; model: PacketModel; complete: boolean; diff: DiffHash | null;
  v: Violation[]; info: string[];
}

const label = (name: string) => `${name}.md`;

/** The mode file declaring `role`, or null. */
function fileOfRole(o: Opened, role: string): string | null {
  const f = fileDeclaring(o.set, role);
  return f && o.modeFiles.includes(f) ? f : null;
}

/** Skip (with an info line) when a needed role is undeclared in the mode or its file is absent. */
export function canRun(ctx: Ctx, rule: string): boolean {
  for (const need of RULE_NEEDS[rule] ?? []) {
    const options = need.split('|');
    const files = options.map(r => fileOfRole(ctx.o, r)).filter((f): f is string => f !== null);
    if (files.length === 0) { ctx.info.push(`info: ${rule} skipped: no file of mode ${ctx.o.packet.mode} declares ${options.join(' or ')}`); return false; }
    if (!files.some(f => ctx.model.files[f])) { ctx.info.push(`info: ${rule} skipped: ${label(files[0])} is missing`); return false; }
  }
  return true;
}

/** For `kg pr templates check` (task C6): rules that never run in a mode for lack of a role. */
export function skippedRules(set: TemplateSet, mode: string, modeFiles: string[]): string[] {
  const declared = new Set<string>();
  for (const f of modeFiles) for (const s of set.roles[f]?.sections ?? []) { declared.add(s.role); for (const p of s.parts ?? []) declared.add(p.role); }
  const lines: string[] = [];
  for (const [rule, needs] of Object.entries(RULE_NEEDS)) {
    const missing = needs.filter(n => !n.split('|').some(r => declared.has(r)));
    if (missing.length) lines.push(`info: ${rule} will not run in mode ${mode}: no file declares ${missing.join(', ')}`);
  }
  return lines;
}

// ---------- P2 / P3 / I1 / I2: also used by T6 on the template examples ----------

const stripFence = (lines: string[]): string => {
  const t = lines.map(l => l.trim()).filter(Boolean);
  if (t.length >= 2 && t[0].startsWith('```') && t[t.length - 1] === '```') return t.slice(1, -1).join('\n');
  return t.join('\n');
};

export function checkStructure(pf: ParsedFile, roles: RolesFile): Violation[] {
  const v: Violation[] = [];
  const f = pf.label;
  const firsts: { decl: string; at: number }[] = [];
  for (const decl of roles.sections ?? []) {
    const name = decl.role === 'section' ? `key ${decl.key}` : `role ${decl.role}`;
    const found = pf.sections.filter(s => s.decl === decl);
    const min = decl.repeat ? (decl.min ?? 1) : 1;
    if (found.length < min) { if (decl.required) v.push({ rule: 'P2', file: f, reason: `required section (${name}) is missing` }); continue; }
    firsts.push({ decl: name, at: found[0].headingLine });
    for (const s of found) {
      const body = s.body.filter(b => b.text.trim()).map(b => b.text);
      const isNone = decl.none_text !== undefined && stripFence(body) === decl.none_text;
      const sectItems = pf.items.filter(i => i.role === decl.role && i.line > s.headingLine && i.line <= s.headingLine + s.body.length);
      const sectBad = pf.badItems.filter(b => b.line > s.headingLine && b.line <= s.headingLine + s.body.length);
      const empty = !isNone && (body.length === 0 || (decl.list && sectItems.length === 0 && sectBad.length === 0) || (decl.table && !pf.tables.some(t => t.headerLine > s.headingLine && t.headerLine <= s.headingLine + s.body.length)));
      if (decl.required && empty) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required section (${name}) is empty` });
      for (const p of decl.parts ?? []) {
        if (!p.required) continue;
        if (p.line_prefix) {
          const part = pf.parts.find(x => x.role === p.role && x.line > s.headingLine && x.line <= s.headingLine + s.body.length);
          if (!part) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required part (role ${p.role}) is missing` });
          else if (!part.value) v.push({ rule: 'P2', file: f, line: part.line, reason: `required part (role ${p.role}) is empty` });
        } else if (p.list) {
          const n = pf.items.filter(i => i.role === p.role && i.line > s.headingLine && i.line <= s.headingLine + s.body.length).length
            + pf.badItems.filter(b => b.role === p.role && b.line > s.headingLine && b.line <= s.headingLine + s.body.length).length;
          if (n === 0) v.push({ rule: 'P2', file: f, line: s.headingLine, reason: `required part (role ${p.role}) is empty` });
        }
      }
    }
  }
  if ((roles.section_order ?? 'declared') === 'declared') {
    for (let i = 1; i < firsts.length; i++) if (firsts[i].at < firsts[i - 1].at) v.push({ rule: 'P2', file: f, line: firsts[i].at, reason: `section (${firsts[i].decl}) is out of the declared order` });
  }
  return v;
}

export function checkPlaceholders(pf: ParsedFile, templateText: string): Violation[] {
  const tokens = [...new Set(templateText.match(/<[^<>\n]+>/g) ?? [])];
  const v: Violation[] = [];
  pf.lines.forEach((l, i) => { for (const t of tokens) if (l.includes(t)) v.push({ rule: 'P3', file: pf.label, line: i + 1, reason: `placeholder ${t} was not replaced` }); });
  return v;
}

/** I1 over every parsed file; I2 with `present(role)` telling whether a role's file is there. */
export function checkIds(files: ParsedFile[], set: TemplateSet, present: (role: string) => boolean): Violation[] {
  const v: Violation[] = [];
  const seen = new Map<string, Item>();
  for (const pf of files) {
    for (const b of pf.badItems) v.push({ rule: 'I1', file: pf.label, line: b.line, reason: b.reason });
    for (const it of pf.items) {
      const first = seen.get(it.id);
      if (first) v.push({ rule: 'I1', file: pf.label, line: it.line, reason: `id ${it.id} is used twice (also ${first.file}:${first.line})` });
      else seen.set(it.id, it);
    }
  }
  const prefixRole = new Map<string, string>();
  for (const r of Object.values(set.roles)) for (const s of r.sections ?? []) {
    if (s.list) prefixRole.set(s.list.id_prefix, s.role);
    for (const p of s.parts ?? []) if (p.list) prefixRole.set(p.list.id_prefix, p.role);
  }
  for (const it of seen.values()) {
    const allowed = listDeclOf(set, it.role)?.serves ?? [];
    for (const ref of it.refs) {
      const target = seen.get(ref);
      if (!target) {
        const role = prefixRole.get(ref.split('-')[0]);
        if (role && !present(role)) continue;
        v.push({ rule: 'I2', file: it.file, line: it.line, item: it.id, reason: `serves ${ref}, which does not exist` });
      } else if (!allowed.includes(target.role)) {
        v.push({ rule: 'I2', file: it.file, line: it.line, item: it.id, reason: `serves ${ref}, which a ${it.role} item may not serve` });
      }
    }
  }
  return v;
}

// ---------- the packet rules ----------

function rulesK2P(ctx: Ctx): void {
  const { o, model } = ctx;
  if (ctx.complete) {
    for (const name of o.modeFiles) {
      if (name === o.set.set.bead) continue;
      if (!model.files[name]) ctx.v.push({ rule: 'P1', file: label(name), reason: `missing (mode ${o.packet.mode} requires ${o.modeFiles.join(', ')})`, fix: 'write it with the kg-pr-flow skill, then kg pr lint' });
    }
  }
  for (const name of o.modeFiles) {
    const pf = model.files[name];
    if (!pf) continue;
    ctx.v.push(...checkStructure(pf, o.set.roles[name]).map(x => ({ ...x, fix: 'write the section, then kg pr lint' })));
    ctx.v.push(...checkPlaceholders(pf, o.set.texts[name] ?? ''));
  }
  if (ctx.complete) {
    for (const name of o.modeFiles) if (!(name in o.packet.provenance)) ctx.info.push(`info: P4 ${label(name)}: nobody is recorded as its writer | fix: kg pr stamp ${name}`);
  }
}

function rulesI(ctx: Ctx): void {
  const files = ctx.o.modeFiles.map(n => ctx.model.files[n]).filter((x): x is ParsedFile => !!x);
  const present = (role: string) => { const f = fileOfRole(ctx.o, role); return !!f && !!ctx.model.files[f]; };
  ctx.v.push(...checkIds(files, ctx.o.set, present));
}

/** Every rule function, in output order. Tasks C7-C10 add theirs here. */
export const RULES: Array<(ctx: Ctx) => void> = [rulesK2P, rulesI];

export function lintOpened(o: Opened, complete: boolean, diff: DiffHash | null): { violations: Violation[]; info: string[] } {
  const ctx: Ctx = { o, model: o.model as PacketModel, complete, diff, v: [], info: [...(o.model?.info ?? [])] };
  for (const rule of RULES) rule(ctx);
  return { violations: ctx.v, info: ctx.info };
}

export interface LintOptions { root: string; packetId?: string; branch?: string; complete: boolean; sessionId?: string; userFile?: string; env?: NodeJS.ProcessEnv }

export async function runLint(lo: LintOptions): Promise<LintRun> {
  let o: Opened;
  try { o = await openPacket({ root: lo.root, packetId: lo.packetId, branch: lo.branch, sessionId: lo.sessionId, userFile: lo.userFile, env: lo.env, parse: true }); }
  catch (e) {
    if (e instanceof OpenError) return { exitCode: e.exitCode, violations: e.exitCode === 4 && e.message === 'K2' ? [{ rule: 'K2', file: 'packet.json', reason: e.lines[0].replace(/^K2 packet\.json: /, '').split(' | fix: ')[0], fix: 'edit the files to the active templates, then set template to the output of kg pr templates show --json' }] : [], info: [], lines: e.lines };
    throw e;
  }
  let diff: DiffHash | null = null;
  const info: string[] = [...o.notes];
  try { diff = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); }
  catch (e) { info.push(`info: no diff hash (${(e as Error).message.split('\n')[0]}); X0 and E2 skipped`); }
  const r = lintOpened(o, lo.complete, diff);
  return { exitCode: r.violations.length ? 1 : 0, violations: r.violations, info: [...info, ...r.info], lines: r.violations.map(formatViolation) };
}

export { sectionName };
```

- [ ] **Step 5: Add `kg pr lint` to `src/pr/cli.ts`** (lock). Import `runLint` from `./lint.js`. Inside `// <pr-commands>`:

```ts
  lint: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', 'packet-dir': 'string', complete: 'bool', json: 'bool' });
    if (flags['packet-dir'] !== undefined) throw new UsageError('--packet-dir is deferred to sub-project 6 (spec 16.2)');
    const r = await runLint({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, complete: !!flags.complete });
    if (flags.json) out(JSON.stringify({ exit: r.exitCode, violations: r.violations, info: r.info, lines: r.lines }, null, 2));
    else { for (const l of r.lines) out(l); for (const l of r.info) err(l); }
    return r.exitCode;
  },
```

- [ ] **Step 6: Run tests and type check**

Run: `npx tsx scripts/pr-lint-test.ts && npx tsx scripts/pr-evidence-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed` twice, tsc silent. If the good packet is not clean, the fixture or a rule is wrong: read the printed violations; fix the rule unless the fixture breaks the rule's spec text.

**Done when:** step 6 succeeds.

---

### Task C6: T6 (the template's own example passes P2, I1, I2) and the skipped-rule `info:` lines of `kg pr templates check`

Spec 6.6 (T6; "It also prints, as `info:` lines, each linter rule that will not run because a role it needs is declared nowhere in a mode's files"), 14.2. T6 runs only when T1-T5 and T8 found nothing (otherwise a broken declaration would fire T6 as well; spec 14.2 wants one rule per broken copy). The example of the set is all of `set.files` read together (the Epic's text includes its title line); P2, I1 and I2 run on it with every role present. Message: `T6 <NAME>.md: example text fails <rule>: <reason>` (for I1: `T6 TODO.md: example text fails I1: item has no id (expected prefix T)`).

**Files:**
- Modify: `src/pr/lint.ts` (add `exampleProblems`, `fullTemplateCheck`)
- Modify: `src/pr/cli.ts` (`templates check` / `show` and `open` pass `fullTemplateCheck`) under the CLI lock
- Modify: `src/pr/packet-store.ts` is NOT changed: `openPacket` already takes `check`; `runLint` passes it (step 3)
- Modify (test): `scripts/pr-templates-test.ts`

**Depends on:** C5. **Parallel:** no.

- [ ] **Step 1: Append the failing tests** to the B4 block of `scripts/pr-templates-test.ts` (add `import { fullTemplateCheck } from '../src/pr/lint.js';`):

```ts
  // --- C6: T6 and skipped-rule info lines
  const fullRules = (dir: string) => {
    const l = loadTemplateSet(dir, 'project');
    return l.set ? [...new Set(fullTemplateCheck(l.set, l.set.set.modes).problems.map(p => p.rule))].sort().join() : 'T1';
  };
  assert(fullRules(shippedTemplatesDir()) === '', 'the shipped set passes T6');
  const t6 = fullRules(copy(d => wr(d, 'TODO.md', rd(d, 'TODO.md').replace('- [ ] [T-1.1] ', '- [ ] '))));
  assert(t6 === 'T6', 'T6: an example item without an id', t6);
  const t6b = fullRules(copy(d => wr(d, 'OUTPUT.md', rd(d, 'OUTPUT.md').replace('(AC-2, BR-2)', '(AC-2, BR-9)'))));
  assert(t6b === 'T6', 'T6: an example reference to a missing item', t6b);
  for (const [rule, ed] of broken) assert(fullRules(copy(ed)) === rule, `${rule} broken copy: T6 stays silent`);
  const info = fullTemplateCheck(set, set.set.modes).info;
  assert(info.some(l => l.startsWith('info: C1 will not run in mode hotfix')), 'info: C1 will not run in hotfix mode (no acceptance_criteria)', info.join('; '));
```

Run: `npx tsx scripts/pr-templates-test.ts`
Expected: FAIL: `fullTemplateCheck` is not exported.

- [ ] **Step 2: Add to `src/pr/lint.ts`**

```ts
import { checkTemplateSet, type TemplateProblem } from './templates.js';
import { parseFile } from './roles-parse.js';

/** T6: the template's own example text (all set files together) passes P2, I1 and I2. */
export function exampleProblems(set: TemplateSet): TemplateProblem[] {
  const files = set.set.files.map(n => parseFile(n, set.texts[n] ?? '', set.roles[n]));
  const v: Violation[] = [];
  set.set.files.forEach((n, i) => v.push(...checkStructure(files[i], set.roles[n])));
  v.push(...checkIds(files, set, () => true));
  return v.map(x => ({ rule: 'T6', file: x.file, reason: `example text fails ${x.rule}: ${x.item ? `${x.item} ` : ''}${x.reason}` }));
}

/** checkTemplateSet, then T6 when nothing else fired, plus the skipped-rule info lines. */
export function fullTemplateCheck(set: TemplateSet, modes: Record<string, string[]>): { problems: TemplateProblem[]; info: string[] } {
  const base = checkTemplateSet(set, modes);
  const info = Object.entries(modes).flatMap(([m, files]) => skippedRules(set, m, files));
  if (base.problems.length) return { problems: base.problems, info };
  return { problems: exampleProblems(set), info };
}
```

In `runLint`, pass `check: fullTemplateCheck` to `openPacket`.

- [ ] **Step 3: Use it in `src/pr/cli.ts`** (lock): in the `templates` handler pass `fullTemplateCheck` as the third argument of both `activeTemplateSet(...)` calls, and in `check --dir` replace `checkTemplateSet(loaded.set, ...)` by `fullTemplateCheck(loaded.set, ...)` and print its `info` lines with `err`. In the `open` helper (C3) pass `check: fullTemplateCheck` to `openPacket`. Import `fullTemplateCheck` from `./lint.js`.

- [ ] **Step 4: Run tests and type check**

Run: `npx tsx scripts/pr-templates-test.ts && npx tsx scripts/pr-lint-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed` twice, tsc silent.

**Done when:** step 4 succeeds.

---

### Task C7: Coverage C1-C6 and bead rules B1, B3, B4

Spec 9.1 (C1-C6 table and examples; "C1 and C3 apply to the items in the packet's scope"; B1, B3, B4 table), 8.5 (scope; `carries` is an unchecked promise), 9.4 (C1 fix line). Messages:
- C1 `C1 <EPIC>.md AC-2: no requirement serves it | fix: add a requirement ending with (AC-2), or take AC-2 out of the packet's scope`
- C2 `C2 OUTPUT.md R-4: serves nothing` (an item of a list with `serves` and no reference)
- C3 `C3 <EPIC>.md BR-3: nothing implements it`
- C4 `C4 OUTPUT.md R-5: no evidence item proves it` / `C4 OUTPUT.md E-2: no evidence item covers it`
- C5 `C5 OUTPUT.md EV-4: no task produces it` (every requirement and every evidence item)
- C6 `C6 EVIDENCE.md: no row for R-3 | fix: kg pr evidence sync` / `C6 EVIDENCE.md:<line>: row R-7 matches no item it should list` / `C6 EVIDENCE.md:<line>: row <cell> has no id` / `C6 EVIDENCE.md:<line>: row R-1 appears twice`
- B1 `B1 packet.json: bead <ref> not found | fix: create it with issue_create, or kg pr new --bead <ref>` (both modes)
- B3 `B3 packet.json: scope names AC-7, which the bead does not have` (full mode, bead parsed)
- B4 `B4 packet.json: AC-3 is outside the scope and no related change carries it | fix: add it to a related entry's carries, or to the scope` (full mode, non-empty scope; acceptance criteria and business rules)

C6's expected rows come from `computeRows` (C4) with any hash (ids do not depend on it).

**Files:**
- Modify: `src/pr/lint.ts` (add `rulesC`, `rulesB`; append to `RULES`)
- Modify (test): `scripts/pr-lint-test.ts` (append to `CASES`)

**Depends on:** C6. **Parallel:** no.

- [ ] **Step 1: Append the failing cases** to `CASES` in `scripts/pr-lint-test.ts`:

```ts
  // C7: coverage and bead rules (fixture graph: see makeGoodPacket in scripts/fixtures/pr-fixture.ts)
  { rule: 'C1', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content += '\n- [AC-3] A third criterion nobody serves.'; writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C2', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('A failed job shows its failure. (R-4)', 'A failed job shows its failure.')) },
  { rule: 'C3', mutate: g => { const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`); const b = JSON.parse(readFileSync(f, 'utf-8')); b.content = b.content.replace('- [BR-3] Audit trail must be preserved.', '- [BR-3] Audit trail must be preserved.\n- [BR-4] A rule nothing implements.'); writeFileSync(f, JSON.stringify(b)); } },
  { rule: 'C4', mutate: g => edit(g, 'OUTPUT.md', s => s.replace('Regression test for the single download (R-4, E-3)', 'Regression test for the single download (R-4)')) },
  { rule: 'C5', mutate: g => edit(g, 'TODO.md', s => s.replace('Define the request type. (R-3)', 'Define the request type. (R-4)')) },
  { rule: 'C6', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/(\| \[R-1\][^\n]*\n)/, '$1| [R-7] An extra row. | EV-1 | PASS |\n')) },
  { rule: 'C6', note: 'missing row', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/\| \[R-2\][^\n]*\n/, '')) },
  { rule: 'B1', mutate: g => editJson(g, 'packet.json', p => { p.bead.ref = 'upcozm-gone000'; }), also: r => r.info.some(l => l.includes('skipped')) },
  { rule: 'B3', opts: { scope: ['AC-1', 'AC-2', 'BR-1', 'BR-2', 'BR-3', 'AC-7'] }, mutate: () => {} },
  { rule: 'B4', opts: { scope: ['AC-1', 'BR-1'] }, mutate: () => {} },
  { rule: 'P1', note: 'skip info', mutate: g => unlinkSync(join(g.dir, 'TODO.md')), also: r => r.info.some(l => l.startsWith('info: C5 skipped: TODO.md is missing')) },
```

And a scope test after the `for (const c of CASES)` loop:

```ts
// scope: an unscoped criterion without a requirement is not C1; a carried one passes B4
{
  const g = await makeGoodPacket({ scope: ['AC-1', 'BR-1', 'BR-2', 'BR-3'], related: [{ ref: 'feat/bulk-later', relation: 'follows', carries: ['AC-2'] }] });
  try {
    const f = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
    const b = JSON.parse(readFileSync(f, 'utf-8')); b.content += '\n- [AC-3] Out of scope here.'; writeFileSync(f, JSON.stringify(b));
    editJson(g, 'packet.json', p => { p.related[0].carries.push('AC-3'); });
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 0, 'scope: unscoped AC-3 without a requirement is not C1, and B4 passes when a related entry carries it', r.lines.join('; '));
  } finally { g.cleanup(); }
}
```

(Explanation of the fixture graph that keeps each mutation single: E-3 serves only R-4, which EV-1 proves directly, so dropping E-3's reference is C2 only; EV-4 is the only evidence item covering E-3, so dropping E-3 from EV-4 is C4 only; R-3 is served only by T-1.1. B1: with the bead gone, C1, C3, B3 and B4 are skipped with `info:` lines and I2 does not check references to Epic ids.)

Run: `npx tsx scripts/pr-lint-test.ts`
Expected: the new cases FAIL (no such rules yet).

- [ ] **Step 2: Add the rules to `src/pr/lint.ts`**

```ts
import { computeRows, evidenceFor } from './evidence.js';

const inScope = (o: Opened, id: string) => o.packet.scope.length === 0 || o.packet.scope.includes(id);

function rulesC(ctx: Ctx): void {
  const { o, model } = ctx;
  const R = model.byRole.requirements ?? [];
  const E = model.byRole.edge_cases ?? [];
  const EV = model.byRole.evidence_required ?? [];
  const T = model.byRole.tasks ?? [];
  if (canRun(ctx, 'C1')) for (const ac of model.byRole.acceptance_criteria ?? []) {
    if (inScope(o, ac.id) && !R.some(r => r.refs.includes(ac.id))) ctx.v.push({ rule: 'C1', file: ac.file, item: ac.id, reason: 'no requirement serves it', fix: `add a requirement ending with (${ac.id}), or take ${ac.id} out of the packet's scope` });
  }
  for (const it of model.byId.values()) {
    if ((listDeclOf(o.set, it.role)?.serves ?? []).length && it.refs.length === 0) ctx.v.push({ rule: 'C2', file: it.file, item: it.id, reason: 'serves nothing' });
  }
  if (canRun(ctx, 'C3')) for (const br of model.byRole.business_rules ?? []) {
    if (inScope(o, br.id) && !R.some(r => r.refs.includes(br.id))) ctx.v.push({ rule: 'C3', file: br.file, item: br.id, reason: 'nothing implements it' });
  }
  if (canRun(ctx, 'C4')) {
    for (const r of R) if (evidenceFor(r.id, model).length === 0) ctx.v.push({ rule: 'C4', file: r.file, item: r.id, reason: 'no evidence item proves it' });
    for (const e of E) if (!EV.some(ev => ev.refs.includes(e.id))) ctx.v.push({ rule: 'C4', file: e.file, item: e.id, reason: 'no evidence item covers it' });
  }
  if (canRun(ctx, 'C5')) for (const x of [...R, ...EV]) {
    if (!T.some(t => t.refs.includes(x.id))) ctx.v.push({ rule: 'C5', file: x.file, item: x.id, reason: 'no task produces it' });
  }
  if (canRun(ctx, 'C6') && model.evidenceName) {
    const pf = model.files[model.evidenceName];
    const table = pf?.tables[0];
    const f = label(model.evidenceName);
    const expected = computeRows(o, model, [], '').map(r => r.id);
    const seen = new Set<string>();
    for (const row of table?.rows ?? []) {
      if (!row.id) { ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row "${row.cells[0] ?? ''}" has no id` }); continue; }
      if (seen.has(row.id)) ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row ${row.id} appears twice` });
      else if (!expected.includes(row.id)) ctx.v.push({ rule: 'C6', file: f, line: row.line, reason: `row ${row.id} matches no item it should list` });
      seen.add(row.id);
    }
    for (const id of expected) if (!seen.has(id)) ctx.v.push({ rule: 'C6', file: f, reason: `no row for ${id}`, fix: 'kg pr evidence sync' });
  }
}

function rulesB(ctx: Ctx): void {
  const { o, model } = ctx;
  if (!o.packet.bead.ref || !model.bead) {
    ctx.v.push({ rule: 'B1', file: 'packet.json', reason: `bead ${o.packet.bead.ref || '(none)'} not found`, fix: 'create it with issue_create, or kg pr new --bead <ref>' });
    if (o.packet.mode === 'full') ctx.info.push('info: B3 B4 C1 C3 skipped: the bead cannot be read');
    return;
  }
  if (o.packet.mode !== 'full') return;
  const epic = model.files[o.set.set.bead];
  if (!epic) return;
  const epicIds = new Set(epic.items.map(i => i.id));
  for (const id of o.packet.scope) if (!epicIds.has(id)) ctx.v.push({ rule: 'B3', file: 'packet.json', reason: `scope names ${id}, which the bead does not have` });
  if (o.packet.scope.length) {
    const carried = new Set(o.packet.related.flatMap(r => r.carries));
    for (const it of epic.items) {
      if (it.role !== 'acceptance_criteria' && it.role !== 'business_rules') continue;
      if (!o.packet.scope.includes(it.id) && !carried.has(it.id)) ctx.v.push({ rule: 'B4', file: 'packet.json', reason: `${it.id} is outside the scope and no related change carries it`, fix: "add it to a related entry's carries, or to the scope" });
    }
  }
}
```

Change `RULES` to `[rulesK2P, rulesI, rulesC, rulesB]`. When B1 fires, `model.files[EPIC]` is null, so C1/C3 `canRun` already skip with `<EPIC>.md is missing`; I2 skips references to Epic ids (`present` is false).

- [ ] **Step 3: Run tests and type check**

Run: `npx tsx scripts/pr-lint-test.ts && npx tsc --noEmit -p .`
Expected: `0 failed`, tsc silent.

**Done when:** step 3 succeeds.

---

### Task C8: Grounding G2 and G3

Spec 9.1 (G2, G3), 7.3 (`sources.json` shape; `kind` is `kg`, `life`, `arch`, `ticket` or `human`), 11.1 (trust rule; `grounding.min_confidence`), 11.1 last paragraph (`grounding.kg` `empty` / `unavailable` printed as `info:`). `sources.json` is optional. Well-formed per kind: `kg` needs `id` (string), `category` (string), `lifecycle` (string), `confidence` (number); `life` needs `id`; `arch` needs `path` and the path must exist in the checkout (project root); `ticket` needs `url`; `human` needs `by` and `at`. G3: a business rule or requirement with a `kg` source whose lifecycle is `hypothesis` or `refuted` or whose confidence is below `grounding.min_confidence`, and no `human` source on the same item.

Messages: `G2 sources.json: does not parse: <err>`; `G2 sources.json <id>: entry <n> has kind "<k>", which is unknown`; `G2 sources.json <id>: a <kind> source needs <field>`; `G2 sources.json E-4: docs/architect/M05-work-tracking/contract.yaml does not exist`; `G3 <file> BR-6: source 3f2a9c1b is a hypothesis (confidence 0.30) and no person confirmed it` (`is refuted`, `has confidence 0.40, below 0.5`).

**Files:** Modify `src/pr/lint.ts` (add `rulesG`, append to `RULES`); Modify (test) `scripts/pr-lint-test.ts`.

**Depends on:** C7. **Parallel:** no.

- [ ] **Step 1: Append the failing cases** to `CASES`:

```ts
  { rule: 'G2', mutate: g => editJson(g, 'sources.json', s => { s['E-2'][0].path = 'docs/architect/M09-nope/contract.yaml'; }) },
  { rule: 'G2', note: 'kind', mutate: g => editJson(g, 'sources.json', s => { s['AC-1'].push({ kind: 'rumour' }); }) },
  { rule: 'G3', mutate: g => editJson(g, 'sources.json', s => { s['BR-3'] = [{ kind: 'kg', id: '9d01aa27', category: 'insight', lifecycle: 'hypothesis', confidence: 0.3, summary: 'x' }]; }) },
```

and after the loop:

```ts
{
  const g = await makeGoodPacket();
  try {
    editJson(g, 'sources.json', s => { s['BR-1'].unshift({ kind: 'kg', id: 'aa', category: 'rule', lifecycle: 'hypothesis', confidence: 0.3, summary: 'x' }); });
    assert((await lint(g)).exitCode === 0, 'G3: a human source on the same item confirms a hypothesis');
    editJson(g, 'packet.json', p => { p.grounding.kg = 'empty'; });
    assert((await lint(g)).info.some(l => l.includes('grounding.kg is "empty"')), 'grounding.kg empty is an info line');
  } finally { g.cleanup(); }
}
```

Run: `npx tsx scripts/pr-lint-test.ts` -> the new cases FAIL.

- [ ] **Step 2: Add to `src/pr/lint.ts`**

```ts
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const SOURCE_FIELDS: Record<string, Array<[string, 'string' | 'number']>> = {
  kg: [['id', 'string'], ['category', 'string'], ['lifecycle', 'string'], ['confidence', 'number']],
  life: [['id', 'string']], arch: [['path', 'string']], ticket: [['url', 'string']], human: [['by', 'string'], ['at', 'string']],
};

function rulesG(ctx: Ctx): void {
  const { o, model } = ctx;
  if (o.packet.grounding.kg !== 'used') ctx.info.push(`info: packet.json grounding.kg is "${o.packet.grounding.kg}": no KG source was used`);
  const path = join(o.dir, 'sources.json');
  if (!existsSync(path)) return;
  let src: Record<string, Array<Record<string, unknown>>>;
  try { src = JSON.parse(readFileSync(path, 'utf-8')); }
  catch (e) { ctx.v.push({ rule: 'G2', file: 'sources.json', reason: `does not parse: ${(e as Error).message}` }); return; }
  for (const [id, entries] of Object.entries(src)) {
    (Array.isArray(entries) ? entries : []).forEach((e, n) => {
      const kind = String(e.kind ?? '');
      const fields = SOURCE_FIELDS[kind];
      if (!fields) { ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `entry ${n + 1} has kind "${kind}", which is unknown` }); return; }
      for (const [field, type] of fields) if (typeof e[field] !== type) ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `a ${kind} source needs ${field}` });
      if (kind === 'arch' && typeof e.path === 'string' && !existsSync(join(o.project.projectDir, e.path))) ctx.v.push({ rule: 'G2', file: 'sources.json', item: id, reason: `${e.path} does not exist` });
    });
  }
  if (!canRun(ctx, 'G3')) return;
  const min = Number(getSetting(o.settings, 'pr.grounding.min_confidence') ?? 0.5);
  for (const it of [...(model.byRole.business_rules ?? []), ...(model.byRole.requirements ?? [])]) {
    const entries = src[it.id] ?? [];
    if (entries.some(e => e.kind === 'human')) continue;
    for (const e of entries.filter(x => x.kind === 'kg')) {
      const conf = Number(e.confidence);
      const why = e.lifecycle === 'hypothesis' ? `is a hypothesis (confidence ${conf.toFixed(2)})`
        : e.lifecycle === 'refuted' ? `is refuted (confidence ${conf.toFixed(2)})`
        : conf < min ? `has confidence ${conf.toFixed(2)}, below ${min}` : '';
      if (why) ctx.v.push({ rule: 'G3', file: it.file, item: it.id, reason: `source ${String(e.id)} ${why} and no person confirmed it` });
    }
  }
}
```

Append `rulesG` to `RULES`.

- [ ] **Step 3: Run tests and type check**

Run: `npx tsx scripts/pr-lint-test.ts && npx tsc --noEmit -p .` -> `0 failed`, tsc silent.

**Done when:** step 3 succeeds.

---

### Task C9: Checkout rules X0-X5

Spec 9.1 (X0-X5), 7.5 (X0 uses the diff without the KG data paths), 7.4 (X3: the record id is the hash of the record), spec "cannot be built as written" item 6 (X4 decides only `make` targets, package scripts and script paths; other commands get an `info:` line). Pinned (index, item 5): when X3 finds a broken or missing ledger record, the E rules are skipped with `info: E rules skipped: the ledger fails X3` (C10 reads `ctx.ledgerBroken`).

- X0 `X0 change: no difference between the merge base and the head` (only when a diff was computed).
- X1 every `file:<path>[:line]` citation in a packet file: `git -C <root> cat-file -e HEAD:./<path>`; the line must be <= the file's line count: `X1 <file> <item>: <path> does not exist` / `X1 <file> <item>: <path> has no line <n>`.
- X2 every `test:<path>::<name>`: the file exists at HEAD and its text contains `<name>`: `X2 <file> <item>: no test named "<name>" in <path>`.
- X3 every `run:<id>` / `manual:<id>` in the evidence table's evidence cells exists in the ledger: `X3 <EVIDENCE>.md <row id>: run <id> is not in the ledger`; every bad ledger file: `X3 runs/<file>: <reason>`.
- X4 for every ledger record of kind `run` cited by a row: `make <target>` (first argument that is neither a flag nor `VAR=value`) -> a line `^<target>\s*:` in `<root>/Makefile`; `npm|pnpm|yarn run <s>` -> `scripts[s]` in `<root>/package.json`; a first word holding `/` -> that path exists under the root; else `info: X4 <file> <id>: "<command>" is not checked`. Violation: `X4 <EVIDENCE>.md <run id>: Makefile has no target "<t>"` (or `package.json has no script "<s>"`, `<path> does not exist`).
- X5 (info only) for each row whose item cites `test:<path>::...`: if none of the row's latest proofs names `<path>` in its command -> `info: X5 <file> <id>: cites <path>, but its runs (<commands>) do not name it`.

**Files:** Modify `src/pr/lint.ts` (add `ledgerBroken` to `Ctx`, `rulesX`); Modify (test) `scripts/pr-lint-test.ts`.

**Depends on:** C8. **Parallel:** no.

- [ ] **Step 1: Append the failing cases** to `CASES` (import `commitAll`, `gitc` from `./fixtures/pr-git.js`):

```ts
  { rule: 'X0', opts: { emptyDiff: true }, mutate: () => {} },
  { rule: 'X1', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('Audit log test (R-5)', 'Audit log test `file:lib/missing.dart` (R-5)')); await g.resync(); } },
  { rule: 'X1', note: 'line', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('Audit log test (R-5)', 'Audit log test `file:lib/export.dart:99` (R-5)')); await g.resync(); } },
  { rule: 'X2', mutate: async g => { edit(g, 'OUTPUT.md', s => s.replace('::rejects 501 invoices', '::rejects 502 invoices')); await g.resync(); }, also: r => r.violations[0]?.reason === 'no test named "rejects 502 invoices" in test/export_test.dart' },
  { rule: 'X3', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; const rec = JSON.parse(readFileSync(join(runs, f), 'utf-8')); rec.exit_code = 1; writeFileSync(join(runs, f), JSON.stringify(rec)); } },
  { rule: 'X3', note: 'cited run missing', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; unlinkSync(join(runs, f)); } },
  { rule: 'X4', mutate: g => writeFileSync(join(g.root, 'Makefile'), 'gates:\n\t@echo gate\n') },
```

and after the loop:

```ts
{
  const g = await makeGoodPacket();
  try {
    edit(g, 'OUTPUT.md', s => s.replace('Authorization test (R-2, E-2)', 'Authorization test `test:test/export_test.dart::exports selected invoices` (R-2, E-2)'));
    await g.resync();
    const r = await lint(g);
    assert(r.exitCode === 0 && r.info.some(l => l.startsWith('info: X5 OUTPUT.md EV-2: cites test/export_test.dart')), 'X5: a cited test no proving run names is an info line, not a violation', r.lines.join('; '));
  } finally { g.cleanup(); }
}
```

(X4 edits the working-tree Makefile without a commit: the diff hash, which is computed from commits, is unchanged, so E2 stays silent. X1, X2 and X5 change an evidence item's text, which the evidence table repeats in its requirement cell, so those mutations sync again; otherwise E1 would fire too.)

Run: `npx tsx scripts/pr-lint-test.ts` -> the new cases FAIL.

- [ ] **Step 2: Add to `src/pr/lint.ts`**

```ts
import { git } from './diff-hash.js';
import { loadLedger, latestProofs, evidenceFor as evFor, type RunRecord } from './evidence.js';

// in interface Ctx add:  ledgerBroken: boolean; records: RunRecord[];
// in lintOpened initialise them: ledgerBroken: false, records: loadLedger(o.dir).records

function headFile(root: string, path: string): string | null {
  const r = git(root, ['show', `HEAD:./${path}`]);
  return r.status === 0 ? r.stdout : null;
}

function rulesX(ctx: Ctx): void {
  const { o, model } = ctx;
  const root = o.project.projectDir;
  if (ctx.diff?.empty) ctx.v.push({ rule: 'X0', file: 'change', reason: 'no difference between the merge base and the head' });
  for (const name of o.modeFiles) {
    const pf = model.files[name];
    if (!pf) continue;
    for (const c of pf.citations) {
      const text = headFile(root, c.path);
      if (c.kind === 'file') {
        if (text === null) ctx.v.push({ rule: 'X1', file: pf.label, item: c.item ?? undefined, reason: `${c.path} does not exist` });
        else if (c.line && text.split('\n').length - (text.endsWith('\n') ? 1 : 0) < c.line) ctx.v.push({ rule: 'X1', file: pf.label, item: c.item ?? undefined, reason: `${c.path} has no line ${c.line}` });
      } else if (text === null || !text.includes(c.name ?? '')) {
        ctx.v.push({ rule: 'X2', file: pf.label, item: c.item ?? undefined, reason: `no test named "${c.name}" in ${c.path}` });
      }
    }
  }
  if (!model.evidenceName || !canRun(ctx, 'X3')) return;
  const ledger = loadLedger(o.dir);
  ctx.records = ledger.records;
  const evLabel = label(model.evidenceName);
  for (const b of ledger.bad) { ctx.v.push({ rule: 'X3', file: b.file, reason: b.reason }); ctx.ledgerBroken = true; }
  const known = new Map(ledger.records.map(r => [r.id, r]));
  const cited: RunRecord[] = [];
  for (const row of model.files[model.evidenceName]?.tables[0]?.rows ?? []) {
    for (const m of (row.byRole.evidence ?? '').matchAll(/\b(run|manual):(r-[0-9a-f]{8})\b/g)) {
      const rec = known.get(m[2]);
      if (!rec) { ctx.v.push({ rule: 'X3', file: evLabel, item: row.id ?? undefined, reason: `${m[1]} ${m[2]} is not in the ledger` }); ctx.ledgerBroken = true; }
      else if (!cited.includes(rec)) cited.push(rec);
    }
  }
  if (canRun(ctx, 'X4')) for (const rec of cited.filter(r => r.kind === 'run')) {
    const words = (rec.command ?? '').split(' ');
    if (words[0] === 'make') {
      const target = words.slice(1).find(w => !w.startsWith('-') && !w.includes('='));
      const mk = existsSync(join(root, 'Makefile')) ? readFileSync(join(root, 'Makefile'), 'utf-8') : '';
      if (target && !new RegExp(`^${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`, 'm').test(mk)) ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: `Makefile has no target "${target}"` });
    } else if (['npm', 'pnpm', 'yarn'].includes(words[0]) && words[1] === 'run' && words[2]) {
      let scripts: Record<string, unknown> = {};
      try { scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')).scripts ?? {}; } catch { /* none */ }
      if (!(words[2] in scripts)) ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: `package.json has no script "${words[2]}"` });
    } else if (words[0].includes('/')) {
      if (!existsSync(join(root, words[0]))) ctx.v.push({ rule: 'X4', file: evLabel, item: rec.id, reason: `${words[0]} does not exist` });
    } else ctx.info.push(`info: X4 ${evLabel} ${rec.id}: "${rec.command}" is not checked`);
  }
  if (canRun(ctx, 'X5')) for (const it of model.items) {
    for (const c of (model.files[it.file.replace(/\.md$/, '')]?.citations ?? []).filter(x => x.kind === 'test' && x.item === it.id)) {
      const ids = it.role === 'requirements' ? evFor(it.id, model).map(e => e.id) : [it.id];
      const cmds = ids.flatMap(id => latestProofs(id, ledger.records)).map(p => p.command ?? '');
      if (!cmds.some(cmd => cmd.includes(c.path))) ctx.info.push(`info: X5 ${it.file} ${it.id}: cites ${c.path}, but its runs (${cmds.join('; ') || 'none'}) do not name it`);
    }
  }
}
```

Append `rulesX` to `RULES`; add `ledgerBroken` and `records` to `Ctx` and initialise them in `lintOpened`. Merge the new imports with the existing ones (`evidenceFor` is already imported in C7; use it instead of the `evFor` alias).

- [ ] **Step 3: Run tests and type check**

Run: `npx tsx scripts/pr-lint-test.ts && npx tsc --noEmit -p .` -> `0 failed`, tsc silent.

**Done when:** step 3 succeeds.

---

### Task C10: Evidence rules E1-E7

Spec 9.1 (E1-E7), 9.2 (computed parts; the notes are the author's except E7 entries and bypass lines). Resolutions of the index (item 5): E1 compares the table rows whose id is expected (requirement, evidence and status cells; `text` cells are the author's), the test result section after its first line, and the bypass lines; E1 renders the table with the diff hash written in the file's `Diff hash:` line (a missing line is itself E1); E2 judges the rows whose file status is pass against the REAL current diff hash; E4 runs only without `--complete`; all E rules are skipped when `ctx.ledgerBroken` (X3).

- E1 `E1 EVIDENCE.md:<line> <id>: table differs from the ledger | fix: kg pr evidence sync`; `E1 EVIDENCE.md: test result section has no Diff hash line | fix: kg pr evidence sync`; `E1 EVIDENCE.md: test result section differs from the ledger | fix: kg pr evidence sync`; `E1 EVIDENCE.md: bypass lines differ from packet.json | fix: kg pr evidence sync`.
- E2 for a row whose status cell is the pass word: its proofs (EV/claim: its latest proofs; R: those of its EV items) must be at least one, each exit 0, clean, `diff_hash` = the current one: `E2 EVIDENCE.md EV-1: run r-7f3a2c91 was captured for diff 19b4d88030a6, the change is now 5e02c7719b3f | fix: kg pr evidence run --row EV-1 -- <command>` (also `ran in a dirty tree`, `exited <n>`, `has no captured proof`).
- E3 every row whose status cell is the fail word: the reproduce section contains `[<id>]`: `E3 EVIDENCE.md EV-3: status is fail and no reproduction is given`; no fail row: the reproduce section (one fence removed) equals its `none_text`, else `E3 EVIDENCE.md: no row fails, so the reproduce section must be "<none_text>"`.
- E4 (without `--complete`) a ticked task serving an item whose row status is not_proven, unless the notes hold an entry `- [<id>] ...` for that row: `E4 TODO.md T-2.1: ticked, but R-1 has no captured proof`.
- E5 (`--complete`) an unticked task: `E5 TODO.md T-4.3: not done; keep the change a draft until it is`.
- E6 the change line value (backticks stripped) equals `change.url` when set, else the branch; the related line equals `renderRelated(packet)`: `E6 EVIDENCE.md: change line holds <x>, expected <y>`, `E6 EVIDENCE.md: related line lists <x>, packet.json lists <y>`.
- E7 (`--complete`, both modes) every not_proven row has a notes entry `- [<id>] <reason>` with a non-empty reason: `E7 EVIDENCE.md EV-4: not proven, and the notes do not say why | fix: capture a proof, or add "- [EV-4] not proven: <reason>" to the notes`; floor: full mode, every requirement has a pass row of its own or of an EV item serving it (directly or through its edge cases): `E7 EVIDENCE.md R-2: no pass row proves it | fix: kg pr evidence run --row <EV id> -- <command>`; hotfix mode: at least one pass row: `E7 EVIDENCE.md: no row passes | fix: kg pr evidence run --row <claim id> -- <command>`.

**Files:** Modify `src/pr/lint.ts` (add `rulesE`); Modify (test) `scripts/pr-lint-test.ts`.

**Depends on:** C9. **Parallel:** no.

- [ ] **Step 1: Append the failing cases** to `CASES`:

```ts
  { rule: 'E1', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/(\[EV-2\][^\n]*), exit 0/, '$1, exit 7')) },
  { rule: 'E1', note: 'test result', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace(/^- run:(r-[0-9a-f]{8}) exit 0/m, '- run:$1 exit 9')) },
  { rule: 'E1', note: 'status cell', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('| [R-1] User can export up to 500 invoices. | EV-3 | PASS |', '| [R-1] User can export up to 500 invoices. | EV-3 | NOT_PROVEN |').replace(/## 5\. Notes\n/, '## 5. Notes\n- [R-1] not proven: hand edit\n')) },
  { rule: 'X3', note: 'E rules skipped', mutate: g => { const runs = join(g.dir, 'runs'); const f = readdirSync(runs).find(n => n.endsWith('.json')) as string; const rec = JSON.parse(readFileSync(join(runs, f), 'utf-8')); rec.exit_code = 1; writeFileSync(join(runs, f), JSON.stringify(rec)); }, also: r => r.info.some(l => l.startsWith('info: E rules skipped')) },
  { rule: 'E2', mutate: g => { writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, 'after the runs'); } },
  { rule: 'E3', mutate: async g => { await g.capture(['EV-4'], ['make', 'fail']); await g.resync(); } },
  { rule: 'E4', complete: false, mutate: async g => { writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync(); } },
  { rule: 'E5', mutate: g => edit(g, 'TODO.md', s => s.replace('- [x] [T-3.2]', '- [ ] [T-3.2]')) },
  { rule: 'E6', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('- PR: feat/bulk-export', '- PR: feat/other')) },
  { rule: 'E6', note: 'related', mutate: g => edit(g, 'EVIDENCE.md', s => s.replace('- Related: none', '- Related: !212 (depends_on)')) },
  { rule: 'E7', mutate: async g => { writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync(); } },
  { rule: 'E7', note: 'floor', mutate: async g => {
      writeFileSync(join(g.root, 'scratch.txt'), 'x');
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart'], true);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate'], true);
      unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
      edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, `## 5. Notes\n${['R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'].map(id => `- [${id}] not proven: needs a device`).join('\n')}\n`));
    }, also: r => r.violations.every(v => v.reason === 'no pass row proves it') },
  { rule: 'E7', note: 'one requirement', mutate: async g => {
      writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-5'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
      edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [EV-5] not proven: no audit store here\n- [R-5] not proven: EV-5 is not proven\n'));
    }, also: r => r.violations.length === 1 && r.violations[0].item === 'R-5' && r.violations[0].reason === 'no pass row proves it' },
  { rule: 'E7', note: 'hotfix floor', opts: { mode: 'hotfix' }, mutate: async g => {
      writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['H-1'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
      edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [H-1] not proven: needs a device\n'));
    } },
```

and after the loop:

```ts
// E7 with a reason passes, in both modes (EV-4 and R-4 not proven, R-4 still has EV-1)
{
  const g = await makeGoodPacket();
  try {
    writeFileSync(join(g.root, 'scratch.txt'), 'x'); await g.capture(['EV-4'], ['make', 'gate'], true); unlinkSync(join(g.root, 'scratch.txt')); await g.resync();
    edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [EV-4] not proven: needs a real device\n- [R-4] not proven: EV-4 needs a real device\n'));
    const r = await lint(g);
    assert(r.exitCode === 0, 'E7: a not_proven row with a reason in the notes passes', r.lines.join('; '));
  } finally { g.cleanup(); }
  // the same in hotfix mode: H-1 passes, a second claim H-2 is not proven
  const h = await makeGoodPacket({ mode: 'hotfix' });
  try {
    h.kg(['pr', 'evidence', 'claim', 'Token refresh retried once']);
    await h.resync();
    const r1 = await lint(h);
    assert(ids(r1) === 'E7', 'hotfix: a not_proven claim without a notes entry is E7', r1.lines.join('; '));
    edit(h, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n[\s\S]*$/, '## 5. Notes\n- [H-2] not proven: needs a device\n'));
    const r2 = await lint(h);
    assert(r2.exitCode === 0, 'hotfix: with a notes entry it passes', r2.lines.join('; '));
  } finally { h.cleanup(); }
}
```

Notes on the fixture graph: the `E1 (status cell)` case adds a notes entry for R-1 so that E7 stays silent, and R-1 keeps EV-3's pass row, so the floor holds; R-5 is proven only by EV-5, so a not_proven EV-5 breaks the floor for R-5 alone; R-4 is proven by EV-1 and EV-4, so EV-4 alone failing or not_proven never breaks the E7 floor; T-4.1 (ticked) serves every EV, so a not_proven EV-4 is an E4 case; the hotfix fixture has one claim H-1.

Run: `npx tsx scripts/pr-lint-test.ts` -> the new cases FAIL.

- [ ] **Step 2: Add to `src/pr/lint.ts`**

```ts
import { computeRows, rowCells, renderTestResultBody, renderRelated, bypassLines, sectionOf, latestProofs as lp, DIFF_LINE, BYPASS_PREFIX, evidenceTable } from './evidence.js';
import { shortHash } from './diff-hash.js';

function noteIds(pf: ParsedFile): Set<string> {
  const notes = sectionOf(pf, 'notes');
  const ids = new Set<string>();
  for (const b of notes?.body ?? []) { const m = /^- \[([A-Z]+-\d+(?:\.\d+)?)\]\s+\S/.exec(b.text); if (m) ids.add(m[1]); }
  return ids;
}

function rulesE(ctx: Ctx): void {
  const { o, model } = ctx;
  if (!model.evidenceName || !canRun(ctx, 'E1')) return;
  if (ctx.ledgerBroken) { ctx.info.push('info: E rules skipped: the ledger fails X3'); return; }
  const pf = model.files[model.evidenceName] as ParsedFile;
  const f = label(model.evidenceName);
  const table = evidenceTable(o, model);
  const pt = pf.tables[0];
  if (!table || !pt) return;
  const wordToKey = new Map(Object.entries(table.status_words).map(([k, w]) => [w, k]));
  const fileStatus = new Map(pt.rows.filter(r => r.id).map(r => [r.id as string, wordToKey.get(r.byRole.status ?? '') ?? 'unknown']));
  const records = loadLedger(o.dir).records;
  const tr = sectionOf(pf, 'test_result');
  const trBody = (tr?.body ?? []).map(b => b.text);
  while (trBody.length && !trBody[trBody.length - 1].trim()) trBody.pop();
  const synced = DIFF_LINE.exec(trBody[0] ?? '');

  // E1
  if (!synced) ctx.v.push({ rule: 'E1', file: f, reason: 'test result section has no Diff hash line', fix: 'kg pr evidence sync' });
  else {
    const expected = new Map(computeRows(o, model, records, synced[1]).map(r => [r.id, r]));
    for (const row of pt.rows) {
      const want = row.id ? expected.get(row.id) : undefined;
      if (!want) continue; // C6 owns extra and missing rows
      const cells = rowCells(table, want);
      const same = table.columns.every((c, i) => c.role === 'text' || (row.byRole[c.role] ?? '') === cells[i]);
      if (!same) ctx.v.push({ rule: 'E1', file: f, line: row.line, item: row.id ?? undefined, reason: 'table differs from the ledger', fix: 'kg pr evidence sync' });
    }
    const want = renderTestResultBody({ hash: synced[1], targetRef: '', base: '', head: '', mode: o.packet.mode, beadRef: o.packet.bead.ref, records }).slice(1);
    if (JSON.stringify(trBody.slice(1)) !== JSON.stringify(want)) ctx.v.push({ rule: 'E1', file: f, line: tr?.headingLine, reason: 'test result section differs from the ledger', fix: 'kg pr evidence sync' });
  }
  const notesSec = sectionOf(pf, 'notes');
  const haveBypass = (notesSec?.body ?? []).map(b => b.text).filter(t => t.startsWith(BYPASS_PREFIX));
  if (JSON.stringify(haveBypass) !== JSON.stringify(bypassLines(o.packet))) ctx.v.push({ rule: 'E1', file: f, reason: 'bypass lines differ from packet.json', fix: 'kg pr evidence sync' });

  // E2
  if (ctx.diff && canRun(ctx, 'E2')) {
    const now = ctx.diff.hash;
    for (const row of computeRows(o, model, records, now)) {
      if (fileStatus.get(row.id) !== 'pass') continue;
      const proofs = row.derived ? row.evIds.flatMap(id => lp(id, records)) : row.proofs;
      if (proofs.length === 0) { ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: 'has no captured proof' }); continue; }
      for (const p of proofs) {
        const fix = `kg pr evidence run --row ${row.derived ? row.evIds.join(',') : row.id} -- ${p.command ?? '<command>'}`;
        if (p.diff_hash !== now) ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: `${p.kind} ${p.id} was captured for diff ${shortHash(p.diff_hash)}, the change is now ${shortHash(now)}`, fix });
        else if (p.dirty) ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: `${p.kind} ${p.id} ran in a dirty tree`, fix });
        else if (p.exit_code !== 0) ctx.v.push({ rule: 'E2', file: f, item: row.id, reason: `${p.kind} ${p.id} exited ${p.exit_code}`, fix });
      }
    }
  }

  // E3
  const rep = sectionOf(pf, 'reproduce_failure');
  if (rep && canRun(ctx, 'E3')) {
    const text = rep.body.map(b => b.text).join('\n');
    const fails = [...fileStatus].filter(([, s]) => s === 'fail').map(([id]) => id);
    for (const id of fails) if (!text.includes(`[${id}]`)) ctx.v.push({ rule: 'E3', file: f, item: id, reason: 'status is fail and no reproduction is given' });
    const none = rep.decl.none_text;
    const lines = rep.body.map(b => b.text.trim()).filter(Boolean);
    const bare = lines.length >= 2 && lines[0].startsWith('```') && lines[lines.length - 1] === '```' ? lines.slice(1, -1).join('\n') : lines.join('\n');
    if (fails.length === 0 && none !== undefined && bare !== none) ctx.v.push({ rule: 'E3', file: f, line: rep.headingLine, reason: `no row fails, so the reproduce section must be "${none}"` });
  }

  const notes = noteIds(pf);
  const tasks = model.byRole.tasks ?? [];
  // E4 (without --complete only)
  if (!ctx.complete && canRun(ctx, 'E4')) for (const t of tasks.filter(x => x.checked)) {
    for (const ref of t.refs) if (fileStatus.get(ref) === 'not_proven' && !notes.has(ref)) ctx.v.push({ rule: 'E4', file: t.file, item: t.id, reason: `ticked, but ${ref} has no captured proof` });
  }
  // E5
  if (ctx.complete && canRun(ctx, 'E5')) for (const t of tasks.filter(x => x.checked === false)) ctx.v.push({ rule: 'E5', file: t.file, item: t.id, reason: 'not done; keep the change a draft until it is' });
  // E6
  if (canRun(ctx, 'E6')) {
    const part = (role: string) => pf.parts.find(p => p.role === role);
    const change = part('change_ref')?.value.replace(/`/g, '') ?? '';
    const wantChange = o.packet.change.url || o.packet.branch;
    if (change !== wantChange) ctx.v.push({ rule: 'E6', file: f, line: part('change_ref')?.line, reason: `change line holds ${change || '(nothing)'}, expected ${wantChange}` });
    const rel = part('related');
    const wantRel = renderRelated(o.packet);
    if (rel && rel.value !== wantRel) ctx.v.push({ rule: 'E6', file: f, line: rel.line, reason: `related line lists ${rel.value}, packet.json lists ${wantRel}` });
  }
  // E7
  if (ctx.complete && canRun(ctx, 'E7')) {
    for (const [id, s] of fileStatus) if (s === 'not_proven' && !notes.has(id)) ctx.v.push({ rule: 'E7', file: f, item: id, reason: 'not proven, and the notes do not say why', fix: `capture a proof, or add "- [${id}] not proven: <reason>" to the notes` });
    if (o.packet.mode === 'full') {
      for (const r of model.byRole.requirements ?? []) {
        const ids = [r.id, ...evidenceFor(r.id, model).map(e => e.id)];
        if (!ids.some(id => fileStatus.get(id) === 'pass')) ctx.v.push({ rule: 'E7', file: f, item: r.id, reason: 'no pass row proves it', fix: 'kg pr evidence run --row <EV id> -- <command>' });
      }
    } else if (![...fileStatus.values()].includes('pass')) ctx.v.push({ rule: 'E7', file: f, reason: 'no row passes', fix: 'kg pr evidence run --row <claim id> -- <command>' });
  }
}
```

Append `rulesE` to `RULES` (after `rulesX`, which sets `ledgerBroken`). Merge imports (`latestProofs` is already imported in C9; drop the `lp` alias if so).

- [ ] **Step 3: Run tests and type check**

Run: `npx tsx scripts/pr-lint-test.ts && npx tsc --noEmit -p .` -> `0 failed`, tsc silent. A case that fires a second rule means a rule judges outside its own concern: fix the rule, keep the case.

**Done when:** step 3 succeeds.

---

### Task C11: `src/pr/status.ts` and `kg pr status`

Spec 4.1 (`kg pr status [--packet ID] [--json]`: one packet's state slot by slot), 4.3 (the slot lines' shape, also used by the prime block in sub-project 3), 8.5 (`info: bead is v6, the packet was written against v4`). Slots are the mode's files in order (slot names are the set's file names, not text in code). A slot's state: the bead slot `missing` when B1 fires, else `ok` or `<n> problems` (B3/B4 count there); a file slot `missing` on P1, else `ok` or `<n> problems` (violations whose file is that slot's label). Violations of no slot (`change`, `sources.json`, `runs/...`) are counted on a last line `other: <n> problems`. Approval is not shown (sub-project 3). The command runs `lint --complete` in-process.

**Files:**
- Create: `src/pr/status.ts`
- Modify: `src/pr/cli.ts` (handler `status`) under the CLI lock
- Modify (test): `scripts/pr-packet-test.ts`

**Depends on:** C10, C2. **Parallel:** no.

- [ ] **Step 1: Failing test**: append a block to `scripts/pr-packet-test.ts` after its `finally`, before the results line (import `makeGoodPacket` from the fixture):

```ts
// --- C11: kg pr status
{
  const g = await makeGoodPacket();
  try {
    const s = g.kg(['pr', 'status']);
    assert(s.status === 0 && /1 EPIC\s+ok/.test(s.out) && /4 EVIDENCE\s+ok/.test(s.out), 'status: every slot ok for the good packet', s.out + s.errOut);
    writeFileSync(join(g.dir, 'TODO.md'), '');
    const s2 = g.kg(['pr', 'status', '--json']);
    const j = JSON.parse(s2.out);
    assert(j.slots.find((x: { name: string }) => x.name === 'TODO').state === 'missing' && j.packet === 'bulk-export' && j.mode === 'full', 'status --json: an emptied file is missing', s2.out);
    assert(s2.status === 1, 'status exits 1 when a slot has problems');
  } finally { g.cleanup(); }
}
```

Run: `npx tsx scripts/pr-packet-test.ts` -> FAIL (unknown subcommand `status`).

- [ ] **Step 2: Implement `src/pr/status.ts`**

```ts
/** `kg pr status` (spec 4.1, 4.3): the packet's state slot by slot, folded from lint --complete. */
import type { Opened } from './packet-store.js';
import type { Violation } from './lint.js';

export interface SlotState { n: number; name: string; state: string; problems: number }

export function slotStates(o: Pick<Opened, 'set' | 'modeFiles'>, violations: Violation[]): { slots: SlotState[]; other: number } {
  const bead = o.set.set.bead;
  const used = new Set<Violation>();
  const slots = o.modeFiles.map((name, i) => {
    const lbl = `${name}.md`;
    const mine = violations.filter(v => v.file === lbl || (name === bead && v.file === 'packet.json' && /^B[134]$/.test(v.rule)));
    mine.forEach(v => used.add(v));
    const missing = mine.some(v => v.rule === 'P1' || v.rule === 'B1');
    return { n: i + 1, name, state: missing ? 'missing' : mine.length ? `${mine.length} problems` : 'ok', problems: mine.length };
  });
  return { slots, other: violations.filter(v => !used.has(v)).length };
}
```

- [ ] **Step 3: Add the handler** (lock). Import `slotStates` from `./status.js`, `openPacket` already imported, `runLint` already imported. Inside `// <pr-commands>`:

```ts
  status: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', json: 'bool' });
    const packetId = typeof flags.packet === 'string' ? flags.packet : undefined;
    const r = await runLint({ root: startDir(), packetId, complete: true });
    if (r.exitCode === 2 || r.exitCode === 4) { for (const l of r.lines) out(l); return r.exitCode; }
    const o = await openPacket({ root: startDir(), packetId, check: fullTemplateCheck });
    const { slots, other } = slotStates(o, r.violations);
    if (flags.json) {
      out(JSON.stringify({ packet: o.packet.id, mode: o.packet.mode, branch: o.packet.branch, target: o.packet.target, bead: o.packet.bead, slots, other, info: r.info }, null, 2));
      return r.exitCode;
    }
    out(`Branch ${o.packet.branch} -> packet ${o.packet.id} (${o.packet.mode}), bead ${o.packet.bead.ref}`);
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) out(`  ${s.n} ${s.name.padEnd(width)}${s.state}`);
    if (other) out(`  other: ${other} problems`);
    out('Next: kg pr lint --complete (lists each problem with its fix).');
    for (const l of r.info) err(l);
    return r.exitCode;
  },
```

- [ ] **Step 4: Run tests and type check**

Run: `npx tsx scripts/pr-packet-test.ts && npx tsc --noEmit -p .` -> `0 failed`, tsc silent.

**Done when:** step 4 succeeds.

---

### Task C12: The change-table tests of spec 6.8 and the rest of 14.2

Spec 14.2 "Change-table tests": for each row of spec 6.8, copy the shipped set to the project's template folder, make only the edit the row names, and run the linter against a packet written for the edited set: everything passes with no source change; a packet written before the edit gives K2 and passes after the manual fix of 6.7. Also: a change of `gate.modes` in the shared settings (adding TODO to `hotfix`) gives P1 for the new file and no K2; renaming an Epic heading gives K2 for a full packet and nothing for a hotfix packet; a project template folder that is untracked, or tracked with an uncommitted edit, is not used and gives K1 naming the folder (not K2 against the shipped set). (The hook's "opens on K1" half is sub-project 3.) The 6.8 row "Require Validation" changes no template and only adds V rules (sub-project 3): here it is checked that the setting alone leaves the packet clean in sub-project 2.

The manual fix of 6.7 in the test: rewrite the packet's files (and, for an Epic change, the bead's description with a raised version) in the new shape with the fixture's renderer, set `template` to the value `kg pr templates show --json` prints for the mode, capture the runs again (the committed template edit changed the diff hash) and sync.

**Files:**
- Create: `scripts/pr-change-table-test.ts` (spec 14.2 puts these in `pr-templates-test.ts`; a separate file keeps that one readable)

**Depends on:** C10. **Parallel:** with C11 (disjoint files).

- [ ] **Step 1: Write the test** `scripts/pr-change-table-test.ts`

```ts
#!/usr/bin/env npx tsx
/** Spec 6.8 change table and the rest of 14.2: template edits need no source change. */
import { readFileSync, writeFileSync, cpSync, rmSync } from 'fs';
import { join } from 'path';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { makeGoodPacket, fixFill, FIX_PHASES, writeBead, FIX_TITLE, epicDescription, type GoodPacket } from './fixtures/pr-fixture.js';
import { runLint } from '../src/pr/lint.js';
import { renderDocument } from '../src/pr/render.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const lint = (g: GoodPacket) => runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
const rd = (d: string, f: string) => readFileSync(join(d, f), 'utf-8');
const wr = (d: string, f: string, s: string) => writeFileSync(join(d, f), s);
const js = (d: string, f: string) => JSON.parse(rd(d, f));
const wj = (d: string, f: string, v: unknown) => wr(d, f, JSON.stringify(v, null, 2));

const ROWS: Array<[string, (d: string) => void, boolean]> = [
  ['rename an Epic heading', d => { wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Out of scope', '# Non-goals')); const r = js(d, 'EPIC.roles.json'); r.sections[6].heading = '# Non-goals'; wj(d, 'EPIC.roles.json', r); }, true],
  ['reorder Output sections', d => {
    wr(d, 'OUTPUT.md', rd(d, 'OUTPUT.md').replace(/(## Expected Behavior\n[\s\S]*?)(## Expected Development Workflow\n[\s\S]*?)(## Acceptance Criteria)/, '$2$1$3'));
    const r = js(d, 'OUTPUT.roles.json'); [r.sections[0], r.sections[1]] = [r.sections[1], r.sections[0]]; wj(d, 'OUTPUT.roles.json', r); }, true],
  ['add a required Epic section', d => { wr(d, 'EPIC.md', rd(d, 'EPIC.md').replace('# Acceptance criteria', '# Risks\n- Export may be slow.\n# Acceptance criteria')); const r = js(d, 'EPIC.roles.json'); r.sections.splice(7, 0, { role: 'section', key: 'risks', heading: '# Risks', required: true }); wj(d, 'EPIC.roles.json', r); }, true],
  ['add a text column to the evidence table', d => {
    wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace('| Requirement | Evidence | Status |', '| Requirement | Evidence | Status | Owner |').replace('| ------------------------- | ---------------------------------- | ------------------------ |', '| --- | --- | --- | --- |').replace(/\| PASS \/ FAIL \/ NOT_PROVEN \|/g, '| PASS / FAIL / NOT_PROVEN | |'));
    const r = js(d, 'EVIDENCE.roles.json'); r.sections[1].table.columns.push({ role: 'text', header: 'Owner' }); wj(d, 'EVIDENCE.roles.json', r); }, true],
  ['change the status words', d => {
    wr(d, 'EVIDENCE.md', rd(d, 'EVIDENCE.md').replace(/NOT_PROVEN/g, 'UNVERIFIED'));
    wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('PASS / FAIL / NOT_PROVEN', 'PASS / FAIL / UNVERIFIED'));
    const e = js(d, 'EVIDENCE.roles.json'); e.sections[1].table.status_words.not_proven = 'UNVERIFIED'; wj(d, 'EVIDENCE.roles.json', e);
    const v = js(d, 'VALIDATION_PROMPT.roles.json'); v.output.requirement_table.result_words.not_proven = 'UNVERIFIED'; wj(d, 'VALIDATION_PROMPT.roles.json', v); }, true],
  ['reword the validation prompt', d => wr(d, 'VALIDATION_PROMPT.md', rd(d, 'VALIDATION_PROMPT.md').replace('independent Software Validation Agent', 'independent and careful validation agent')), false],
];

/** The 6.7 manual fix: files and bead in the new shape, template value updated, runs captured again. */
async function manualFix(g: GoodPacket): Promise<void> {
  const set = g.set();
  writeBead(g.kgDir, g.beadRef, FIX_TITLE, epicDescription(set), 2);
  for (const name of ['OUTPUT', 'TODO']) wr(g.dir, `${name}.md`, renderDocument(set.roles[name], FIX_TITLE, fixFill, { phases: FIX_PHASES.length }));
  rmSync(join(g.dir, 'EVIDENCE.md'), { force: true });
  const show = JSON.parse(g.kg(['pr', 'templates', 'show', '--json']).out);
  const p = js(g.dir, 'packet.json'); p.template = show.packet_template.full; p.bead.version = 2; wj(g.dir, 'packet.json', p);
  rmSync(join(g.dir, 'runs'), { recursive: true, force: true });
  await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
  await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
  await g.resync();
}

for (const [name, editSet, changesRoles] of ROWS) {
  // a packet written for the edited set passes with no source change
  const a = await makeGoodPacket({ editTemplates: editSet });
  try {
    const r = await lint(a);
    assert(r.exitCode === 0, `6.8 "${name}": a packet for the edited set lints clean`, r.lines.join('; ') + r.info.join('; '));
  } finally { a.cleanup(); }
  // a packet written before the edit: K2 when the roles changed, and clean after the manual fix
  const b = await makeGoodPacket({ editTemplates: () => {} });
  try {
    const dir = join(b.root, '.knowledge-graph', 'pr-templates');
    editSet(dir); commitAll(b.root, `template edit: ${name}`);
    const r1 = await lint(b);
    if (changesRoles) {
      assert(r1.exitCode === 4 && r1.violations.map(v => v.rule).join() === 'K2', `6.8 "${name}": an older packet gives K2`, r1.lines.join('; '));
      await manualFix(b);
      const r2 = await lint(b);
      assert(r2.exitCode === 0, `6.8 "${name}": clean after the manual fix of 6.7`, r2.lines.join('; '));
    } else {
      assert(!r1.violations.some(v => v.rule === 'K2'), `6.8 "${name}": no K2 (the roles hash is unchanged)`, r1.lines.join('; '));
    }
  } finally { b.cleanup(); }
}

// 6.8 "Require Validation": a settings edit, no template change; V rules are sub-project 3
{
  const g = await makeGoodPacket({ shared: { gate: { require_validation: true, accepted_status: ['pass'] } } });
  try { assert((await lint(g)).exitCode === 0, '6.8 "require validation": no template change, packet still clean in sub-project 2'); } finally { g.cleanup(); }
}

// gate.modes: TODO added to hotfix -> P1 for TODO, no K2; Epic heading rename -> nothing for a hotfix packet
{
  const h = await makeGoodPacket({ mode: 'hotfix', editTemplates: () => {} });
  try {
    const s = JSON.parse(readFileSync(join(h.kgDir, 'settings.json'), 'utf-8'));
    s.pr.gate = { ...(s.pr.gate ?? {}), modes: { full: ['EPIC', 'OUTPUT', 'TODO', 'EVIDENCE'], hotfix: ['TODO', 'EVIDENCE'] } };
    writeFileSync(join(h.kgDir, 'settings.json'), JSON.stringify(s, null, 2));
    const r = await lint(h);
    assert(r.violations.map(v => v.rule).join() === 'P1' && r.violations[0].file === 'TODO.md', 'gate.modes adds TODO to hotfix: P1 for TODO.md, no K2', r.lines.join('; '));
    gitc(h.root, 'checkout', '--', '.knowledge-graph/settings.json');
    const dir = join(h.root, '.knowledge-graph', 'pr-templates');
    wr(dir, 'EPIC.md', rd(dir, 'EPIC.md').replace('# Out of scope', '# Non-goals'));
    const er = js(dir, 'EPIC.roles.json'); er.sections[6].heading = '# Non-goals'; wj(dir, 'EPIC.roles.json', er);
    commitAll(h.root, 'rename an Epic heading');
    await h.capture(['H-1'], ['make', 'gate']); await h.resync();
    const r2 = await lint(h);
    assert(r2.exitCode === 0, 'an Epic heading rename gives nothing for a hotfix packet', r2.lines.join('; '));
  } finally { h.cleanup(); }
}

// K1: an untracked or edited project template folder is not used, and is not replaced by the shipped set
{
  const g = await makeGoodPacket();
  try {
    cpSync(shippedTemplatesDir(), join(g.root, '.knowledge-graph', 'pr-templates'), { recursive: true });
    const r = await lint(g);
    assert(r.exitCode === 4 && r.lines.some(l => l.startsWith('K1 template: .knowledge-graph/pr-templates/')) && !r.violations.some(v => v.rule === 'K2'), 'untracked project folder: K1 naming the folder, not K2', r.lines.join('; '));
    commitAll(g.root, 'templates'); await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']); await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']); await g.resync();
    wr(join(g.root, '.knowledge-graph', 'pr-templates'), 'EPIC.md', rd(join(g.root, '.knowledge-graph', 'pr-templates'), 'EPIC.md') + '\nextra\n');
    const r2 = await lint(g);
    assert(r2.exitCode === 4 && r2.lines.some(l => l.includes('has uncommitted edits')), 'tracked folder with an uncommitted edit: K1', r2.lines.join('; '));
  } finally { g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
```

- [ ] **Step 2: Run it**

Run: `npx tsx scripts/pr-change-table-test.ts`
Expected: `0 failed`. These tests should pass without source changes (that is what they prove). A failure is either a fixture bug (the fixture must be template-agnostic: it renders from roles) or a real rule that reads a literal: fix the code, never the expectation. Re-run `npx tsx scripts/pr-no-literal-test.ts` after any code fix.

**Done when:** step 2 prints `0 failed`.

---

### Task C13: Architecture module M10 "PR packet" (`docs/architect`)

Spec 3.1 (M10 in container `hook_cli`; lifecycle `drafting` -> `complete` (gate passes) -> `handed_over`; `stale` when the diff, a file or the bead changes after hand-over; it does not call a git host, decide a merge, or write a bead's text; M09 and M10 read together as the harness part), 3 ("Architecture-doc work": the folder from `_template` with its diagrams rendered to PNG, `arch-kit.yaml` has `png: required`; `stages.yaml` gains `6. SHIP A CHANGE`; `guidebook/principles.yaml` gains `PR5`; the external `agent_cli` per index item 7). Gates O1/O2 (`docs/architect/arch-kit.yaml` `ownership: {include: ["src/**/*.ts"]}`): every `src/pr/*.ts` file must be owned by exactly one module; a PROPOSED module's `owns` may name files that do not exist yet (O1 exempts PROPOSED), so this task may run before the code.

Checked on 2026-12-09 in a scratch copy: `archdocs new module M10 PR packet` scaffolds the folder but sets `container: app` (change it to `hook_cli`), and `archdocs check` then requires: one sequence, state, flow and data diagram (G5), an output with a schema (G5), M10 in a node of `_system/diagrams/flow/01-master-flow` (M1), the acronym `PR` in `glossary.yaml` (K4), and a re-render of `_system/diagrams/structure/05-components-hook-cli/01-all` (G2). The highest contract `step` in use today is 48.

**Files:**
- Create: `docs/architect/M10-pr-packet/` (`README.md` generated, `module.yaml`, `contract.yaml`, `decisions/D001-templates-are-data.yaml`, `examples/packet.schema.yaml`, four diagrams with PNGs)
- Modify: `docs/architect/glossary.yaml`, `docs/architect/stages.yaml`, `docs/architect/guidebook/principles.yaml`, `docs/architect/_system/diagrams/flow/01-master-flow/diagram.spec.json`, `docs/architect/_system/system.yaml` (only if the checker asks for `agent_cli`)

**Depends on:** A1. **Parallel:** yes, with every code task (disjoint files). Must be green before C14.

- [ ] **Step 1: Load the skill `architect-docs`** and read `~/.claude/skills/architect-docs/references/gates.md`. Commands: `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check` (from REPO).

- [ ] **Step 2: Scaffold and write `module.yaml`**

Run: `node $A new module M10 PR packet`
Then replace `docs/architect/M10-pr-packet/module.yaml` with:

```yaml
# Read together with M09 (hooks, goal and sessions): M09 and M10 are the harness part of the system (spec 3.1).
id: M10
name: "PR packet"
c4_type: component
container: hook_cli
technology: "Node.js, TypeScript"
status: PROPOSED
build: PARTIAL
build_note: "sub-project 2: settings, templates, linter, evidence capture"
purpose: "Checks that a change's packet of files is complete and true before hand-over."
responsibilities:
  does:
    - "Load layered settings and refuse secrets and team overrides"
    - "Load and check template sets declared as data"
    - "Create packets and read their bead without a daemon"
    - "Capture evidence runs keyed by the diff hash"
    - "Lint packets for presence, ids, coverage and evidence"
  does_not:
    - "Call a git host, a model or CI"
    - "Write a bead's text; M05 does"
    - "Decide a merge"
icon: null
owns:
  - "src/pr/cli.ts"
  - "src/pr/diff-hash.ts"
  - "src/pr/config.ts"
  - "src/pr/settings.ts"
  - "src/pr/setup.ts"
  - "src/pr/bead.ts"
  - "src/pr/modules.ts"
  - "src/pr/templates.ts"
  - "src/pr/roles-parse.ts"
  - "src/pr/render.ts"
  - "src/pr/packet-store.ts"
  - "src/pr/evidence.ts"
  - "src/pr/lint.ts"
  - "src/pr/status.ts"
diagrams: []
```

- [ ] **Step 3: Write `contract.yaml`, the decision and the example schema**

`docs/architect/M10-pr-packet/contract.yaml` (adjust field names to what `gates.md` and `_template/contract.yaml` require; keep the states and transitions):

```yaml
module: M10
version: 1
states: [drafting, complete, handed_over, stale]
lifecycle:
  from: null
  labels: {drafting: "Drafting", complete: "Complete", handed_over: "Handed over", stale: "Stale"}
  initial: drafting
  final: []
  transitions:
    - {from: drafting, to: complete, event: "gate passes"}
    - {from: complete, to: drafting, event: "a file or the diff changes"}
    - {from: complete, to: handed_over, event: "export writes the hand-over"}
    - {from: handed_over, to: stale, event: "diff, file or bead changes"}
    - {from: stale, to: handed_over, event: "export runs again"}
inputs: []
outputs:
  - id: lint_report
    label: "lint report"
    to: claude_code
    stage: 6
    step: 49
    format: file
    schema: examples/packet.schema.yaml
    trigger: "an agent or a person runs kg pr lint"
```

`docs/architect/M10-pr-packet/examples/packet.schema.yaml`: the `packet.json` fields of spec 7.1 (`schema`, `id`, `title`, `mode`, `branch`, `origin_branch`, `origin_diff_hashes`, `origin_target`, `target`, `bead`, `scope`, `related`, `claims`, `template`, `grounding`, `provenance`, `change`, `handed_over`, `rebinds`, `feedback_marked`, `gate_bypass`, `created_at`, `updated_at`) in the style of `docs/architect/M09-hooks-goal-and-sessions/examples/hook_request.schema.yaml`, under a top key `packet`.

`docs/architect/M10-pr-packet/decisions/D001-templates-are-data.yaml`: in the style of `docs/architect/M09-hooks-goal-and-sessions/decisions/D001-hooks-push-the-goal-claude-never-pulls-it.yaml`; decision: templates are data (spec 6, owner decision D10): code reads roles declared in sibling JSON files and never a heading, a column name or a status word; enforced by `scripts/pr-no-literal-test.ts`; status DECIDED.

- [ ] **Step 4: System-level entries**

- `docs/architect/stages.yaml`: append `- id: 6` / `title: "6. SHIP A CHANGE"` / `color: "#fff9db"`.
- `docs/architect/glossary.yaml`: add `- term: PR` / `meaning: "pull request or merge request: one change to a repository"` in sorted position (gate N6).
- `docs/architect/guidebook/principles.yaml`: append

```yaml
- id: PR5
  principle: no template heading, word or file name appears as a literal in src/pr; code reads the role files
  enforced_by: scripts/pr-no-literal-test.ts
```

- `docs/architect/_system/diagrams/flow/01-master-flow/diagram.spec.json`: add M10 to a node (gate M1), next to M09's node, in the shape the file already uses for M09.

- [ ] **Step 5: Diagrams**

Run, each from REPO:
```bash
node $A new diagram M10 sequence lint a packet
node $A new diagram M10 state packet lifecycle
node $A new diagram M10 flow main path
node $A new diagram M10 data packet and run
```
Fill each spec: the sequence shows agent CLI -> `kg pr lint` -> settings, template set, packet folder, bead (sync folder or daemon `issue_show`), git diff hash -> lint report; the state diagram the lifecycle of step 3; the flow phases 2-5 of spec 1A (new -> write files -> evidence run -> sync -> lint); the data diagram the entities `packet` and `run` from `examples/packet.schema.yaml` (add a `run` entry with the fields of spec 7.4). If the checker requires the external `agent_cli` for the sequence, add `- {id: agent_cli, c4_type: external}` to `_system/system.yaml` and to the C4 L1/L2 specs as the gates name; otherwise draw the actor as `claude_code`.

- [ ] **Step 6: Generate, render, check**

Run: `node $A gen && node $A render --stale && node $A check`
Expected: `archdocs check: 0 violation(s) in docs/architect`. `render` needs the arch-kit canvas (`docs/architect/arch-kit.yaml` `home:`); if rendering fails for a tooling reason, stop and report it to the coordinator (do not hand-stamp a `source_sha256`).

**Done when:** `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` prints `0 violation(s)` with every `src/pr/*.ts` file that exists at that moment owned by M10.

---

### Task C14: Docs sync, full suite, and the sub-project's "Done when"

Spec 15 item 2 "Done when": tests 14.2, 14.3 and the settings part of 14.8 are green; a person can create a bead with today's `issue_create`, write Output, TODO and Evidence for a real past change by hand, and get them through `kg pr lint` (B2 not yet checked). Spec 15 preamble: every sub-project that adds a TypeScript file adds it to M10's `owns` and updates `CLAUDE.md` and `docs/`.

**Files:**
- Modify: `CLAUDE.md`, `docs/mcp-server.md`, other `docs/*.md` as the `sync-docs` skill's doc map says
- No source change unless a check below fails

**Depends on:** every other task. **Parallel:** no.

- [ ] **Step 1: Docs**

Load the repo skill `sync-docs` (`.claude/skills/sync-docs/SKILL.md`) and follow its doc map (`.claude/skills/sync-docs/references/doc-map.md`). At least: `CLAUDE.md` "Key Files" gains every `src/pr/*.ts` file, `assets/pr/templates/`, `scripts/fixtures/pr-git.ts`, `scripts/fixtures/pr-fixture.ts` and each `scripts/pr-*-test.ts`; "Testing" gains the commands of step 3; "CLI Commands" gains `kg pr setup | templates | new | status | lint | diff-hash | evidence | modules` and `kg settings show`; the component overview gains `src/pr/` (M10). `docs/mcp-server.md` (the CLI layer) gains the early dispatch of `pr`, `settings`, `goal`, `session` before `parseArgs`. Write the facts the code has, nothing the later sub-projects will add.

- [ ] **Step 2: Build once (lock), then the build-artifact test**

Run: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock; npx tsx scripts/build-artifact-test.ts 2>&1 | tail -1`
Expected: `📊 Results: N passed, 0 failed`.

- [ ] **Step 3: The sub-project 2 suite and the existing suite**

Run:
```bash
for t in pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal \
         pr-packet pr-evidence pr-lint pr-change-table init-gitignore envelope sync-gate sync-dataloss activity-log goal session; do
  printf '%-18s ' $t; CLAUDE_CODE_SESSION_ID= npx tsx scripts/$t-test.ts 2>&1 | tail -1; done
npx tsc --noEmit -p . && echo tsc-ok
node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check | tail -1
```
Expected: every line `0 failed`, `tsc-ok`, `0 violation(s)`. Tests that need Ollama (`regression-test`, `issue-ghost-test` Part B, `chunk-id-test` Part B) run only if `curl -s localhost:11434/api/tags` answers; otherwise list them as not run.

- [ ] **Step 4: The rule index has every rule**

Run the proof command of the index file (`docs/superpowers/plans/2026-12-09-pr-flow-sub2.md`, section "Rule index").
Expected: `missing: none`. Then check each id is really produced by code: `for id in F1 F2 F3 T1 T2 T3 T4 T5 T6 T8 K1 K2 P1 P2 P3 P4 I1 I2 C1 C2 C3 C4 C5 C6 G2 G3 X0 X1 X2 X3 X4 X5 E1 E2 E3 E4 E5 E6 E7 B1 B3 B4; do grep -rqE "rule: '$id'|'$id'|$id " src/pr || echo "no code: $id"; done` prints nothing.

- [ ] **Step 5: Acceptance: a real past change through `kg pr lint` by hand**

In a scratch copy (never the live repositories, never upcoz-mobile's live KG). Use the built CLI: `KG="node $REPO/dist/cli.js"` where `REPO` is this repository.

```bash
T=$(mktemp -d /tmp/kg-accept-XXXX); export HOME=$T/home; mkdir -p $HOME
git clone -q --bare /Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools $T/origin.git
git clone -q $T/origin.git $T/work && cd $T/work/knowledge-graph
git switch -q -c accept-base dde9b1a~1          # the commit before "fix(kg): re-inject the session goal only when needed"
ln -s $REPO/node_modules node_modules && echo node_modules >> $T/work/.git/info/exclude   # .gitignore's "node_modules/" matches folders only, not this symlink; without the exclude the tree is dirty and evidence run refuses
$KG init && $KG pr setup && git add -A .knowledge-graph/config.json .knowledge-graph/settings.json .gitignore && git commit -qm "kg setup" && git push -q origin accept-base
git switch -q -c accept/goal-reinject && git cherry-pick dde9b1a >/dev/null
```

1. Create the bead with today's `issue_create`: start the daemon of this scratch project (`$KG serve-standalone &`, Ollama with `bge-m3` running), then POST to `http://127.0.0.1:$(cat .knowledge-graph/daemon.port)/rpc` the method `issue_create` with `{title, description, client_session_id: "accept"}` (today's `issue_create` takes no `source`; sub-project 3 adds it); the description follows the Epic template (every heading of `assets/pr/templates/EPIC.roles.json`, ids on business rules and acceptance criteria). Wait until `.knowledge-graph/sync/chunks/` holds the bead's file (its `issue_ref`). If Ollama is not available, write the bead's sync file by hand in the format of `scripts/fixtures/pr-fixture.ts` `writeBead` and say so in the report.
2. `$KG pr new goal-reinject --bead <ref> --target accept-base`.
3. Write `OUTPUT.md` and `TODO.md` by hand in the packet folder (`.knowledge-graph/state/pr/goal-reinject/`), ids and references per spec 7.2, for what commit `dde9b1a` really changed.
4. `$KG pr evidence run --row <EV ids> -- npx tsx scripts/goal-test.ts` (and any other real test that proves an EV item), then `$KG pr evidence sync`; add notes entries for any row honestly not proven.
5. `$KG pr lint --complete` until it prints nothing and exits 0; `$KG pr status` shows every slot `ok`.
6. Stop the scratch daemon (`$KG stop`), `cd /` and `rm -rf $T`.

Report the bead text, the three files, the lint output and the status output.

**Done when:** steps 2-4 are green, step 5 ends with `kg pr lint --complete` exiting 0 on a real past change, and the coordinator has the report. (B2, the approval, is sub-project 3.)
