#!/usr/bin/env npx tsx
/**
 * `kg settings set` and `unset` (spec 5 "Setting a key", Epic knowle-uwl16pz R-1, R-2): a temp project and HOME, spawned from source; no daemon.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makePrProject, TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { hasRule } from './fixtures/rule-id.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-settings-write-' });
const shared = join(fx.kgDir, 'settings.json');
const local = join(fx.kgDir, 'settings.local.json');
const userFile = join(fx.home, '.knowledge-graph', 'knowledge.json');
const read = (p: string): string | null => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
const json = (p: string): any => JSON.parse(readFileSync(p, 'utf-8'));
const text = (r: { out: string; errOut: string }): string => r.out + r.errOut;

try {
  console.error('\n📋 set and unset write the named layer (R-1)');
  assert(!existsSync(local), 'setup: no local file yet');
  const sharedBefore = read(shared);
  let r = fx.kg(['settings', 'set', 'pr.code_validator.timeout_seconds', '900']);
  assert(r.status === 0 && r.out.includes('settings.local.json') && r.out.includes('(local)'), 'set defaults to --local and prints the layer', text(r));
  assert(json(local).pr.code_validator.timeout_seconds === 900, 'the local file is created holding the value (JSON number)');
  assert(read(shared) === sharedBefore, 'the shared file is untouched');
  r = fx.kg(['settings', 'show']);
  assert(r.out.includes('pr.code_validator.timeout_seconds = 900  (local)'), 'show reflects it with its layer', r.out);

  r = fx.kg(['settings', 'unset', 'pr.code_validator.timeout_seconds']);
  assert(r.status === 0 && r.out.includes('(local)'), 'unset prints the layer', text(r));
  assert(json(local).pr === undefined || json(local).pr.code_validator === undefined, 'the key and its emptied parents are gone from the local file', read(local) ?? '');
  r = fx.kg(['settings', 'show']);
  assert(r.out.includes('pr.code_validator.timeout_seconds = 1500  (shared)') || r.out.includes('pr.code_validator.timeout_seconds = 1500  (default)'), 'show falls back to the lower layer', r.out);
  const localAfter = read(local);
  r = fx.kg(['settings', 'unset', 'pr.code_validator.timeout_seconds']);
  assert(r.status === 1 && r.out.includes('nothing to change') && read(local) === localAfter, 'E-3: unset of a key the layer does not hold: nothing to change, exit 1, file untouched', text(r));

  r = fx.kg(['settings', 'set', 'pr.evidence.tail_lines', '7', '--shared']);
  assert(r.status === 0 && r.out.includes('(shared)') && json(shared).pr.evidence.tail_lines === 7 && json(shared).pr.version === 1, '--shared writes the shared file and keeps its other keys', text(r));
  r = fx.kg(['settings', 'unset', 'pr.evidence.tail_lines', '--shared']);
  assert(r.status === 0 && json(shared).pr !== undefined && json(shared).pr.version === 1, 'unset --shared keeps the pr section (the project stays adopted)', text(r));
  assert(fx.kg(['settings', 'set', 'pr.version', '1', '--shared']).status === 0, 'setup: put pr.version back');

  mkdirSync(join(fx.home, '.knowledge-graph'), { recursive: true });
  writeFileSync(userFile, JSON.stringify({ ollama: { url: 'http://x' } }));
  r = fx.kg(['settings', 'set', 'agents.launchers.claude', '["ccs","claude"]', '--user']);
  assert(r.status === 0 && r.out.includes('(user)'), '--user writes the user file', text(r));
  assert(JSON.stringify(json(userFile).agents.launchers.claude) === '["ccs","claude"]' && json(userFile).ollama.url === 'http://x', 'E-2: the user file keeps its other sections');
  const free = spawnSync(TSX, [CLI, 'settings', 'set', 'pr.evidence.tail_lines', '9', '--user'], { cwd: fx.home, env: fx.env, encoding: 'utf-8' });
  assert(free.status === 0 && json(userFile).pr.evidence.tail_lines === 9, 'E-2: --user works outside a project', free.stderr);
  const noProj = spawnSync(TSX, [CLI, 'settings', 'set', 'pr.evidence.tail_lines', '9'], { cwd: fx.home, env: fx.env, encoding: 'utf-8' });
  assert(noProj.status === 2 && /no \.knowledge-graph\//.test(noProj.stderr), 'a local set outside a project is refused', noProj.stderr);

  console.error('\n📋 refusals write nothing (R-2, E-1, E-4)');
  const snap = () => JSON.stringify([read(shared), read(local), read(userFile)]);
  const refuse = (name: string, args: string[], expect: RegExp[]): void => {
    const before = snap();
    const x = fx.kg(['settings', 'set', ...args]);
    const t = text(x);
    assert(x.status === 2 && expect.every(e => e.test(t)) && /fix:/.test(t) && snap() === before, name, `status ${x.status}: ${t}`);
  };
  refuse('F1: agents.launchers in the shared file', ['agents.launchers.claude', '["claude"]', '--shared'], [/: F1 /]);
  refuse('F3: a key named api_token', ['pr.runners.x.api_token', '"abc"'], [/: F3 /]);
  refuse('F3: a value that looks like a token', ['pr.runners.x.model', '"sk-abcdefgh"'], [/: F3 /]);
  refuse('F3: credential_env that is not a variable name', ['pr.runners.x.credential_env', '"my key"'], [/: F3 /]);
  refuse('F4: a codex launcher starting ccs', ['agents.launchers.codex', '["ccs","codex"]', '--user'], [/: F4 /]);
  refuse('a locked key outside the shared file', ['pr.target_branch', '"dev"'], [/locked/, /pr\.target_branch/]);
  refuse('a stricter-only key turned off in the local layer', ['pr.code_validator.required', 'false'], [/stricter/, /pr\.code_validator\.required/]);
  refuse('a stricter-only key turned off in the user layer', ['pr.code_validator.required', 'false', '--user'], [/stricter/]);
  refuse('E-1: a value that is not JSON', ['pr.remote', 'origin', '--shared'], [/JSON/]);
  refuse('E-1: a key outside pr, agents and links', ['ollama.url', '"x"'], [/pr, agents|agents, links|pr\.|section/]);
  refuse('a key that runs through a scalar', ['pr.version.deep', '1', '--shared'], [/not an object|scalar|is 1/]);
  assert(fx.kg(['settings', 'set', 'pr.code_validator.required', 'true']).status === 0, 'a stricter-only key turned ON is allowed');
  assert(fx.kg(['settings', 'set', 'pr.target_branch', '"develop"', '--shared']).status === 0 && json(shared).pr.target_branch === 'develop', 'a locked key is allowed in the shared file');
  assert(fx.kg(['settings', 'set', 'pr.code_validator.required', 'false', '--shared']).status === 0, 'the team layer may turn a stricter-only key off (it defines the team value)');
  assert(fx.kg(['settings', 'set', 'pr.code_validator.required', 'true', '--shared']).status === 0, 'setup: shared back on');

  console.error('\n📋 old names (Epic knowle-8n6fcpe, R-7, E-12)');
  const snap2 = () => JSON.stringify([read(shared), read(local), read(userFile)]);
  const b = snap2();
  r = fx.kg(['settings', 'set', 'pr.steps.review.runner', '"claude"']);
  assert(r.status === 2 && text(r).includes('pr.steps.review.runner is an old name | fix: ') && text(r).includes('pr.epic_reviewer.runner') && text(r).includes('pr.output_reviewer.runner') && snap2() === b, 'E-12: set of a two-way old name exits 2 naming both new keys, nothing written', text(r));
  r = fx.kg(['settings', 'set', 'pr.runners.claude.model', '"sonnet"', '--shared']);
  assert(r.status === 2 && text(r).includes('pr.runners.claude.model is an old name | fix: kg settings set pr.code_validator.model <value>') && snap2() === b, 'set of an old one-way name names its new key', text(r));
  r = fx.kg(['settings', 'set', 'pr.code_validator.required', 'false']);
  assert(r.status === 2 && /stricter/.test(text(r)) && text(r).includes('pr.code_validator.required'), 'E-12: pr.code_validator.required false in the local layer is refused as stricter-only', text(r));
  r = fx.kg(['settings', 'set', 'pr.epic_reviewer.model', '"claude-opus-4-1"']);
  assert(r.status === 0 && json(local).pr.epic_reviewer.model === 'claude-opus-4-1', 'a role key is set like any other', text(r));
  r = fx.kg(['settings', 'unset', 'pr.epic_reviewer.model']);
  assert(r.status === 0, 'and unset', text(r));
  writeFileSync(shared, JSON.stringify({ ...json(shared), pr: { ...json(shared).pr, gate: { ...(json(shared).pr.gate ?? {}), require_validation: true } } }));
  r = fx.kg(['settings', 'unset', 'pr.gate.require_validation', '--shared']);
  assert(r.status === 0 && json(shared).pr.gate?.require_validation === undefined, 'E-12: unset accepts an old name and removes it', text(r));
  r = fx.kg(['settings', 'show']);
  assert(r.status === 0 && !/pr\.(steps|reviewer|validator|gate\.require_validation|runners\.claude\.model)/.test(r.out) && ['pr.epic_reviewer.runner', 'pr.output_reviewer.model', 'pr.code_validator.required'].every(k => r.out.includes(k)), 'R-7: show lists new names only', r.out);
  assert(!/pr\.(steps|reviewer|validator)/.test(fx.kg(['settings', 'set', 'ollama.url', '"x"']).errOut), 'the not-a-setting message does not use an old name');

  writeFileSync(userFile, JSON.stringify({ pr: { runners: { old: { api_token: 'x' } } } }));
  r = fx.kg(['settings', 'set', 'pr.evidence.tail_lines', '5']);
  assert(r.status === 0 && json(local).pr.evidence.tail_lines === 5, 'E-4: a problem already in another file does not block an unrelated set', text(r));
  r = fx.kg(['settings', 'set', 'pr.runners.x.api_token', '"abc"', '--user']);
  assert(r.status === 2 && hasRule(text(r), 'F3'), 'but the same kind of change is still refused');
  r = fx.kg(['settings', 'frobnicate']);
  assert(r.status === 2 && !/deferred/.test(text(r)), 'no message says deferred any more', text(r));
  assert(!/deferred/.test(fx.kg(['settings', '--help']).errOut), 'usage has no deferred word');

  console.error('\n📋 modules is a settings group like the other three (knowle-d1pphpc R-1, R-2)');
  {
    writeFileSync(userFile, '{}'); // the secret of the case above would make `show` refuse every file
    for (const [key, value] of [['modules.coverage', '{"min":1}'], ['modules.impact', '{"block":true}']] as const) {
      r = fx.kg(['settings', 'set', key, value, '--shared']);
      assert(r.status === 0 && JSON.stringify(json(shared).modules?.[key.split('.')[1]]) === value, `R-1 / AC-1: ${key} takes an object`, text(r));
    }
    r = fx.kg(['settings', 'set', 'modules.import_graph', '{"command":"madge","path":"a.json"}', '--shared']);
    assert(r.status === 0 && json(shared).modules?.import_graph?.command === 'madge', 'R-1: modules.import_graph takes an object', text(r));
    r = fx.kg(['settings', 'set', 'modules.import_graph.path', '"b.json"', '--shared']);
    assert(r.status === 0 && json(shared).modules?.import_graph?.path === 'b.json' && json(shared).modules.import_graph.command === 'madge', 'R-1: modules.import_graph.path alone leaves command', text(r));
    r = fx.kg(['settings', 'show']);
    assert(r.out.includes('modules.import_graph.path = "b.json"') && r.out.includes('modules.import_graph.command = "madge"'), 'E-18: show prints the new path and the old command', r.out);
    r = fx.kg(['settings', 'set', 'modules.coverage', '"yes"', '--shared']);
    assert(r.status === 0 && json(shared).modules?.coverage === 'yes', 'R-1 / AC-11: a wrong value is accepted, as today', text(r));
    r = fx.kg(['settings', 'unset', 'modules.coverage', '--shared']);
    assert(r.status === 0 && json(shared).modules?.coverage === undefined && json(shared).modules?.impact?.block === true, 'E-2: unset takes the key, the other modules values stay', text(r));
    fx.kg(['settings', 'set', 'modules.pre_edit', '"warn"', '--shared']);
    for (const key of ['modules.impact', 'modules.pre_edit', 'modules.import_graph.path', 'modules.import_graph']) {
      const at = (): unknown => key.split('.').reduce((o, k) => o?.[k], json(shared));
      const had = at() !== undefined;
      r = fx.kg(['settings', 'unset', key, '--shared']);
      assert(had && r.status === 0 && at() === undefined && (key !== 'modules.import_graph.path' || json(shared).modules.import_graph.command === 'madge'), `R-1: unset ${key}`, text(r));
    }
    assert(fx.kg(['settings', 'set', 'modules.import_graph', '"x"', '--shared']).status === 0, 'setup: import_graph holds a text');
    refuse('E-1: a key that runs through a text of modules', ['modules.import_graph.path', '"c"', '--shared'], [/not an object/]);
    for (const key of ['modules.coverage', 'modules.impact', 'modules.import_graph', 'modules.import_graph.path']) {
      refuse(`R-2 / AC-2: ${key} without --shared is a locked key, fixed by --shared`, [key, '"x"'], [/locked key/, new RegExp(`kg settings set ${key.replaceAll('.', '\\.')} '"x"' --shared`)]);
    }
    for (const layer of ['--local', '--user', '--shared']) {
      r = fx.kg(['settings', 'set', 'modules.pre_edit', 'false', layer]);
      assert(r.status === 0, `R-2: modules.pre_edit can be set in ${layer}`, text(r));
    }
    r = fx.kg(['settings', 'set', 'other.x', '1']);
    assert(r.status === 2 && text(r).includes('pr, agents, links, modules'), 'R-1: a key of another group is refused and the four groups are named', text(r));
  }

  console.error('\n📋 in a linked worktree --shared and --local write the main checkout files (E-9)');
  {
    const wt = join(fx.repo.tmp, 'wt9');
    gitc(fx.root, 'worktree', 'add', '-q', '-b', 'fix/w9', wt);
    const wtShared = join(wt, '.knowledge-graph', 'settings.json');
    const inWt = (args: string[]) => { const x = spawnSync(TSX, [CLI, ...args], { cwd: wt, env: fx.env, encoding: 'utf-8' }); return { status: x.status, out: x.stdout, errOut: x.stderr }; };
    const mainSharedBytes = read(shared);
    const mainLocalBefore = read(local);
    const copyBytes = read(wtShared);
    let w = inWt(['settings', 'set', 'pr.remote', '"upstream"', '--shared']);
    assert(w.status === 0 && json(shared).pr.remote === 'upstream', 'E-9: --shared in the worktree writes the main checkout file', text(w));
    assert(read(wtShared) === copyBytes, 'E-9: the worktree copy keeps its bytes');
    rmSync(shared, { force: true });
    w = inWt(['settings', 'set', 'pr.remote', '"upstream"', '--shared']);
    assert(w.status === 0 && json(shared).pr.remote === 'upstream' && read(wtShared) === copyBytes, 'E-9: with no main file --shared creates it there and leaves the copy alone', text(w));
    if (mainSharedBytes !== null) writeFileSync(shared, mainSharedBytes);
    w = inWt(['settings', 'set', 'pr.evidence.tail_lines', '9', '--local']);
    assert(w.status === 0 && json(local).pr.evidence.tail_lines === 9 && !existsSync(join(wt, '.knowledge-graph', 'settings.local.json')), 'E-9: --local in the worktree writes the main checkout local file', text(w));
    writeFileSync(local, mainLocalBefore ?? '{}');
    if (mainLocalBefore === null) rmSync(local, { force: true });
  }
} finally {
  fx.cleanup();
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
