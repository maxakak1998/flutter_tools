#!/usr/bin/env npx tsx
/** Settings layers (spec 5, 5.0; tests 14.8 "Settings"). Temp home and project; no daemon. */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { makeRepo } from './fixtures/pr-git.js';
import { loadSettings, getSetting, type LoadOptions } from '../src/pr/settings.js';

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
const T = (n: number) => ({ pr: { validator: { timeout_seconds: n } } });
let s: ReturnType<typeof load>;

try {
  // precedence: each higher layer wins in turn
  files({ user: T(1), shared: T(2), local: T(3) });
  const env4 = { KG_SETTINGS: JSON.stringify(T(4)) };
  s = load({ env: env4, flags: T(5) });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 5 && s.layerOf['pr.validator.timeout_seconds'] === 'flag', 'flag beats everything');
  s = load({ env: env4 });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 4 && s.layerOf['pr.validator.timeout_seconds'] === 'env', 'KG_SETTINGS beats local');
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'local', 'local beats shared');
  files({ user: T(1), shared: T(2) });
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'shared', 'shared beats user');
  files({ user: T(1) });
  assert(load().layerOf['pr.validator.timeout_seconds'] === 'user', 'user beats default');
  files({});
  s = load();
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 1500 && s.layerOf['pr.validator.timeout_seconds'] === 'default', 'built-in default');
  assert(s.adopted === false, 'no pr section in the shared file: not adopted');

  // objects merge, arrays replace
  files({ user: { pr: { validator: { timeout_seconds: 9 } } }, shared: { pr: { validator: { max_diff_bytes: 7 }, runners: { x: { args: ['a', 'b'] } } } }, local: { pr: { runners: { x: { args: ['c'] } } } } });
  s = load();
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 9 && getSetting(s, 'pr.validator.max_diff_bytes') === 7, 'objects merge key by key across layers');
  assert(JSON.stringify(getSetting(s, 'pr.runners.x.args')) === '["c"]', 'an array is replaced whole, not appended');
  assert(s.adopted === true, 'a pr section in the shared file: adopted');
  files({ shared: { pr: { enabled: false } } });
  assert(load().adopted === false, 'U5a: enabled: false counts as missing');
  files({ shared: { pr: { enabled: true } } });
  assert(load().adopted === true, 'U5a: enabled: true is adopted');
  files({ local: { pr: { enabled: false } }, shared: { pr: { validator: { timeout_seconds: 2 } } } });
  assert(load().adopted === true, 'U5a: only the shared file decides adoption');

  // sub-project 6: kg pr gate --packet-dir reads the checkout's shared file alone (spec 9.5)
  files({ user: T(1), shared: { pr: { validator: { timeout_seconds: 2 } } }, local: T(3) });
  s = load({ env: { KG_SETTINGS: JSON.stringify(T(4)) }, sharedOnly: true });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 2 && s.layerOf['pr.validator.timeout_seconds'] === 'shared', 'sharedOnly: user, local and KG_SETTINGS are not read');
  files({ user: T(1), local: T(3) });
  s = load({ sharedOnly: true });
  assert(getSetting(s, 'pr.validator.timeout_seconds') === 1500, 'sharedOnly with no shared value: the built-in default');
  // pr.handover.dir (decision 05566306, U5b): default .knowledge-graph/packets, locked (a local file cannot move the folder CI reads)
  files({ shared: { pr: {} }, local: { pr: { handover: { dir: '.knowledge-graph/reports/mine' } } } });
  s = load();
  assert(getSetting(s, 'pr.handover.dir') === '.knowledge-graph/packets' && s.findings.some(f => f.rule === 'F2' && f.key === 'pr.handover.dir'), 'pr.handover.dir: default .knowledge-graph/packets, locked (F2 for a local value)', JSON.stringify(s.findings));
  files({ shared: { pr: { handover: { dir: '.knowledge-graph/reports/pr' } } } });
  assert(getSetting(load(), 'pr.handover.dir') === '.knowledge-graph/reports/pr', 'pr.handover.dir from the shared file');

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
  files({ shared: { pr: {} }, local: { pr: { gate: { require_validation: true } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.require_validation') === true && !s.findings.some(f => f.rule === 'F2'), 'local require_validation true is used, no F2');
  files({ shared: { pr: { gate: { require_validation: true } } }, local: { pr: { gate: { require_validation: false } } } });
  s = load();
  assert(getSetting(s, 'pr.gate.require_validation') === true && s.findings.some(f => f.rule === 'F2' && f.key === 'pr.gate.require_validation'), 'local false under shared true is ignored with F2');

  // listed overrides
  files({ shared: { pr: {} }, local: { pr: { steps: { validate: { runner: 'my-runner' } }, runners: { claude: { model: 'sonnet' } } } } });
  s = load();
  assert(getSetting(s, 'pr.steps.validate.runner') === 'my-runner', 'a local steps.validate.runner is used');
  assert(getSetting(s, 'pr.runners.claude.model') === 'sonnet', 'a local runners.claude is used');
  assert(s.overrides.some(o => o.key === 'pr.steps.validate.runner' && o.layer === 'local') && s.overrides.some(o => o.key === 'pr.runners.claude' && o.layer === 'local'), 'both are listed as overrides');
  assert(s.findings.filter(f => f.rule === 'F2').length === 2, 'and printed by F2');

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
    assert(shared.pr?.target_branch === 'main' && shared.pr?.gate?.require_validation === false, 'setup writes the pr section with the defaults');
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
    assert(set.status === 2 && set.errOut.includes('deferred'), 'kg settings set is deferred (exit 2)');
    const uns = kgc(['settings', 'unset', 'pr.remote']);
    assert(uns.status === 2 && uns.errOut.includes('deferred'), 'kg settings unset is deferred (exit 2)');
    writeFileSync(join(r.root, '.knowledge-graph', 'settings.json'), JSON.stringify({ pr: {}, agents: { launchers: { claude: ['ccs', 'claude'] } } }));
    const f1 = kgc(['settings', 'show']);
    assert(f1.status === 2 && f1.errOut.includes('F1 .knowledge-graph/settings.json'), 'F1 makes settings show exit 2 with the F1 line');
  } finally { r.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
