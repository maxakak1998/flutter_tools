#!/usr/bin/env npx tsx
/**
 * PR flow sub-project 6: a hand-over folder judged with nothing from the author's machine (spec 9.5, 16.1).
 *   Part A (task A3): the Epic-file reader, pure.
 *   Part B (task B1): openHandover and kg pr lint --packet-dir on exported folders (scratch repos).
 *   Part C (task B3): kg pr gate --packet-dir, tests 14.5 row d (scratch repos).
 *   Part D (task B3): the built CLI in a fresh clone, no Ollama, no daemon, the hand-over committed
 *     in the change (amended into its one commit, or as a separate commit). Needs npm run build.
 * Usage: npx tsx scripts/pr-handover-test.ts [A|B|C|D]   (no argument: every part)
 */
import { loadTemplateSet, shippedTemplatesDir, type TemplateSet } from '../src/pr/templates.js';
import { renderEpicFile } from '../src/pr/export.js';
import { parseEpicFile, footerMismatch } from '../src/pr/handover.js';
import { sha256Hex } from '../src/pr/diff-hash.js';
import type { BeadRead } from '../src/pr/bead.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

function partA(): void {
  console.error('\n📋 Part A: the Epic-file reader (task A3)');
  const set = loadTemplateSet(shippedTemplatesDir(), 'shipped').set as TemplateSet;
  const roles = set.roles[set.set.bead];
  const title = 'Bulk invoice export';
  const description = '# Problem\nText for problem.\n\nA paragraph.\n---\nA rule inside the text.';
  const content = `${title}\n\n${description}`;
  const sha = sha256Hex(content);
  const bead: BeadRead = { ref: 'upcozm-fix0001', title, description, content, version: 3, contentSha256: sha, source: 'prompt', via: 'sync' };
  const packet = { scope: ['AC-1', 'BR-1'], related: [{ ref: 'upcozm-next001', relation: 'follows' as const, carries: ['AC-2', 'BR-2'] }, { ref: 'upcozm-side001', relation: 'related' as const, carries: [] as string[] }] };
  const text = renderEpicFile(roles, bead, packet, 'Related beads: upcozm-old0001 (fixes, confirmed by Kiet)');
  const r = parseEpicFile(text, roles);
  assert(r.problem === '' && r.bead !== null, 'a rendered Epic file parses', r.problem);
  assert(r.bead?.title === title && r.bead?.description === description && r.bead?.contentSha256 === sha, 'round trip: title, description (a --- inside kept) and the content hash', JSON.stringify(r.bead));
  assert(r.bead?.ref === 'upcozm-fix0001' && r.bead?.version === 3 && r.bead?.via === 'handover', 'footer: ref, version; via handover');
  assert(JSON.stringify(r.scope) === '["AC-1","BR-1"]' && JSON.stringify(r.carries) === '[{"ids":["AC-2","BR-2"],"ref":"upcozm-next001","relation":"follows"}]', 'footer: scope and carries; the related-beads line is not a carries line', JSON.stringify(r));
  assert(footerMismatch(r, packet) === null, 'footer agrees with the packet');
  assert(footerMismatch(r, { ...packet, scope: ['AC-1'] }) !== null && footerMismatch(r, { ...packet, related: [] }) !== null, 'footer differs from the packet: a reason');
  const bare = parseEpicFile(renderEpicFile(roles, { ...bead, description: '', content: title, contentSha256: sha256Hex(title) }, { scope: [], related: [] }), roles);
  assert(bare.bead?.content === title && bare.scope.length === 0 && footerMismatch(bare, { scope: [], related: [] }) === null, 'no description, no scope');
  assert(!text.includes('Approved:'), 'the footer has no Approved: line');
  const edited = parseEpicFile(text.replace('Text for problem.', 'Text for problem, reworded.'), roles);
  assert(edited.bead !== null && edited.bead.contentSha256 !== sha, 'an edited text gives another content hash');
  assert(parseEpicFile(text.replace(/^---$/gm, ''), roles).problem.includes('footer'), 'no --- line at all: a problem naming the footer');
  assert(parseEpicFile(`Wrong title\n\n${text.split('\n').slice(2).join('\n')}`, roles).problem.includes('title'), 'a first line that is not the title line: a problem');
  assert(parseEpicFile(text.replace(/^Bead: .*\n/m, ''), roles).problem.includes('Bead:'), 'a footer without its Bead: line: a problem');
  assert(parseEpicFile(text.replace(/\n/g, '\r\n'), roles).bead?.contentSha256 === sha, 'CRLF is read as LF');
}

import { cpSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacket, type GoodPacket } from './fixtures/pr-fixture.js';
import { runExport } from '../src/pr/export.js';
import { openHandover, runLintDir } from '../src/pr/handover.js';
import { readBead } from '../src/pr/bead.js';

const URL = 'https://gitlab.example/g/p/-/merge_requests/7';
const uf = (g: GoodPacket) => join(g.home, '.knowledge-graph', 'knowledge.json');
/** A ready (or draft) export of the fixture's packet; returns the hand-over folder. */
async function exportOk(g: GoodPacket, draft = false): Promise<string> {
  const ex = await runExport({ root: g.root, url: URL, draft, sessionId: '', userFile: uf(g), env: {} });
  if (ex.exitCode !== 0) throw new Error(`setup: export failed: ${ex.lines.join('; ')}`);
  return ex.dir;
}
const ids = (r: { violations: { rule: string }[] }) => r.violations.map(v => v.rule).join(',');
const editFile = (path: string, f: (s: string) => string) => writeFileSync(path, f(readFileSync(path, 'utf-8')));
let nVariant = 0;
/** A copy of a hand-over folder with one mutation, linted --complete. */
async function variant(g: GoodPacket, src: string, mutate: (dir: string) => void) {
  const dir = join(g.repo.tmp, `variant-${++nVariant}`);
  cpSync(src, dir, { recursive: true });
  mutate(dir);
  return runLintDir({ root: g.root, dir, complete: true });
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: openHandover and kg pr lint --packet-dir (task B1)');
  const g = await makeGoodPacket({ prefix: 'kg-pr-ho-b-' });
  try {
    const dir = await exportOk(g);
    const r = await runLintDir({ root: g.root, dir, complete: true });
    assert(r.exitCode === 0, 'a complete hand-over lints clean against its own diff', r.lines.join('; '));
    assert(r.info.some(l => l.includes('G2 G3 not judged')), 'G2 and G3: an info line', r.info.join('; '));
    const o = await openHandover({ root: g.root, dir });
    const bead = (await readBead(g.project(), g.beadRef, '')).bead;
    assert(!!o.model?.bead && o.model.bead.contentSha256 === bead?.contentSha256, 'the Epic file rebuilt (spec 9.5 step 3) gives the bead content hash');
    assert(o.handover?.ledgerDir === join(dir, 'ci') && o.model?.bead?.via === 'handover', 'runs come from ci/runs; the bead from the folder');
    const c = g.kg(['pr', 'lint', '--packet-dir', dir, '--complete']);
    assert(c.status === 0, 'kg pr lint --packet-dir DIR --complete: exit 0', c.out + c.errOut);
    const j = JSON.parse(g.kg(['pr', 'lint', '--packet-dir', dir, '--json']).out);
    assert(j.exit === 0 && Array.isArray(j.lines), '--json gives exit and lines');
    assert(g.kg(['pr', 'lint', '--packet-dir', dir, '--packet', g.id]).status === 2, '--packet with --packet-dir: exit 2');

    const edDir = join(g.repo.tmp, 'edited-epic');
    cpSync(dir, edDir, { recursive: true });
    editFile(join(edDir, 'EPIC.md'), s => s.replace('Text for problem.', 'Text for problem, reworded.'));
    const gr = await runGateDir({ root: g.root, dir: edDir });
    assert(gr.violations.some(x => x.rule === 'S5' && x.reason.includes('edited')), 'an Epic file edited after the export: the CI gate gives S5 (edited)', gr.lines.join('; '));
    let v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => s.replace(`Bead: ${g.beadRef}`, 'Bead: upcozm-else000')));
    assert(v.violations.some(x => x.rule === 'B1' && x.reason.includes('footer names bead upcozm-else000')), 'a footer naming another bead: B1', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => s.replace(/^---$/gm, '')));
    assert(v.violations.some(x => x.rule === 'B1' && x.reason.includes('footer')), 'an Epic file without its footer: B1', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'EPIC.md'), s => `${s}This change delivers: AC-1\n`));
    assert(ids(v) === 'B3' && v.violations[0].reason.includes('footer'), 'footer scope differs from ci/packet.json: B3', v.lines.join('; '));
    v = await variant(g, dir, d => { const f = readdirSync(join(d, 'ci', 'runs'))[0]; editFile(join(d, 'ci', 'runs', f), s => s.replace(/"exit_code":\s*0/, '"exit_code": 1')); });
    assert(v.violations.some(x => x.rule === 'X3'), 'an edited run record in ci/runs: X3', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'ci', 'packet.json'), s => s.replace(/"roles_hash": "sha256:[0-9a-f]+"/, `"roles_hash": "sha256:${'0'.repeat(64)}"`)));
    assert(v.exitCode === 4 && v.lines[0].startsWith('K2'), 'ci/packet.json written with other roles: K2, exit 4', v.lines.join('; '));
    v = await variant(g, dir, d => editFile(join(d, 'ci', 'packet.json'), s => s.replace('"mode": "full"', '"mode": "hotfix"')));
    assert(v.exitCode === 0 && v.info.includes(`info: packet ${g.id} was a hotfix packet; it now needs every file (decision 311b346c)`), 'an old hotfix hand-over opens as full, with the info line', v.lines.join('; ') + ' / ' + v.info.join('; '));
    v = await variant(g, dir, d => writeFileSync(join(d, 'ci', 'packet.json'), '{ not json'));
    assert(v.exitCode === 2, 'ci/packet.json does not parse: exit 2', v.lines.join('; '));
    v = await runLintDir({ root: g.root, dir: join(g.repo.tmp, 'no-such-folder'), complete: true });
    assert(v.exitCode === 1 && v.lines[0].startsWith('S0 packet: no hand-over'), 'no ci/packet.json: S0, exit 1', v.lines.join('; '));
  } finally { g.cleanup(); }
}

import { existsSync, mkdirSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { gitc, commitAll, GIT_ENV } from './fixtures/pr-git.js';
import { withRefs, writeCurrentVerdict, injectRun, writeBead } from './fixtures/pr-fixture.js';
import { readPacket, writePacket } from '../src/pr/packet-store.js';
import { runGateDir } from '../src/pr/gate.js';
import { diffHash, shortHash } from '../src/pr/diff-hash.js';

const REPO_ROOT = fileURLToPath(new globalThis.URL('..', import.meta.url)); // `URL` is shadowed by the MR address constant above

async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr gate --packet-dir (task B3, tests 14.5 row d)');
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c1-' });
    try {
      const dir = await exportOk(g);
      let r = await runGateDir({ root: g.root, dir });
      assert(r.exitCode === 0 && r.lines.length === 0, 'a complete hand-over against its own diff: exit 0', r.lines.join('; '));
      assert(r.info.some(l => l.startsWith('info: not judged from a hand-over')), 'the checks CI cannot make are named in one info line', r.info.join(' / '));
      const before = shortHash(diffHash(g.root, 'origin', g.target).hash);
      writeFileSync(join(g.root, 'lib', 'late.dart'), 'void late() {}\n');
      commitAll(g.root, withRefs('late change', g.beadRef));
      const after = shortHash(diffHash(g.root, 'origin', g.target).hash);
      r = await runGateDir({ root: g.root, dir });
      const e2 = r.lines.filter(l => l.startsWith('E2 '));
      assert(r.exitCode === 1 && e2.length > 0 && e2.every(l => l.includes(before) && l.includes(after)), 'a commit after the hand-over: E2 with both hashes', r.lines.join('\n'));
      r = await runGateDir({ root: g.root, dir, head: 'HEAD~1' });
      assert(r.exitCode === 0, '--head names the change head: the hand-over matches it again', r.lines.join('; '));
      const c = g.kg(['pr', 'gate', '--packet-dir', dir, '--base', 'origin/main', '--head', 'HEAD~1', '--json']);
      const j = JSON.parse(c.out);
      assert(c.status === 0 && j.exit === 0, 'the CLI with --head and --json', c.out + c.errOut);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c2-' });
    try {
      const p = readPacket(g.dir);
      p.gate_bypass.push({ at: '2026-12-09T10:00:00Z', kind: 'hook', reason: 'hook misread a heredoc', command: 'gh pr create', diff_hash: diffHash(g.root, 'origin', g.target).hash });
      writePacket(g.dir, p);
      await g.resync();
      const r = await runGateDir({ root: g.root, dir: await exportOk(g) });
      assert(r.exitCode === 0 && r.info.includes('info: S4 packet.json: the hook was bypassed on 2026-12-09 ("hook misread a heredoc"); the full gate above judged the change'), 'a recorded hook bypass on a complete packet: exit 0 with the S4 info line', r.lines.join('; ') + ' / ' + r.info.join(' / '));
    } finally { g.cleanup(); }
  }
  {
    const gate = { require_validation: true, accepted_status: ['pass'], require_bead_ref: true };
    const cases: Array<[{ key: string; layer: string }, string]> = [[{ key: 'pr.runners.claude', layer: 'local' }, 'V3'], [{ key: 'agents.launchers.claude', layer: 'user' }, '']];
    for (const [ov, want] of cases) {
      const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c4-', shared: { gate } });
      try {
        await writeCurrentVerdict(g, { overrides: [ov] });
        const dir = await exportOk(g);
        assert(existsSync(join(dir, 'ci', 'verdict.json')), `setup (${ov.key}): ci/verdict.json written`);
        const r = await runGateDir({ root: g.root, dir });
        if (want) assert(r.exitCode === 1 && ids(r) === 'V3', 'a verdict made with a local runner: V3 in CI', r.lines.join('; '));
        else assert(r.exitCode === 0 && r.info.some(l => l.startsWith('info: V3 verdict.json: launcher agents.launchers.claude')), 'a verdict with a user launcher: an info line only', r.lines.join('; ') + ' / ' + r.info.join(' / '));
      } finally { g.cleanup(); }
    }
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c5-', shared: { gate } });
    try {
      const r = await runGateDir({ root: g.root, dir: await exportOk(g, true) });
      assert(r.violations.some(v => v.rule === 'V1'), 'Validation required and no verdict handed over: V1', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-c6-', scope: ['AC-1', 'BR-1'] });
    try {
      const r = await runGateDir({ root: g.root, dir: await exportOk(g, true) });
      assert(r.violations.some(v => v.rule === 'B4'), 'a scoped packet without carries: B4', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
}

async function partD(): Promise<void> {
  console.error('\n📋 Part D: a fresh clone, no Ollama, no daemon, the hand-over committed in the change (task B3)');
  const dist = join(REPO_ROOT, 'dist', 'cli.js');
  if (!existsSync(dist)) { assert(false, 'dist/cli.js exists (run npm run build first)'); return; }
  for (const style of ['amend', 'separate'] as const) {
    const g = await makeGoodPacket({ prefix: `kg-pr-ho-d-${style}-`, shared: { handover: { dir: '.knowledge-graph/reports/pr' } } });
    try {
      const featureSha = gitc(g.root, 'rev-parse', 'HEAD');
      const rel = `.knowledge-graph/reports/pr/${g.id}`;
      const dir = await exportOk(g);
      assert(dir === join(g.root, rel), `${style}: the export wrote the tracked folder`, dir);
      gitc(g.root, 'add', rel);
      if (style === 'amend') gitc(g.root, 'commit', '-q', '--amend', '--no-edit');
      else gitc(g.root, 'commit', '-q', '-m', 'hand-over');
      gitc(g.root, 'push', '-q', '-f', 'origin', g.branch);
      const clone = join(g.repo.tmp, `clone-${style}`);
      gitc(g.repo.tmp, 'clone', '-q', '--branch', g.branch, g.repo.origin, clone);
      const home = join(g.repo.tmp, `ci-home-${style}`);
      mkdirSync(home, { recursive: true });
      const env = { PATH: process.env.PATH ?? '', HOME: home, OLLAMA_URL: 'http://127.0.0.1:9', KG_SETTINGS: '', ...GIT_ENV };
      const run = (d: string) => spawnSync('node', [dist, 'pr', 'gate', '--packet-dir', d, '--base', 'origin/main'], { cwd: clone, encoding: 'utf-8', env });
      const r = run(rel);
      assert(r.status === 0, `${style}: kg pr gate --packet-dir passes in a fresh clone with Ollama's URL on a closed port`, (r.stdout ?? '') + (r.stderr ?? ''));
      assert(!existsSync(join(clone, '.knowledge-graph', 'daemon.port')) && !existsSync(join(clone, '.knowledge-graph', 'daemon.pid')) && !existsSync(join(clone, '.knowledge-graph', 'state')), `${style}: no daemon started, no state/ written`);
      if (style === 'amend') {
        const ev = readFileSync(join(clone, rel, 'EVIDENCE.md'), 'utf-8');
        assert(ev.includes(featureSha) && gitc(clone, 'rev-parse', 'HEAD') !== featureSha, 'amend: the evidence names the pre-amend commit and the gate still passes (diff hash, never commit id)');
      } else {
        assert((r.stderr ?? '').includes('changes only KG data paths'), 'separate: the hand-over commit without a trailer is a B5 info line', r.stderr ?? '');
      }
      const none = run('.knowledge-graph/reports/pr/none');
      assert(none.status === 1 && (none.stdout ?? '').startsWith('S0 packet: no hand-over'), `${style}: no hand-over folder: S0, exit 1`, (none.stdout ?? '') + (none.stderr ?? ''));
    } finally { g.cleanup(); }
  }
}

import { symlinkSync, rmSync, mkdtempSync, realpathSync } from 'fs';
import { recordId } from '../src/pr/evidence.js';
import { tmpdir } from 'os';
import { commitIsKgDataOnly } from '../src/pr/lint.js';
import { makeRepo } from './fixtures/pr-git.js';

/** Review fixes of sub-project 6: handed_over in CI, secret warning, B5 from the top level, --base, symlinks, the job script. */
async function partE(): Promise<void> {
  console.error('\n📋 Part E: review fixes (MED-1, MED-2, LOW-4, LOW-5, LOW-6, LOW-7)');
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-e1-' });
    try {
      const ready = await exportOk(g);
      assert((await runGateDir({ root: g.root, dir: ready })).exitCode === 0, 'setup: the ready hand-over passes');
      const slot = readdirSync(ready).filter(n => n.endsWith('.md') && n !== 'EPIC.md' && n !== 'EVIDENCE.md')[0];
      let v = await variant(g, ready, d => editFile(join(d, slot), s => `${s}\nA line added after the export.\n`));
      let r = await runGateDir({ root: g.root, dir: join(g.repo.tmp, `variant-${nVariant}`) });
      assert(r.violations.some(x => x.rule === 'S5' && x.reason.includes('edited')), 'MED-1: a slot edited after the export: S5', r.lines.join('; '));
      void v;
      await variant(g, ready, d => editFile(join(d, 'ci', 'packet.json'), s => s.replace(/("ready": \{[^}]*"diff_hash": ")sha256:[0-9a-f]+/, `$1sha256:${'1'.repeat(64)}`)));
      r = await runGateDir({ root: g.root, dir: join(g.repo.tmp, `variant-${nVariant}`) });
      assert(r.violations.some(x => x.rule === 'S5' && x.reason.includes('diff')), 'MED-1: ready.diff_hash differs from the change: S5', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-e2-' });
    try {
      const r = await runGateDir({ root: g.root, dir: await exportOk(g, true) });
      assert(r.violations.some(x => x.rule === 'S5' && x.reason.includes('draft')), 'MED-1: a draft hand-over: S5', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    // X4 applies to the runs shipped in the hand-over folder (AC-3)
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-x4-' });
    try {
      // export refuses such a run itself, so a clean hand-over is exported and its shipped records are rewritten
      const dir = join(g.repo.tmp, 'x4-handover');
      cpSync(await exportOk(g), dir, { recursive: true });
      const runs = join(dir, 'ci', 'runs');
      for (const f of readdirSync(runs).filter(n => n.endsWith('.json'))) {
        const rec = JSON.parse(readFileSync(join(runs, f), 'utf-8')) as Record<string, unknown>;
        const oldId = String(rec.id);
        rec.command = '/usr/bin/true';
        rec.id = recordId(rec);
        rmSync(join(runs, f));
        writeFileSync(join(runs, `${rec.id}.json`), `${JSON.stringify(rec, null, 2)}\n`);
        for (const md of readdirSync(dir).filter(n => n.endsWith('.md'))) editFile(join(dir, md), s => s.split(oldId).join(String(rec.id)));
      }
      const gate = await runGateDir({ root: g.root, dir });
      assert(gate.violations.some(x => x.rule === 'X4' && x.reason.includes('machine path')), 'gate --packet-dir: a shipped run with an absolute command fails X4', gate.lines.join('; '));
      const lintRun = await runLintDir({ root: g.root, dir, complete: true });
      assert(lintRun.violations.some(x => x.rule === 'X4' && x.reason.includes('machine path')), 'lint --packet-dir: the same X4 line', lintRun.lines.join('; '));
      const cli = g.kg(['pr', 'gate', '--packet-dir', dir, '--base', 'origin/main']);
      assert(cli.status === 1 && (cli.out + cli.errOut).includes('X4'), 'kg pr gate --packet-dir: exit 1 naming X4', cli.out + cli.errOut);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-e3-' });
    try {
      const clean = await runExport({ root: g.root, url: URL, draft: false, sessionId: '', userFile: uf(g), env: {} });
      assert(!clean.info.some(l => l.includes('secret')), 'MED-2: a clean run ledger: no secret warning', clean.info.join('; '));
      await g.capture(['EV-1'], ['make', 'gate', 'API_KEY=abcdef123456']);
      await g.resync();
      const ex = await runExport({ root: g.root, url: URL, draft: false, sessionId: '', userFile: uf(g), env: {} });
      const ids = readdirSync(join(g.dir, 'runs')).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(g.dir, 'runs', n), 'utf-8')) as { id: string; command?: string }).filter(x => (x.command ?? '').includes('API_KEY'));
      assert(ids.length === 1 && ex.info.some(l => l.includes('secret') && l.includes(ids[0].id)), 'MED-2: a run command that looks like a secret: a warning naming the run id', ex.info.join('; '));
    } finally { g.cleanup(); }
  }
  {
    const repo = makeRepo('kg-pr-ho-e4-');
    try {
      const proj = join(repo.root, 'proj');
      mkdirSync(join(proj, '.knowledge-graph', 'reports', 'pr', 'x'), { recursive: true });
      mkdirSync(join(proj, '.knowledge-graph', 'sync', 'chunks'), { recursive: true });
      mkdirSync(join(proj, 'lib'), { recursive: true });
      const sha = (f: () => void, msg: string) => { f(); return commitAll(repo.root, msg); };
      const onlyData = sha(() => writeFileSync(join(proj, '.knowledge-graph', 'reports', 'pr', 'x', 'a.md'), 'a\n'), 'data only');
      const withOutside = sha(() => { writeFileSync(join(proj, '.knowledge-graph', 'reports', 'pr', 'x', 'b.md'), 'b\n'); writeFileSync(join(repo.root, 'outside.txt'), 'x\n'); }, 'data and a file outside the project');
      const withCode = sha(() => { writeFileSync(join(proj, '.knowledge-graph', 'sync', 'chunks', 'c.json'), '{}\n'); writeFileSync(join(proj, 'lib', 'a.dart'), 'void a() {}\n'); }, 'data and code');
      const outsideOnly = sha(() => writeFileSync(join(repo.root, 'outside2.txt'), 'y\n'), 'outside only');
      assert(commitIsKgDataOnly(proj, onlyData) === true, 'LOW-4: a commit of KG data paths only: skipped');
      assert(commitIsKgDataOnly(proj, withOutside) === false, 'LOW-4: KG data plus a file outside the project: judged');
      assert(commitIsKgDataOnly(proj, withCode) === false, 'LOW-4: KG data plus code: judged');
      assert(commitIsKgDataOnly(proj, outsideOnly) === false, 'LOW-4: a commit outside the project: judged');
    } finally { repo.cleanup(); }
  }
  {
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-e5-' });
    try {
      const dir = await exportOk(g);
      const c = g.kg(['pr', 'gate', '--packet-dir', dir]);
      assert(c.status === 2 && (c.out + c.errOut).includes('--base'), 'LOW-6: kg pr gate --packet-dir without --base: exit 2 and a usage line', c.out + c.errOut);
      const ok = g.kg(['pr', 'gate', '--packet-dir', dir, '--base', 'origin/main']);
      assert(ok.status === 0, 'LOW-6: with --base it runs', ok.out + ok.errOut);
      const secret = join(g.repo.tmp, 'outside-packet.json');
      writeFileSync(secret, readFileSync(join(dir, 'ci', 'packet.json')));
      const v1 = await variant(g, dir, d => { rmSync(join(d, 'ci', 'packet.json')); symlinkSync(secret, join(d, 'ci', 'packet.json')); });
      assert(v1.exitCode === 2 && v1.lines.join(' ').includes('symlink'), 'LOW-7: a symlinked file in the folder: refused, exit 2', v1.lines.join('; '));
      const link = join(g.repo.tmp, 'link-folder');
      symlinkSync(dir, link);
      const v2 = await runLintDir({ root: g.root, dir: link, complete: true });
      assert(v2.exitCode === 2 && v2.lines.join(' ').includes('symlink'), 'LOW-7: a symlinked folder: refused, exit 2', v2.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    const doc = readFileSync(join(REPO_ROOT, 'docs', 'pr-ci-gate.md'), 'utf-8');
    const script = (/<!-- kg-pr-ci-gate:start -->\n```sh\n([\s\S]*?)```\n<!-- kg-pr-ci-gate:end -->/.exec(doc) ?? [])[1] ?? '';
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'kg-pr-ho-e6-')));
    try {
      writeFileSync(join(tmp, 'job.sh'), script);
      assert(script.length > 0 && spawnSync('sh', ['-n', join(tmp, 'job.sh')]).status === 0, 'LOW-5: the job script parses (sh -n)');
      assert(script.includes('set -f') && /IFS=/.test(script), 'LOW-5: set -f and a newline IFS around the folder loop');
      assert(/HANDOVER_DIR=\$\{HANDOVER_DIR%\//.test(script), 'LOW-5: a trailing slash of HANDOVER_DIR is stripped');
      assert(!/\|\| rc=1/.test(script) && /\$\?/.test(script), 'LOW-5: exit codes 2 and 4 stay distinct (not collapsed to 1)');
      assert(doc.includes('KG_REF') && doc.includes('KG=/tmp/kg/knowledge-graph') && doc.includes('knowledge-graph/` subfolder'), 'MED-3: the KG package path and a required KG_REF pin');
      assert(/required/i.test(doc) && /allow_failure/.test(doc) && /ci\.skip/.test(doc), 'LOW-5: the doc says the job must be required (allow_failure, ci.skip)');
      assert(/secret/i.test(doc), 'MED-2: the doc warns about secrets in ci/runs');
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  {
    // EV-2 (epic-citations-at-base): the target deletes a file after the branch was made and the change deletes it too;
    // the Epic cites it. The Epic is read at merge-base(head, base), where the file exists, not at the given base or the head.
    const g = await makeGoodPacket({ prefix: 'kg-pr-ho-e7-' });
    try {
      gitc(g.root, 'rm', '-q', 'README.md');
      commitAll(g.root, withRefs('the change deletes README', g.beadRef));
      const chunk = join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`);
      const content: string = JSON.parse(readFileSync(chunk, 'utf-8')).content;
      writeBead(g.kgDir, g.beadRef, 'Bulk invoice export', content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', 'Only accessible invoices can be exported. `file:README.md`'), 1, 'Kiet');
      await g.capture(['EV-1', 'EV-3'], ['make', 'gate', 'TEST=test/export_test.dart']);
      await g.capture(['EV-2', 'EV-4', 'EV-5'], ['make', 'gate']);
      await g.resync();
      const dir = await exportOk(g, true);
      commitAll(g.root, withRefs('kg data of the packet', g.beadRef)); // the bead file is tracked; a KG-data-only commit leaves the diff alone
      gitc(g.root, 'checkout', '-q', 'main');
      gitc(g.root, 'rm', '-q', 'README.md');
      commitAll(g.root, 'the target deletes README after the branch was made');
      gitc(g.root, 'push', '-q', 'origin', 'main');
      gitc(g.root, 'checkout', '-q', g.branch);
      const c = g.kg(['pr', 'gate', '--packet-dir', dir, '--base', 'origin/main']);
      assert(!(c.out + c.errOut).includes('X1 EPIC.md'), 'EV-2: a moved target: the Epic is read at the merge base, no X1 EPIC.md', c.out + c.errOut);
    } finally { g.cleanup(); }
  }
}

const only = process.argv[2];
async function main(): Promise<void> {
  if (!only || only === 'A') partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  if (!only || only === 'D') await partD();
  if (!only || only === 'E') await partE();
  // <parts>
}
main().catch(e => { console.error(e); failed++; }).finally(() => {
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
