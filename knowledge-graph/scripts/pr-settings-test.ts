#!/usr/bin/env npx tsx
/** Settings layers (spec 5, 5.0; tests 14.8 "Settings"). Temp home and project; no daemon. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { makeRepo, gitc } from './fixtures/pr-git.js';
import { loadSettings, getSetting, type LoadOptions } from '../src/pr/settings.js';
import { OLD_NAMES } from '../src/pr/config.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-settings-')));
const root = join(tmp, 'proj');
const kg = join(root, '.knowledge-graph');
const userFile = join(tmp, 'home', '.knowledge-graph', 'knowledge.json');
mkdirSync(kg, { recursive: true });
mkdirSync(join(tmp, 'home', '.knowledge-graph'), { recursive: true });

function files(f: { user?: object; shared?: object; local?: object }): void {
  writeFileSync(userFile, JSON.stringify({ ollama: { url: 'x' }, ...(f.user ?? {}) }));
  writeFileSync(join(kg, 'settings.json'), JSON.stringify(f.shared ?? {}));
  if (f.local) writeFileSync(join(kg, 'settings.local.json'), JSON.stringify(f.local));
  else rmSync(join(kg, 'settings.local.json'), { force: true });
}
function load(extra: Partial<LoadOptions> = {}) {
  return loadSettings({ projectRoot: root, userFile, env: {}, ...extra });
}
const T = (n: number) => ({ pr: { code_validator: { timeout_seconds: n } } });
let s: ReturnType<typeof load>;

try {
  // precedence: each higher layer wins in turn
  files({ user: T(1), shared: T(2), local: T(3) });
  const env4 = { KG_SETTINGS: JSON.stringify(T(4)) };
  s = load({ env: env4, flags: T(5) });
  assert(getSetting(s, 'pr.code_validator.timeout_seconds') === 5 && s.layerOf['pr.code_validator.timeout_seconds'] === 'flag', 'flag beats everything');
  s = load({ env: env4 });
  assert(getSetting(s, 'pr.code_validator.timeout_seconds') === 4 && s.layerOf['pr.code_validator.timeout_seconds'] === 'env', 'KG_SETTINGS beats local');
  assert(load().layerOf['pr.code_validator.timeout_seconds'] === 'local', 'local beats shared');
  files({ user: T(1), shared: T(2) });
  assert(load().layerOf['pr.code_validator.timeout_seconds'] === 'shared', 'shared beats user');
  files({ user: T(1) });
  assert(load().layerOf['pr.code_validator.timeout_seconds'] === 'user', 'user beats default');
  files({});
  s = load();
  assert(getSetting(s, 'pr.code_validator.timeout_seconds') === 1500 && s.layerOf['pr.code_validator.timeout_seconds'] === 'default', 'built-in default');
  assert(s.adopted === false, 'no pr section in the shared file: not adopted');

  // objects merge, arrays replace
  files({ user: { pr: { code_validator: { timeout_seconds: 9 } } }, shared: { pr: { code_validator: { model: 'sonnet' }, runners: { x: { args: ['a', 'b'] } } } }, local: { pr: { runners: { x: { args: ['c'] } } } } });
  s = load();
  assert(getSetting(s, 'pr.code_validator.timeout_seconds') === 9 && getSetting(s, 'pr.code_validator.model') === 'sonnet', 'objects merge key by key across layers');
  assert(JSON.stringify(getSetting(s, 'pr.runners.x.args')) === '["c"]', 'an array is replaced whole, not appended');
  assert(s.adopted === true, 'a pr section in the shared file: adopted');
  files({ shared: { pr: { enabled: false } } });
  assert(load().adopted === false, 'U5a: enabled: false counts as missing');
  files({ shared: { pr: { enabled: true } } });
  assert(load().adopted === true, 'U5a: enabled: true is adopted');
  files({ local: { pr: { enabled: false } }, shared: { pr: { code_validator: { timeout_seconds: 2 } } } });
  assert(load().adopted === true, 'U5a: only the shared file decides adoption');

  // pr.handover.dir is gone (knowle-xnzgw4r): no default, and a value left in a file is read as any plain key
  files({ shared: { pr: {} } });
  assert(getSetting(load(), 'pr.handover.dir') === undefined, 'pr.handover.dir has no default');

  // locked keys
  files({ shared: { pr: { gate: { accepted_status: ['pass'] } } }, local: { pr: { gate: { accepted_status: ['pass', 'needs_review'] } } } });
  s = load();
  assert(JSON.stringify(getSetting(s, 'pr.gate.accepted_status')) === '["pass"]', 'a local accepted_status is ignored (locked)');
  assert(s.findings.some(f => f.rule === 'F2' && f.key === 'pr.gate.accepted_status' && f.source.endsWith('settings.local.json') && !f.fatal), 'F2 names the local file and the key');
  files({ user: { pr: { target_branch: 'dev' } }, shared: { pr: {} } });
  s = load({ env: { KG_SETTINGS: JSON.stringify({ pr: { remote: 'up' } }) } });
  assert(getSetting(s, 'pr.target_branch') === 'main' && getSetting(s, 'pr.remote') === 'origin', 'locked keys from user and env layers are ignored');
  assert(s.findings.filter(f => f.rule === 'F2').length === 2, 'two F2 warnings (user, env)');
  files({ shared: { pr: {} }, local: { pr: { gate: { modes: { hotfix: ['EVIDENCE', 'TODO'] } } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.modes') === undefined && s.findings.some(f => f.rule === 'F2' && f.key.startsWith('pr.gate.modes')), 'a local gate.modes is ignored with F2');

  // an old settings file with pr.hotfix: the key is ignored, no F rule fires (decision 311b346c)
  files({ shared: { pr: { hotfix: { branch_patterns: ['hotfix/*'], target_patterns: ['origin/env/*'] } } } });
  s = load();
  assert(s.findings.length === 0 && getSetting(s, 'pr.target_branch') === 'main', 'an old pr.hotfix section is ignored: no finding', s.findings.map(f => f.message).join('; '));

  // stricter only
  files({ shared: { pr: {} }, local: { pr: { code_validator: { required: true } } } });
  s = load();
  assert(getSetting(s, 'pr.code_validator.required') === true && !s.findings.some(f => f.rule === 'F2'), 'local require_validation true is used, no F2');
  files({ shared: { pr: { code_validator: { required: true } } }, local: { pr: { code_validator: { required: false } } } });
  s = load();
  assert(getSetting(s, 'pr.code_validator.required') === true && s.findings.some(f => f.rule === 'F2' && f.key === 'pr.code_validator.required'), 'local false under shared true is ignored with F2');

  // listed overrides
  files({ shared: { pr: {} }, local: { pr: { code_validator: { runner: 'my-runner', model: 'sonnet' }, epic_reviewer: { model: 'opus' }, runners: { claude: { budget_usd: 1 } } } } });
  s = load();
  assert(getSetting(s, 'pr.code_validator.runner') === 'my-runner', 'a local code_validator.runner is used');
  assert(getSetting(s, 'pr.code_validator.model') === 'sonnet', 'E-8: a local code_validator.model is used');
  assert(['pr.code_validator.runner', 'pr.code_validator.model', 'pr.epic_reviewer.model', 'pr.runners.claude'].every(k => s.overrides.some(o => o.key === k && o.layer === 'local')), 'E-8: runner and model keys are listed as overrides', JSON.stringify(s.overrides));
  assert(s.findings.filter(f => f.rule === 'F2').length === 4, 'and printed by F2', String(s.findings.length));
  assert(s.findings.some(f => f.rule === 'F2' && f.message.includes('used, and recorded in the verdict') && f.message.includes('pr.code_validator.model = "sonnet"')), 'E-8: F2 says used, and recorded in the verdict');

  // R-1: the built-in values hold the three blocks and no old name
  files({});
  s = load();
  const d = (k: string) => getSetting(s, k);
  assert(d('pr.epic_reviewer.runner') === 'claude' && d('pr.epic_reviewer.model') === 'opus' && d('pr.epic_reviewer.timeout_seconds') === 600, 'R-1: epic_reviewer built-in');
  assert(d('pr.output_reviewer.runner') === 'claude' && d('pr.output_reviewer.model') === 'opus' && d('pr.output_reviewer.timeout_seconds') === 600, 'R-1: output_reviewer built-in');
  assert(d('pr.epic_reviewer.max_rounds') === 4 && d('pr.output_reviewer.max_rounds') === 3, 'R-7: the round caps are built in: Epic 4, output 3');
  assert(d('pr.code_validator.runner') === 'claude' && d('pr.code_validator.model') === 'opus' && d('pr.code_validator.timeout_seconds') === 1500 && d('pr.code_validator.max_diff_bytes') === undefined && d('pr.code_validator.required') === false, 'R-1: code_validator built-in');
  assert(d('pr.steps') === undefined && d('pr.reviewer') === undefined && d('pr.validator') === undefined && d('pr.gate.require_validation') === undefined, 'R-1: no old name in the built-in values');
  assert(Object.keys(OLD_NAMES).length === 8 && OLD_NAMES['pr.gate.require_validation'][0] === 'pr.code_validator.required' && OLD_NAMES['pr.validator.max_diff_bytes'].length === 0 && OLD_NAMES['pr.code_validator.max_diff_bytes'].length === 0, 'OLD_NAMES holds the eight old names, two of them retired');

  // R-5: old names read as new names, one F5 line per layer
  const f5 = (x: ReturnType<typeof load>) => x.findings.filter(f => f.rule === 'F5');
  files({ shared: { pr: { validator: { timeout_seconds: 900, max_diff_bytes: 5 }, steps: { validate: { runner: 'claude' }, review: { runner: 'claude' } }, gate: { require_validation: true }, runners: { claude: { model: 'sonnet' } } } } });
  s = load();
  assert(d('pr.code_validator.timeout_seconds') === 900 && d('pr.code_validator.max_diff_bytes') === undefined && d('pr.code_validator.required') === true && d('pr.code_validator.model') === 'sonnet', 'R-5: old shared names act as the new names');
  assert(s.layerOf['pr.code_validator.timeout_seconds'] === 'shared' && s.layerOf['pr.epic_reviewer.runner'] === 'shared' && s.layerOf['pr.output_reviewer.runner'] === 'shared', 'R-5: the layer is the layer of the old key');
  assert(d('pr.validator') === undefined && d('pr.steps') === undefined && s.layerOf['pr.validator.timeout_seconds'] === undefined && s.layerOf['pr.runners.claude.model'] === undefined, 'R-5: no old key reaches values or layerOf');
  assert(f5(s).length === 1 && !f5(s)[0].fatal && f5(s)[0].source === '.knowledge-graph/settings.json', 'R-5: one F5 line for the layer');
  assert(f5(s)[0].message === 'F5 .knowledge-graph/settings.json: old names read as new: steps.review.runner -> epic_reviewer.runner, steps.review.runner -> output_reviewer.runner, steps.validate.runner -> code_validator.runner, runners.claude.model -> code_validator.model, validator.timeout_seconds -> code_validator.timeout_seconds, gate.require_validation -> code_validator.required | fix: kg init (renames them in the project files)', f5(s)[0]?.message);
  // E-1: both names in one layer, the new name wins
  files({ shared: { pr: { validator: { timeout_seconds: 900 }, code_validator: { timeout_seconds: 1500 } } } });
  s = load();
  assert(d('pr.code_validator.timeout_seconds') === 1500 && f5(s).length === 1 && f5(s)[0].message.includes('validator.timeout_seconds (ignored: code_validator.timeout_seconds is set)') && !f5(s)[0].message.includes('->'), 'E-1: the new name wins, F5 shows the ignored pair', f5(s)[0]?.message);
  // E-2: a two-way old name fills only the new names the layer does not set
  files({ shared: { pr: { reviewer: { timeout_seconds: 900 }, epic_reviewer: { timeout_seconds: 600 } } } });
  s = load();
  assert(d('pr.epic_reviewer.timeout_seconds') === 600 && d('pr.output_reviewer.timeout_seconds') === 900, 'E-2: Epic 600, output 900');
  assert(f5(s)[0].message.includes('reviewer.timeout_seconds (ignored: epic_reviewer.timeout_seconds is set), reviewer.timeout_seconds -> output_reviewer.timeout_seconds'), 'E-2: F5 shows both pairs', f5(s)[0]?.message);
  // an old value under a new one from another layer: each layer renames inside itself, so the higher layer still wins
  files({ shared: { pr: { code_validator: { timeout_seconds: 700 } } }, local: { pr: { validator: { timeout_seconds: 800 } } } });
  s = load();
  assert(d('pr.code_validator.timeout_seconds') === 800 && s.layerOf['pr.code_validator.timeout_seconds'] === 'local', 'R-5: an old name in a higher layer wins over the new name below it');
  // E-3: user file and KG_SETTINGS, each with its own fix
  const userFix = "in ~/.knowledge-graph/knowledge.json give each old key's value to every new key it points to with ->, then delete the old key; an old key with only ignored entries is only deleted";
  files({ user: { pr: { reviewer: { timeout_seconds: 900 }, epic_reviewer: { timeout_seconds: 600 }, validator: { timeout_seconds: 5 }, code_validator: { timeout_seconds: 6 } } } });
  s = load();
  assert(f5(s).length === 1 && f5(s)[0].message.endsWith(`| fix: ${userFix}`) && !f5(s)[0].message.includes('kg init'), 'E-3: the user file fix names no command', f5(s)[0]?.message);
  files({});
  s = load({ env: { KG_SETTINGS: JSON.stringify({ pr: { steps: { validate: { runner: 'claude' } } } }) } });
  assert(f5(s).length === 1 && f5(s)[0].message === `F5 KG_SETTINGS: old names read as new: steps.validate.runner -> code_validator.runner | fix: ${userFix.replace('~/.knowledge-graph/knowledge.json', 'KG_SETTINGS')}`, 'E-3: KG_SETTINGS old names read, own fix', f5(s)[0]?.message);
  files({ local: { pr: { steps: { validate: { runner: 'claude' } } } } });
  s = load();
  assert(f5(s)[0]?.source === '.knowledge-graph/settings.local.json' && f5(s)[0].message.endsWith('| fix: kg init (renames them in the project files)'), 'F5 for the local file names kg init');
  s = load({ flags: { pr: { code_validator: { runner: 'x' } } } });
  assert(f5(s).length === 1 && getSetting(s, 'pr.code_validator.runner') === 'x', 'the flag layer holds new names only and gets no F5');
  // E-7: stricter-only under both names; the F2 fix names the key the file holds
  files({ shared: { pr: { gate: { require_validation: true } } }, local: { pr: { code_validator: { required: false } } } });
  s = load();
  assert(d('pr.code_validator.required') === true && s.findings.some(f => f.rule === 'F2' && f.message === "F2 .knowledge-graph/settings.local.json: pr.code_validator.required false differs from the team's true; ignored | fix: remove pr.code_validator.required from .knowledge-graph/settings.local.json"), 'E-7: shared old true, local new false: required, fix names the new key', s.findings.map(f => f.message).join('; '));
  files({ shared: { pr: { code_validator: { required: true } } }, local: { pr: { gate: { require_validation: false } } } });
  s = load();
  assert(d('pr.code_validator.required') === true && s.findings.some(f => f.rule === 'F2' && f.message === "F2 .knowledge-graph/settings.local.json: pr.gate.require_validation false differs from the team's true; ignored | fix: remove pr.gate.require_validation from .knowledge-graph/settings.local.json"), 'E-7: shared new true, local old false: required, fix names the old key', s.findings.map(f => f.message).join('; '));
  files({ shared: { pr: {} }, local: { pr: { gate: { require_validation: true } } } });
  assert(getSetting(load(), 'pr.code_validator.required') === true, 'E-7: a local old name may turn required on');
  // listed under old names: an old runner name is listed as its new key
  files({ shared: { pr: {} }, local: { pr: { steps: { review: { runner: 'mine' } } } } });
  s = load();
  assert(['pr.epic_reviewer.runner', 'pr.output_reviewer.runner'].every(k => s.overrides.some(o => o.key === k && o.layer === 'local')), 'R-4: an old local steps.review.runner is listed under both new keys', JSON.stringify(s.overrides));

  // the user file's other keys are not settings
  assert(!Object.keys(s.layerOf).some(k => k.startsWith('ollama')), 'user-file keys other than agents and pr are ignored');

  // F1: a launcher in the shared file
  files({ shared: { pr: {}, agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  s = load();
  assert(s.findings.some(f => f.rule === 'F1' && f.fatal && f.source === '.knowledge-graph/settings.json'), 'F1: agents.launchers in the shared file is fatal');
  files({ shared: { pr: {} }, user: { agents: { launchers: { claude: ['ccs', 'claude'] } } } });
  assert(!load().findings.some(f => f.rule === 'F1'), 'F1: a launcher in the user file is fine');
  // F4 (spec 5.0, 14.8; sub-project 4): a codex or gemini launcher that starts ccs runs Claude Code
  files({ user: { agents: { launchers: { codex: ['ccs', 'codex'] } } } });
  s = load();
  const f4 = s.findings.filter(f => f.rule === 'F4');
  assert(f4.length === 1 && f4[0].fatal && f4[0].message.startsWith('F4 ~/.knowledge-graph/knowledge.json: agents.launchers.codex starts ccs, which runs Claude Code | fix: '), 'F4: agents.launchers.codex = ["ccs","codex"] is refused', JSON.stringify(f4));
  files({ local: { agents: { launchers: { gemini: ['ccs', 'gemini'] } } } });
  assert(load().findings.some(f => f.rule === 'F4' && f.fatal && f.source === '.knowledge-graph/settings.local.json'), 'F4 in the local file too');
  files({ user: { agents: { launchers: { claude: ['ccs', 'claude'], codex: ['codex'] } } } });
  assert(!load().findings.some(f => f.rule === 'F4'), 'F4: ccs for claude and a plain codex launcher are fine');
  files({ user: { agents: { launchers: { codex: ['/usr/local/bin/ccs', 'codex'] } } } });
  assert(load().findings.some(f => f.rule === 'F4' && f.key === 'agents.launchers.codex'), 'F4: an absolute path to ccs is caught');
  files({ user: { agents: { launchers: { gemini: ['npx', 'ccs', 'gemini'] } } } });
  assert(load().findings.some(f => f.rule === 'F4' && f.key === 'agents.launchers.gemini'), 'F4: npx ccs is caught');
  files({ user: { agents: { launchers: { codex: ['npx', 'codex'] } } } });
  assert(!load().findings.some(f => f.rule === 'F4'), 'F4: npx codex is fine');

  // F3: secrets, in any layer
  const secretCases: Array<[string, Parameters<typeof files>[0]]> = [
    ['sk- value in local', { shared: { pr: {} }, local: { pr: { runners: { x: { args: ['--model', 'sk-test123'] } } } } }],
    ['AIza value in user', { shared: { pr: {} }, user: { pr: { runners: { x: { model: 'AIzaSyAbc' } } } } }],
    ['eyJ value in shared', { shared: { pr: { runners: { x: { model: 'eyJhbGciOi' } } } } }],
    ['key named api_token', { shared: { pr: {} }, local: { pr: { runners: { x: { api_token: 'abc' } } } } }],
  ];
  for (const [name, layerFiles] of secretCases) {
    files(layerFiles);
    assert(load().findings.some(f => f.rule === 'F3' && f.fatal), `F3: ${name}`);
  }
  files({ shared: { pr: {} }, local: { pr: { runners: { x: { max_tokens: 100 } } } } });
  assert(!load().findings.some(f => f.rule === 'F3'), 'F3: a key named max_tokens is not a secret');
  files({ shared: { pr: { runners: { x: { credential_env: 'my key' } } } } });
  assert(load().findings.some(f => f.rule === 'F3' && f.key.endsWith('credential_env')), 'F3: credential_env must be a variable name');
  files({ shared: { pr: { runners: { x: { credential_env: 'ANTHROPIC_API_KEY' } } } } });
  assert(!load().findings.some(f => f.rule === 'F3'), 'F3: credential_env ANTHROPIC_API_KEY passes');
  files({ shared: { pr: {} } });
  const f3 = load({ env: { KG_SETTINGS: JSON.stringify({ pr: { runners: { y: { args: ['a', 'ghp_x'] } } } }) } }).findings.find(f => f.rule === 'F3');
  assert(f3?.message.startsWith('F3 KG_SETTINGS: pr.runners.y.args[1] looks like a secret') === true, 'F3 is checked in KG_SETTINGS and names the array element', f3?.message);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
// --- CLI: kg settings show / set / unset, kg pr setup, adoption (spawned from source through tsx)
{
  const REPO = new URL('..', import.meta.url).pathname;
  const TSX = join(REPO, 'node_modules', '.bin', 'tsx');
  const CLI = join(REPO, 'src', 'cli.ts');
  const r = makeRepo('kg-pr-setup-');
  const home = join(r.tmp, 'home');
  mkdirSync(join(home, '.knowledge-graph'), { recursive: true });
  mkdirSync(join(r.root, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(r.root, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'p', project_name: 'p' }));
  const env = { ...process.env, HOME: home, KG_SETTINGS: '', CLAUDE_PROJECT_DIR: '' };
  const kgc = (args: string[]) => {
    const x = spawnSync(TSX, [CLI, ...args], { cwd: r.root, env, encoding: 'utf-8' });
    return { status: x.status, out: x.stdout ?? '', errOut: x.stderr ?? '' };
  };
  try {
    const s1 = kgc(['pr', 'setup']);
    assert(s1.status === 0, 'kg pr setup exits 0', s1.errOut);
    const shared = JSON.parse(readFileSync(join(r.root, '.knowledge-graph', 'settings.json'), 'utf-8'));
    assert(shared.pr?.target_branch === 'main' && shared.pr?.code_validator?.required === false, 'setup writes the pr section with the defaults');
    shared.pr.remote = 'upstream';
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), JSON.stringify(shared, null, 2));
    kgc(['pr', 'setup']);
    const again = JSON.parse(readFileSync(join(r.root, '.knowledge-graph', 'settings.json'), 'utf-8'));
    assert(again.pr.remote === 'upstream', 'a second setup keeps an existing pr section');
    const gi = readFileSync(join(r.root, '.gitignore'), 'utf-8');
    assert(gi.split('.knowledge-graph/settings.local.json').length === 2, 'setup run twice writes the ignore line once');
    assert(!existsSync(join(r.root, '.knowledge-graph', 'settings.local.json')), 'setup creates no local file');

    writeFileSync(join(r.root, '.knowledge-graph', 'settings.local.json'), JSON.stringify({ pr: { evidence: { tail_lines: 5 } } }));
    const show = kgc(['settings', 'show', '--json']);
    const rows = JSON.parse(show.out).settings as Array<{ key: string; value: unknown; layer: string }>;
    assert(rows.find(x => x.key === 'pr.evidence.tail_lines')?.layer === 'local', 'settings show --json: a local key');
    assert(rows.find(x => x.key === 'pr.remote')?.layer === 'shared', 'settings show --json: a shared key');
    assert(rows.length > 10 && rows.every(x => typeof x.layer === 'string' && x.layer.length > 0), 'settings show --json names the layer of every key');
    const text = kgc(['settings', 'show']);
    assert(text.status === 0 && text.out.includes('pr.evidence.tail_lines = 5  (local)'), 'settings show prints "key = value  (layer)"', text.out);
    const set = kgc(['settings', 'set', 'pr.remote', '"x"']);
    assert(set.status === 2 && set.errOut.includes('locked key') && !set.errOut.includes('deferred'), 'kg settings set refuses a locked key outside the shared file (exit 2; the write cases are in pr-settings-write-test)', set.errOut);
    const uns = kgc(['settings', 'unset', 'pr.remote']);
    assert(uns.status === 1 && uns.out.includes('nothing to change'), 'kg settings unset of a key the local layer does not hold: nothing to change (exit 1)', uns.out + uns.errOut);
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {}, agents: { launchers: { claude: ['ccs', 'claude'] } } }));
    const f1 = kgc(['settings', 'show']);
    assert(f1.status === 2 && f1.errOut.includes('F1 .knowledge-graph/settings.json'), 'F1 makes settings show exit 2 with the F1 line');
  } finally { r.cleanup(); }
}

// Item 7 (Epic knowle-99jqzd4): in a linked worktree the shared layer is the worktree's file, the local layer the main checkout's.
{
  console.error('\n[worktree] shared layer from the worktree, local layer from the main checkout');
  const wr = makeRepo('kg-pr-settings-wt-');
  try {
    const mainKg = join(wr.root, '.knowledge-graph');
    mkdirSync(mainKg, { recursive: true });
    writeFileSync(join(mainKg, 'config.json'), JSON.stringify({ project_id: 'p1', project_name: 'p', kg_format: 1 }));
    writeFileSync(join(wr.root, '.gitignore'), '.knowledge-graph/settings.json\n.knowledge-graph/settings.local.json\n.knowledge-graph/data/\n');
    gitc(wr.root, 'add', '-A'); gitc(wr.root, 'commit', '-q', '-m', 'kg config');
    const wt = join(wr.tmp, 'wt');
    gitc(wr.root, 'worktree', 'add', '-q', '-b', 'fix/wt', wt);
    const OLD = { pr: { version: 1, gate: { require_validation: true } } };
    const NEW = { pr: { version: 1, code_validator: { required: true } } };
    writeFileSync(join(mainKg, 'settings.json'), JSON.stringify(OLD));
    mkdirSync(join(wt, '.knowledge-graph'), { recursive: true });
    writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), JSON.stringify(NEW));
    writeFileSync(join(mainKg, 'settings.local.json'), JSON.stringify({ pr: { evidence: { tail_lines: 7 } } }));
    const f5w = (x: ReturnType<typeof load>) => x.findings.filter(f => f.rule === 'F5');

    const roots = { projectRoot: wr.root, sharedRoot: wt };
    s = loadSettings({ ...roots, userFile, env: {} });
    assert(f5w(s).length === 0, 'E-7: the worktree file has the new key: no F5 from the main checkout key', f5w(s)[0]?.message);
    assert(getSetting(s, 'pr.evidence.tail_lines') === 7 && s.layerOf['pr.evidence.tail_lines'] === 'local', 'local layer is read from the main checkout');

    rmSync(join(wt, '.knowledge-graph', 'settings.json'));
    writeFileSync(join(mainKg, 'settings.json'), JSON.stringify({ pr: { version: 1, remote: 'upstream' } }));
    s = loadSettings({ ...roots, userFile, env: {} });
    assert(getSetting(s, 'pr.remote') === 'origin' && getSetting(s, 'pr.evidence.tail_lines') === 7, 'E-8: no worktree file: the shared layer is empty, the local layer still reads the main checkout');
    writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), JSON.stringify(NEW));
    writeFileSync(join(mainKg, 'settings.json'), JSON.stringify(OLD));

    const env = { ...process.env, HOME: join(tmp, 'home') } as NodeJS.ProcessEnv;
    delete env.CLAUDE_PROJECT_DIR;
    const run = (cwd: string) => spawnSync('node', [join(process.cwd(), 'dist', 'cli.js'), 'settings', 'show'], { cwd, env, encoding: 'utf-8' });
    const wtRun = run(wt);
    assert(!/F5 /.test(wtRun.stdout + wtRun.stderr), 'E-13: kg settings show in the worktree (the path of kg change status that loads settings) prints no F5 for the key held only in the main checkout', (wtRun.stdout + wtRun.stderr).slice(0, 400));
    const mainRun = run(wr.root);
    assert(/F5 /.test(mainRun.stdout + mainRun.stderr), 'E-15: in the main checkout the main file is still read (F5 shows)', (mainRun.stdout + mainRun.stderr).slice(0, 400));

    // E-17: the owner's release gate set in the worktree's tracked settings holds when a release is checked from that worktree.
    {
      const sha = 'a'.repeat(40);
      const approved = (cwd: string) => spawnSync('node', [join(process.cwd(), 'dist', 'cli.js'), 'change', 'approved', 'release', '--subject', `dev:${sha}`], { cwd, env, encoding: 'utf-8' });
      writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: { version: 1, approvals: { release: 'owner' } } }));
      const inWt = approved(wt);
      assert(inWt.status === 1 && !(inWt.stdout + inWt.stderr).includes('the agent decides here'), 'E-17: release: owner in the worktree settings refuses `change approved release` from the worktree (no approval yet)', `${inWt.status} ${inWt.stdout}${inWt.stderr}`.slice(0, 300));
      const inMain = approved(wr.root);
      assert(inMain.status === 0 && inMain.stdout.includes('the agent decides here'), 'E-17: the main checkout without that setting still lets the agent decide', `${inMain.status} ${inMain.stdout}${inMain.stderr}`.slice(0, 300));
      writeFileSync(join(wt, '.knowledge-graph', 'settings.json'), JSON.stringify(NEW));
    }

    const { projectSettingsRoots } = await import('../src/pr/settings.js') as { projectSettingsRoots?: (p: { projectDir: string; workDir: string }) => { projectRoot: string; sharedRoot: string } };
    if (typeof projectSettingsRoots !== 'function') throw new Error('projectSettingsRoots is not exported by src/pr/settings.ts');
    const mainRoots = projectSettingsRoots({ projectDir: wr.root, workDir: wr.root });
    assert(mainRoots.sharedRoot === mainRoots.projectRoot && mainRoots.projectRoot === wr.root, 'E-15: projectSettingsRoots in the main checkout: sharedRoot equals projectRoot');
    const wtRoots = projectSettingsRoots({ projectDir: wr.root, workDir: wt });
    assert(wtRoots.projectRoot === wr.root && wtRoots.sharedRoot === wt, 'projectSettingsRoots in a worktree: local from projectDir, shared from workDir');
  } catch (e) { assert(false, 'worktree block ran to the end', String(e)); } finally { wr.cleanup(); }
}

// E-14: every loadSettings call under src/ that passes a ProjectInfo's projectDir also passes the shared root.
{
  console.error('\n[source check] loadSettings callers');
  const { readdirSync, statSync } = await import('fs');
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const f = join(d, n); return statSync(f).isDirectory() ? walk(f) : f.endsWith('.ts') ? [f] : []; });
  const bad: string[] = [];
  for (const f of walk(join(process.cwd(), 'src'))) {
    readFileSync(f, 'utf-8').split('\n').forEach((line, i) => {
      if (!line.includes('loadSettings(') || line.includes('export function')) return;
      if (/projectRoot:\s*[^,}]*projectDir/.test(line) && !/sharedRoot|projectSettingsRoots\(/.test(line)) bad.push(`${f.replace(process.cwd() + '/', '')}:${i + 1}`);
    });
  }
  assert(bad.length === 0, 'E-14: no loadSettings call passes a projectDir without sharedRoot', bad.join(', '));
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
