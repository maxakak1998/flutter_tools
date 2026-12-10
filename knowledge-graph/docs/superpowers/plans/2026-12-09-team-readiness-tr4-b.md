# Team readiness TR4, part b: hook scripts, CLI, doctor, prime (lane "cli", tasks B1-B5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index, decisions and lanes: `docs/superpowers/plans/2026-12-09-team-readiness-tr4.md`. The "Rules for every task" are in part a (`2026-12-09-team-readiness-tr4-a.md`); they apply here word for word. The `src/artifacts.ts` surface this part calls is fixed at the top of part a's task A1.

`src/cli.ts` line numbers below are at `2cffd32`; find each spot by the function name quoted with it.

---

## Task B1: `kg-run.sh` and `remove-hooks.sh` for both settings files

**Files:**
- Modify: `scripts/setup-hooks.sh` (one new heredoc, the summary)
- Modify: `scripts/remove-hooks.sh` (both settings files, the wrapper, `kg-run.sh`)
- Create: `scripts/team-onboarding-test.ts` (skeleton + Part H)

- [ ] **Step 1: consult**

`kg query "setup-hooks.sh remove-hooks.sh settings.local.json hook registrations"` (unpiped). `mkdir -p /tmp/kg-tr4`.

- [ ] **Step 2: write the test skeleton and Part H**

`scripts/team-onboarding-test.ts`:

```ts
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

// Parts A, F (B2), C, E1 (B3), B, E2 (B5) are added by their tasks.

async function main(): Promise<void> {
  const which = process.argv[2];
  const want = (p: string) => !which || which === p;
  console.error('team onboarding test (spec 8.3, TR4)');
  try {
    if (want('H')) partH();
    // B2: if (want('A')) await partA(); if (want('F')) await partF();
    // B3: if (want('C')) await partC(); if (want('E1')) await partE1();
    // B5: if (want('B')) await partB(); if (want('E2')) await partE2();
  } catch (e) { console.error(`  CRASH ${e instanceof Error ? e.stack : e}`); failed++; }
  finally { rmSync(BASE, { recursive: true, force: true }); }
  console.error(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}
main();
```

(Imports a later part needs, such as `readdirSync`, are already listed; if tsc's unused checks complain, Part H is run by tsx and not part of `tsc -p .`'s `include` — check `tsconfig.json` `include`; it covers `src/` only.)

- [ ] **Step 3: run Part H, see it fail**

Run: `npx tsx scripts/team-onboarding-test.ts H` -> fails at `setup-hooks.sh generates an executable kg-run.sh`.

- [ ] **Step 4: add the `kg-run.sh` heredoc to `scripts/setup-hooks.sh`**

Insert right after the `kg-pr-gate.sh` heredoc (after its `HOOKEOF` line, before `# Remove old kg-session-query-reminder.sh`):

```bash
# --------------------------------------------------------------------------
# kg-run.sh — the wrapper every shared registration that runs `kg` goes through (team-readiness 7.1).
# A teammate without kg (or with a hook PATH that misses it) gets no error: exit 0, and for `prime`
# one install line. For `prime` it also says when KG hooks are still registered in the local file
# (they would run twice). KG_RUN_EXTRA_PATH replaces the extra PATH folders (tests set it empty).
# --------------------------------------------------------------------------
cat > "$HOOKS_DIR/kg-run.sh" <<'HOOKEOF'
#!/bin/bash
# kg-run.sh — generated by setup-hooks.sh (team readiness 7.1). Runs `kg <args>` for a hook registration.
PATH="$PATH:${KG_RUN_EXTRA_PATH-$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if ! command -v kg >/dev/null 2>&1; then
  [ -t 0 ] || cat >/dev/null 2>&1
  if [ "${1:-}" = prime ]; then
    echo "KG not installed on this machine (kg is not on PATH): install it with bash install.sh from the knowledge-graph source, then restart Claude Code."
  fi
  exit 0
fi
LOCAL="$ROOT/.claude/settings.local.json"
if [ "${1:-}" = prime ] && [ -f "$LOCAL" ] && command -v jq >/dev/null 2>&1 \
  && jq -e '[.hooks // {} | .[]? | .[]? | .hooks[]? | .command // "" | select(test("^kg\\s") or contains(".claude/hooks/kg-"))] | length > 0' "$LOCAL" >/dev/null 2>&1; then
  WARN="KG hooks are also registered in .claude/settings.local.json and run twice: run \`kg init\` in $ROOT once"
  OUT=$(kg "$@")
  RC=$?
  if ! printf '%s' "$OUT" | jq -c --arg w "$WARN" '.hookSpecificOutput.additionalContext = ($w + "\n\n" + (.hookSpecificOutput.additionalContext // ""))' 2>/dev/null; then
    [ -n "$OUT" ] && printf '%s\n' "$OUT"
    printf '%s\n' "$WARN"
  fi
  exit $RC
fi
exec kg "$@"
HOOKEOF
```

In the summary at the end of the script change `echo "Hooks installed (24 scripts + kg prime + kg context, 10 events):"` to `echo "Hooks installed (25 scripts + kg prime + kg context, 10 events):"` and add, after the `kg-pr-gate.sh` summary line:

```bash
echo "  [wrapper]             kg-run.sh (shared registrations run kg through it; exits 0 when kg is missing)"
```

Note: `jq -c` prints compact JSON, so the H assertion compares against the parsed `additionalContext`, not the raw text; with no warning `exec kg` passes the output through byte for byte.

- [ ] **Step 5: `scripts/remove-hooks.sh` handles both settings files**

1. In `NEW_HOOKS=(...)` add `"kg-run.sh"` after `"kg-lib.sh"`.
2. Header comment lines 3 and 8: `settings.local.json` -> `.claude/settings.json and .claude/settings.local.json`.
3. Step 3 becomes a loop. Replace the block from `# ─── Step 3: Clean up settings.local.json` down to and including the line `SETTINGS=$(cat "$SETTINGS_FILE")` with:

```bash
# ─── Step 3: Clean up the KG registrations in both settings files ─────────────
# Since team readiness TR4 `kg init` / `kg setup-hooks` write them to the shared .claude/settings.json;
# older setups (and `kg setup-hooks --local`) have them in .claude/settings.local.json.
BACKUP_FILE=""
```

   Move the two helper functions `remove_hook_command` and `remove_matcher_entry` (with their comments) to right below that block, unchanged. Then open the loop:

```bash
for SETTINGS_FILE in "$PWD/.claude/settings.local.json" "$PWD/.claude/settings.json"; do
if [ ! -f "$SETTINGS_FILE" ]; then
  info "$(basename "$SETTINGS_FILE") not found — skipping."
  continue
fi

BACKUP_FILE="${SETTINGS_FILE}.bak.$(date +%s)"
cp "$SETTINGS_FILE" "$BACKUP_FILE"
info "Backed up settings to: $(basename "$BACKUP_FILE")"

SETTINGS=$(cat "$SETTINGS_FILE")
```

4. `info "Cleaning settings.local.json..."` -> `info "Cleaning $(basename "$SETTINGS_FILE")..."`.
5. Right before `# Write cleaned settings back`, add:

```bash
# Every registration that runs kg through the shared wrapper (kg-run.sh), whatever its arguments.
SETTINGS=$(echo "$SETTINGS" | jq '
  if .hooks then
    .hooks |= with_entries(
      .value |= (map(.hooks |= map(select((.command // "") | contains(".claude/hooks/kg-run.sh") | not)))
                 | map(select(.hooks | length > 0)))
    )
  else . end
')
echo "  Removed kg-run.sh wrapper registrations"
```

6. After `info "Settings cleanup complete."` add a line `done`.
7. In the summary: `echo "  - Cleaned KG registrations from settings.local.json"` -> `echo "  - Cleaned KG registrations from .claude/settings.json and .claude/settings.local.json"`, and `echo "  - Backup: $(basename "$BACKUP_FILE")"` -> `[ -n "$BACKUP_FILE" ] && echo "  - Last backup: $(basename "$BACKUP_FILE")"`.

- [ ] **Step 6: run the checks**

Run: `npx tsx scripts/team-onboarding-test.ts H` -> `0 failed`. Locked build, then `npx tsx scripts/workflow-hooks-test.ts` -> exit 0 and `npx tsx scripts/project-root-test.ts B` -> exit 0.

- [ ] **Step 7: marker**

`touch /tmp/kg-tr4/B1.done`

---

## Task B2: the CLI installer commands

**Files:**
- Modify: `src/cli.ts` (`ParsedArgs`, `parseArgs`, `printHelp`, `runInit`, `runSetupHooks`, `runRemoveHooks`, `runSetupSkills`, `runRemoveSkills`, the dispatcher, imports)
- Modify: `scripts/team-onboarding-test.ts` (Parts A and F)
- Modify: `scripts/project-root-test.ts` (decision 11's one line)

- [ ] **Step 1: consult**

`kg query "kg init catch-up overwrite home folder refusal setup-skills flat"` (unpiped).

- [ ] **Step 2: write Parts A and F**

Add to `scripts/team-onboarding-test.ts`, and enable the B2 line in `main`:

```ts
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

  // R9 through the subset commands (decision 16).
  const nw = tmp('f-newer-');
  write(join(nw, '.knowledge-graph', 'config.json'), '{"version":1,"project_id":"n","project_name":"n","kg_format":99}\n');
  r = cli(['setup-skills'], nw, { KG_ARTIFACTS_DIR: fx });
  assert(r.code === 1 && r.err.includes('needs kg format 99'), 'F: kg setup-skills refuses a newer project', r.err);
}
```

- [ ] **Step 3: run, see them fail**

Locked build (cli unchanged yet), then `npx tsx scripts/team-onboarding-test.ts A` and `F` -> fail (`setup-hooks` writes the local file; `kg init` says "Already initialized"; no `--overwrite`).

- [ ] **Step 4: wait for the installer module**

`until [ -f /tmp/kg-tr4/A2.done ]; do sleep 30; done`, then `kg query "kg init runInit installArtifacts"` (unpiped).

- [ ] **Step 5: implement in `src/cli.ts`**

Imports (top of the file): add `realpathSync` to the `fs` import list; change `import { initFormatRefusal } from './sync/kg-format.js';` to `import { formatRefusal, initFormatRefusal } from './sync/kg-format.js';`; add

```ts
import { artifactsDir, formatInstallLine, inspectProject, installArtifacts, normalizeKgCommand, readArtifactList, INSTALLED_REL, type ArtifactKind, type TargetReport } from './artifacts.js';
```

(`formatRefusal`, `inspectProject`, `normalizeKgCommand`, `TargetReport` are used by B3; add them in B3 if tsc complains about unused imports now.)

`ParsedArgs` (around line 90): add two optional fields (optional, so the `EARLY_COMMANDS` literal in the dispatcher needs no change):

```ts
  overwrite?: boolean;
  local?: boolean;
```

`parseArgs`: declare `let overwrite = false; let local = false;`, add the cases before `case '--force':`

```ts
      case '--overwrite':
        overwrite = true;
        break;
      case '--local':
        local = true;
        break;
```

and add `overwrite, local` to the returned object.

`printHelp`: the `init` line becomes `  init [--force] [--overwrite]  Create .knowledge-graph/ here, or catch up an existing project: install or refresh the shared hooks, skills and protocol rule`; the `setup-hooks` line becomes `  setup-hooks [--local]  Install the KG hooks (shared .claude/settings.json; --local: .claude/settings.local.json)`; the `setup-skills` line becomes `  setup-skills       Install the KG skills at .claude/skills/<name>/SKILL.md`; the `--force` option line becomes `  --force, -f           Allow a nested project, or one in your home folder (kg init)`; add after it `  --overwrite           Replace locally modified KG artifacts (kg init)` and `  --local               kg setup-hooks: register in .claude/settings.local.json (not shared)`.

Replace `runInit` (line 977) with:

```ts
function samePath(a: string, b: string): boolean {
  const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return real(a) === real(b);
}

/** Install or refresh the shared artifacts (team-readiness 7.1) and print one line per target. Exits 1 on failure. */
function installAndPrint(root: string, only: ArtifactKind | undefined, overwrite: boolean): void {
  let result;
  try {
    result = installArtifacts(root, { only, overwrite });
  } catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  for (const l of result.lines) console.log(`  ${formatInstallLine(l)}`);
  if (result.changed) console.log(`\nCommit .claude/ and ${INSTALLED_REL} so teammates get the same hooks, skills and rule.`);
}

async function runInit(parsed: ParsedArgs): Promise<void> {
  const targetDir = resolve(process.cwd());
  // Team readiness R9: an older kg never touches a newer project (checked before anything else).
  const refusal = initFormatRefusal(targetDir);
  if (refusal) {
    console.error(`Error: ${refusal}`);
    process.exit(1);
  }
  const existing = discoverProject(targetDir);
  if (existing && existing.projectDir === targetDir) {
    // Spec 7.1: re-running kg init on an initialised project is the catch-up.
    console.log(`\nknowledge-graph project "${existing.projectName}" is already initialized here: refreshing its shared artifacts\n`);
  } else {
    if (!parsed.force && samePath(targetDir, homedir())) {
      console.error(`Error: refusing to create a knowledge-graph project in your home folder (${targetDir}): run kg init in a project folder, or pass --force`);
      process.exit(1);
    }
    try {
      const project = initProject(targetDir, undefined, parsed.force);
      console.log(`\nInitialized knowledge-graph for "${project.projectName}"\n`);
      console.log(`  Project ID: ${project.projectId}`);
      console.log(`  Config:     ${project.configPath}`);
      console.log(`  Database:   ${project.dbPath}\n`);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  }
  installAndPrint(targetDir, undefined, !!parsed.overwrite);
  const tracked = manifestTrackedLine(targetDir);
  if (tracked) console.log(`\n${tracked}`);
  console.log(`\nRun 'kg serve' or restart Claude Code to start using it.\n`);
}
```

Replace `getScriptsDir` (line 1271) and `runSetupHooks` / `runRemoveHooks` (lines 1294-1360): delete `getScriptsDir` (its two callers change below), and write:

```ts
async function runSetupHooks(parsed: ParsedArgs): Promise<void> {
  try {
    execSync('command -v jq', { stdio: 'ignore' });
  } catch {
    console.error('Error: jq is required for hook setup. Install: brew install jq');
    process.exit(1);
  }
  const root = projectRootOrCwd();
  if (parsed.local) {
    // Spec 7.1 --local: today's behaviour for a project that is not shared (bare kg commands in the local file).
    const scriptPath = join(artifactsDir(), 'scripts', 'setup-hooks.sh');
    console.log('Installing KG hooks into .claude/settings.local.json (--local)...\n');
    try {
      execSync(`bash "${scriptPath}"`, { cwd: root, stdio: 'inherit' });
    } catch {
      console.error('Hook setup failed.');
      process.exit(1);
    }
  } else {
    console.log('Installing KG hooks into .claude/hooks/ and the shared .claude/settings.json...\n');
    installAndPrint(root, 'hooks', false);
  }
  console.log('\nRestart Claude Code to activate the hooks.');
}

async function runRemoveHooks(): Promise<void> {
  try {
    execSync('command -v jq', { stdio: 'ignore' });
  } catch {
    console.error('Error: jq is required for hook removal. Install: brew install jq');
    process.exit(1);
  }
  const scriptPath = join(artifactsDir(), 'scripts', 'remove-hooks.sh');
  console.log('Removing KG enforcement hooks...\n');
  try {
    execSync(`bash "${scriptPath}"`, { cwd: projectRootOrCwd(), stdio: 'inherit' });
  } catch {
    console.error('Hook removal failed.');
    process.exit(1);
  }
  console.log('\nHooks removed. Restart Claude Code to apply changes.');
}
```

Replace `EXPECTED_SKILLS`, `runSetupSkills` and `runRemoveSkills` (lines 2569-2664) with (keep `getSkillsSourceDir`, prime still uses it):

```ts
async function runSetupSkills(): Promise<void> {
  console.log('Installing KG skills at .claude/skills/<name>/SKILL.md...\n');
  installAndPrint(projectRootOrCwd(), 'skill', false);
  console.log('\nRestart Claude Code to activate skills.');
}

async function runRemoveSkills(): Promise<void> {
  const root = projectRootOrCwd();
  const { rmSync } = await import('fs');
  let removed = 0;
  for (const e of readArtifactList(artifactsDir())) {
    if (e.kind !== 'skill') continue;
    const dir = join(root, dirname(e.target));
    if (!existsSync(dir)) continue;
    rmSync(dir, { recursive: true, force: true });
    console.log(`  - ${dirname(e.target)}: removed`);
    removed++;
  }
  console.log(`\n${removed} skills removed.`);
}
```

Dispatcher: `runSetupHooks().catch(` -> `runSetupHooks(parsed).catch(`.

- [ ] **Step 6: decision 11's one line in `scripts/project-root-test.ts`**

Line 258: `existsSync(join(repo, '.claude', 'skills', 'knowledge-graph', 'kg-beads', 'SKILL.md'))` -> `existsSync(join(repo, '.claude', 'skills', 'kg-beads', 'SKILL.md'))`. Nothing else in that file changes.

- [ ] **Step 7: run the checks**

Wait for the first `artifacts.json`: `until [ -f /tmp/kg-tr4/C1.done ]; do sleep 30; done`. Locked build. Then:
- `npx tsx scripts/team-onboarding-test.ts A` -> `0 failed`; `npx tsx scripts/team-onboarding-test.ts F` -> `0 failed`
- `npx tsx scripts/sync-base-test.ts` -> exit 0 (its `kg init` now installs the real artifacts into a temp folder: needs `artifacts.json`, hence the C1 wait)
- `npx tsx scripts/init-gitignore-test.ts` -> exit 0; `npx tsx scripts/pr-skill-test.ts` -> exit 0; `npx tsc --noEmit -p .` -> exit 0

- [ ] **Step 8: marker**

`touch /tmp/kg-tr4/B2.done`

---

## Task B3: `kg doctor` reports artifact states

**Files:**
- Modify: `src/cli.ts` (`runDoctor`, lines 356-688)
- Modify: `scripts/team-onboarding-test.ts` (Parts C and E1)

- [ ] **Step 1: consult**

`kg query "kg doctor hooks skills stale modified missing registrations"` (unpiped).

- [ ] **Step 2: write Parts C and E1**

```ts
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
```

Enable the B3 line in `main`.

- [ ] **Step 3: run, see them fail**

Locked build; `npx tsx scripts/team-onboarding-test.ts C` -> fails (`Hooks: 22/22 ...` is today's count, no `Rule:` line).

- [ ] **Step 4: implement in `runDoctor`**

(a) Replace the whole block from `// 6. Enforcement hooks (existence + staleness)` (line 395) through the end of its `if / else if / else` chain (the `checks.push(... missing: ${missing.join(', ')}. Run: kg setup-hooks ...)` line and its closing brace, line 439) with:

```ts
  // 6. Shared artifacts (team-readiness 7.1, TR4): the protocol rule, the skills, the hook scripts and their
  // registrations, each ok / stale / modified / missing against what this kg ships and installed.json records.
  const hooksDir = join(root, '.claude', 'hooks');
  const notes: string[] = [];
  if (project) {
    try {
      const rep = inspectProject(root);
      const newer = formatRefusal(rep.projectFormat);
      const fix: Record<'stale' | 'modified' | 'missing', string> = {
        stale: newer ? `update kg: ${newer}` : 'run kg init, then commit .claude/ and .knowledge-graph/installed.json',
        modified: 'kept as edited; kg init --overwrite replaces it',
        missing: 'run kg init, then commit .claude/ and .knowledge-graph/installed.json',
      };
      const summary = (items: TargetReport[], unit: string): { status: 'ok' | 'warn'; detail: string } => {
        const ok = items.filter((i) => i.state === 'ok').length;
        const parts = (['stale', 'modified', 'missing'] as const)
          .filter((s) => items.some((i) => i.state === s))
          .map((s) => `${s}: ${items.filter((i) => i.state === s).map((i) => i.target).join(', ')} (${fix[s]})`);
        return { status: parts.length > 0 ? 'warn' : 'ok', detail: `${ok}/${items.length} ${unit}${parts.length > 0 ? ` — ${parts.join('; ')}` : ''}` };
      };
      for (const r of rep.targets.filter((t) => t.kind === 'rule')) {
        checks.push({ name: 'Rule', status: r.state === 'ok' ? 'ok' : 'warn', detail: r.state === 'ok' ? `ok ${r.target}` : `${r.state} ${r.target} (${fix[r.state]})` });
      }
      const hookTargets = rep.targets.filter((t) => t.kind === 'hook');
      if (hookTargets.length > 0) checks.push({ name: 'Hooks', ...summary(hookTargets, 'scripts installed') });
      const skillTargets = rep.targets.filter((t) => t.kind === 'skill');
      if (skillTargets.length > 0) checks.push({ name: 'Skills', ...summary(skillTargets, 'installed') });
      const reg = rep.targets.find((t) => t.kind === 'registrations');
      if (reg) {
        const where = {
          shared: 'shared (.claude/settings.json)',
          local: 'local only (.claude/settings.local.json): teammates get none — run kg init',
          both: `both settings files: KG hooks run twice — run kg init in ${root}`,
          none: 'none',
        }[rep.where];
        checks.push({
          name: 'Hook registrations',
          status: reg.state === 'ok' && rep.where === 'shared' ? 'ok' : 'warn',
          detail: `${reg.state}, ${where}${reg.state === 'ok' ? '' : ` (${fix[reg.state]})`}`,
        });
      }
      notes.push(...rep.notes);
    } catch (e) {
      checks.push({ name: 'Artifacts', status: 'warn', detail: `not checked: ${e instanceof Error ? e.message : String(e)}` });
    }
  } else {
    checks.push({ name: 'Artifacts', status: 'warn', detail: 'no project here — run kg init in the project root' });
  }

  // 6b and 6c read the hooks of BOTH settings files (TR4: shared since kg init, local on older setups),
  // with kg-run.sh wrapper commands read back as the kg command they run.
  const settingsFiles: { rel: string; data: any }[] = [];
  const unreadable: string[] = [];
  for (const rel of ['.claude/settings.json', '.claude/settings.local.json']) {
    const p = join(root, rel);
    if (!existsSync(p)) continue;
    try { settingsFiles.push({ rel, data: JSON.parse(readFileSync(p, 'utf-8')) }); } catch { unreadable.push(rel); }
  }
  if (unreadable.length > 0) checks.push({ name: 'Settings files', status: 'warn', detail: `could not parse ${unreadable.join(', ')}` });
  const settings: { hooks: Record<string, { matcher?: string; hooks?: { command?: string }[] }[]> } = { hooks: {} };
  for (const f of settingsFiles) {
    for (const [event, entries] of Object.entries((f.data?.hooks ?? {}) as Record<string, any[]>)) {
      for (const e of Array.isArray(entries) ? entries : []) {
        (settings.hooks[event] ??= []).push({
          ...e,
          hooks: (e?.hooks ?? []).map((h: { command?: string }) => ({ ...h, command: typeof h?.command === 'string' ? normalizeKgCommand(h.command) : h?.command })),
        });
      }
    }
  }
  const hasSettings = settingsFiles.length > 0;
```

(b) Section `// 6b.`: delete `const settingsFile = join(root, '.claude', 'settings.local.json');`; change `if (existsSync(settingsFile)) {` to `if (hasSettings) {`; delete the line `const settings = JSON.parse(readFileSync(settingsFile, 'utf-8'));`; the inner `catch` pushes `{ name: 'Life tools', status: 'warn', detail: 'could not read the settings files' }`; the closing `} else if (foundHooks.length > 0) {` branch becomes `} else if (existsSync(hooksDir)) {` with detail `'no .claude/settings.json or settings.local.json — run: kg init'`.

(c) Section `// 6c.`: change `if (existsSync(settingsFile)) {` to `if (hasSettings) {` and delete its `const settings = JSON.parse(readFileSync(settingsFile, 'utf-8'));`. The `CLI hooks` exact match and the `Gate hooks` suffix match now see `kg prime`, `kg goal bind`, ... for wrapper registrations, so their counts and wording do not change (`workflow-hooks-test.ts` asserts `Gate hooks: N/N registered`).

(d) Delete the whole `// 6d. KG usage skills (existence + staleness via content comparison)` block (the skill states are in (a)).

(e) In the print section, after the `for (const check of checks)` loop, add:

```ts
  for (const note of notes) console.log(`  note: ${note}`);
```

(f) Any import or helper now unused in `runDoctor` (for example `homedir` if nothing else uses it in the file; check with tsc) stays only if still used elsewhere in `src/cli.ts`.

- [ ] **Step 5: run the checks**

Locked build. Then:
- `npx tsx scripts/team-onboarding-test.ts C` and `E1` -> `0 failed`; `H`, `A`, `F` still `0 failed`
- `npx tsx scripts/project-root-test.ts` -> exit 0 (Part C: `Hooks: (\d+)/\1 scripts installed`, `Skills: 8/8 installed` from `repo/a/b` and the same lines from `repo`)
- `npx tsx scripts/workflow-hooks-test.ts` -> exit 0 (doctor: `Gate hooks: N/N registered`, `Nudges: reach the model`, `nudge invisible: kg-nudge-plan-capture.sh`)
- `npx tsx scripts/sync-base-test.ts E` -> exit 0 (doctor's manifest line); `npx tsx scripts/pr-setup-test.ts` -> exit 0; tsc exit 0

- [ ] **Step 6: marker**

`touch /tmp/kg-tr4/B3.done`

---

## Task B4: `kg prime` without the static rules when the rule is installed (W0)

**Files:**
- Modify: `src/cli.ts` (`buildPrimeContent`, `buildPrimeContentShort`, a new `protocolHeader`, `runPrime`)

The test is `scripts/protocol-test.ts` Part P, written by C2 (lane content).

- [ ] **Step 1: consult and wait for the test**

`kg query "kg prime static header short rules protocol rule"` (unpiped). `until [ -f /tmp/kg-tr4/C2.done ]; do sleep 30; done`. Locked build; `npx tsx scripts/protocol-test.ts P` -> fails (`with the rule: no READ line`).

- [ ] **Step 2: implement**

(a) Add above `runPrime`:

```ts
/**
 * W0 (workflow-tools 3A.1): with .claude/rules/knowledge-graph.md installed, the rule carries the static rules, so
 * prime keeps one header line per source; for `resume` the anchor is state ("Anchored on <ref>"), not advice.
 */
function protocolHeader(source: string, anchor: string | null): string {
  switch (source) {
    case 'startup': return '# Knowledge Graph active (protocol: .claude/rules/knowledge-graph.md)';
    case 'compact': return '# Knowledge Graph: context compacted. Earlier KG results are gone: query again before relying on them.';
    case 'resume': return anchor ? `# Knowledge Graph: session resumed.\nAnchored on ${anchor}` : '# Knowledge Graph: session resumed.';
    case 'clear': return '[Knowledge Graph] Session cleared.';
    default: return '[Knowledge Graph] Active.';
  }
}
```

(b) In `runPrime`: rename `let header: string;` and every assignment in its `switch (source)` to `staticHeader` (the switch stays as it is). Right after `const project = discoverProject(cliStartDir());` add:

```ts
  // W0: the protocol rule replaces prime's static rules (wt 3A.1); without it prime keeps them (wt 11.13).
  const ruleInstalled = !!project && existsSync(join(project.projectDir, '.claude', 'rules', 'knowledge-graph.md'));
```

(c) After the line `const anchorOpen = ...` add:

```ts
  const header = ruleInstalled ? protocolHeader(source, anchorOpen ? anchorRef : null) : staticHeader;
```

(d) Replace `const skillContent = full ? buildPrimeContent() : buildPrimeContentShort();` and the whole `let additionalContext: string; if (skillContent) { ... } else { ... }` block with:

```ts
  const skillContent = full ? buildPrimeContent() : ruleInstalled ? '' : buildPrimeContentShort();

  // header -> GOAL (north star) -> resume -> orphans -> briefing -> skill guide -> PR block -> Refs/Files
  const parts = [header];
  if (goalText) parts.push(goalText);
  if (resumeText) parts.push(resumeText);
  if (orphanText) parts.push(orphanText);
  if (briefingText) parts.push(briefingText);
  if (skillContent) parts.push(skillContent);
  else if (!ruleInstalled) parts.push('Use knowledge_list to check existing domains before storing new knowledge. Domain knowledge (WHY) → knowledge_store. Coding tips (HOW) → life_store.');
  if (project && !ruleInstalled) parts.push('KG protocol rule missing: run kg init, then commit .claude/');
  if (prText) parts.push(prText);
  if (refsText) parts.push(refsText);
  const additionalContext = parts.join('\n\n');
```

(e) Flat skill paths (the nested layout is gone after TR4): in `buildPrimeContentShort` replace `workflows: .claude/skills/knowledge-graph/kg-*/SKILL.md` with `workflows: .claude/skills/kg-*/SKILL.md`; in `buildPrimeContent` replace `For complete workflows, read the sub-skills in .claude/skills/knowledge-graph/:` with `For complete workflows, load the skill by name (.claude/skills/<name>/SKILL.md):` and drop `/SKILL.md` from each of its 7 list lines (`- kg-storing/SKILL.md — ...` -> `- kg-storing — ...`).

- [ ] **Step 3: run the checks**

Locked build. Then `npx tsx scripts/protocol-test.ts P` -> `0 failed`; `npx tsx scripts/goal-test.ts` -> exit 0; `npx tsx scripts/links-format-test.ts` -> exit 0; `npx tsx scripts/project-root-test.ts C` -> exit 0; tsc exit 0.

- [ ] **Step 4: marker**

`touch /tmp/kg-tr4/B4.done`

---

## Task B5: spec 8.3 Part B (no `kg` on PATH) and Part E2 (`ARTIFACTS_HASH`)

**Files:**
- Modify: `scripts/team-onboarding-test.ts` (Parts B and E2)

- [ ] **Step 1: consult and wait**

`kg query "teammate without kg hook exit codes ARTIFACTS_HASH"` (unpiped). `until [ -f /tmp/kg-tr4/A3.done ]; do sleep 30; done`.

- [ ] **Step 2: write Parts B and E2**

```ts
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
  // The table of expected codes: 2 for the consult gate (an edit before any lookup), 0 for every kg-run.sh
  // registration (spec 7.1: no kg -> exit 0), and for every other shell hook the code it gives with kg on PATH
  // (this build through a shim): a missing kg must change nothing for them.
  const expected = runAll(p, `${kgShimBin()}:${jq}:/usr/bin:/bin`);
  const got = runAll(c, noKg);
  assert(got.size > 0 && got.size === expected.size, 'B: every shared registration was run', `${got.size} vs ${expected.size}`);
  for (const [key, g] of got) {
    const want = key.includes('kg-require-consult-before-edit.sh') ? 2 : key.includes('kg-run.sh') ? 0 : expected.get(key)?.code;
    assert(g.code === want, `B: exit ${want}: ${key}`, `got ${g.code}: ${g.text.slice(0, 200)}`);
    assert(!/command not found|No such file or directory/.test(g.text), `B: no "command not found": ${key}`, g.text.slice(0, 200));
  }
  const consult = [...got.keys()].filter((k) => k.includes('kg-require-consult-before-edit.sh'));
  assert(consult.length >= 1 && consult.every((k) => got.get(k)!.code === 2), 'B: the consult gate blocks an edit before any lookup (exit 2)');
  const prime = [...got.entries()].find(([k]) => k.startsWith('SessionStart|') && k.endsWith('kg-run.sh prime'));
  assert(!!prime && prime[1].code === 0 && prime[1].text.includes('KG not installed on this machine'), 'B: kg-run.sh prime prints the install line', prime?.[1].text);
}

// ---------------------------------------------------------------- E2: the artifact set is pinned to KG_FORMAT (B5)
async function partE2(): Promise<void> {
  console.error('\n[Part E2] ARTIFACTS_HASH (R9: one format, one artifact set)');
  const A = await import('../src/artifacts.js');
  const V = await import('../src/version.js');
  const now = A.artifactsHash(ROOT);
  assert(now === V.ARTIFACTS_HASH, 'E2: the shipped artifacts hash equals ARTIFACTS_HASH (after changing an artifact: raise KG_FORMAT, set ARTIFACTS_HASH)', `computed ${now}, constant ${V.ARTIFACTS_HASH}`);
  const head = spawnSync('git', ['show', 'HEAD:./src/version.ts'], { cwd: ROOT, encoding: 'utf-8' });
  const headHash = /ARTIFACTS_HASH = '([0-9a-f]+)'/.exec(head.stdout ?? '')?.[1];
  const headFormat = Number(/KG_FORMAT = (\d+)/.exec(head.stdout ?? '')?.[1] ?? 0);
  if (!headHash) assert(true, 'E2: HEAD has no ARTIFACTS_HASH yet (the TR4 commit itself): forgotten-raise check skipped');
  else assert(headHash === V.ARTIFACTS_HASH || V.KG_FORMAT > headFormat, `E2: ARTIFACTS_HASH changed since HEAD, so KG_FORMAT must be above HEAD's ${headFormat}`, `HEAD ${headHash}, now ${V.ARTIFACTS_HASH}, KG_FORMAT ${V.KG_FORMAT}`);
}
```

Enable the B5 line in `main`.

- [ ] **Step 3: run, fix what it finds**

Locked build. `npx tsx scripts/team-onboarding-test.ts` (all parts) -> `0 failed`. A failure in Part B means a generated hook prints "command not found" or exits differently without `kg`: fix the hook in `scripts/setup-hooks.sh` (lane cli owns it), then re-run A3 step 3 (recompute `ARTIFACTS_HASH`, the index's artifact freeze rule) and say so in the report. Also run `npx tsx scripts/workflow-hooks-test.ts` and `npx tsx scripts/project-root-test.ts` once more -> exit 0.

- [ ] **Step 4: marker**

`touch /tmp/kg-tr4/B5.done`
