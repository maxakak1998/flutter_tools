#!/usr/bin/env npx tsx
/**
 * team-onboarding-test: team-readiness spec 8.3, the parts of sub-project 4 (A, B, C, E, F) plus H, the generated
 * hook scripts. TR5 adds D (install.sh) and G (kg serve without a project).
 * Needs `npm run build` (dist/cli.js), bash, jq, git. No Ollama, no claude. HOME, KG_SESSIONS_DIR, TMPDIR point at
 * temp folders; artifacts come from a fixture folder (KG_ARTIFACTS_DIR) except Part E2, which hashes the real ones.
 * Run: npx tsx scripts/team-onboarding-test.ts [H|A|F|C|E1|B|E2]   (no argument = all)
 */
import { spawnSync } from 'child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-tr4-onb-')));   // realpath: bash and node print the same paths
const HOME = join(BASE, 'home');
const SESSIONS = join(BASE, 'sessions');
const MARKERS = join(BASE, 'markers');
for (const d of [HOME, SESSIONS, MARKERS]) mkdirSync(d, { recursive: true });

let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
let n = 0;
function tmp(prefix: string): string { const d = join(BASE, `${prefix}${++n}`); mkdirSync(d, { recursive: true }); return d; }
function write(p: string, text: string): void { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf-8'));
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
const isKg = (c: unknown) => typeof c === 'string' && (/^kg\s/.test(c) || c.includes('.claude/hooks/kg-'));
function commandsOf(settings: any): string[] {
  const out: string[] = [];
  for (const entries of Object.values(settings?.hooks ?? {}) as any[][]) for (const e of entries ?? []) for (const h of e?.hooks ?? []) out.push(h?.command);
  return out;
}

/** process.env without the session variables a Claude Code shell carries; HOME, sessions, markers in BASE. */
function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'TMUX_PANE', 'KG_ARTIFACTS_DIR']) delete env[k];
  return { ...env, HOME, KG_SESSIONS_DIR: SESSIONS, TMPDIR: MARKERS, OLLAMA_URL: 'http://127.0.0.1:9', KG_RUN_EXTRA_PATH: '', ...extra };
}
function cli(args: string[], cwd: string, extra: Record<string, string> = {}): { code: number; out: string; err: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf-8', env: { ...baseEnv(extra), PWD: cwd } });
  return { code: r.status ?? -1, out: strip(r.stdout ?? ''), err: strip(r.stderr ?? '') };
}
function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf-8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}
/** A bin folder holding only jq: PATH = <it>:/usr/bin:/bin has no kg (asserted where it matters). */
function jqBin(): string {
  const d = tmp('bin-jq-');
  const jq = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf-8' }).stdout.trim();
  symlinkSync(jq, join(d, 'jq'));
  return d;
}
/** A bin folder whose kg is this build (never the real /usr/local/bin/kg). */
function kgShimBin(): string {
  const d = tmp('bin-kg-');
  write(join(d, 'kg'), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
  chmodSync(join(d, 'kg'), 0o755);
  return d;
}
/** A fixture artifact folder: one rule, two skills, and (optional) the hooks entry with a copy of the real script. */
function fixtureDir(o: { hooks?: boolean } = {}): string {
  const d = tmp('fx-');
  write(join(d, 'rules', 'knowledge-graph.md'), '# rule v1\n');
  write(join(d, 'skills', 'kg-a', 'SKILL.md'), '---\nname: kg-a\n---\nA\n');
  write(join(d, 'skills', 'kg-b', 'SKILL.md'), '---\nname: kg-b\n---\nB\n');
  const artifacts: object[] = [
    { kind: 'rule', source: 'rules/knowledge-graph.md', target: '.claude/rules/knowledge-graph.md' },
    { kind: 'skill', source: 'skills/kg-a/SKILL.md', target: '.claude/skills/kg-a/SKILL.md' },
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
const scriptCount = () => readFileSync(join(ROOT, 'scripts', 'setup-hooks.sh'), 'utf-8').split('\n').filter((l) => l.startsWith('cat > "$HOOKS_DIR/')).length;

// ---------------------------------------------------------------- H: the generated hook scripts (B1)
function partH(): void {
  console.error('\n[Part H] kg-run.sh and remove-hooks.sh');
  const p = tmp('h-proj-');
  const gen = spawnSync('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], { cwd: p, encoding: 'utf-8', env: { ...baseEnv(), PWD: p } });
  assert(gen.status === 0, 'H: setup-hooks.sh runs', (gen.stderr || gen.stdout).slice(-300));
  const runSh = join(p, '.claude', 'hooks', 'kg-run.sh');
  assert(existsSync(runSh) && (statSync(runSh).mode & 0o111) !== 0, 'H: setup-hooks.sh generates an executable kg-run.sh');
  const jq = jqBin();
  const noKg = baseEnv({ PATH: `${jq}:/usr/bin:/bin` });
  assert(spawnSync('bash', ['-c', 'command -v kg'], { env: noKg }).status !== 0, 'H: no kg on the test PATH');
  const run = (args: string[], env: Record<string, string>, input = '') => spawnSync('bash', [runSh, ...args], { cwd: p, input, env, encoding: 'utf-8' });

  let r = run(['prime'], noKg, '{"session_id":"h"}');
  assert(r.status === 0 && r.stdout.includes('KG not installed on this machine') && r.stderr === '', 'H: no kg -> prime exits 0 with the install line', `${r.status} ${r.stdout} ${r.stderr}`);
  r = run(['goal', 'bind'], noKg, '{}');
  assert(r.status === 0 && r.stdout === '' && r.stderr === '', 'H: no kg -> any other command exits 0, silent');

  const fake = tmp('bin-fake-');
  write(join(fake, 'kg'), '#!/bin/sh\nif [ "$1" = prime ]; then cat >/dev/null; printf \'%s\' \'{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"FROM-KG"}}\'; exit 0; fi\nprintf \'ARGS:%s\\n\' "$*"; printf \'STDIN:%s\\n\' "$(cat)"; exit 3\n');
  chmodSync(join(fake, 'kg'), 0o755);
  const withKg = baseEnv({ PATH: `${fake}:${jq}:/usr/bin:/bin` });
  r = run(['goal', 'bind'], withKg, 'payload');
  assert(r.status === 3 && r.stdout.includes('ARGS:goal bind') && r.stdout.includes('STDIN:payload'), 'H: kg-run.sh passes args, stdin and exit code through', `${r.status} ${r.stdout}`);
  // The raw script wrote bare `kg ...` registrations into .claude/settings.local.json: prime warns once.
  r = run(['prime'], withKg, '{}');
  let ctx = '';
  try { ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { /* not JSON */ }
  assert(ctx.startsWith(`KG hooks are also registered in .claude/settings.local.json and run twice: run \`kg init\` in ${p} once`) && ctx.endsWith('FROM-KG'),
    'H: KG registrations in the local file -> prime adds the one fix line inside the JSON', r.stdout.slice(0, 300));
  write(join(p, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }] }] } }));
  r = run(['prime'], withKg, '{}');
  assert(r.stdout === '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"FROM-KG"}}', 'H: no KG registration in the local file -> prime output untouched', r.stdout);

  // remove-hooks.sh cleans both settings files and the wrapper.
  write(join(p, '.claude', 'settings.json'), JSON.stringify({
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh prime' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }, { type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-pr-gate.sh' }] }],
      PostToolUse: [{ matcher: 'mcp__knowledge-graph__goal_set', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh goal bind' }] }],
    },
  }, null, 2));
  write(join(p, '.claude', 'settings.local.json'), JSON.stringify({
    hooks: {
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './mine.sh' }] }],
    },
  }, null, 2));
  const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: p, encoding: 'utf-8', env: { ...baseEnv(), PWD: p } });
  assert(rm.status === 0, 'H: remove-hooks.sh succeeds', (rm.stderr || rm.stdout).slice(-300));
  for (const f of ['settings.json', 'settings.local.json']) {
    const cmds = commandsOf(readJson(join(p, '.claude', f)));
    assert(!cmds.some((c) => c.includes('kg-run.sh') || c.includes('kg-pr-gate.sh') || c === 'kg prime'), `H: remove-hooks.sh removed the KG registrations from ${f}`, cmds.join(' | '));
    assert(cmds.includes('./mine.sh'), `H: remove-hooks.sh kept the non-KG hook in ${f}`);
  }
  assert(readJson(join(p, '.claude', 'settings.json')).permissions?.allow?.[0] === 'Bash(ls)', 'H: other keys of settings.json survive');
  assert(!existsSync(runSh), 'H: remove-hooks.sh deletes kg-run.sh');
}

// TR4 review MED-3: kg remove-hooks, then kg init, heals (no partial install, no "kept: locally modified").
async function partH2(): Promise<void> {
  console.error('\n[Part H2] remove-hooks then kg init heals');
  const A = await import('../src/artifacts.js');
  const fx = fixtureDir({ hooks: true });
  const p = rawProject('h2-');
  let r = cli(['init'], p, { KG_ARTIFACTS_DIR: fx });
  assert(r.code === 0, 'H2: kg init installs the hooks', r.out + r.err);
  const rm = spawnSync('bash', [join(ROOT, 'scripts', 'remove-hooks.sh')], { cwd: p, encoding: 'utf-8', env: { ...baseEnv(), PWD: p } });
  assert(rm.status === 0, 'H2: remove-hooks.sh succeeds', (rm.stderr || rm.stdout).slice(-300));
  const left = A.kgTriples(readJson(join(p, '.claude', 'settings.json'))).filter((t) => !/^\.?\/?hooks\//.test(t.command));
  assert(left.length === 0, 'H2: remove-hooks.sh leaves no KG registration in the shared file', JSON.stringify(left));
  const rec = Object.keys(readJson(join(p, '.knowledge-graph', 'installed.json')).artifacts);
  assert(!rec.some((k) => k.startsWith('.claude/hooks/') || k.includes('settings.json#hooks')), 'H2: remove-hooks.sh drops the hook and registration keys from installed.json', rec.join(' '));
  r = cli(['init'], p, { KG_ARTIFACTS_DIR: fx });
  assert(r.code === 0 && !r.out.includes('kept: locally modified'), 'H2: kg init after remove-hooks keeps nothing as modified', r.out + r.err);
  const d = cli(['doctor'], p, { KG_ARTIFACTS_DIR: fx }).out;
  const total = scriptCount();
  assert(d.includes(`Hooks: ${total}/${total} scripts installed`) && d.includes('Hook registrations: ok, shared'), 'H2: after the heal every hook target is ok', d.split('\n').filter((l) => l.includes('Hook')).join(' '));
  const shipped = A.generateHooks(join(fx, 'scripts', 'setup-hooks.sh')).triples;
  assert(A.kgTriples(readJson(join(p, '.claude', 'settings.json'))).length === shipped.length, 'H2: the shared file holds exactly the shipped KG registrations');
}

/** A project as a teammate would commit it: KG config, a local settings file with one KG and one non-KG hook. */
function rawProject(prefix: string): string {
  const p = tmp(prefix);
  git(p, 'init', '-q');
  write(join(p, '.knowledge-graph', 'config.json'), `${JSON.stringify({ version: 1, kg_format: 1, project_id: `id-${prefix}`, project_name: prefix }, null, 2)}\n`);
  write(join(p, '.gitignore'), '.claude/settings.local.json\n.claude/settings.local.json.bak\n.knowledge-graph/data/\n.knowledge-graph/logs/\n.knowledge-graph/cache/\n');
  write(join(p, '.claude', 'settings.local.json'), JSON.stringify({
    permissions: { allow: ['Bash(ls)'] },
    hooks: {
      SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './scripts/mine.sh' }] }],
    },
  }, null, 2));
  return p;
}
/** rawProject + `kg init` (catch-up: rule, skills, hooks) + one commit: what a teammate clones. */
function teamProject(fx: string): string {
  const p = rawProject('team-');
  const r = cli(['init'], p, { KG_ARTIFACTS_DIR: fx });
  if (r.code !== 0) throw new Error(`kg init in the team project failed: ${r.out}${r.err}`);
  git(p, 'add', '-A');
  git(p, 'commit', '-qm', 'kg init');
  return p;
}
function cloneOf(p: string): string {
  const c = join(BASE, `clone-${++n}`);
  git(BASE, 'clone', '-q', p, c);
  return c;
}

// ---------------------------------------------------------------- A: kg setup-hooks writes the shared file (B2)
async function partA(): Promise<void> {
  console.error('\n[Part A] kg setup-hooks: KG registrations to .claude/settings.json, the rest stays local');
  const A = await import('../src/artifacts.js');
  const fx = fixtureDir({ hooks: true });
  const p = rawProject('a-');
  const r = cli(['setup-hooks'], p, { KG_ARTIFACTS_DIR: fx });
  assert(r.code === 0 && r.out.includes('moved 1 KG registration(s) out of .claude/settings.local.json'), 'A: kg setup-hooks succeeds and moves the local KG registration', (r.out + r.err).slice(-500));
  const shipped = A.generateHooks(join(fx, 'scripts', 'setup-hooks.sh')).triples;
  const shared = readJson(join(p, '.claude', 'settings.json'));
  assert(A.registrationsVersion(A.kgTriples(shared)) === A.registrationsVersion(shipped), 'A: .claude/settings.json holds every KG registration');
  assert(commandsOf(shared).every((c) => !/^kg\s/.test(c)), 'A: shared registrations run kg through kg-run.sh');
  const local = readJson(join(p, '.claude', 'settings.local.json'));
  assert(commandsOf(local).length === 1 && commandsOf(local)[0] === './scripts/mine.sh' && local.permissions?.allow?.[0] === 'Bash(ls)', 'A: the local file holds only the non-KG hook and its other keys');
  assert(!existsSync(join(p, '.claude', 'rules')) && !existsSync(join(p, '.claude', 'skills')), 'A: kg setup-hooks installs hooks only');

  const q = tmp('a-local-');
  write(join(q, '.knowledge-graph', 'config.json'), '{"version":1,"project_id":"q","project_name":"q"}\n');
  const rl = cli(['setup-hooks', '--local'], q, { KG_ARTIFACTS_DIR: fx });
  assert(rl.code === 0 && commandsOf(readJson(join(q, '.claude', 'settings.local.json'))).includes('kg prime') && !existsSync(join(q, '.claude', 'settings.json')),
    'A: kg setup-hooks --local keeps today\'s behaviour (local file, bare kg)', (rl.out + rl.err).slice(-300));
}

// ---------------------------------------------------------------- F: kg init installs and catches up (B2)
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${e}` : e;
      if (r === '.git') continue;
      if (statSync(join(root, r)).isDirectory()) walk(r); else out.set(r, readFileSync(join(root, r), 'utf-8'));
    }
  };
  walk('');
  return out;
}
const sameSnap = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const SKILLS8 = ['knowledge-graph-guide', 'kg-storing', 'kg-exploring', 'kg-lifecycle', 'kg-life-knowledge', 'kg-session-state', 'kg-beads', 'kg-troubleshooting'];

async function partF(): Promise<void> {
  console.error('\n[Part F] kg init: install, catch-up, states, --overwrite, legacy copies, refusals');
  const A = await import('../src/artifacts.js');
  const fx = fixtureDir();
  const env = { KG_ARTIFACTS_DIR: fx };
  const g = tmp('f-proj-');
  git(g, 'init', '-q');
  let r = cli(['init'], g, env);
  assert(r.code === 0 && ['added .claude/rules/knowledge-graph.md', 'added .claude/skills/kg-a/SKILL.md', 'added .claude/skills/kg-b/SKILL.md'].every((l) => r.out.includes(l)), 'F: kg init installs the rule and both skills', r.out + r.err);
  assert(readFileSync(join(g, '.claude', 'skills', 'kg-a', 'SKILL.md'), 'utf-8') === readFileSync(join(fx, 'skills', 'kg-a', 'SKILL.md'), 'utf-8'), 'F: installed content equals the source');
  const rec = readJson(join(g, '.knowledge-graph', 'installed.json')).artifacts;
  assert(Object.keys(rec).length === 3 && rec['.claude/skills/kg-b/SKILL.md'] === A.contentVersion('---\nname: kg-b\n---\nB\n'), 'F: installed.json records the three versions');
  assert(r.out.includes('Commit .claude/ and .knowledge-graph/installed.json'), 'F: kg init says what to commit');

  const before = snapshot(g);
  r = cli(['init'], g, env);
  assert(r.code === 0 && (r.out.match(/^\s+unchanged /gm) ?? []).length === 3 && !/^\s+(added|updated) /m.test(r.out), 'F: a second kg init prints unchanged three times', r.out);
  assert(sameSnap(before, snapshot(g)), 'F: a second kg init changes no byte');

  // A project made by an older kg lacks ignore lines added since (TR2/TR3): the catch-up adds them.
  const gi = join(g, '.gitignore');
  writeFileSync(gi, readFileSync(gi, 'utf-8').split('\n').filter((x) => !x.includes('.status.json')).join('\n'));
  r = cli(['init'], g, env);
  assert(readFileSync(gi, 'utf-8').includes('.knowledge-graph/sync/.status.json\n') && readFileSync(gi, 'utf-8').includes('.knowledge-graph/sync/.status.json.tmp'), 'F: the catch-up adds missing ignore lines', readFileSync(gi, 'utf-8'));
  // Per-machine logs: activity.log and its rotated .1 (src/activity-log.ts), audit.log (hooks).
  for (const f of ['activity.log', 'activity.log.1', 'audit.log']) {
    const ig = spawnSync('git', ['check-ignore', '-q', `.knowledge-graph/${f}`], { cwd: g });
    assert(ig.status === 0, `F: .knowledge-graph/${f} is ignored`);
  }

  writeFileSync(join(fx, 'skills', 'kg-a', 'SKILL.md'), '---\nname: kg-a\n---\nA2\n');
  r = cli(['doctor'], g, env);
  assert(r.out.includes('Skills: 1/2 installed') && r.out.includes('stale: .claude/skills/kg-a/SKILL.md'), 'F: a changed source -> doctor says stale', r.out.split('\n').filter((l) => l.includes('Skills')).join(' '));
  r = cli(['init'], g, env);
  assert(r.out.includes('updated .claude/skills/kg-a/SKILL.md'), 'F: kg init updates the stale skill');

  writeFileSync(join(g, '.claude', 'rules', 'knowledge-graph.md'), '# my edit\n');
  r = cli(['doctor'], g, env);
  assert(r.out.includes('Rule: modified .claude/rules/knowledge-graph.md'), 'F: a hand edit -> doctor says modified', r.out.split('\n').filter((l) => l.includes('Rule')).join(' '));
  r = cli(['init'], g, env);
  assert(r.out.includes('kept: locally modified .claude/rules/knowledge-graph.md') && readFileSync(join(g, '.claude', 'rules', 'knowledge-graph.md'), 'utf-8') === '# my edit\n', 'F: kg init keeps the edit');
  r = cli(['init', '--overwrite'], g, env);
  assert(r.out.includes('updated .claude/rules/knowledge-graph.md') && readFileSync(join(g, '.claude', 'rules', 'knowledge-graph.md'), 'utf-8') === '# rule v1\n', 'F: kg init --overwrite replaces it');

  rmSync(join(g, '.claude', 'skills', 'kg-b'), { recursive: true });
  r = cli(['doctor'], g, env);
  assert(r.out.includes('missing: .claude/skills/kg-b/SKILL.md'), 'F: a deleted skill -> doctor says missing');
  r = cli(['init'], g, env);
  assert(r.out.includes('added .claude/skills/kg-b/SKILL.md'), 'F: kg init adds it back');

  // 8 legacy nested copies: 4 equal to the shipped version, 2 equal to an earlier one, 2 edited; plus the hub.
  const fx8 = tmp('fx8-');
  const entries: object[] = [{ kind: 'rule', source: 'rules/knowledge-graph.md', target: '.claude/rules/knowledge-graph.md' }];
  write(join(fx8, 'rules', 'knowledge-graph.md'), '# rule\n');
  SKILLS8.forEach((s, i) => {
    write(join(fx8, 'skills', s, 'SKILL.md'), `---\nname: ${s}\n---\nnew ${s}\n`);
    entries.push({ kind: 'skill', source: `skills/${s}/SKILL.md`, target: `.claude/skills/${s}/SKILL.md`, ...(i >= 4 && i < 6 ? { previous: [A.contentVersion(`old ${s}\n`)] } : {}) });
  });
  write(join(fx8, 'artifacts.json'), JSON.stringify({ artifacts: entries }, null, 2));
  const l = tmp('f-legacy-');
  git(l, 'init', '-q');
  SKILLS8.forEach((s, i) => write(join(l, '.claude', 'skills', 'knowledge-graph', s, 'SKILL.md'), i < 4 ? `---\nname: ${s}\n---\nnew ${s}\n` : i < 6 ? `old ${s}\n` : `edited ${s}\n`));
  write(join(l, '.claude', 'skills', 'knowledge-graph', 'SKILL.md'), '# hub\n');
  r = cli(['init'], l, { KG_ARTIFACTS_DIR: fx8 });
  assert(r.code === 0 && (r.out.match(/^\s+removed legacy /gm) ?? []).length === 6 && (r.out.match(/^\s+kept legacy /gm) ?? []).length === 2, 'F: the 6 shipped legacy copies are removed, the 2 edited ones kept and reported', r.out);
  assert(r.out.includes('not managed: .claude/skills/knowledge-graph/SKILL.md (a hand-written hub'), 'F: the hand-written hub is reported not managed');
  assert(readdirSync(join(l, '.claude', 'skills', 'knowledge-graph')).sort().join() === ['SKILL.md', SKILLS8[6], SKILLS8[7]].sort().join(), 'F: only the hub and the 2 edited copies remain');

  // An entry whose skill target Claude Code would not discover.
  const bad = tmp('fx-bad-');
  write(join(bad, 'skills', 'kg-a', 'SKILL.md'), 'x\n');
  write(join(bad, 'artifacts.json'), JSON.stringify({ artifacts: [{ kind: 'skill', source: 'skills/kg-a/SKILL.md', target: '.claude/skills/knowledge-graph/kg-a/SKILL.md' }] }));
  r = cli(['init'], tmp('f-bad-'), { KG_ARTIFACTS_DIR: bad });
  assert(r.code === 1 && r.err.includes('would not discover'), 'F: a nested skill target is refused', r.err);

  // The home folder (lead addition, decision 10).
  const h = tmp('f-home-');
  r = cli(['init'], h, { HOME: h, KG_ARTIFACTS_DIR: fx });
  assert(r.code === 1 && r.err.includes('home folder') && !existsSync(join(h, '.knowledge-graph', 'config.json')), 'F: kg init refuses to create a project in $HOME', r.err);
  r = cli(['init', '--force'], h, { HOME: h, KG_ARTIFACTS_DIR: fx });
  assert(r.code === 0 && existsSync(join(h, '.knowledge-graph', 'config.json')), 'F: kg init --force creates it anyway', r.err);

  // TR4 review HIGH-1: no install writes into $HOME (user-global settings) or outside a project.
  const h2 = tmp('f-home2-');
  for (const sub of ['setup-hooks', 'setup-skills']) {
    r = cli([sub], h2, { HOME: h2, KG_ARTIFACTS_DIR: fx });
    assert(r.code === 1 && r.err.includes('kg init') && !existsSync(join(h2, '.claude', 'settings.json')) && !existsSync(join(h2, '.knowledge-graph', 'installed.json')), `F: kg ${sub} with no project is refused and writes nothing`, r.out + r.err);
  }
  const h3 = tmp('f-home3-');
  cli(['init', '--force'], h3, { HOME: h3, KG_ARTIFACTS_DIR: fx });
  rmSync(join(h3, '.claude'), { recursive: true, force: true });
  rmSync(join(h3, '.knowledge-graph', 'installed.json'), { force: true });
  for (const args of [['init'], ['setup-hooks'], ['setup-skills']]) {
    r = cli(args, h3, { HOME: h3, KG_ARTIFACTS_DIR: fx });
    assert(r.code === 1 && r.err.includes('home folder') && !existsSync(join(h3, '.claude')) && !existsSync(join(h3, '.knowledge-graph', 'installed.json')), `F: kg ${args[0]} in $HOME is refused and writes nothing`, r.out + r.err);
  }
  r = cli(['setup-skills', '--force'], h3, { HOME: h3, KG_ARTIFACTS_DIR: fx });
  assert(r.code === 0 && existsSync(join(h3, '.claude', 'skills', 'kg-a', 'SKILL.md')), 'F: --force still installs in $HOME', r.out + r.err);

  // R9 through the subset commands (decision 16).
  const nw = tmp('f-newer-');
  write(join(nw, '.knowledge-graph', 'config.json'), '{"version":1,"project_id":"n","project_name":"n","kg_format":99}\n');
  r = cli(['setup-skills'], nw, { KG_ARTIFACTS_DIR: fx });
  assert(r.code === 1 && r.err.includes('needs kg format 99'), 'F: kg setup-skills refuses a newer project', r.err);
}

// ---------------------------------------------------------------- C: a teammate's clone, doctor and the twice-registered line (B3)
async function partC(): Promise<void> {
  console.error('\n[Part C] kg doctor in a clone; KG hooks also in the local file');
  const fx = fixtureDir({ hooks: true });
  const c = cloneOf(teamProject(fx));
  const total = scriptCount();
  let d = cli(['doctor'], c, { KG_ARTIFACTS_DIR: fx }).out;
  assert(d.includes(`Hooks: ${total}/${total} scripts installed`), 'C: doctor in the clone: every hook script ok', d.split('\n').filter((l) => l.includes('Hooks')).join(' '));
  assert(d.includes('Skills: 2/2 installed') && d.includes('Rule: ok .claude/rules/knowledge-graph.md'), 'C: doctor in the clone: skills and rule ok');
  assert(d.includes('Hook registrations: ok, shared'), 'C: doctor in the clone: registrations ok and shared', d.split('\n').filter((l) => l.includes('registrations')).join(' '));
  write(join(c, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: 'kg prime' }] }] } }));
  d = cli(['doctor'], c, { KG_ARTIFACTS_DIR: fx }).out;
  assert(d.includes('Hook registrations: ok, both settings files'), 'C: doctor reports KG registrations in both files', d.split('\n').filter((l) => l.includes('registrations')).join(' '));
  const r = spawnSync('bash', [join(c, '.claude', 'hooks', 'kg-run.sh'), 'prime'], {
    cwd: c, encoding: 'utf-8', input: JSON.stringify({ source: 'startup', session_id: 'onb-c' }),
    env: baseEnv({ PATH: `${kgShimBin()}:${jqBin()}:/usr/bin:/bin`, CLAUDE_PROJECT_DIR: c, KG_ARTIFACTS_DIR: fx }),
  });
  let ctx = '';
  try { ctx = JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { /* not JSON */ }
  assert(ctx.startsWith(`KG hooks are also registered in .claude/settings.local.json and run twice: run \`kg init\` in ${c} once`), 'C: kg-run.sh prime prints the one fix line', (r.stdout + r.stderr).slice(0, 400));
}

// ---------------------------------------------------------------- E1: doctor checks the generated hook set (B3)
async function partE1(): Promise<void> {
  console.error('\n[Part E1] doctor expects exactly the hooks setup-hooks.sh generates');
  const fx = fixtureDir({ hooks: true });
  const p = teamProject(fx);
  const total = scriptCount();
  let d = cli(['doctor'], p, { KG_ARTIFACTS_DIR: fx }).out;
  assert(d.includes(`Hooks: ${total}/${total} scripts installed`), `E1: doctor counts ${total} generated scripts`, d.split('\n').filter((l) => l.includes('Hooks')).join(' '));
  for (const f of ['kg-mark-state-used.sh', 'kg-sync-conflict-check.sh']) rmSync(join(p, '.claude', 'hooks', f));
  d = cli(['doctor'], p, { KG_ARTIFACTS_DIR: fx }).out;
  assert(d.includes(`Hooks: ${total - 2}/${total} scripts installed`) && d.includes('.claude/hooks/kg-mark-state-used.sh') && d.includes('.claude/hooks/kg-sync-conflict-check.sh'),
    'E1: the two hooks the old doctor list missed are checked', d.split('\n').filter((l) => l.includes('Hooks')).join(' '));
}

// ---------------------------------------------------------------- B: a clone with no kg on PATH (B5)
/** One hook input per event, close enough to Claude Code's that every hook reads what it needs. */
function payloadFor(event: string, matcher: string, dir: string): object {
  const tool = matcher === '' ? 'Read' : matcher === 'mcp__knowledge-graph__.*' ? 'mcp__knowledge-graph__knowledge_list' : matcher;
  return {
    session_id: 'onb-b', hook_event_name: event, cwd: dir, transcript_path: '', source: 'startup', prompt: 'hello', stop_hook_active: false,
    tool_name: tool,
    tool_input: { file_path: join(dir, 'x.ts'), command: 'echo hi', content: 'x', old_string: 'a', new_string: 'b', query: 'q' },
    tool_response: { content: [{ type: 'text', text: '{"ok":true,"data":{}}' }] },
  };
}
function runAll(dir: string, path: string): Map<string, { code: number; text: string }> {
  const out = new Map<string, { code: number; text: string }>();
  const shared = readJson(join(dir, '.claude', 'settings.json'));
  for (const [event, entries] of Object.entries(shared.hooks ?? {}) as [string, any[]][]) {
    for (const e of entries) for (const h of e.hooks ?? []) {
      const key = `${event}|${e.matcher ?? ''}|${h.command}`;
      // A fresh marker folder per hook: no hook sees a marker another one (or a kg command) left behind.
      const r = spawnSync('bash', ['-c', h.command], {
        cwd: dir, encoding: 'utf-8', input: JSON.stringify(payloadFor(event, e.matcher ?? '', dir)),
        env: baseEnv({ PATH: path, CLAUDE_PROJECT_DIR: dir, TMPDIR: tmp('b-marks-') }),
      });
      out.set(key, { code: r.status ?? -1, text: `${r.stdout ?? ''}${r.stderr ?? ''}` });
    }
  }
  return out;
}

async function partB(): Promise<void> {
  console.error('\n[Part B] a teammate\'s clone with no kg on PATH: every registered command exits as expected');
  const fx = fixtureDir({ hooks: true });
  const p = teamProject(fx);
  const c = cloneOf(p);
  const jq = jqBin();
  const noKg = `${jq}:/usr/bin:/bin`;
  assert(spawnSync('bash', ['-c', 'command -v kg'], { env: baseEnv({ PATH: noKg }) }).status !== 0, 'B: the clone\'s PATH has no kg');
  // The table of expected codes: 0 for the two gates (consult, plan: a teammate without kg is never blocked, they
  // print one line), 0 for every kg-run.sh registration (spec 7.1: no kg -> exit 0), and for every other shell hook the
  // code it gives with kg on PATH (this build through a shim): a missing kg must change nothing for them.
  const expected = runAll(p, `${kgShimBin()}:${jq}:/usr/bin:/bin`);
  const got = runAll(c, noKg);
  assert(got.size > 0 && got.size === expected.size, 'B: every shared registration was run', `${got.size} vs ${expected.size}`);
  for (const [key, g] of got) {
    const isGate = key.includes('kg-require-consult-before-edit.sh') || key.includes('kg-collect-plan-findings.sh');
    const want = isGate || key.includes('kg-run.sh') ? 0 : expected.get(key)?.code;
    assert(g.code === want, `B: exit ${want}: ${key}`, `got ${g.code}: ${g.text.slice(0, 200)}`);
    assert(!/command not found|No such file or directory/.test(g.text), `B: no "command not found": ${key}`, g.text.slice(0, 200));
  }
  for (const gate of ['kg-require-consult-before-edit.sh', 'kg-collect-plan-findings.sh']) {
    const keys = [...got.keys()].filter((k) => k.includes(gate));
    assert(keys.length >= 1 && keys.every((k) => got.get(k)!.code === 0 && got.get(k)!.text.includes('kg not installed: KG gates skipped; install:')), `B: ${gate} without kg exits 0 and says so`, keys.map((k) => got.get(k)!.text.slice(0, 120)).join(' | '));
    const wk = [...expected.keys()].filter((k) => k.includes(gate));
    assert(wk.length >= 1 && wk.every((k) => expected.get(k)!.code === 2), `B: ${gate} with kg on PATH still blocks (exit 2)`, wk.map((k) => String(expected.get(k)!.code)).join(','));
  }
  const prime = [...got.entries()].find(([k]) => k.startsWith('SessionStart|') && k.endsWith('kg-run.sh prime'));
  assert(!!prime && prime[1].code === 0 && prime[1].text.includes('KG not installed on this machine'), 'B: kg-run.sh prime prints the install line', prime?.[1].text);
}

// ---------------------------------------------------------------- E2: the artifact set is pinned to KG_FORMAT (B5)
/**
 * R9: ARTIFACTS_HASH may change only together with a KG_FORMAT raise. Compares the working-tree `rel` file with the
 * branch point (git merge-base HEAD origin/main), else HEAD~1; `skipped` (with a note) only when neither exists.
 */
function formatRaiseCheck(repo: string, rel: string): { skipped?: string; ok?: boolean; detail: string } {
  const run = (...a: string[]) => spawnSync('git', a, { cwd: repo, encoding: 'utf-8' });
  const mb = run('merge-base', 'HEAD', 'origin/main');
  let base = mb.status === 0 ? mb.stdout.trim() : '';
  if (!base && run('rev-parse', '--verify', '-q', 'HEAD~1').status === 0) base = 'HEAD~1';
  if (!base) return { skipped: 'no origin/main merge-base and no HEAD~1', detail: '' };
  const read = (text: string) => ({ hash: /ARTIFACTS_HASH = '([0-9a-f]+)'/.exec(text)?.[1], format: Number(/KG_FORMAT = (\d+)/.exec(text)?.[1] ?? 0) });
  const then = read(run('show', `${base}:./${rel}`).stdout ?? '');
  const now = read(readFileSync(join(repo, rel), 'utf-8'));
  if (!then.hash) return { ok: true, detail: `${base} has no ARTIFACTS_HASH yet` };
  return { ok: then.hash === now.hash || now.format > then.format, detail: `${base}: ${then.hash}/${then.format}, now ${now.hash}/${now.format}` };
}

async function partE2(): Promise<void> {
  console.error('\n[Part E2] ARTIFACTS_HASH (R9: one format, one artifact set)');
  const A = await import('../src/artifacts.js');
  const V = await import('../src/version.js');
  const now = A.artifactsHash(ROOT);
  assert(now === V.ARTIFACTS_HASH, 'E2: the shipped artifacts hash equals ARTIFACTS_HASH (after changing an artifact: raise KG_FORMAT, set ARTIFACTS_HASH)', `computed ${now}, constant ${V.ARTIFACTS_HASH}`);
  const res = formatRaiseCheck(ROOT, 'src/version.ts');
  if (res.skipped) console.error(`  note E2: forgotten-raise check skipped (${res.skipped})`);
  else assert(res.ok === true, 'E2: ARTIFACTS_HASH changed since the branch point, so KG_FORMAT must be raised', res.detail);

  // The check itself, on a temp repo: a hash-only commit fails, a hash + format commit passes.
  const repo = tmp('e2-repo-');
  git(repo, 'init', '-q');
  const ver = (hash: string, fmt: number) => `export const KG_FORMAT = ${fmt};\nexport const ARTIFACTS_HASH = '${hash}';\n`;
  write(join(repo, 'src', 'version.ts'), ver('aaaa', 1));
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'one');
  assert(formatRaiseCheck(repo, 'src/version.ts').skipped !== undefined, 'E2: a repo with one commit and no origin/main is skipped with a note');
  write(join(repo, 'src', 'version.ts'), ver('bbbb', 1));
  git(repo, 'commit', '-qam', 'hash only');
  const bad = formatRaiseCheck(repo, 'src/version.ts');
  assert(bad.ok === false, 'E2: a committed hash change without a KG_FORMAT raise fails', bad.detail);
  write(join(repo, 'src', 'version.ts'), ver('cccc', 2));
  git(repo, 'commit', '-qam', 'hash and format');
  const good = formatRaiseCheck(repo, 'src/version.ts');
  assert(good.ok === true, 'E2: a hash change with a KG_FORMAT raise passes', good.detail);
}

async function main(): Promise<void> {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('team onboarding test (spec 8.3, TR4)');
  try {
    if (want('H')) { partH(); await partH2(); }
    if (want('A')) await partA();
    if (want('F')) await partF();
    if (want('C')) await partC();
    if (want('E1')) await partE1();
    if (want('B')) await partB();
    if (want('E2')) await partE2();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
