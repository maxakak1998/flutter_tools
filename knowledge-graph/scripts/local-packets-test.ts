#!/usr/bin/env npx tsx
/**
 * Local-only packets (knowle-xnzgw4r, EV-1): a work packet stays in `.knowledge-graph/state/pr/<id>/`;
 * kg never writes a packet file that git tracks. Scratch repository from source, no daemon.
 *   A  run/tick/export leave nothing under .knowledge-graph/packets and no `git add` line (R-1, R-2)
 *   B  an old tracked folder on disk is not restored: the commit gate says "has no packet" (R-3, E-1)
 *   C  a settings file still holding pr.handover.dir: one info line from `kg pr setup --check` (E-4)
 *   D  this repository tracks nothing under .knowledge-graph/packets/ (R-8)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { makeGoodPacket, type GoodPacket } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { ensureGitignoreEntries } from '../src/project.js';
import { hookDecision } from '../src/pr/gate.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const REPO_ROOT = new URL('../..', import.meta.url).pathname;

/** A good packet in a repository whose .gitignore is what `kg init` writes (the fixture's setup already ran it, committed). */
async function localPacket(): Promise<GoodPacket> {
  const g = await makeGoodPacket();
  ensureGitignoreEntries(g.root); // no-op for a fixture that is already set up; keeps the intent explicit
  return g;
}
const status = (g: GoodPacket) => gitc(g.root, 'status', '--porcelain', '--untracked-files=all');
const userFileOf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');

console.error('\n📋 Part A: run, tick and export write nothing git tracks (R-1, R-2)');
{
  const g = await localPacket();
  try {
    const all: string[] = [];
    const run = (args: string[]) => { const r = g.kg(args); all.push(`${r.out}${r.errOut}`); return r; };
    run(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'make', 'gate', 'TEST=test/export_test.dart']);
    const todo = join(g.dir, 'TODO.md');
    writeFileSync(todo, readFileSync(todo, 'utf-8').replace('- [x] [T-4.1]', '- [ ] [T-4.1]'));
    const tick = run(['pr', 'tick', 'T-4.1']);
    run(['pr', 'export', '--draft', '--url', 'https://host.example/x/-/merge_requests/1']);
    const text = all.join('\n');
    assert(!existsSync(join(g.kgDir, 'packets')), 'no .knowledge-graph/packets folder is written', text);
    assert(!/\.knowledge-graph\/(packets|reports)/.test(status(g)), 'git status lists no packets or reports path', status(g));
    assert(!/git add/.test(tick.out + tick.errOut), 'kg pr tick prints no git command', tick.out + tick.errOut);
    assert(!/git add/.test(text), 'no kg pr output line holds `git add`', text);
    assert(existsSync(join(g.dir, 'packet.json')), 'the packet stays in local state');
  } finally { g.cleanup(); }
}

console.error('\n📋 Part B: no restore from an old tracked folder (R-3, E-1)');
{
  const g = await localPacket();
  try {
    writeFileSync(join(g.kgDir, 'installed.json'), JSON.stringify({ artifacts: { '.claude/skills/kg-work/SKILL.md': 'abc123abc123' } }));
    // what an older kg tracked: the packet folder under .knowledge-graph/packets/<id>/ with its mark; local state is gone
    const old = join(g.kgDir, 'packets', g.id);
    mkdirSync(join(g.kgDir, 'packets'), { recursive: true });
    cpSync(g.dir, old, { recursive: true });
    writeFileSync(join(old, '.kg-pr-handover'), `${JSON.stringify({ packet: g.id, mirror: true })}\n`);
    gitc(g.root, 'add', '-f', '.knowledge-graph/packets'); // tracked, as an older kg left it (installed.json stays untracked)
    gitc(g.root, 'commit', '-q', '-m', 'old tracked packet folder');
    rmSync(g.dir, { recursive: true, force: true });
    writeFileSync(join(g.root, 'lib', 'new.dart'), 'void n() {}\n');
    gitc(g.root, 'add', 'lib/new.dart');
    const r = await hookDecision({ command: 'git commit -m x', cwd: g.root, sessionId: '' }, { userFile: userFileOf(g), env: {} });
    const want = `commit: ${g.branch} has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg change new <slug> --bead <ref>) before committing code`;
    assert(r.code === 2 && r.lines[0] === want, 'the commit gate blocks with the no-packet line', `${r.code}: ${r.lines.join('\n')}`);
    assert(!existsSync(g.dir), 'nothing restored into state/pr/<id>/');
  } finally { g.cleanup(); }
}

console.error('\n📋 Part C: a settings file still holding pr.handover.dir (E-4)');
{
  const g = await localPacket();
  try {
    const p = join(g.kgDir, 'settings.json');
    const s = JSON.parse(readFileSync(p, 'utf-8'));
    s.pr.handover = { dir: '.knowledge-graph/packets' };
    writeFileSync(p, JSON.stringify(s, null, 2));
    const r = g.kg(['pr', 'setup', '--check']);
    const lines = `${r.out}${r.errOut}`.split('\n').filter(l => l.includes('pr.handover.dir'));
    assert(lines.length === 1 && /info/.test(lines[0]), 'exactly one info line names pr.handover.dir', `${r.out}${r.errOut}`);
    const l = g.kg(['pr', 'lint']);
    assert(l.status !== 2 && l.status !== 4, 'kg pr lint still works with the key left in the file', `${l.status}: ${l.errOut}`);
  } finally { g.cleanup(); }
}

console.error('\n📋 Part D: this repository tracks no packet folder (R-8)');
{
  const tracked = spawnSync('git', ['ls-files', '--', 'knowledge-graph/.knowledge-graph/packets'], { cwd: REPO_ROOT, encoding: 'utf-8' }).stdout.trim();
  assert(tracked === '', 'git ls-files lists nothing under .knowledge-graph/packets/', tracked.split('\n').slice(0, 3).join('\n'));
  const ign = spawnSync('git', ['check-ignore', '-q', '.knowledge-graph/packets/x/packet.json'], { cwd: join(REPO_ROOT, 'knowledge-graph') }).status;
  assert(ign === 0, "the knowledge-graph folder's .gitignore ignores .knowledge-graph/packets/");
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
