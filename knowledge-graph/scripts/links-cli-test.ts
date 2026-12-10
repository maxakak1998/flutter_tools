#!/usr/bin/env npx tsx
/**
 * KG links L2, the surfaces (links spec 7.3, 8, 11 rows links-sync-test "issue_relate over MCP ..." and
 * "kg links confirm with standard input not a terminal is refused").
 *   Part A (tasks C1, C2): pure: the MCP issue_relate params (`by` is always agent:<session>), kg links arguments.
 *   Part B (task C2): the built CLI and a temp daemon (dist/ + scripts/fake-ollama.ts): kg links <ref>,
 *     --path, --text deferred, confirm refused without a terminal, runConfirm, a proposal cannot replace
 *     a person's link. Run `npm run build` (under /tmp/kg-build.lock) before Part B.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';
import { issueRelateRpcParams } from '../src/client.js';
import { parseLinksArgs, runConfirm } from '../src/links/cli.js';
import { makePrProject } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { startTempDaemon } from './fixtures/pr-daemon.js';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function partA(): void {
  console.error('\n📋 Part A: pure (tasks C1, C2)');
  const p = issueRelateRpcParams({ issue_ref: 'kg-b', other_ref: 'kg-a', relation: 'fixes', by: 'Mallory', note: 'blame' } as any, 'S1', 'ROOT');
  assert(p.by === 'agent:S1' && p.session_id === 'ROOT' && p.client_session_id === 'S1' && p.note === 'blame', 'issue_relate over MCP: by is agent:<session>, whatever the caller passed', JSON.stringify(p));
  assert(issueRelateRpcParams({ issue_ref: 'kg-b', other_ref: 'kg-a', relation: 'related' }, 'S1', 'S1').note === '', 'a missing note is sent as empty');
  assert(JSON.stringify(parseLinksArgs(['kg-a'])) === JSON.stringify({ paths: [], json: false, all: false, ref: 'kg-a' }), 'kg links <ref>');
  const pp = parseLinksArgs(['--path', 'lib/a', '--path', 'lib/b', '--json']);
  assert(pp.paths.join(',') === 'lib/a,lib/b' && pp.json && !pp.ref, '--path repeats, --json');
  assert(parseLinksArgs(['--commit', 'abc123']).commit === 'abc123', '--commit');
  const usage = (args: string[], re: RegExp, name: string) => { try { parseLinksArgs(args); assert(false, name, 'no error'); } catch (e) { assert(re.test((e as Error).message), name, (e as Error).message); } };
  usage([], /usage: kg links/, 'no subject: usage');
  usage(['kg-a', '--path', 'x'], /usage: kg links/, 'two subjects: usage');
  usage(['--text', 'TypeError: x'], /later sub-project/, '--text is a later sub-project');
  usage(['--nope'], /unknown flag/, 'an unknown flag');
}

partA();
async function waitFor(cond: () => boolean, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return true; await new Promise(r => setTimeout(r, 250)); }
  return cond();
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: kg links and kg links confirm, built CLI and a temp daemon (task C2)');
  const fx = makePrProject({ prefix: 'kg-links-cli-' });
  const d = await startTempDaemon(fx.root);
  const cli = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, [join(REPO, 'dist', 'cli.js'), 'links', ...args], {
    cwd: fx.root, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: fx.home, CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_SESSION_ID: '', ...env },
  });
  const synced = (ref: string) => {
    const dir = join(fx.kgDir, 'sync', 'chunks');
    return existsSync(dir) && readdirSync(dir).some(f => { try { return JSON.parse(readFileSync(join(dir, f), 'utf-8')).issue_ref === ref; } catch { return false; } });
  };
  try {
    const feat = (await d.rpc('issue_create', { title: 'Feature: invoice export' }) as { issue_ref: string }).issue_ref;
    const fixb = (await d.rpc('issue_create', { title: 'Hotfix: export drops the last invoice' }) as { issue_ref: string }).issue_ref;
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() {\n  final limit = 500;\n  final keepLast = false;\n}\n');
    commitAll(fx.root, `feat: export\n\nRefs: ${feat}`);
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() {\n  final limit = 500;\n  final keepLast = true;\n}\n');
    commitAll(fx.root, `fix: keep the last invoice\n\nRefs: ${fixb}`);
    const settingsPath = join(fx.kgDir, 'settings.json');
    const s = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    s.links = { code_min_score: 0 }; // a scratch repository has too few commits for the 3.0 floor
    writeFileSync(settingsPath, JSON.stringify(s, null, 2));

    let r = cli([fixb, '--json'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
    const j = JSON.parse(r.stdout || '{}');
    assert(r.status === 0 && (j.links ?? []).some((l: any) => l.ref === feat && l.kind === 'code' && l.basis === 'blame'), 'kg links <ref>: the feature bead by blame, through the daemon', r.stdout + r.stderr);
    assert(!(j.missing ?? []).some((m: string) => m.startsWith('meaning: daemon')), 'with a session id the daemon answers the stored and meaning kinds');
    assert(await waitFor(() => synced(fixb) && synced(feat)), 'the beads reach the sync folder');
    r = cli([fixb, '--json']);
    assert(r.status === 0 && JSON.parse(r.stdout || '{}').missing?.includes('meaning: daemon not running'), 'without a session id: the sync folder, meaning listed as missing', r.stdout + r.stderr);
    r = cli(['--path', 'lib/export.dart']);
    assert(r.status === 0 && r.stdout.startsWith('Related to lib/export.dart\n') && r.stdout.includes(feat), 'kg links --path: the text shape, the beads whose commits touched the file', r.stdout + r.stderr);
    r = cli(['--text', 'TypeError: x']);
    assert(r.status === 2 && /later sub-project/.test(r.stderr) && !/port/i.test(r.stderr), 'kg links --text: exit 2, never read as serve:PORT', r.stderr);
    r = cli(['confirm', fixb, feat, '--relation', 'fixes', '--by', 'Kiet'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
    assert(r.status === 2 && /needs a terminal/.test(r.stderr), 'kg links confirm with stdin not a terminal is refused', r.stderr);

    const line = await runConfirm({ root: fx.root, ref: fixb, other: feat, relation: 'fixes', by: 'Kiet', note: 'blame of export.dart', sessionId: d.sessionId });
    assert(line.startsWith(`recorded: ${fixb} fixes ${feat}, confirmed by Kiet`), "runConfirm records a person's link through the daemon", line);
    r = cli([fixb, '--json'], { CLAUDE_CODE_SESSION_ID: d.sessionId });
    const conf = (JSON.parse(r.stdout || '{}').links ?? []).find((l: any) => l.kind === 'confirmed');
    assert(conf?.ref === feat && conf.relation === 'fixes' && conf.by === 'Kiet' && conf.proposed === false, 'the confirmed link shows from the fix', r.stdout);
    let refusal = '';
    try { await d.rpc('issue_relate', issueRelateRpcParams({ issue_ref: feat, other_ref: fixb, relation: 'related' }, 'S9', 'S9')); } catch (e) { refusal = (e as Error).message; }
    assert(/proposal over a person's link/.test(refusal), "an agent's proposal cannot replace the person's link", refusal);
    let bad = '';
    try { await runConfirm({ root: fx.root, ref: fixb, other: feat, relation: 'rejected', by: 'Kiet', note: ' ', sessionId: d.sessionId }); } catch (e) { bad = (e as Error).message; }
    assert(/needs --note/.test(bad), 'a rejected link without a note is refused', bad);
  } finally {
    await d.stop();
    fx.cleanup();
  }
}
await partB();
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
