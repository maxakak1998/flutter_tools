#!/usr/bin/env npx tsx
/**
 * artifacts-test: the shared-artifacts installer (team-readiness spec 7.1, TR4 plan part a).
 * Part A: pure helpers of src/artifacts.ts. Part B: generation, install, states, legacy copies, in temp folders.
 * Part C: the upgrade from main 1d42b1e to the change-flow wording (Epic knowle-nxvw46h, R-9, E-9), on the real artifact set.
 * Run: npx tsx scripts/artifacts-test.ts [A|B|C]. Source via tsx; Part B needs bash + jq.
 */
import { createHash } from 'crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import * as A from '../src/artifacts.js';
import * as V from '../src/version.js';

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
  for (const n of ['kg-lib.sh', 'kg-run.sh', 'kg-pr-gate.sh', 'kg-sync-conflict-check.sh', 'kg-activity-tracker.sh']) assert(g.files.has(`.claude/hooks/${n}`), `generateHooks: ${n}`);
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
  assert(texts(r).includes('updated .claude/hooks/kg-lib.sh') && texts(r).includes('kept: locally modified .claude/skills/kg-a/SKILL.md (kg setup-skills --overwrite replaces it)'), 'install: unrecorded hook refreshed, unrecorded skill kept', texts(r).join(' | '));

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
  assert(t4.includes('kept legacy .claude/skills/kg-pr-flow/SKILL.md (differs from every shipped version)') && !t4.some((l) => l.startsWith('not managed: .claude/skills/kg-pr-flow')), 'retired kg-pr-flow: an unknown copy is kept, said once, never "not managed" (U6)', t4.join(' | '));
  const rep2 = A.inspectProject(leg, fx2);
  assert(rep2.notes.includes(`legacy nested copy: ${A.LEGACY_SKILLS_REL}/kg-b/SKILL.md (kg init removes it when it equals a shipped version)`), 'inspect: a remaining nested copy is a note', rep2.notes.join(' | '));
  assert(rep2.notes.some((n) => n.startsWith('retired skill: .claude/skills/kg-pr-flow/SKILL.md') && n.includes('delete the folder by hand')), 'inspect: a remaining retired skill is a note', rep2.notes.join(' | '));
  A.RETIRED_PR_SKILL_VERSIONS.push(sha12('pr\n'));                                              // pretend the copy is a shipped version
  r = A.installArtifacts(leg, { dir: fx2 });
  assert(texts(r).includes('removed legacy .claude/skills/kg-pr-flow/SKILL.md') && !existsSync(join(leg, '.claude', 'skills', 'kg-pr-flow')), 'retired kg-pr-flow: a shipped version is removed with its folder (U6)', texts(r).join(' | '));

  // The hooks folder is scanned when the hooks kind is in scope.
  const leg2 = tmp('kg-tr4-legacy2-');
  write(join(leg2, '.claude', 'hooks', 'kg-safe-prime.sh'), 'x\n');
  r = A.installArtifacts(leg2, { dir: fx });
  assert(texts(r).includes('not managed: .claude/hooks/kg-safe-prime.sh'), 'not managed: an unknown kg-*.sh hook');

  // TR4 review MED-2 + LOW-5: a KG hook keeps its extras (timeout ...), a moved local one keeps them too, and a
  // person's own KG-named registration moves to the shared file as it is (backup to .bak.<timestamp> when .bak exists).
  const W2 = A.RUN_WRAPPER;
  const prime = g.triples.find((t) => t.event === 'SessionStart' && t.command === `${W2} prime`)!;
  const other = g.triples.find((t) => t.command.startsWith(`${W2} `) && t.command !== prime.command)!;
  const ex = tmp('kg-tr4-extras-');
  write(join(ex, '.claude', 'settings.json'), JSON.stringify({ hooks: { [prime.event]: [{ matcher: prime.matcher, hooks: [
    { type: 'command', command: prime.command, timeout: 99 }, { type: 'command', command: `${W2} stale-old-command` }] }] } }, null, 2));
  write(join(ex, '.claude', 'settings.local.json'), JSON.stringify({ hooks: {
    [other.event]: [{ matcher: other.matcher, hooks: [{ type: 'command', command: other.command.replace(W2, 'kg'), timeout: 60 }] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-mine.sh', timeout: 5 }] }],
  } }, null, 2));
  write(join(ex, '.claude', 'settings.local.json.bak'), 'older backup\n');
  A.installArtifacts(ex, { dir: fx });
  const hookOf = (s: any, ev: string, cmd: string) => (s.hooks?.[ev] ?? []).flatMap((e: any) => e.hooks ?? []).find((h: any) => h.command === cmd);
  const sh2 = readJson(join(ex, '.claude', 'settings.json'));
  assert(hookOf(sh2, prime.event, prime.command)?.timeout === 99, 'MED-2: a KG hook already in the shared file keeps its timeout');
  assert(!JSON.stringify(sh2).includes('stale-old-command'), 'MED-2: a stale KG registration is removed');
  assert(hookOf(sh2, other.event, other.command)?.timeout === 60, 'MED-2: a local KG hook moved to shared keeps its timeout');
  assert(hookOf(sh2, 'PreToolUse', '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-mine.sh')?.timeout === 5, 'LOW-5: a person\'s own local kg-mine.sh registration moves to shared as it is');
  assert(A.kgTriples(readJson(join(ex, '.claude', 'settings.local.json'))).length === 0, 'LOW-5: the local file no longer holds KG registrations');
  assert(readFileSync(join(ex, '.claude', 'settings.local.json.bak'), 'utf-8') === 'older backup\n' && readdirSync(join(ex, '.claude')).some((f) => f.startsWith('settings.local.json.bak.')), 'LOW-5: an existing .bak is kept and a .bak.<timestamp> is written');
  const exBefore = snapshot(ex);
  r = A.installArtifacts(ex, { dir: fx });
  assert(!r.changed && same(exBefore, snapshot(ex)), 'MED-2/LOW-5: a second install changes nothing (the person\'s registration is not stale)', texts(r).filter((l) => !l.startsWith('unchanged')).join(' | '));

  // R9 (decision 16).
  const newer = tmp('kg-tr4-newer-');
  write(join(newer, '.knowledge-graph', 'config.json'), JSON.stringify({ kg_format: 99 }));
  assert(throwsWith(() => A.installArtifacts(newer, { dir: fx }), /needs kg format 99/), 'install refuses a project with a newer kg_format');
}

/**
 * Epic knowle-nxvw46h, R-9 / E-9 / EV-5. The artifact texts of main 1d42b1e (scripts/fixtures/change-flow-main) are installed into a
 * temp project, once with an installed.json that records them and once with no record; `kg init`'s installer replaces each
 * unedited old copy with the shipped text. Skills and the rule match through `previous`; the hook is `stale` (it needs none).
 */
function partC(): void {
  console.error('\n[Part C] the upgrade from main 1d42b1e (the real artifact set)');
  const OLD = join(ROOT, 'scripts', 'fixtures', 'change-flow-main');
  const set = A.readArtifactList(ROOT);
  const cases: Array<{ target: string; source: string; oldFile: string; viaPrevious: boolean }> = [
    { target: '.claude/skills/kg-work/SKILL.md', source: 'skills/kg-work/SKILL.md', oldFile: 'kg-work.SKILL.md', viaPrevious: true },
    { target: '.claude/skills/kg-beads/SKILL.md', source: 'skills/kg-beads/SKILL.md', oldFile: 'kg-beads.SKILL.md', viaPrevious: true },
    { target: '.claude/skills/kg-troubleshooting/SKILL.md', source: 'skills/kg-troubleshooting/SKILL.md', oldFile: 'kg-troubleshooting.SKILL.md', viaPrevious: true },
    { target: '.claude/rules/knowledge-graph.md', source: 'rules/knowledge-graph.md', oldFile: 'rule.knowledge-graph.md', viaPrevious: true },
    { target: '.claude/hooks/kg-pr-gate.sh', source: '', oldFile: 'kg-pr-gate.sh', viaPrevious: false },
  ];
  const hookText = A.generateHooks(join(ROOT, 'scripts', 'setup-hooks.sh')).files.get('.claude/hooks/kg-pr-gate.sh') as string;
  for (const c of cases) {
    const old = readFileSync(join(OLD, c.oldFile), 'utf-8');
    const now = c.viaPrevious ? readFileSync(join(ROOT, c.source), 'utf-8') : hookText;
    assert(A.contentVersion(old) !== A.contentVersion(now), `${c.target}: the shipped text differs from main's`);
    if (c.viaPrevious) {
      const entry = set.find((e) => e.target === c.target);
      assert(!!entry?.previous?.includes(A.contentVersion(old)), `${c.target}: main's version ${A.contentVersion(old)} is in its previous list`, JSON.stringify(entry?.previous));
    }
  }
  const project = (record: boolean, edited?: string): string => {
    const root = tmp('kg-cf-up-');
    write(join(root, '.knowledge-graph', 'config.json'), JSON.stringify({ kg_format: 1 }));
    const rec: Record<string, string> = {};
    for (const c of cases) {
      let old = readFileSync(join(OLD, c.oldFile), 'utf-8');
      if (edited === c.target) old += '\nA person added this line.\n';
      write(join(root, c.target), old);
      rec[c.target] = A.contentVersion(readFileSync(join(OLD, c.oldFile), 'utf-8'));
    }
    if (record) write(join(root, '.knowledge-graph', 'installed.json'), `${JSON.stringify({ artifacts: rec }, null, 2)}\n`);
    return root;
  };
  for (const record of [true, false]) {
    const root = project(record);
    const r = A.installArtifacts(root, { dir: ROOT });
    const t = texts(r);
    for (const c of cases) {
      const now = c.viaPrevious ? readFileSync(join(ROOT, c.source), 'utf-8') : hookText;
      assert(readFileSync(join(root, c.target), 'utf-8') === now, `E-9 (${record ? 'with' : 'no'} installed.json record): ${c.target} is replaced by the shipped text`, t.filter((l) => l.includes(c.target)).join(' | '));
    }
    assert(!t.some((l) => /^kept\b/.test(l) && cases.some((c) => l.includes(c.target))), `E-9 (${record ? 'with' : 'no'} record): none of the five is kept as modified`, t.join(' | '));
  }
  // an edited skill is a person's: kept, as today
  const edRoot = project(true, '.claude/skills/kg-work/SKILL.md');
  const ed = texts(A.installArtifacts(edRoot, { dir: ROOT }));
  assert(readFileSync(join(edRoot, '.claude/skills/kg-work/SKILL.md'), 'utf-8').endsWith('A person added this line.\n') && ed.some((l) => /^kept\b/.test(l) && l.includes('kg-work')), 'E-9: an edited skill copy is kept and reported', ed.join(' | '));
  // the pin
  assert(A.artifactsHash(ROOT) === V.ARTIFACTS_HASH, 'the ARTIFACTS_HASH pin matches the shipped set', `${A.artifactsHash(ROOT)} vs ${V.ARTIFACTS_HASH}`);
}

function main(): void {
  const which = process.argv[2];
  console.error('artifacts test');
  try {
    if (!which || which === 'A') partA();
    if (!which || which === 'B') partB();
    if (!which || which === 'C') partC();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { for (const d of tmps) rmSync(d, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
