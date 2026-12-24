#!/usr/bin/env npx tsx
/**
 * Module awareness EV-2 (Epic knowle-nwzd3t9): the module lines of `kg goal pre-edit` (src/module-awareness.ts).
 * Feeds the hook's JSON to the built CLI on a fixture project (an architecture docs folder with a few modules, bead
 * files in the sync folder, goals). Needs `npm run build`, bash + jq (cleanup part), git. No daemon, no Ollama.
 *   Part A: the module reader keeps purpose and does_not; the card is at most six lines.
 *   Part B: the card once per actor, a second actor, another session, the scope line, the offer line, silences,
 *     overlapping modules, a step anchor, the three `modules.pre_edit` values, an unreadable module file.
 *   Part C: the module index is read again only after a module.yaml changes.
 *   Part D: the shipped cleanup script removes the seen record (SubagentStop, SessionEnd, startup, compact).
 * Marker files go to a temp TMPDIR; settings come from a temp HOME and KG_SETTINGS.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { spawn, spawnSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { makeRepo } from './fixtures/pr-git.js';
import { readModules } from '../src/pr/modules.js';
import { moduleCard } from '../src/module-awareness.js';
import { modulesOfTags, normalizeModuleId } from '../src/bead-modules.js';
import { writeGoal } from '../src/goal-store.js';
import { writeStepMarker } from '../src/pr/steps.js';
import { endInput } from './fixtures/child-input.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const TMP = mkdtempSync(join(tmpdir(), 'kg-module-awareness-'));
const HOOK_TMP = join(TMP, 'hook-tmp');
const HOME = join(TMP, 'home');
mkdirSync(HOME, { recursive: true });
const markDir = join(HOOK_TMP, `claude-kg-hooks-${process.getuid!()}`);

function put(root: string, rel: string, text: string): void {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
}
const moduleYaml = (id: string, name: string, purpose: string, doesNot: string[], owns: string[]): string =>
  `id: ${id}\nname: "${name}"\nc4_type: component\nstatus: PROPOSED\npurpose: "${purpose}"\nresponsibilities:\n  does:\n    - "Do the thing"\n  does_not:\n${doesNot.map(d => `    - "${d}"`).join('\n')}\nowns:\n${owns.map(o => `  - "${o}"`).join('\n')}\ndiagrams: []\n`;

/** A repository whose project folder is its root, with docs/arch holding M01 Alpha, M02 Beta and M03 Shared. */
function makeProject(label: string): { root: string; kgDir: string; cleanup: () => void } {
  const repo = makeRepo(`kg-ma-${label}-`);
  const kgDir = join(repo.root, '.knowledge-graph');
  put(repo.root, '.knowledge-graph/config.json', JSON.stringify({ project_id: `ma-${label}`, project_name: `ma-${label}` }));
  put(repo.root, 'docs/arch/arch-kit.yaml', 'title: fixture\n');
  put(repo.root, 'docs/arch/M01-alpha/module.yaml', moduleYaml('M01', 'Alpha', 'Does the alpha work.', ['Hold any data', 'Talk to the network'], ['src/a/**']));
  put(repo.root, 'docs/arch/M02-beta/module.yaml', moduleYaml('M02', 'Beta', 'Does the beta work.', ['Decide alpha rules'], ['src/b/**', 'src/shared/two.ts', '!src/b/skip.ts']));
  put(repo.root, 'docs/arch/M03-shared/module.yaml', moduleYaml('M03', 'Shared', 'Holds shared helpers.', ['Know any feature'], ['src/shared/**']));
  put(repo.root, 'docs/arch/_template/module.yaml', 'id: M00\nname: "Module name"\nowns: []\n');
  return { root: repo.root, kgDir, cleanup: repo.cleanup };
}

function syncBead(kgDir: string, ref: string, status: string, tags: string[]): void {
  put(kgDir, `sync/chunks/sync-${ref.replace(/\//g, '_')}.json`, JSON.stringify({
    attachment_refs: [], blocked_by: [], category: 'issue', content: ref, domain: 'issues', entities: [], importance: 'medium',
    issue_priority: 'p2', issue_ref: ref, issue_status: status, keywords: ['x', 'y'], layer: 'core-knowledge', lifecycle: 'active',
    source: '', summary: `Bead ${ref}`, sync_id: `sync-${ref}`, tags, version: 1, created_at: '2026-12-16T00:00:00.000Z', updated_at: '2026-12-16T00:00:00.000Z',
  }));
}

interface HookRun { code: number; text: string }
/** One Edit hook call; `settings` goes to the env settings layer (KG_SETTINGS). */
function hook(root: string, sessionId: string, file: string, o: { agent?: string; settings?: object } = {}): Promise<HookRun> {
  return new Promise(done => {
    const child = spawn(process.execPath, [CLI, 'goal', 'pre-edit'], {
      cwd: root,
      env: {
        ...process.env, HOME, CLAUDE_PROJECT_DIR: root, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP, KG_PUSH_NO_DEADLINE: '1',
        ...(o.settings ? { KG_SETTINGS: JSON.stringify(o.settings) } : {}),
      },
    });
    let out = '';
    child.stdout.on('data', c => { out += c; });
    child.on('close', code => {
      const line = out.trim().split('\n').filter(l => l.startsWith('{')).pop();
      let text = '';
      try { text = line ? JSON.parse(line).hookSpecificOutput?.additionalContext ?? '' : ''; } catch { /* no hook JSON */ }
      done({ code: code ?? -1, text });
    });
    endInput(child, JSON.stringify({ session_id: sessionId, ...(o.agent ? { agent_id: o.agent } : {}), tool_name: 'Edit', tool_input: { file_path: join(root, file) } }));
  });
}
const cards = (t: string): string[] => t.split('\n').filter(l => /^(Module: |  )M\d+ /.test(l)).map(l => l.replace(/^(Module: |  )/, 'Module '));

function partA(): void {
  console.error('\n📋 Part A: the reader and the card');
  const p = makeProject('a');
  try {
    const mods = readModules(p.root, ['docs/arch']);
    assert(mods.map(m => m.id).join() === 'M01,M02,M03', 'the template is not a module');
    assert(mods[0].purpose === 'Does the alpha work.' && mods[0].doesNot.join('|') === 'Hold any data|Talk to the network', 'purpose and does_not are read');
    assert(mods[1].purpose === 'Does the beta work.' && mods[1].doesNot.join() === 'Decide alpha rules', 'every module has its own');
    const card = moduleCard(mods[0]);
    assert(card.split('\n').length <= 6, 'the card is at most six lines', card);
    assert(card.startsWith('M01 Alpha') && card.includes('Purpose: Does the alpha work.') && card.includes('Does not: Hold any data; Talk to the network')
      && card.includes('Contract: docs/arch/M01-alpha/contract.yaml') && card.includes('Decisions: docs/arch/M01-alpha/decisions/'), 'id and name, purpose, does not, contract, decisions');
    assert(modulesOfTags(['x', 'module:m03', 'module:M01', 'module:bad', 'module:M03']).join() === 'M01,M03', 'tags give module ids, upper case, sorted, no duplicates');
    assert(normalizeModuleId(' m7 ') === 'M7' && normalizeModuleId('X1') === null && normalizeModuleId('') === null, 'an id is M<digits>');
  } finally { p.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the lines before an edit');
  const p = makeProject('b');
  try {
    // ---- the card, once per actor
    let r = await hook(p.root, 'S1', 'src/a/x.ts');
    assert(r.code === 0 && cards(r.text).join() === 'Module M01 Alpha', 'AC-2: the first edit in a module shows its card', r.text);
    r = await hook(p.root, 'S1', 'src/a/y.ts');
    assert(cards(r.text).length === 0, 'AC-2: the next edit in the same module shows no card', r.text);
    r = await hook(p.root, 'S1', 'src/b/x.ts');
    assert(cards(r.text).join() === 'Module M02 Beta', 'a file of another module shows that module\'s card', r.text);
    r = await hook(p.root, 'S1', 'src/a/x.ts', { agent: 'ag1' });
    assert(cards(r.text).join() === 'Module M01 Alpha', 'AC-2: a subagent of the same session sees its own card');
    r = await hook(p.root, 'S1', 'src/a/y.ts', { agent: 'ag1' });
    assert(cards(r.text).length === 0, 'AC-2: and only once');
    r = await hook(p.root, 'S2', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 Alpha', 'another session sees the card too');
    assert(existsSync(join(markDir, 'kg-modules-seen-S1')) && existsSync(join(markDir, 'kg-modules-seen-S1-ag1')), 'the record is one file per actor in the hook marks folder');

    // ---- BR-1 / BR-6: the module comes from the path; silences
    r = await hook(p.root, 'S3', 'lib/q.dart');
    assert(r.code === 0 && !/Module: |issue_update/.test(r.text), 'AC-5: a file no module owns gets no module line', r.text);
    r = await hook(p.root, 'S3', 'src/b/skip.ts');
    assert(!/Module: /.test(r.text), 'AC-5: a path a `!` pattern excludes is not owned');
    r = await hook(p.root, 'S3', '../outside/src/a/x.ts');
    assert(r.code === 0 && !/Module: /.test(r.text), 'E-4: a file outside the project folder gets nothing');
    r = await hook(p.root, 'S3', 'src/shared/two.ts');
    assert(cards(r.text).join() === 'Module M02 Beta,Module M03 Shared', 'E-5: a path owned by two modules shows both cards', r.text);

    // ---- AC-3: the scope line (bead names M01 only)
    syncBead(p.kgDir, 'knowle-t1', 'open', ['module:M01']);
    writeGoal(p.kgDir, 'G1', { goal: 'work on t1', issue_ref: 'knowle-t1' });
    r = await hook(p.root, 'G1', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 Alpha' && !r.text.includes('issue_update'), 'a file inside the bead\'s modules: the card, no scope line', r.text);
    r = await hook(p.root, 'G1', 'src/b/z.ts');
    assert(cards(r.text).join() === 'Module M02 Beta', 'the file\'s own module shows its card');
    assert(r.text.includes('src/b/z.ts is in M02 Beta; bead knowle-t1 names M01.'), 'AC-3: one line names the file, the module and the bead', r.text);
    assert(r.text.includes('issue_update {issue_ref: "knowle-t1", modules: ["M01","M02"], modules_reason: "..."}'), 'AC-3: and gives the ready call with a reason to fill', r.text);
    r = await hook(p.root, 'G1', 'src/b/z2.ts');
    assert(cards(r.text).length === 0 && r.text.includes('src/b/z2.ts is in M02 Beta; bead knowle-t1 names M01.'), 'the line shows on every edit outside the modules, the card does not');
    r = await hook(p.root, 'G1', 'src/a/y.ts');
    assert(!r.text.includes('issue_update'), 'back inside the bead\'s modules: no line');
    syncBead(p.kgDir, 'knowle-t1', 'open', ['module:m01', 'module:m02']); // kebab-cased by the store; widened
    r = await hook(p.root, 'G1', 'src/b/z3.ts');
    assert(!r.text.includes('issue_update'), 'AC-3: after the bead is widened the warning stops for that module');

    // ---- AC-4: the offer line, once per bead per actor
    syncBead(p.kgDir, 'knowle-t0', 'open', []);
    writeGoal(p.kgDir, 'G0', { goal: 'work on t0', issue_ref: 'knowle-t0' });
    r = await hook(p.root, 'G0', 'src/a/x.ts');
    assert(r.text.includes('Bead knowle-t0 names no modules yet; src/a/x.ts is in M01 Alpha. To record it: issue_update {issue_ref: "knowle-t0", modules: ["M01"]}'), 'AC-4: a bead with no modules gets one offer with the ready call', r.text);
    r = await hook(p.root, 'G0', 'src/b/x.ts');
    assert(!r.text.includes('names no modules yet'), 'AC-4: the offer shows once per bead, not once per file', r.text);
    r = await hook(p.root, 'G0', 'src/a/y.ts', { agent: 'agx' });
    assert(r.text.includes('Bead knowle-t0 names no modules yet'), 'AC-4: an agent of the session gets its own offer');

    // ---- no anchored bead / closed / unknown bead: the card only
    r = await hook(p.root, 'N1', 'src/a/x.ts');
    assert(cards(r.text).length === 1 && !r.text.includes('issue_update'), 'BR-5: with no anchored bead only the card shows');
    syncBead(p.kgDir, 'knowle-tc', 'closed', ['module:M01']);
    writeGoal(p.kgDir, 'GC', { goal: 'closed bead', issue_ref: 'knowle-tc' });
    r = await hook(p.root, 'GC', 'src/b/x.ts');
    assert(cards(r.text).length === 1 && !r.text.includes('issue_update'), 'E-2: a closed bead gives the card only');
    writeGoal(p.kgDir, 'GU', { goal: 'unknown bead', issue_ref: 'knowle-nothere' });
    r = await hook(p.root, 'GU', 'src/b/x.ts');
    assert(cards(r.text).length === 1 && !r.text.includes('issue_update'), 'E-2: a bead absent from the sync folder gives the card only');

    // ---- E-2: a step marker anchors its Epic's bead
    syncBead(p.kgDir, 'knowle-te', 'open', ['module:M01']);
    writeStepMarker(p.kgDir, 'ST', undefined, 'knowle-te/pkt/T-1.1');
    r = await hook(p.root, 'ST', 'src/b/x.ts');
    assert(r.text.includes('bead knowle-te names M01.'), 'E-2: a step anchor counts as its Epic', r.text);

    // ---- AC-5 / BR-7: the setting
    syncBead(p.kgDir, 'knowle-ts', 'open', ['module:M01']);
    writeGoal(p.kgDir, 'GS', { goal: 'settings', issue_ref: 'knowle-ts' });
    r = await hook(p.root, 'GS', 'src/b/x.ts', { settings: { modules: { pre_edit: 'off' } } });
    assert(r.code === 0 && !/Module: |issue_update/.test(r.text), 'BR-7: off shows nothing', r.text);
    r = await hook(p.root, 'GS', 'src/b/x.ts', { settings: { modules: { pre_edit: 'card' } } });
    assert(cards(r.text).join() === 'Module M02 Beta' && !r.text.includes('issue_update'), 'BR-7: card shows cards but never a scope line', r.text);
    r = await hook(p.root, 'GS', 'src/b/x.ts', { settings: { modules: { pre_edit: 'warn' } } });
    assert(r.text.includes('bead knowle-ts names M01.'), 'BR-7: warn shows the scope line (the card was already shown)', r.text);
    r = await hook(p.root, 'GS2', 'src/b/x.ts', { settings: { modules: { pre_edit: 'nonsense' } } });
    assert(cards(r.text).length === 1, 'an unknown value reads as warn');

    // ---- BR-6: a project with no architecture docs folder
    const bare = makeRepo('kg-ma-bare-');
    try {
      put(bare.root, '.knowledge-graph/config.json', JSON.stringify({ project_id: 'ma-bare', project_name: 'ma-bare' }));
      r = await hook(bare.root, 'B1', 'src/a/x.ts');
      assert(r.code === 0 && !/Module: |issue_update/.test(r.text), 'AC-5: a project with no module map gets no module line');
    } finally { bare.cleanup(); }

    // ---- E-3: an unreadable module file adds no line and never fails the hook
    put(p.root, 'docs/arch/M04-broken/module.yaml', moduleYaml('M04', 'Broken', 'x', ['y'], ['src/d/**']));
    chmodSync(join(p.root, 'docs/arch/M04-broken/module.yaml'), 0o000);
    try {
      r = await hook(p.root, 'E3', 'src/a/x.ts');
      assert(r.code === 0 && !/Module: /.test(r.text), 'E-3: an unreadable module file gives no module line and exit 0', r.text);
    } finally { chmodSync(join(p.root, 'docs/arch/M04-broken/module.yaml'), 0o644); }
  } finally { p.cleanup(); }
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: the module index is read again only after a change');
  const p = makeProject('c');
  try {
    let r = await hook(p.root, 'C1', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 Alpha', 'the first run builds the index');
    // one index file per project folder; the earlier parts left theirs, this project's is the one that holds its root's modules
    const caches = readdirSync(markDir).filter(n => n.startsWith('kg-modules-index-')).map(n => join(markDir, n));
    assert(caches.length > 0, 'the index is cached in the hook marks folder');
    let tampered = 0;
    for (const path of caches) {
      const c = JSON.parse(readFileSync(path, 'utf-8')) as { key: string; modules: Array<{ id: string; name: string; moduleYaml: string }> };
      if (c.modules[0]?.moduleYaml !== 'docs/arch/M01-alpha/module.yaml') continue;
      c.modules[0].name = 'FromCache';
      writeFileSync(path, JSON.stringify(c));
      tampered++;
    }
    assert(tampered === caches.length, 'every index file holds the fixture modules');
    r = await hook(p.root, 'C2', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 FromCache', 'unchanged module files: the cached index is used', r.text);
    put(p.root, 'docs/arch/M01-alpha/module.yaml', moduleYaml('M01', 'Alpha Renamed', 'Does the alpha work.', ['Hold any data'], ['src/a/**']));
    r = await hook(p.root, 'C3', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 Alpha Renamed', 'a changed module.yaml: the files are read again', r.text);
    // E-3 with a warm cache: a module.yaml that was readable and is not any more must not be served from the index
    const yaml = join(p.root, 'docs/arch/M01-alpha/module.yaml');
    chmodSync(yaml, 0o000);
    try {
      r = await hook(p.root, 'C4', 'src/a/x.ts');
      assert(r.code === 0 && !/Module: /.test(r.text), 'E-3: a module.yaml that becomes unreadable gives no module line, not the cached card', r.text);
    } finally { chmodSync(yaml, 0o644); }
    r = await hook(p.root, 'C5', 'src/a/x.ts');
    assert(cards(r.text).join() === 'Module M01 Alpha Renamed', 'readable again: the card is back');
  } finally { p.cleanup(); }
}

function partD(): void {
  console.error('\n📋 Part D: the shipped cleanup script forgets the seen record');
  const hp = mkdtempSync(join(TMP, 'hooks-proj-'));
  mkdirSync(join(hp, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(hp, '.knowledge-graph', 'config.json'), JSON.stringify({ version: 1, project_id: 'ma-hooks', project_name: 'ma-hooks' }) + '\n');
  const inst = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: hp, encoding: 'utf-8' });
  assert(inst.status === 0, 'setup-hooks.sh installs the hooks into a temp project', (inst.stderr || inst.stdout).slice(-300));
  // a session start is `kg prime`'s clean-up (hook-dead-chain R-16); the other two events are the script's
  const cleanup = (payload: Record<string, string>) => {
    const start = payload.hook_event_name === 'SessionStart';
    return spawnSync(start ? process.execPath : 'bash', start ? [CLI, 'prime'] : [join(hp, '.claude', 'hooks', 'kg-session-end-cleanup.sh')], {
      cwd: hp, input: JSON.stringify(payload), encoding: 'utf-8', env: { ...process.env, HOME, CLAUDE_PROJECT_DIR: hp, KG_SESSIONS_DIR: join(TMP, 'sessions'), TMPDIR: HOOK_TMP },
    });
  };
  mkdirSync(markDir, { recursive: true });
  const mk = (name: string) => writeFileSync(join(markDir, name), '{}');
  const has = (name: string) => existsSync(join(markDir, name));
  mk('kg-modules-seen-X'); mk('kg-modules-seen-X-a1'); mk('kg-modules-seen-Y'); mk('kg-domains-checked-X');
  cleanup({ hook_event_name: 'SubagentStop', session_id: 'X', agent_id: 'a1' });
  assert(!has('kg-modules-seen-X-a1') && has('kg-modules-seen-X') && has('kg-modules-seen-Y'), 'SubagentStop removes that agent\'s record only');
  mk('kg-modules-seen-X-a1');
  cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'compact' });
  assert(!has('kg-modules-seen-X') && !has('kg-modules-seen-X-a1'), 'AC-2: a compact start removes the session\'s records (the card shows again)');
  assert(has('kg-domains-checked-X') && has('kg-modules-seen-Y'), 'and keeps every other mark, and other sessions\' records');
  mk('kg-modules-seen-X'); mk('kg-modules-seen-X-a1');
  cleanup({ hook_event_name: 'SessionEnd', session_id: 'X' });
  assert(!has('kg-modules-seen-X') && !has('kg-modules-seen-X-a1') && !has('kg-domains-checked-X'), 'SessionEnd removes the record with the other marks');
  mk('kg-modules-seen-X'); mk('kg-domains-checked-X');
  cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'startup' });
  assert(!has('kg-modules-seen-X') && !has('kg-domains-checked-X') && has('kg-modules-seen-Y'), 'a startup start removes the record with the other marks');
  mk('kg-modules-seen-X');
  cleanup({ hook_event_name: 'SessionStart', session_id: 'X', source: 'clear' });
  assert(has('kg-modules-seen-X'), 'a clear start leaves it (a new session id starts with an empty record anyway)');
}

async function main(): Promise<void> {
  if (!existsSync(CLI)) { console.error('dist/cli.js missing: run npm run build first'); process.exit(2); }
  try {
    partA();
    await partB();
    await partC();
    partD();
  } finally { rmSync(TMP, { recursive: true, force: true }); }
  console.error(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
