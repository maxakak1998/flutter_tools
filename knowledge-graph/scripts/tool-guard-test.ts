/**
 * tool-guard-test.ts — kg-tool-guard.sh answers like the six scripts it replaces (EV-6: R-10, E-8..E-11).
 * The old scripts are frozen in scripts/fixtures/hook-guards/; the new one comes from setup-hooks.sh.
 * Compared: exit code, reason lines (stderr without the shell's "line N:" and jq's own "jq: " messages) and, for the actor tag, stdout.
 *
 * Run: npx tsx scripts/tool-guard-test.ts
 */
import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { ACTOR_TOOLS } from '../src/client.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(REPO, 'scripts', 'fixtures', 'hook-guards');
const P = 'mcp__knowledge-graph__';
let failed = 0;
let passed = 0;
function assert(ok: unknown, name: string, detail = ''): void {
  if (ok) passed++;
  else { failed++; console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); }
}

const root = mkdtempSync(join(tmpdir(), 'kg-tool-guard-'));
const proj = join(root, 'proj');
const marks = join(root, 'tmp');
mkdirSync(join(proj, '.knowledge-graph'), { recursive: true });
mkdirSync(marks);
writeFileSync(join(proj, '.knowledge-graph', 'config.json'), JSON.stringify({ project_id: 'g', project_name: 'g' }));
const env = { ...process.env, TMPDIR: marks, CLAUDE_PROJECT_DIR: proj };
const setup = spawnSync('bash', [join(REPO, 'scripts', 'setup-hooks.sh')], { cwd: proj, env, encoding: 'utf-8' });
assert(setup.status === 0, 'setup-hooks.sh runs', (setup.stderr || '').slice(-300));
const HOOKS = join(proj, '.claude', 'hooks');
const OLD = join(root, 'old');
mkdirSync(OLD);
copyFileSync(join(HOOKS, 'kg-lib.sh'), join(OLD, 'kg-lib.sh'));

// A PATH with the tools the guards use and no jq (macOS ships /usr/bin/jq, so the real PATH cannot be filtered).
const noJq = join(root, 'nojq');
mkdirSync(noJq);
for (const tool of ['cat', 'grep', 'mkdir', 'dirname', 'id']) {
  const found = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf-8' }).stdout.trim();
  symlinkSync(found, join(noJq, tool));
}

function run(script: string, input: unknown, withoutJq = false) {
  const r = spawnSync('/bin/bash', [script], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: withoutJq ? { ...env, PATH: noJq } : env,
    encoding: 'utf-8',
  });
  const reasons = (r.stderr || '').split('\n').filter((l) => l !== '' && !/: line \d+: |^jq: /.test(l));
  return { status: r.status, reasons, stdout: r.stdout || '' };
}

/** `olds` are the old scripts the registrations ran for this tool; together they are one answer. */
function same(name: string, olds: string[], input: unknown, expect: number, withoutJq = false) {
  const before = olds.map((s) => {
    copyFileSync(join(FIXTURES, `kg-${s}.sh`), join(OLD, `kg-${s}.sh`));
    return run(join(OLD, `kg-${s}.sh`), input, withoutJq);
  });
  const now = run(join(HOOKS, 'kg-tool-guard.sh'), input, withoutJq);
  const status = before.some((b) => b.status === 2) ? 2 : 0;
  const reasons = before.filter((b) => b.status === 2).flatMap((b) => b.reasons);
  assert(status === expect, `${name}: the old scripts answer ${expect}`, String(status));
  assert(now.status === status, `${name}: same exit code`, `old ${status}, new ${now.status} ${now.reasons.join(' | ')}`);
  if (status === 2) assert(JSON.stringify(now.reasons) === JSON.stringify(reasons), `${name}: same reason lines`, `old ${JSON.stringify(reasons)}\n     new ${JSON.stringify(now.reasons)}`);
  return { before, now };
}

const STORE = ['require-domain-check', 'source-category-check', 'entity-decomposition-check', 'tag-actor'];
const call = (tool: string, tool_input: unknown, extra: Record<string, unknown> = { session_id: 'S' }) =>
  ({ ...extra, tool_name: P + tool, tool_input });
const meta = (metadata: unknown) => ({ content: 'c', metadata });
const good = meta({ category: 'fact', entities: ['A'] });

console.error('[topics mark: E-8]');
same('store, knowledge_list never ran', STORE, call('knowledge_store', good), 2);
const markDir = join(marks, `claude-kg-hooks-${process.getuid!()}`);
mkdirSync(markDir, { recursive: true });
writeFileSync(join(markDir, 'kg-domains-checked-S'), '');
same('store, knowledge_list ran', STORE, call('knowledge_store', good), 0);
same('store, knowledge_list ran in another agent', STORE, call('knowledge_store', good, { session_id: 'S', agent_id: 'A' }), 2);
same('store, no session id', STORE, call('knowledge_store', good, {}), 0);

console.error('[source and category]');
same('store insight without source', STORE, call('knowledge_store', meta({ category: 'insight' })), 2);
same('store insight with a bad source', STORE, call('knowledge_store', meta({ category: 'insight', source: 'guess' })), 2);
same('store insight with a good source', STORE, call('knowledge_store', meta({ category: 'insight', source: 'observed:x' })), 0);
same('store rule from observed', STORE, call('knowledge_store', meta({ category: 'rule', source: 'observed:x' })), 2);
same('evolve to insight', ['source-category-check'], call('knowledge_evolve', { new_metadata: { category: 'insight' } }), 2);
same('evolve to rule', ['source-category-check'], call('knowledge_evolve', { new_metadata: { category: 'rule', source: 'observed:x' } }), 0);
same('evolve without metadata', ['source-category-check'], call('knowledge_evolve', { new_content: 'n' }), 0);

console.error('[entities]');
same('store two entities without a relation', STORE, call('knowledge_store', meta({ category: 'fact', entities: ['A', 'B'] })), 2);
same('store two entities with a relation', STORE, call('knowledge_store', meta({ category: 'fact', entities: ['A', 'B'], relations: [{ from_entity: 'A', to_entity: 'B', relation: 'requires' }] })), 0);

console.error('[promote and validate]');
const golden = '[docs:a] [code:b:1] [tests:c] [task:d]';
same('promote with partial evidence', ['require-golden-evidence'], call('knowledge_promote', { reason: '[docs:a]' }), 2);
same('promote with all evidence', ['require-golden-evidence'], call('knowledge_promote', { reason: golden }), 0);
same('validate without evidence', ['require-validate-evidence'], call('knowledge_validate', { action: 'confirm' }), 2);
same('validate with evidence', ['require-validate-evidence'], call('knowledge_validate', { action: 'confirm', evidence: 'code:a:1' }), 0);

console.error('[three faults in one store: E-9]');
const three = same('store with three faults', STORE, call('knowledge_store', meta({ category: 'insight', source: 'guess', entities: ['A', 'B'] }), { session_id: 'T' }), 2);
assert(three.before.filter((b) => b.status === 2).length === 3, 'three old scripts refuse it');
for (const needle of ['Call knowledge_list first', "Invalid source 'guess'", '2 entities but no relations']) {
  assert(three.now.reasons.some((l) => l.includes(needle)), `the one refusal holds "${needle}"`);
}
assert(three.now.stdout === '', 'a refusal prints nothing on stdout', three.now.stdout);

console.error('[without jq: E-11]');
same('no jq: promote with all evidence', ['require-golden-evidence'], call('knowledge_promote', { reason: golden }), 2, true);
same('no jq: validate with evidence', ['require-validate-evidence'], call('knowledge_validate', { evidence: 'code:a:1' }), 2, true);
same('no jq: store with three faults', STORE, call('knowledge_store', meta({ category: 'insight', entities: ['A', 'B'] }), { session_id: 'T' }), 0, true);
same('no jq: evolve to insight', ['source-category-check'], call('knowledge_evolve', { new_metadata: { category: 'insight' } }), 0, true);
same('input that is not JSON: validate', ['require-validate-evidence'], `{"tool_name":"${P}knowledge_validate",`, 2);

console.error('[agent id: E-10]');
const tools = [...ACTOR_TOOLS, 'knowledge_promote', 'knowledge_evolve', 'knowledge_validate'];
writeFileSync(join(markDir, 'kg-domains-checked-S-A'), '');
for (const tool of tools) {
  const input = { focus: 'f', reason: golden, evidence: 'code:a:1' };
  for (const [who, extra, toolInput] of [
    ['helper', { session_id: 'S', agent_id: 'A' }, input],
    ['lead with a forged id', { session_id: 'S' }, { ...input, agent_id: 'FORGED' }],
    ['lead', { session_id: 'S' }, input],
  ] as const) {
    const now = run(join(HOOKS, 'kg-tool-guard.sh'), call(tool, toolInput, extra));
    copyFileSync(join(FIXTURES, 'kg-tag-actor.sh'), join(OLD, 'kg-tag-actor.sh'));
    const want = ACTOR_TOOLS.has(tool) ? run(join(OLD, 'kg-tag-actor.sh'), call(tool, toolInput, extra)).stdout : '';
    assert(now.status === 0 && now.stdout === want, `${tool}, ${who}: stdout as today`, `${now.status} want ${want} got ${now.stdout}`);
  }
}
const noInput = run(join(HOOKS, 'kg-tool-guard.sh'), { session_id: 'S', agent_id: 'A', tool_name: `${P}state_get_context` });
assert(noInput.stdout.includes('"agent_id":"A"'), 'a helper call without tool_input is still tagged', noInput.stdout);

console.error('[one registration]');
const settings = JSON.parse(readFileSync(join(proj, '.claude', 'settings.local.json'), 'utf-8'));
const regs = (settings.hooks?.PreToolUse ?? []).filter((e: any) => String(e.matcher).startsWith('mcp__knowledge-graph__'));
assert(regs.length === 1 && regs[0].hooks.length === 1 && regs[0].hooks[0].command.endsWith('kg-tool-guard.sh'), 'one PreToolUse registration for the KG calls', JSON.stringify(regs));
const listed = (String(regs[0]?.matcher).match(/^mcp__knowledge-graph__\((.*)\)$/)?.[1] ?? '').split('|').sort();
assert(JSON.stringify(listed) === JSON.stringify([...tools].sort()), 'the matcher lists the calls with a rule or an agent id', String(regs[0]?.matcher));
for (const s of [...new Set([...STORE, 'require-golden-evidence', 'require-validate-evidence'])]) {
  assert(!existsSync(join(HOOKS, `kg-${s}.sh`)), `kg-${s}.sh is no longer written`);
}

rmSync(root, { recursive: true, force: true });
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
