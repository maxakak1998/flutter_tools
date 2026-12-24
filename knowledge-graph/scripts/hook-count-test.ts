#!/usr/bin/env npx tsx
/**
 * hook-count-test: the hook set of the finished hook reduction (Epic knowle-jmkfenu; R-1, R-2, R-11, R-18, R-19).
 * The target (registrations and scripts) is read from the measurement record; the counts are computed from what
 * setup-hooks.sh generates, with the matcher rules of the hooks documentation.
 * Part docs: no doc presents a removed script as present.
 * Run: npm run build && npx tsx scripts/hook-count-test.ts [count|docs] (no argument = count). Needs bash + jq + git.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, relative, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'dist', 'cli.js');
const RECORD = join(ROOT, 'docs', 'superpowers', 'specs', '2026-12-24-hook-dead-chain-measurements.md');
const SETS = join(ROOT, 'scripts', 'fixtures', 'hook-sets');
let passed = 0; let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const BASE = realpathSync(mkdtempSync(join(tmpdir(), 'kg-hc-')));
let n = 0;
const dir = (p: string): string => { const d = join(BASE, `${p}-${++n}`); mkdirSync(d, { recursive: true }); return d; };
const HOME = dir('home');

function env(): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith('CLAUDE') && k !== 'KG_ARTIFACTS_DIR') e[k] = v;
  return { ...e, HOME, KG_SESSIONS_DIR: join(BASE, 'sessions'), OLLAMA_URL: 'http://127.0.0.1:9' };
}
function run(cmd: string, args: string[], cwd: string): { code: number | null; out: string } {
  const r = spawnSync(cmd, args, { cwd, env: { ...env(), PWD: cwd }, encoding: 'utf-8' });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\x1b\[[0-9;]*m/g, '') };
}
const kg = (args: string[], cwd: string) => run(process.execPath, [CLI, ...args], cwd);
function must(r: { code: number | null; out: string }, what: string): void {
  if (r.code !== 0) throw new Error(`${what} failed (${r.code}): ${r.out.slice(-600)}`);
}

interface Reg { event: string; matcher: string; command: string; hook: Record<string, unknown> }
function regs(root: string): Reg[] {
  const out: Reg[] = [];
  for (const f of ['settings.json', 'settings.local.json']) {
    const p = join(root, '.claude', f);
    if (!existsSync(p)) continue;
    for (const [event, entries] of Object.entries((JSON.parse(readFileSync(p, 'utf-8')).hooks ?? {}) as Record<string, any[]>)) {
      for (const e of entries) for (const h of e.hooks) out.push({ event, matcher: e.matcher ?? '', command: h.command, hook: h });
    }
  }
  return out;
}

/** The hooks documentation: "" and "*" match all; a plain list is exact strings; anything else is an unanchored regex. */
function matches(matcher: string, value: string): boolean {
  if (matcher === '' || matcher === '*') return true;
  if (/^[A-Za-z0-9_\- ,|]+$/.test(matcher)) return matcher.split(/[|,]/).map((s) => s.trim()).includes(value);
  return new RegExp(matcher).test(value);
}
/** Hook processes of one event: matching handlers, identical commands run once. */
const processes = (all: Reg[], events: string[], tool: string): number =>
  events.reduce((sum, ev) => sum + new Set(all.filter((r) => r.event === ev && matches(r.matcher, tool)).map((r) => r.command)).size, 0);

/** A command as the record names it: `kg-pr-gate.sh`, `kg-run.sh goal stop`. */
const shortCommand = (command: string): string => command.replace(/^.*?\.claude\/hooks\//, '').replace(/^kg /, 'kg-run.sh ');

function target(): { rows: string[]; scripts: string[] } {
  const text = readFileSync(RECORD, 'utf-8');
  const section = text.slice(text.indexOf('### The target in detail'));
  const scripts = [...(/^Scripts \(\d+\):(.*)$/m.exec(section)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort();
  const rows: string[] = [];
  for (const m of section.matchAll(/^\| (\w+)(?:, (.*?))? \| `([^`]+)`.*\|$/gm)) {
    const [, event, moment, command] = m;
    // A matcher cell is one backticked literal, "all tools" or nothing; a prose cell is not compared.
    const literal = /^`(.*)`$/.exec(moment ?? '');
    const matcher = literal ? literal[1].replace(/\\\|/g, '|') : !moment || moment === 'all tools' ? '' : '?';
    rows.push(`${event} [${matcher}] ${command}`);
  }
  return { rows: rows.sort(), scripts };
}

function kgProject(prefix: string): string {
  const p = dir(prefix);
  must(run('git', ['init', '-q'], p), 'git init');
  mkdirSync(join(p, '.knowledge-graph'), { recursive: true });
  writeFileSync(join(p, '.knowledge-graph', 'config.json'), `${JSON.stringify({ version: 1, kg_format: 1, project_id: `id-${prefix}-${n}`, project_name: prefix })}\n`);
  return p;
}

function newAndUpgraded(): { label: string; root: string }[] {
  const out: { label: string; root: string }[] = [];
  const a = kgProject('new-shared');
  must(kg(['init'], a), 'kg init');
  out.push({ label: 'new, shared', root: a });
  const b = kgProject('new-local');
  must(kg(['setup-hooks', '--local'], b), 'kg setup-hooks --local');
  out.push({ label: 'new, --local', root: b });
  for (const c of ['c6e8854', '3865837']) {
    // The frozen generator writes the --local form; kg init moves it to the shared file and upgrades it.
    for (const [form, cmd] of [['shared', ['init']], ['--local', ['setup-hooks', '--local']]] as const) {
      const p = kgProject(`old-${c}`);
      must(run('bash', [join(SETS, `setup-hooks-${c}.sh`)], p), `frozen setup of ${c}`);
      if (form === 'shared') must(kg(['setup-hooks'], p), 'kg setup-hooks on the old project');
      must(kg([...cmd], p), `kg ${cmd.join(' ')}`);
      out.push({ label: `upgraded from ${c}, ${form}`, root: p });
    }
  }
  return out;
}

function partCount(): void {
  console.error('\n[R-1] the generated set');
  const want = target();
  assert(want.rows.length === 16 && want.scripts.length === 9, 'the measurement record names 16 registrations and 9 scripts', `${want.rows.length} and ${want.scripts.length}`);
  const gen = dir('gen');
  must(run('bash', [join(ROOT, 'scripts', 'setup-hooks.sh')], gen), 'setup-hooks.sh');
  const all = regs(gen);
  const groups = new Set(all.map((r) => `${r.event}\u0000${r.matcher}`)).size;
  const scripts = readdirSync(join(gen, '.claude', 'hooks')).sort();
  assert(groups === 16, '16 registration groups', `${groups}`);
  assert(all.length === 16, '16 handlers', `${all.length}`);
  assert(scripts.length === 9, '9 scripts', `${scripts.length}`);
  assert(scripts.join() === want.scripts.join(), 'the scripts are those of the measurement record', scripts.join(' '));
  const got = all.map((r) => {
    const row = `${r.event} [${r.matcher}] ${shortCommand(r.command)}`;
    const prose = `${r.event} [?] ${shortCommand(r.command)}`;
    return want.rows.includes(prose) ? prose : row;
  }).sort();
  const extra = got.filter((x) => !want.rows.includes(x));
  const missing = want.rows.filter((x) => !got.includes(x));
  assert(extra.length === 0 && missing.length === 0, 'the registrations are those of the measurement record', `not in the record: ${extra.join('; ')} | missing: ${missing.join('; ')}`);

  console.error('\n[R-2] hook processes per event');
  const tool = (name: string) => processes(all, ['PreToolUse', 'PostToolUse'], name);
  const one = (event: string, value = '') => processes(all, [event], value);
  const counts: [string, number, number][] = [
    ['knowledge_query', tool('mcp__knowledge-graph__knowledge_query'), 2],
    ['knowledge_store', tool('mcp__knowledge-graph__knowledge_store'), 3],
    ['state_set_context', tool('mcp__knowledge-graph__state_set_context'), 3],
    ['Edit', tool('Edit'), 2],
    ['Bash', tool('Bash'), 3],
    ['prompt', one('UserPromptSubmit'), 1],
    ['end of turn', one('Stop'), 1],
    ['session start', one('SessionStart', 'startup'), 1],
    ['helper start', one('SubagentStart', 'general-purpose'), 1],
    ['helper stop', one('SubagentStop', 'general-purpose'), 1],
    ['plan exit', tool('ExitPlanMode'), 2],
  ];
  for (const [name, is, should] of counts) assert(is === should, `${name}: ${should} processes`, `${is}`);

  for (const { label, root } of newAndUpgraded()) {
    console.error(`\n[R-11, R-18] ${label}`);
    const tracker = regs(root).filter((r) => r.command.includes('kg-activity-tracker.sh'));
    assert(tracker.length === 2 && tracker.every((r) => !('async' in r.hook)), 'both log writer registrations have no async option', JSON.stringify(tracker.map((r) => r.hook)));
    const out = kg(['doctor'], root).out;
    const lines = out.split('\n').filter((l) => /(Hooks|Hook registrations|Life tools|CLI hooks|Gate hooks|Nudges|Settings files?):/.test(l));
    const warned = lines.filter((l) => !l.includes('\u2713'));
    // A --local project is "local only" for the shared-registration check by design (team readiness TR4).
    const expected = label.includes('--local') ? warned.filter((l) => !(l.includes('Hook registrations:') && l.includes('local only'))) : warned;
    assert(lines.some((l) => l.includes('Hooks:')) && expected.length === 0, 'kg doctor prints no hook warning', expected.join(' | ') || out.slice(-400));
    assert(!lines.some((l) => l.includes('Life tools')), 'kg doctor has no "Life tools" check', lines.filter((l) => l.includes('Life tools')).join(' | '));
  }
}

function markdown(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return path.endsWith('.md') ? [path] : [];
  return readdirSync(path).flatMap((e) => (path === join(ROOT, 'docs') && e === 'superpowers' ? [] : markdown(join(path, e))));
}

function partDocs(): void {
  console.error('\n[R-19] docs present no removed script');
  const keep = new Set(target().scripts);
  // The set before the reduction; the consult-gate scripts were retired before it and are not counted.
  const before = [...readFileSync(join(SETS, 'setup-hooks-3865837.sh'), 'utf-8').matchAll(/^cat > "\$HOOKS_DIR\/(kg-[a-z-]+\.sh)"/gm)].map((m) => m[1]);
  const retired = before.filter((s) => !keep.has(s)).sort();
  assert(retired.length === 15, '15 retired script names', `${retired.length}: ${retired.join(' ')}`);
  const hits: string[] = [];
  for (const file of ['docs', '.claude/rules', 'skills', 'rules'].flatMap((d) => markdown(join(ROOT, d)))) {
    readFileSync(file, 'utf-8').split('\n').forEach((text, i) => {
      for (const sentence of text.split(/(?<=[.!?])\s+/)) {
        const named = retired.filter((s) => sentence.includes(s));
        if (named.length > 0 && !/\b(was|were) removed\b/i.test(sentence)) hits.push(`${relative(ROOT, file)}:${i + 1} ${named.join(' ')}`);
      }
    });
  }
  assert(hits.length === 0, 'no doc names a retired script except to say it was removed', `${hits.length} hits\n      ${hits.join('\n      ')}`);
}

const part = process.argv[2] ?? 'count';
try {
  if (part === 'count') partCount();
  if (part === 'docs') partDocs();
} finally {
  rmSync(BASE, { recursive: true, force: true });
}
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 && passed > 0 ? 0 : 1);
