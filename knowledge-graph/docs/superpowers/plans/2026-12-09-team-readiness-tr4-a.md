# Team readiness TR4, part a: the installer module (lane "installer", tasks A1-A3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, decisions and lanes: `docs/superpowers/plans/2026-12-09-team-readiness-tr4.md`. Read it first.

## Rules for every task (all three parts)

1. Before each edit cycle, from the repository root, run an UNPIPED `kg query "<topic of the edit>"` (the consult gate blocks Edit/Write otherwise; it re-arms after every edit) and say in one line what it returned.
2. Load the skill `andrej-karpathy-skills:karpathy-guidelines` first (without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`). Surgical changes; prefer Edit over a whole-file Write for an existing file.
3. Test first: write the test case, run it, see it fail for the right reason, then implement.
4. Tests: temp folders only (`mkdtempSync(join(tmpdir(), 'kg-tr4-...'))`, removed at the end); `HOME` and `KG_SESSIONS_DIR` pointed at temp folders whenever a CLI, hook or daemon runs; `OLLAMA_URL=http://127.0.0.1:9` for `kg doctor`; never `~/.knowledge-graph`, never upcoz-mobile, never a real `claude`/`ccs`. Where a hook must find `kg`, put a shim in a temp bin folder: `#!/bin/sh` + `exec node "<repo>/dist/cli.js" "$@"`, and set `KG_RUN_EXTRA_PATH=` (empty) so `kg-run.sh` never finds the real `/usr/local/bin/kg`.
5. Output format of every new test script: one line per case `  ok   <name>` / `  FAIL <name> -- <detail>` on stderr, a final `Results: N passed, M failed`, exit 1 when M > 0. An optional first argument selects a part (`A`, `B`, ...); no argument runs all.
6. Build only under the lock: `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock`.
7. Markers: `mkdir -p /tmp/kg-tr4`; touch `/tmp/kg-tr4/<TASK>.done` as the last step of a task, only after its done check passed. Waits are foreground `until [ -f ... ]; do sleep 30; done` loops with no `exit` inside.
8. No commit, no push, no `bash install.sh`, no `kg init` in this repository. Pre-TR4 tests are not edited (one exception, index decision 11, done by B2).
9. One final report per builder, under 4000 characters.

---

## Task A1: `src/artifacts.ts`, the pure part

**Files:**
- Create: `src/artifacts.ts`
- Create: `scripts/artifacts-test.ts` (Part A)

The module's whole public surface (A1 and A2 together) is fixed here so lane cli can code against it while A2 is being built:

```ts
export type ArtifactKind = 'rule' | 'skill' | 'hooks';                 // an artifacts.json entry
export interface ArtifactEntry { kind: ArtifactKind; source: string; target: string; previous?: string[] }
export type TargetKind = 'rule' | 'skill' | 'hook' | 'registrations';   // one installed target
export type ArtifactState = 'ok' | 'stale' | 'modified' | 'missing';
export interface Triple { event: string; matcher: string; command: string }
export interface ShippedTarget { target: string; kind: TargetKind; version: string; content?: string; triples?: Triple[]; previous?: string[] }
export interface TargetReport { target: string; kind: TargetKind; state: ArtifactState }
export interface ProjectReport { targets: TargetReport[]; where: 'shared' | 'local' | 'both' | 'none'; notes: string[]; projectFormat: number }
export interface InstallLine { action: 'added' | 'updated' | 'unchanged' | 'kept' | 'removed legacy' | 'kept legacy' | 'moved' | 'not managed'; target: string; detail?: string }
export interface InstallResult { lines: InstallLine[]; changed: boolean }

export const INSTALLED_REL, SHARED_SETTINGS_REL, LOCAL_SETTINGS_REL, REGISTRATIONS_TARGET, LEGACY_SKILLS_REL, PR_SKILL_DIR, RUN_WRAPPER;

// A1 (pure)
contentVersion(text): string; artifactsDir(env?): string; checkSkillTarget(target): string | null;
readArtifactList(dir): ArtifactEntry[]; artifactsHash(dir): string;
isKgCommand(cmd): boolean; toSharedCommand(cmd): string; normalizeKgCommand(cmd): string;
kgTriples(settings): Triple[]; registrationsVersion(triples): string;
stripKgRegistrations(settings): { settings; removed: number }; mergeKgRegistrations(settings, triples): settings;
artifactState({ kind, file, recorded, shipped }): ArtifactState;
// A2 (file system)
generateHooks(scriptPath): { files: Map<string, string>; triples: Triple[] };
shippedTargets(dir, only?): ShippedTarget[]; readInstalled(root): Record<string, string>; writeInstalled(root, map): boolean;
installArtifacts(root, { dir?, only?, overwrite? }): InstallResult; notManaged(root, targets, kinds): { target: string; detail?: string }[];
inspectProject(root, dir?): ProjectReport; formatInstallLine(line): string;
```

- [ ] **Step 1: consult and set up**

Run: `kg query "kg init installer artifacts installed.json settings.json registrations"` (unpiped). Then `mkdir -p /tmp/kg-tr4`.

- [ ] **Step 2: write `scripts/artifacts-test.ts` Part A (it fails: the module does not exist)**

```ts
#!/usr/bin/env npx tsx
/**
 * artifacts-test: the shared-artifacts installer (team-readiness spec 7.1, TR4 plan part a).
 * Part A: pure helpers of src/artifacts.ts. Part B: generation, install, states, legacy copies, in temp folders.
 * Run: npx tsx scripts/artifacts-test.ts [A|B]. Source via tsx; Part B needs bash + jq.
 */
import { createHash } from 'crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import * as A from '../src/artifacts.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
function throwsWith(fn: () => unknown, re: RegExp): boolean { try { fn(); return false; } catch (e) { return re.test((e as Error).message); } }
const tmps: string[] = [];
function tmp(p: string): string { const d = mkdtempSync(join(tmpdir(), p)); tmps.push(d); return d; }
function write(p: string, text: string): void { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }
const sha12 = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 12);

/** A fixture artifacts folder: a rule, two skills and (optional) the hooks entry with a copy of the real script. */
function fixture(o: { hooks?: boolean; previousOfA?: string[] } = {}): string {
  const d = tmp('kg-tr4-fx-');
  write(join(d, 'rules', 'knowledge-graph.md'), '# rule v1\n');
  write(join(d, 'skills', 'kg-a', 'SKILL.md'), '---\nname: kg-a\n---\nA\n');
  write(join(d, 'skills', 'kg-b', 'SKILL.md'), '---\nname: kg-b\n---\nB\n');
  const artifacts: object[] = [
    { kind: 'rule', source: 'rules/knowledge-graph.md', target: '.claude/rules/knowledge-graph.md' },
    { kind: 'skill', source: 'skills/kg-a/SKILL.md', target: '.claude/skills/kg-a/SKILL.md', ...(o.previousOfA ? { previous: o.previousOfA } : {}) },
    { kind: 'skill', source: 'skills/kg-b/SKILL.md', target: '.claude/skills/kg-b/SKILL.md' },
  ];
  if (o.hooks) {
    mkdirSync(join(d, 'scripts'), { recursive: true });
    cpSync(join(ROOT, 'scripts', 'setup-hooks.sh'), join(d, 'scripts', 'setup-hooks.sh'));
    artifacts.push({ kind: 'hooks', source: 'scripts/setup-hooks.sh', target: '.claude/hooks/' });
  }
  write(join(d, 'artifacts.json'), `${JSON.stringify({ artifacts }, null, 2)}\n`);
  return d;
}

function partA(): void {
  console.error('\n[Part A] pure helpers');
  assert(A.contentVersion('x') === sha12('x'), 'contentVersion = first 12 hex of sha256');
  assert(A.artifactsDir({ KG_ARTIFACTS_DIR: '/x' } as NodeJS.ProcessEnv) === '/x', 'artifactsDir honours KG_ARTIFACTS_DIR');
  assert(existsSync(join(A.artifactsDir({} as NodeJS.ProcessEnv), 'package.json')), 'artifactsDir defaults to the package root');
  assert(A.checkSkillTarget('.claude/skills/kg-a/SKILL.md') === null, 'flat skill target accepted');
  assert(/would not discover/.test(A.checkSkillTarget('.claude/skills/knowledge-graph/kg-a/SKILL.md') ?? ''), 'nested skill target refused');
  assert(A.checkSkillTarget('.claude/skills/kg-a/README.md') !== null, 'a skill target must be SKILL.md');

  const fx = fixture();
  assert(A.readArtifactList(fx).length === 3, 'readArtifactList reads the fixture');
  const bad = (artifacts: object[]) => { const d = tmp('kg-tr4-bad-'); write(join(d, 'artifacts.json'), JSON.stringify({ artifacts })); return d; };
  assert(throwsWith(() => A.readArtifactList(bad([{ kind: 'skill', source: 's/SKILL.md', target: '.claude/skills/knowledge-graph/x/SKILL.md' }])), /would not discover/), 'a nested skill entry is refused');
  assert(throwsWith(() => A.readArtifactList(tmp('kg-tr4-none-')), /artifacts\.json/), 'a missing list names artifacts.json');
  assert(throwsWith(() => A.readArtifactList(bad([{ kind: 'rule', source: '../x.md', target: '.claude/rules/x.md' }])), /relative/), 'a path leaving its folder is refused');
  assert(throwsWith(() => A.readArtifactList(bad([{ kind: 'rule', source: 'a.md', target: '.claude/rules/x.md' }, { kind: 'rule', source: 'b.md', target: '.claude/rules/x.md' }])), /twice/), 'a duplicate target is refused');
  assert(throwsWith(() => A.readArtifactList(bad([{ kind: 'skill', source: 's.md', target: '.claude/skills/x/SKILL.md', previous: ['nothex'] }])), /previous/), 'previous must hold 12-hex versions');

  const h1 = A.artifactsHash(fx);
  assert(/^[0-9a-f]{16}$/.test(h1) && A.artifactsHash(fx) === h1, 'artifactsHash is 16 hex and stable');
  writeFileSync(join(fx, 'skills', 'kg-a', 'SKILL.md'), 'changed\n');
  const h2 = A.artifactsHash(fx);
  assert(h2 !== h1, 'artifactsHash changes with a source file');
  writeFileSync(join(fx, 'artifacts.json'), readFileSync(join(fx, 'artifacts.json'), 'utf-8') + '\n');
  assert(A.artifactsHash(fx) !== h2, 'artifactsHash changes with artifacts.json');

  const W = A.RUN_WRAPPER;
  assert(W === '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh', 'RUN_WRAPPER is the anchored kg-run.sh path');
  assert(A.isKgCommand('kg prime') && A.isKgCommand('"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-lib.sh') && A.isKgCommand(`${W} prime`), 'isKgCommand: kg ..., .claude/hooks/kg-*');
  assert(!A.isKgCommand('kgx') && !A.isKgCommand('echo kg prime') && !A.isKgCommand('.claude/hooks/require-agent.sh') && !A.isKgCommand(undefined), 'isKgCommand: others are not KG');
  assert(A.toSharedCommand('kg goal bind') === `${W} goal bind` && A.toSharedCommand('"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-lib.sh') === '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-lib.sh', 'toSharedCommand wraps only kg ...');
  assert(A.normalizeKgCommand(`${W} goal bind`) === 'kg goal bind' && A.normalizeKgCommand('x.sh') === 'x.sh', 'normalizeKgCommand is the inverse');

  const settings = {
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }, { type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-pr-gate.sh' }] }],
    },
  };
  const t = A.kgTriples(settings);
  assert(t.length === 2 && t.every((x) => A.isKgCommand(x.command)), 'kgTriples keeps KG commands only', JSON.stringify(t));
  assert(A.registrationsVersion(t) === A.registrationsVersion([...t].reverse()), 'registrationsVersion ignores order');
  assert(A.registrationsVersion(t) !== A.registrationsVersion([{ ...t[0], command: 'kg context' }, t[1]]), 'registrationsVersion changes with a command');
  const s = A.stripKgRegistrations(settings);
  assert(s.removed === 2 && !s.settings.hooks?.SessionStart && s.settings.hooks?.PreToolUse?.[0].hooks?.length === 1 && (s.settings as any).permissions.allow[0] === 'Bash(ls)', 'strip keeps non-KG hooks and other keys, drops empty entries and events');
  assert(settings.hooks.SessionStart.length === 1, 'strip does not mutate its input');
  const shipped = [{ event: 'SessionStart', matcher: '', command: `${W} prime` }, { event: 'PreToolUse', matcher: 'Bash', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-pr-gate.sh' }];
  const m1 = A.mergeKgRegistrations(settings, shipped);
  const m2 = A.mergeKgRegistrations(m1, shipped);
  assert(JSON.stringify(m1) === JSON.stringify(m2), 'merge is idempotent');
  assert(A.registrationsVersion(A.kgTriples(m1)) === A.registrationsVersion(shipped), 'merge leaves exactly the shipped KG registrations');
  assert(m1.hooks?.PreToolUse?.[0].hooks?.some((h) => h.command === './mine.sh') === true && !JSON.stringify(m1).includes('"kg prime"'), 'merge keeps the non-KG hook in its matcher and drops the old KG one');

  const st = (kind: A.TargetKind, file: string | null, recorded: string | undefined, shippedV: string) => A.artifactState({ kind, file, recorded, shipped: shippedV });
  assert(st('rule', null, 'a', 'a') === 'missing', 'state: absent file -> missing');
  assert(st('rule', 'a', 'a', 'a') === 'ok', 'state: file = recorded = shipped -> ok');
  assert(st('rule', 'a', 'a', 'b') === 'stale', 'state: file = recorded, shipped differs -> stale');
  assert(st('rule', 'x', 'a', 'b') === 'modified', 'state: file differs from recorded -> modified');
  assert(st('rule', 'b', 'a', 'b') === 'ok', 'state: file already equals shipped -> ok');
  assert(st('hook', 'x', undefined, 'b') === 'stale' && st('registrations', 'x', undefined, 'b') === 'stale', 'state: unrecorded generated target that differs -> stale (decision 6)');
  assert(st('skill', 'x', undefined, 'b') === 'modified' && st('rule', 'x', undefined, 'b') === 'modified', 'state: unrecorded rule or skill that differs -> modified (decision 6)');
  assert(st('skill', 'b', undefined, 'b') === 'ok', 'state: unrecorded but equal -> ok');
}

// partB() is added by task A2.

function main(): void {
  const which = process.argv[2];
  console.error('artifacts test');
  try {
    if (!which || which === 'A') partA();
    // A2 adds: if (!which || which === 'B') partB();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { for (const d of tmps) rmSync(d, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
```

- [ ] **Step 3: run it, see it fail**

Run: `npx tsx scripts/artifacts-test.ts A`
Expected: fails to load (`Cannot find module '../src/artifacts.js'`).

- [ ] **Step 4: write `src/artifacts.ts` (pure part; A2 appends the rest)**

```ts
/**
 * Shared project artifacts (team-readiness spec 7.1, sub-project 4; workflow-tools 3A.4): the one installer behind
 * `kg init`, `kg setup-hooks` and `kg setup-skills`, and the per-target states `kg doctor` prints.
 * The list is artifacts.json in the package root of the running build (KG_ARTIFACTS_DIR overrides it, tests only),
 * so the artifacts always match the code that installs them (TR4 plan decision 1). A target's version is the first
 * 12 hex of the sha256 of its content; .knowledge-graph/installed.json records what was installed.
 */
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { dirname, isAbsolute, join, normalize } from 'path';
import { fileURLToPath } from 'url';

export type ArtifactKind = 'rule' | 'skill' | 'hooks';
export interface ArtifactEntry { kind: ArtifactKind; source: string; target: string; previous?: string[] }
export type TargetKind = 'rule' | 'skill' | 'hook' | 'registrations';
export type ArtifactState = 'ok' | 'stale' | 'modified' | 'missing';
export interface Triple { event: string; matcher: string; command: string }

export const INSTALLED_REL = '.knowledge-graph/installed.json';
export const SHARED_SETTINGS_REL = '.claude/settings.json';
export const LOCAL_SETTINGS_REL = '.claude/settings.local.json';
/** installed.json key of the KG part of the shared registrations. */
export const REGISTRATIONS_TARGET = '.claude/settings.json#hooks';
export const LEGACY_SKILLS_REL = '.claude/skills/knowledge-graph';
/** Installed by `kg pr setup`, not by this installer (TR4 plan decision 8): never "not managed". */
export const PR_SKILL_DIR = '.claude/skills/kg-pr-flow';
export const RUN_WRAPPER = '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh';
const SKILL_TARGET = /^\.claude\/skills\/[^/]+\/SKILL\.md$/;

export function contentVersion(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** The package root of the running build: the folder above dist/ (or above src/ under tsx). */
export function artifactsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KG_ARTIFACTS_DIR || join(dirname(fileURLToPath(import.meta.url)), '..');
}

/** The one target check (ruling TR-7): Claude Code discovers only .claude/skills/<name>/SKILL.md. */
export function checkSkillTarget(target: string): string | null {
  return SKILL_TARGET.test(target) ? null : `skill target ${target} is not .claude/skills/<name>/SKILL.md, so Claude Code would not discover it`;
}

function safeRel(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && !isAbsolute(p) && !normalize(p).split('/').includes('..');
}

export function readArtifactList(dir: string): ArtifactEntry[] {
  const file = join(dir, 'artifacts.json');
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf-8')); } catch (e) { throw new Error(`cannot read the artifact list ${file}: ${(e as Error).message}`); }
  const list = (raw as { artifacts?: unknown } | null)?.artifacts;
  if (!Array.isArray(list)) throw new Error(`${file}: "artifacts" must be an array`);
  const seen = new Set<string>();
  let hooks = 0;
  return list.map((e, i) => {
    const x = (e ?? {}) as Partial<ArtifactEntry>;
    if (x.kind !== 'rule' && x.kind !== 'skill' && x.kind !== 'hooks') throw new Error(`${file} entry ${i}: kind must be rule, skill or hooks`);
    if (!safeRel(x.source) || !safeRel(x.target)) throw new Error(`${file} entry ${i}: source and target must be relative paths inside their folder`);
    if (x.kind === 'skill') { const r = checkSkillTarget(x.target); if (r) throw new Error(`${file} entry ${i}: ${r}`); }
    if (x.kind === 'hooks' && ++hooks > 1) throw new Error(`${file}: more than one hooks entry`);
    if (seen.has(x.target)) throw new Error(`${file}: target ${x.target} listed twice`);
    seen.add(x.target);
    if (x.previous !== undefined && !(Array.isArray(x.previous) && x.previous.every((v) => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v)))) {
      throw new Error(`${file} entry ${i}: previous must be a list of 12-hex versions`);
    }
    return { kind: x.kind, source: x.source, target: x.target, ...(x.previous ? { previous: x.previous } : {}) };
  });
}

/** R9 + TR4: one hash over artifacts.json and every source it names; ARTIFACTS_HASH in src/version.ts pins it. */
export function artifactsHash(dir: string): string {
  const h = createHash('sha256');
  h.update(readFileSync(join(dir, 'artifacts.json')));
  for (const e of readArtifactList(dir)) { h.update(`\0${e.source}\0`); h.update(readFileSync(join(dir, e.source))); }
  return h.digest('hex').slice(0, 16);
}

/** Spec 7.1: a KG registration is a command that starts with `kg ` or names .claude/hooks/kg-. */
export function isKgCommand(cmd: unknown): boolean {
  return typeof cmd === 'string' && (/^kg\s/.test(cmd) || cmd.includes('.claude/hooks/kg-'));
}
/** A shared registration runs kg through kg-run.sh, so a teammate without kg gets no error (spec 7.1). */
export function toSharedCommand(cmd: string): string {
  return /^kg\s/.test(cmd) ? `${RUN_WRAPPER} ${cmd.replace(/^kg\s+/, '')}` : cmd;
}
export function normalizeKgCommand(cmd: string): string {
  return cmd.startsWith(`${RUN_WRAPPER} `) ? `kg ${cmd.slice(RUN_WRAPPER.length + 1)}` : cmd;
}

type HookCmd = { type?: string; command?: string };
type HookEntry = { matcher?: string; hooks?: HookCmd[] };
export type Settings = Record<string, unknown> & { hooks?: Record<string, HookEntry[]> };

const line = (t: Triple) => `${t.event}\t${t.matcher}\t${t.command}`;

export function kgTriples(settings: unknown): Triple[] {
  const hooks = (settings as Settings | null)?.hooks;
  if (!hooks || typeof hooks !== 'object') return [];
  const out = new Map<string, Triple>();
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) for (const h of entry?.hooks ?? []) {
      if (!isKgCommand(h?.command)) continue;
      const t = { event, matcher: entry.matcher ?? '', command: h.command as string };
      out.set(line(t), t);
    }
  }
  return [...out.keys()].sort().map((k) => out.get(k)!);
}

/** Order-insensitive (TR4 plan decision 5). */
export function registrationsVersion(triples: Triple[]): string {
  return contentVersion([...new Set(triples.map(line))].sort().join('\n'));
}

export function stripKgRegistrations(settings: Settings): { settings: Settings; removed: number } {
  const copy = JSON.parse(JSON.stringify(settings ?? {})) as Settings;
  let removed = 0;
  if (!copy.hooks || typeof copy.hooks !== 'object') return { settings: copy, removed };
  for (const event of Object.keys(copy.hooks)) {
    const entries = (Array.isArray(copy.hooks[event]) ? copy.hooks[event] : [])
      .map((entry) => {
        const keep = (entry.hooks ?? []).filter((h) => !isKgCommand(h?.command));
        removed += (entry.hooks ?? []).length - keep.length;
        return { ...entry, hooks: keep };
      })
      .filter((entry) => entry.hooks.length > 0);
    if (entries.length > 0) copy.hooks[event] = entries; else delete copy.hooks[event];
  }
  if (Object.keys(copy.hooks).length === 0) delete copy.hooks;
  return { settings: copy, removed };
}

/** Drop every KG registration, then add `triples` the way setup-hooks.sh's add_hook does (same matcher = same entry). */
export function mergeKgRegistrations(settings: Settings, triples: Triple[]): Settings {
  const out = stripKgRegistrations(settings).settings;
  for (const t of triples) {
    out.hooks ??= {};
    const entries = (out.hooks[t.event] ??= []);
    const entry = entries.find((e) => (e.matcher ?? '') === t.matcher);
    if (!entry) { entries.push({ matcher: t.matcher, hooks: [{ type: 'command', command: t.command }] }); continue; }
    entry.hooks ??= [];
    if (!entry.hooks.some((h) => h.command === t.command)) entry.hooks.push({ type: 'command', command: t.command });
  }
  return out;
}

/** Spec 7.1's four states, plus TR4 plan decision 6 for a target installed.json does not record. */
export function artifactState(o: { kind: TargetKind; file: string | null; recorded?: string; shipped: string }): ArtifactState {
  if (o.file === null) return 'missing';
  if (o.recorded === undefined) {
    if (o.file === o.shipped) return 'ok';
    return o.kind === 'hook' || o.kind === 'registrations' ? 'stale' : 'modified';
  }
  if (o.file === o.recorded) return o.file === o.shipped ? 'ok' : 'stale';
  return o.file === o.shipped ? 'ok' : 'modified';
}
```

- [ ] **Step 5: run Part A and tsc**

Run: `npx tsx scripts/artifacts-test.ts A` -> `Results: N passed, 0 failed`. Run: `npx tsc --noEmit -p .` -> exit 0.

- [ ] **Step 6: marker**

`touch /tmp/kg-tr4/A1.done`

---

## Task A2: generation, install, states, legacy copies

**Files:**
- Modify: `src/artifacts.ts` (extend the imports, append the code below, keep all types in one block at the top)
- Modify: `scripts/artifacts-test.ts` (add `partB`, call it from `main`)

- [ ] **Step 1: consult**

`kg query "legacy nested skill copies hub not managed installed.json"` (unpiped).

- [ ] **Step 2: write Part B of the test**

Add to `scripts/artifacts-test.ts`, and in `main` replace the comment line with `if (!which || which === 'B') partB();`:

```ts
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (r === '.git') continue;
      if (statSync(join(root, r)).isDirectory()) walk(r); else out.set(r, readFileSync(join(root, r), 'utf-8'));
    }
  };
  walk('');
  return out;
}
const same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const texts = (r: A.InstallResult) => r.lines.map(A.formatInstallLine);
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));

function partB(): void {
  console.error('\n[Part B] generation, install, states, legacy copies (bash + jq)');
  const scriptLines = readFileSync(join(ROOT, 'scripts', 'setup-hooks.sh'), 'utf-8').split('\n').filter((l) => l.startsWith('cat > "$HOOKS_DIR/')).length;
  const g = A.generateHooks(join(ROOT, 'scripts', 'setup-hooks.sh'));
  assert(g.files.size === scriptLines, 'generateHooks: one file per generated script', `${g.files.size} vs ${scriptLines}`);
  for (const n of ['kg-lib.sh', 'kg-run.sh', 'kg-pr-gate.sh', 'kg-sync-conflict-check.sh', 'kg-mark-state-used.sh']) assert(g.files.has(`.claude/hooks/${n}`), `generateHooks: ${n}`);
  assert(g.triples.some((t) => t.event === 'SessionStart' && t.command === `${A.RUN_WRAPPER} prime`), 'generateHooks: prime goes through kg-run.sh');
  assert(g.triples.every((t) => !/^kg\s/.test(t.command)), 'generateHooks: no bare kg command in shared registrations');

  // Fresh install with a local file holding one KG and one non-KG hook.
  const fx = fixture({ hooks: true });
  const root = tmp('kg-tr4-proj-');
  write(join(root, '.claude', 'settings.local.json'), JSON.stringify({
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }] }],
    },
  }, null, 2));
  let r = A.installArtifacts(root, { dir: fx });
  const t1 = texts(r);
  assert(r.changed && t1.includes('added .claude/rules/knowledge-graph.md') && t1.includes('added .claude/skills/kg-a/SKILL.md') && t1.includes('added .claude/hooks/kg-run.sh') && t1.includes(`added ${A.REGISTRATIONS_TARGET}`), 'install: added lines', t1.join(' | '));
  assert(t1.includes('moved 1 KG registration(s) out of .claude/settings.local.json (backup .claude/settings.local.json.bak)'), 'install: the local KG registration is moved', t1.join(' | '));
  const local = readJson(join(root, '.claude', 'settings.local.json'));
  assert(A.kgTriples(local).length === 0 && local.hooks.PreToolUse[0].hooks[0].command === './mine.sh' && local.permissions.allow[0] === 'Bash(ls)', 'install: local keeps only non-KG content');
  assert(existsSync(join(root, '.claude', 'settings.local.json.bak')), 'install: local backup written');
  const shared = readJson(join(root, '.claude', 'settings.json'));
  assert(A.registrationsVersion(A.kgTriples(shared)) === A.registrationsVersion(g.triples), 'install: shared holds exactly the shipped registrations');
  assert((statSync(join(root, '.claude', 'hooks', 'kg-run.sh')).mode & 0o111) !== 0, 'install: hook scripts are executable');
  const rec = readJson(join(root, A.INSTALLED_REL));
  assert(rec.artifacts['.claude/rules/knowledge-graph.md'] === sha12('# rule v1\n') && typeof rec.artifacts[A.REGISTRATIONS_TARGET] === 'string', 'install: installed.json records versions');
  assert(readFileSync(join(root, A.INSTALLED_REL), 'utf-8') === `${JSON.stringify(rec, null, 2)}\n` && Object.keys(rec.artifacts).join() === Object.keys(rec.artifacts).sort().join(), 'install: installed.json sorted, 2-space, final newline');

  // A second run changes nothing.
  const before = snapshot(root);
  r = A.installArtifacts(root, { dir: fx });
  assert(!r.changed && r.lines.every((l) => l.action === 'unchanged') && same(before, snapshot(root)), 'install twice: all unchanged, no byte changed', texts(r).filter((l) => !l.startsWith('unchanged')).join(' | '));

  // States through inspectProject.
  let rep = A.inspectProject(root, fx);
  assert(rep.targets.every((x) => x.state === 'ok') && rep.where === 'shared', 'inspect: all ok, registrations shared');
  writeFileSync(join(root, '.claude', 'rules', 'knowledge-graph.md'), '# my edit\n');
  writeFileSync(join(fx, 'skills', 'kg-a', 'SKILL.md'), '---\nname: kg-a\n---\nA2\n');
  rmSync(join(root, '.claude', 'skills', 'kg-b'), { recursive: true });
  rep = A.inspectProject(root, fx);
  const stateOf = (x: string) => rep.targets.find((y) => y.target === x)?.state;
  assert(stateOf('.claude/rules/knowledge-graph.md') === 'modified' && stateOf('.claude/skills/kg-a/SKILL.md') === 'stale' && stateOf('.claude/skills/kg-b/SKILL.md') === 'missing', 'inspect: modified, stale, missing');
  r = A.installArtifacts(root, { dir: fx });
  const t3 = texts(r);
  assert(t3.includes('kept: locally modified .claude/rules/knowledge-graph.md (kg init --overwrite replaces it)') && t3.includes('updated .claude/skills/kg-a/SKILL.md') && t3.includes('added .claude/skills/kg-b/SKILL.md'), 'install: keeps modified, updates stale, adds missing', t3.join(' | '));
  assert(readFileSync(join(root, '.claude', 'rules', 'knowledge-graph.md'), 'utf-8') === '# my edit\n', 'install: the edit survives');
  r = A.installArtifacts(root, { dir: fx, overwrite: true });
  assert(texts(r).includes('updated .claude/rules/knowledge-graph.md') && readFileSync(join(root, '.claude', 'rules', 'knowledge-graph.md'), 'utf-8') === '# rule v1\n', 'install --overwrite replaces the edit');

  // KG registrations in both files -> both.
  write(join(root, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }] } }));
  assert(A.inspectProject(root, fx).where === 'both', 'inspect: KG registrations in both files -> both');

  // Unrecorded targets (decision 6): a differing hook is stale and refreshed, a differing skill is modified and kept.
  const old = tmp('kg-tr4-old-');
  write(join(old, '.claude', 'hooks', 'kg-lib.sh'), '# old generated\n');
  write(join(old, '.claude', 'skills', 'kg-a', 'SKILL.md'), 'hand written\n');
  r = A.installArtifacts(old, { dir: fx });
  assert(texts(r).includes('updated .claude/hooks/kg-lib.sh') && texts(r).includes('kept: locally modified .claude/skills/kg-a/SKILL.md (kg init --overwrite replaces it)'), 'install: unrecorded hook refreshed, unrecorded skill kept', texts(r).join(' | '));

  // Only one kind (kg setup-skills): hooks untouched, no hook-folder notes.
  const onlySkills = tmp('kg-tr4-only-');
  write(join(onlySkills, '.claude', 'hooks', 'kg-custom.sh'), 'x\n');
  r = A.installArtifacts(onlySkills, { dir: fx, only: 'skill' });
  assert(r.lines.every((l) => l.target.startsWith('.claude/skills/')) && !existsSync(join(onlySkills, '.claude', 'settings.json')), 'install only skills: skill lines only, no settings written', texts(r).join(' | '));

  // Legacy nested copies (decision 7) and the hub.
  const prevA = sha12('old A\n');
  const fx2 = fixture({ previousOfA: [prevA] });
  const leg = tmp('kg-tr4-legacy-');
  write(join(leg, A.LEGACY_SKILLS_REL, 'kg-a', 'SKILL.md'), 'old A\n');                          // an earlier shipped version
  write(join(leg, A.LEGACY_SKILLS_REL, 'kg-b', 'SKILL.md'), '---\nname: kg-b\n---\nB edited\n');  // a person's edit
  write(join(leg, A.LEGACY_SKILLS_REL, 'SKILL.md'), '# hub\n');
  write(join(leg, '.claude', 'hooks', 'kg-safe-prime.sh'), 'x\n');
  write(join(leg, '.claude', 'skills', 'kg-pr-flow', 'SKILL.md'), 'pr\n');
  r = A.installArtifacts(leg, { dir: fx2 });
  const t4 = texts(r);
  assert(t4.includes(`removed legacy ${A.LEGACY_SKILLS_REL}/kg-a/SKILL.md`) && !existsSync(join(leg, A.LEGACY_SKILLS_REL, 'kg-a')), 'legacy: a copy equal to a previous version is removed with its folder');
  assert(t4.includes(`kept legacy ${A.LEGACY_SKILLS_REL}/kg-b/SKILL.md (differs from every shipped version)`), 'legacy: an edited copy is kept');
  assert(t4.includes(`not managed: ${A.LEGACY_SKILLS_REL}/SKILL.md (a hand-written hub; it routes to nested copies that may be gone)`), 'legacy: the hub is not managed', t4.join(' | '));
  assert(!t4.includes('not managed: .claude/hooks/kg-safe-prime.sh'), 'install without a hooks entry does not scan the hooks folder');
  assert(!t4.some((l) => l.includes('kg-pr-flow')), 'kg-pr-flow is never reported (decision 8)');
  const rep2 = A.inspectProject(leg, fx2);
  assert(rep2.notes.includes(`legacy nested copy: ${A.LEGACY_SKILLS_REL}/kg-b/SKILL.md (kg init removes it when it equals a shipped version)`), 'inspect: a remaining nested copy is a note', rep2.notes.join(' | '));

  // The hooks folder is scanned when the hooks kind is in scope.
  const leg2 = tmp('kg-tr4-legacy2-');
  write(join(leg2, '.claude', 'hooks', 'kg-safe-prime.sh'), 'x\n');
  r = A.installArtifacts(leg2, { dir: fx });
  assert(texts(r).includes('not managed: .claude/hooks/kg-safe-prime.sh'), 'not managed: an unknown kg-*.sh hook');

  // R9 (decision 16).
  const newer = tmp('kg-tr4-newer-');
  write(join(newer, '.knowledge-graph', 'config.json'), JSON.stringify({ kg_format: 99 }));
  assert(throwsWith(() => A.installArtifacts(newer, { dir: fx }), /needs kg format 99/), 'install refuses a project with a newer kg_format');
}
```

- [ ] **Step 3: wait for B1, run Part B, see it fail**

`until [ -f /tmp/kg-tr4/B1.done ]; do sleep 30; done` (B1 adds `kg-run.sh` to `setup-hooks.sh`). Then `npx tsx scripts/artifacts-test.ts B` -> fails (`A.generateHooks is not a function`).

- [ ] **Step 4: extend `src/artifacts.ts`**

Imports become:

```ts
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, dirname, isAbsolute, join, normalize } from 'path';
import { fileURLToPath } from 'url';
import { formatRefusal, readProjectFormat } from './sync/kg-format.js';
```

Types added to the top block:

```ts
export interface ShippedTarget { target: string; kind: TargetKind; version: string; content?: string; triples?: Triple[]; previous?: string[] }
export interface TargetReport { target: string; kind: TargetKind; state: ArtifactState }
export interface ProjectReport { targets: TargetReport[]; where: 'shared' | 'local' | 'both' | 'none'; notes: string[]; projectFormat: number }
export interface InstallLine { action: 'added' | 'updated' | 'unchanged' | 'kept' | 'removed legacy' | 'kept legacy' | 'moved' | 'not managed'; target: string; detail?: string }
export interface InstallResult { lines: InstallLine[]; changed: boolean }
```

Appended code:

```ts
/** Runs the shipped setup-hooks.sh in a temp folder: the generated scripts, and its registrations in shared form. */
export function generateHooks(scriptPath: string): { files: Map<string, string>; triples: Triple[] } {
  const tmp = mkdtempSync(join(tmpdir(), 'kg-hooks-gen-'));
  try {
    const r = spawnSync('bash', [scriptPath], { cwd: tmp, env: { ...process.env, PWD: tmp }, encoding: 'utf-8' });
    if (r.status !== 0) {
      const last = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.trim().split('\n').filter(Boolean).pop() ?? '';
      throw new Error(`hook generation failed (${scriptPath}): ${last.replace(/\x1b\[[0-9;]*m/g, '')}`);
    }
    const dir = join(tmp, '.claude', 'hooks');
    const files = new Map<string, string>();
    for (const name of readdirSync(dir).sort()) files.set(`.claude/hooks/${name}`, readFileSync(join(dir, name), 'utf-8'));
    const local = JSON.parse(readFileSync(join(tmp, LOCAL_SETTINGS_REL), 'utf-8'));
    return { files, triples: kgTriples(local).map((t) => ({ ...t, command: toSharedCommand(t.command) })) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function shippedTargets(dir: string, only?: ArtifactKind): ShippedTarget[] {
  const out: ShippedTarget[] = [];
  for (const e of readArtifactList(dir)) {
    if (only && e.kind !== only) continue;
    if (e.kind === 'hooks') {
      const g = generateHooks(join(dir, e.source));
      for (const [target, content] of g.files) out.push({ target, kind: 'hook', version: contentVersion(content), content });
      out.push({ target: REGISTRATIONS_TARGET, kind: 'registrations', version: registrationsVersion(g.triples), triples: g.triples });
      continue;
    }
    const content = readFileSync(join(dir, e.source), 'utf-8');
    out.push({ target: e.target, kind: e.kind, version: contentVersion(content), content, ...(e.previous ? { previous: e.previous } : {}) });
  }
  return out;
}

function readSettings(path: string): Settings | null {
  if (!existsSync(path)) return null;
  const v = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${path} is not a JSON object`);
  return v as Settings;
}

function currentVersion(root: string, t: ShippedTarget): string | null {
  if (t.kind === 'registrations') {
    const triples = kgTriples(readSettings(join(root, SHARED_SETTINGS_REL)));
    return triples.length > 0 ? registrationsVersion(triples) : null;
  }
  const p = join(root, t.target);
  return existsSync(p) ? contentVersion(readFileSync(p, 'utf-8')) : null;
}

export function readInstalled(root: string): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(join(root, INSTALLED_REL), 'utf-8'))?.artifacts;
    return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
  } catch { return {}; }
}

/** Sorted keys, 2-space indent, final newline; written only when the text changes (decision 15). */
export function writeInstalled(root: string, artifacts: Record<string, string>): boolean {
  const sorted = Object.fromEntries(Object.keys(artifacts).sort().map((k) => [k, artifacts[k]]));
  const text = `${JSON.stringify({ artifacts: sorted }, null, 2)}\n`;
  const p = join(root, INSTALLED_REL);
  if (existsSync(p) && readFileSync(p, 'utf-8') === text) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return true;
}

function writeTarget(root: string, t: ShippedTarget): void {
  if (t.kind === 'registrations') {
    const p = join(root, SHARED_SETTINGS_REL);
    const merged = mergeKgRegistrations(readSettings(p) ?? {}, t.triples ?? []);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, `${JSON.stringify(merged, null, 2)}\n`);
    return;
  }
  const p = join(root, t.target);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, t.content ?? '');
  if (t.kind === 'hook') chmodSync(p, 0o755);
}

/** Spec 7.1: KG registrations leave .claude/settings.local.json (backup once, like setup-hooks.sh). */
function moveLocalRegistrations(root: string): InstallLine | null {
  const p = join(root, LOCAL_SETTINGS_REL);
  const local = readSettings(p);
  if (!local) return null;
  const { settings, removed } = stripKgRegistrations(local);
  if (removed === 0) return null;
  if (!existsSync(`${p}.bak`)) copyFileSync(p, `${p}.bak`);
  writeFileSync(p, `${JSON.stringify(settings, null, 2)}\n`);
  return { action: 'moved', target: LOCAL_SETTINGS_REL, detail: `${removed} KG registration(s)` };
}

function removeIfEmpty(dir: string): void {
  try { if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true }); } catch { /* absent */ }
}

/** Decision 7: a nested copy equal to the shipped version or an earlier shipped version goes; any other is kept. */
function cleanLegacySkills(root: string, targets: ShippedTarget[]): InstallLine[] {
  const lines: InstallLine[] = [];
  for (const t of targets) {
    if (t.kind !== 'skill') continue;
    const rel = `${LEGACY_SKILLS_REL}/${basename(dirname(t.target))}/SKILL.md`;
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    const v = contentVersion(readFileSync(p, 'utf-8'));
    if (v === t.version || (t.previous ?? []).includes(v)) {
      rmSync(p);
      removeIfEmpty(dirname(p));
      lines.push({ action: 'removed legacy', target: rel });
    } else {
      lines.push({ action: 'kept legacy', target: rel });
    }
  }
  removeIfEmpty(join(root, LEGACY_SKILLS_REL));
  return lines;
}

/** Files in a KG folder no entry names (spec 7.1: a note, never a state). Only the folders of `kinds` are scanned. */
export function notManaged(root: string, targets: string[], kinds: Set<TargetKind>): { target: string; detail?: string }[] {
  const known = new Set(targets);
  const ls = (rel: string) => { try { return readdirSync(join(root, rel)).sort(); } catch { return [] as string[]; } };
  const out: { target: string; detail?: string }[] = [];
  if (kinds.has('hook')) for (const f of ls('.claude/hooks')) if (f.startsWith('kg-') && !known.has(`.claude/hooks/${f}`)) out.push({ target: `.claude/hooks/${f}` });
  if (kinds.has('skill')) {
    for (const d of ls('.claude/skills')) {
      if (!(d.startsWith('kg-') || d.startsWith('knowledge-graph'))) continue;
      if (`.claude/skills/${d}` === PR_SKILL_DIR) continue;
      if (`.claude/skills/${d}` === LEGACY_SKILLS_REL) {
        if (existsSync(join(root, LEGACY_SKILLS_REL, 'SKILL.md'))) out.push({ target: `${LEGACY_SKILLS_REL}/SKILL.md`, detail: 'a hand-written hub; it routes to nested copies that may be gone' });
        continue;
      }
      if (!known.has(`.claude/skills/${d}/SKILL.md`)) out.push({ target: `.claude/skills/${d}/` });
    }
  }
  if (kinds.has('rule')) for (const f of ls('.claude/rules')) if (f.startsWith('knowledge-graph') && !known.has(`.claude/rules/${f}`)) out.push({ target: `.claude/rules/${f}` });
  return out;
}

/** The one installer (spec 7.1): kg init (all kinds), kg setup-hooks (hooks), kg setup-skills (skill). */
export function installArtifacts(root: string, o: { dir?: string; only?: ArtifactKind; overwrite?: boolean } = {}): InstallResult {
  const refusal = formatRefusal(readProjectFormat(join(root, '.knowledge-graph', 'config.json')));
  if (refusal) throw new Error(refusal);
  const targets = shippedTargets(o.dir ?? artifactsDir(), o.only);
  const recorded = readInstalled(root);
  const lines: InstallLine[] = [];
  let changed = false;
  for (const t of targets) {
    const file = currentVersion(root, t);
    const state = artifactState({ kind: t.kind, file, recorded: recorded[t.target], shipped: t.version });
    if (state === 'ok') { recorded[t.target] = t.version; lines.push({ action: 'unchanged', target: t.target }); continue; }
    if (state === 'modified' && !o.overwrite) { lines.push({ action: 'kept', target: t.target }); continue; }
    writeTarget(root, t);
    recorded[t.target] = t.version;
    changed = true;
    lines.push({ action: file === null ? 'added' : 'updated', target: t.target });
  }
  if (!o.only || o.only === 'hooks') {
    const moved = moveLocalRegistrations(root);
    if (moved) { lines.push(moved); changed = true; }
  }
  if (!o.only || o.only === 'skill') {
    const legacy = cleanLegacySkills(root, targets);
    if (legacy.some((l) => l.action === 'removed legacy')) changed = true;
    lines.push(...legacy);
  }
  // Scan only the folders of the kinds this run ships: kg setup-skills never reports hook files, and a list without
  // a hooks entry never reports the hooks folder.
  const kinds = new Set<TargetKind>(targets.map((t) => t.kind));
  for (const n of notManaged(root, targets.map((t) => t.target), kinds)) lines.push({ action: 'not managed', target: n.target, detail: n.detail });
  if (writeInstalled(root, recorded)) changed = true;
  return { lines, changed };
}

/** For kg doctor: every shipped target's state, where the KG registrations live, and the notes. */
export function inspectProject(root: string, dir: string = artifactsDir()): ProjectReport {
  const shipped = shippedTargets(dir);
  const recorded = readInstalled(root);
  const targets = shipped.map((t) => ({ target: t.target, kind: t.kind, state: artifactState({ kind: t.kind, file: currentVersion(root, t), recorded: recorded[t.target], shipped: t.version }) }));
  const inShared = kgTriples(readSettings(join(root, SHARED_SETTINGS_REL))).length > 0;
  const inLocal = kgTriples(readSettings(join(root, LOCAL_SETTINGS_REL))).length > 0;
  const where = inShared && inLocal ? 'both' : inShared ? 'shared' : inLocal ? 'local' : 'none';
  const notes = notManaged(root, shipped.map((t) => t.target), new Set<TargetKind>(shipped.map((t) => t.kind)))
    .map((n) => `not managed: ${n.target}${n.detail ? ` (${n.detail})` : ''}`);
  for (const t of shipped) {
    if (t.kind !== 'skill') continue;
    const rel = `${LEGACY_SKILLS_REL}/${basename(dirname(t.target))}/SKILL.md`;
    if (existsSync(join(root, rel))) notes.push(`legacy nested copy: ${rel} (kg init removes it when it equals a shipped version)`);
  }
  return { targets, where, notes, projectFormat: readProjectFormat(join(root, '.knowledge-graph', 'config.json')) };
}

export function formatInstallLine(l: InstallLine): string {
  switch (l.action) {
    case 'kept': return `kept: locally modified ${l.target} (kg init --overwrite replaces it)`;
    case 'kept legacy': return `kept legacy ${l.target} (differs from every shipped version)`;
    case 'moved': return `moved ${l.detail} out of ${l.target} (backup ${l.target}.bak)`;
    case 'not managed': return `not managed: ${l.target}${l.detail ? ` (${l.detail})` : ''}`;
    default: return `${l.action} ${l.target}`;
  }
}
```

- [ ] **Step 5: run both parts and tsc**

Run: `npx tsx scripts/artifacts-test.ts` -> `Results: N passed, 0 failed`. Run: `npx tsc --noEmit -p .` -> exit 0.

- [ ] **Step 6: marker**

`touch /tmp/kg-tr4/A2.done`

---

## Task A3: `ARTIFACTS_HASH`

**Files:**
- Modify: `src/version.ts` (append one constant)

- [ ] **Step 1: wait for the frozen artifact set**

`until [ -f /tmp/kg-tr4/B1.done ] && [ -f /tmp/kg-tr4/C3.done ]; do sleep 30; done`, then `kg query "ARTIFACTS_HASH KG_FORMAT artifact set"` (unpiped).

- [ ] **Step 2: the failing check**

Spec 8.3 Part E2 (written by B5 in `scripts/team-onboarding-test.ts`) is the lasting test; until then this exact check is the gate. Locked build, then from the repository root:

```bash
node --input-type=module -e "const a=await import('./dist/artifacts.js');const v=await import('./dist/version.js');console.log(a.artifactsHash(process.cwd())===v.ARTIFACTS_HASH?'match':'MISMATCH '+a.artifactsHash(process.cwd()))"
```

Expected now: `MISMATCH <16 hex>` (the constant does not exist yet).

- [ ] **Step 3: append to `src/version.ts`**

```ts
/**
 * Team readiness R9 + sub-project 4: the hash of the shipped artifact set (artifacts.json and every source it names:
 * the protocol rule, the skills, scripts/setup-hooks.sh; src/artifacts.ts artifactsHash). One KG_FORMAT means one
 * artifact set: when you change any of them, raise KG_FORMAT AND set this to the new hash
 * (scripts/team-onboarding-test.ts Part E2 fails until both are done).
 */
export const ARTIFACTS_HASH = '<the 16 hex printed by step 2>';
```

- [ ] **Step 4: locked build, run the check again**

Expected: `match`. Run `npx tsc --noEmit -p .` -> exit 0.

- [ ] **Step 5: marker**

`touch /tmp/kg-tr4/A3.done`. Report the hash value. From now on the index's artifact freeze applies.
