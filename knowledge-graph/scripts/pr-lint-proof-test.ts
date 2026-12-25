#!/usr/bin/env npx tsx
/**
 * The linter, part 3 of 3: proof commands (X4), run-output citations, short packets, attached files and the Epic's
 * citations at the merge base. See pr-lint-test.ts; shared helpers: fixtures/pr-lint-helpers.ts.
 */
import { readFileSync, writeFileSync, unlinkSync, mkdirSync, mkdtempSync, rmSync, realpathSync, symlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { attachFile, loadLedger } from '../src/pr/evidence.js';
import { readPacket, packetsDir } from '../src/pr/packet-store.js';
import { makeGoodPacketCopy, makePrProject, writeBead, withRefs, injectRun, type GoodPacket } from './fixtures/pr-fixture.js';
import { shippedTemplatesDir } from '../src/pr/templates.js';
import { commitAll, gitc, makeRepo } from './fixtures/pr-git.js';
import { spawnSync } from 'child_process';
import { type LintRun } from '../src/pr/lint.js';
import { assert, lint, reprove, ids, edit, finish } from './fixtures/pr-lint-helpers.js';
import { writeExe } from './fixtures/exe.js';
import { hasRule } from './fixtures/rule-id.js';

// LOW-6: X4 cannot decide -> info, not violation
{
  const check = async (name: string, argv: string[] | null, makefile: string, expectViolation: boolean, expectInfo: boolean) => {
    const g = await makeGoodPacketCopy();
    try {
      // a path leading outside the repository cannot be recorded any more: such a record is written straight to the ledger
      if (argv && argv[0].startsWith('/')) await injectRun(g, argv.join(' '));
      else if (argv) { await g.capture(['EV-1', 'EV-2', 'EV-3', 'EV-4', 'EV-5'], argv, true); await g.resync(); }
      // X4 reads the Makefile at the head of the change, so the Makefile under test is committed
      writeFileSync(join(g.root, 'Makefile'), makefile);
      commitAll(g.root, withRefs('makefile', g.beadRef));
      const r = await lint(g);
      const x4 = r.violations.filter(v => v.rule === 'X4');
      assert(expectViolation ? x4.length > 0 : x4.length === 0, `LOW-6: ${name}`, r.lines.join('; '));
      if (expectInfo) assert(r.info.some(l => l.startsWith('info: X4')), `LOW-6: ${name} gives an info line`, r.info.join('; '));
    } finally { g.cleanup(); }
  };
  await check('make -C is not decided', ['make', '-C', '.', 'gate'], 'gate:\n\t@echo\n', false, true);
  await check('make -f is not decided', ['make', '-f', 'Makefile', 'gate'], 'gate:\n\t@echo\n', false, true);
  await check('a Makefile with include is not decided', null, 'include other.mk\n', false, true);
  await check('an absolute command path is an X4 violation', ['/usr/bin/true'], 'gate:\n\t@echo\n', true, false);
  await check('`lint gate:` counts as the gate target', null, 'lint gate:\n\t@echo\n', false, false);
  await check('a missing plain target is still X4', null, 'gates:\n\t@echo\n', true, false);
}

// EV-6 (R-5): a `file:` citation printed by a run is copied into the test-result section and is not judged; the same one in the notes is
{
  const g = await makeGoodPacketCopy();
  try {
    await injectRun(g, 'make gate', { tail: 'see file:lib/nothere.dart' });
    assert(readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8').includes('file:lib/nothere.dart'), 'EV-6: the run output tail is copied into EVIDENCE.md');
    let r = await lint(g);
    assert(!r.violations.some(v => v.rule === 'X1'), 'EV-6: a file: citation of a missing path inside the copied run output gives no X1 line', r.lines.join('; '));
    edit(g, 'EVIDENCE.md', s => s.replace(/## 5\. Notes\n/, '## 5. Notes\nSee `file:lib/nothere.dart`.\n')); await g.resync();
    r = await lint(g);
    assert(r.violations.filter(v => v.rule === 'X1').length === 1, 'EV-6: the same citation in the notes is still X1', r.lines.join('; '));
  } finally { g.cleanup(); }
}

// Proof commands (EV-2): X4 judges every cited run's command at the head, from its text and the head tree only
{
  const x4 = (r: LintRun) => r.violations.filter(v => v.rule === 'X4');
  const commit = (g: GoodPacket, msg: string) => commitAll(g.root, withRefs(msg, g.beadRef));
  const bad: Array<[string, string, string, ((g: GoodPacket) => void) | null]> = [
    ['an absolute path', '/usr/bin/true', 'machine path', null],
    ['a path leaving the repository', 'bash ../outside/x.sh', 'machine path', null],
    ['a committed symbolic link to /tmp', 'bash link-out/x.sh', 'symbolic link', g => { symlinkSync('/tmp', join(g.root, 'link-out')); commit(g, 'link'); }],
  ];
  for (const [name, cmd, why, prep] of bad) {
    const g = await makeGoodPacketCopy();
    try {
      if (prep) { prep(g); await reprove(g); }
      const id = await injectRun(g, cmd);
      const r = await lint(g);
      assert(x4(r).length === 1 && x4(r)[0].item === id && x4(r)[0].reason.includes(why) && x4(r)[0].reason.includes(cmd.split(' ').pop() as string) && (x4(r)[0].fix ?? '').includes('commit the script'), `X4: ${name} fails with the piece and the reason`, r.lines.join('; '));
      const gate = g.kg(['pr', 'gate']);
      assert(gate.status !== 0 && hasRule(gate.out + gate.errOut, 'X4'), `gate: ${name} fails X4`, gate.out + gate.errOut);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacketCopy();
    try {
      await injectRun(g, 'node dist/cli.js');
      const without = x4(await lint(g)).map(v => v.reason);
      mkdirSync(join(g.root, 'dist'), { recursive: true }); writeFileSync(join(g.root, 'dist', 'cli.js'), '1\n');
      const withFile = x4(await lint(g)).map(v => v.reason);
      assert(without.length === 0 && JSON.stringify(without) === JSON.stringify(withFile), 'X4: the same record gives the same lines with and without an ignored file of that name on disk', `${without} / ${withFile}`);
    } finally { g.cleanup(); }
  }
  {
    const g = await makeGoodPacketCopy();
    try {
      mkdirSync(join(g.root, 'scripts'), { recursive: true });
      writeFileSync(join(g.root, 'scripts', 'x.sh'), 'echo x\n'); writeFileSync(join(g.root, 'scripts', 'x-test.ts'), 'console.log(1)\n');
      commit(g, 'scripts'); await reprove(g);
      for (const cmd of ['bash scripts/x.sh', 'ls scripts/', 'npx tsx scripts/x-test.ts']) {
        await injectRun(g, cmd);
        assert(x4(await lint(g)).length === 0, `X4: a committed script, folder or test passes: ${cmd}`);
      }
      await injectRun(g, 'bash scripts/x.sh');
      unlinkSync(join(g.root, 'scripts', 'x.sh')); commit(g, 'drop the script');
      const r = await lint(g);
      assert(r.violations.some(v => v.rule === 'E2'), 'a script deleted after the run changes the diff: E2 reports the run as stale', r.lines.join('; '));
    } finally { g.cleanup(); }
  }
  {
    // E-3: a project in a repository subfolder judges paths against the top level
    const pcMod = await import('../src/pr/proof-command.js').catch(() => null);
    const repo = makeRepo('kg-pr-sub-');
    try {
      mkdirSync(join(repo.root, 'proj'), { recursive: true }); mkdirSync(join(repo.root, 'tools'), { recursive: true });
      writeFileSync(join(repo.root, 'tools', 'x.sh'), 'echo x\n'); writeFileSync(join(repo.root, 'proj', 'a.txt'), 'a\n');
      commitAll(repo.root, 'sub');
      const judge = (words: string[]) => pcMod?.checkProofCommand({ mode: 'lint', root: join(repo.root, 'proj'), head: 'HEAD', words }) ?? null;
      assert(judge(['bash', '../tools/x.sh'])?.length === 0, 'a project in a subfolder accepts bash ../tools/x.sh (committed above the project)');
      const above = judge(['bash', '../../x.sh']);
      assert(above?.length === 1 && above[0].reason.includes('machine path'), 'a path above the top level is a machine path');
    } finally { repo.cleanup(); }
  }
}

// Proof commands, code review findings (EV-6)
{
  const x4 = (r: LintRun) => r.violations.filter(v => v.rule === 'X4');
  const pcMod = await import('../src/pr/proof-command.js').catch(() => null);
  {
    const g = await makeGoodPacketCopy();
    try {
      await injectRun(g, 'sh -c "unterminated');
      const r: LintRun | null = await lint(g).catch(() => null);
      assert(!!r && x4(r).length === 1 && x4(r)[0].reason.includes('cannot be split'), 'X4: a command splitCommand cannot split is one X4 line, never a crash', r ? r.lines.join('; ') : 'lint threw');
    } finally { g.cleanup(); }
  }
  {
    const repo = makeRepo('kg-pr-head-');
    try {
      const res = pcMod?.checkProofCommand({ mode: 'lint', root: repo.root, head: '0'.repeat(40), words: ['bash', 'x.sh'] }) ?? null;
      assert(res?.length === 1 && `${res[0].piece} ${res[0].reason}`.includes('is not available') && `${res[0].piece} ${res[0].reason}`.includes('0000000'), 'a head that is not available is one problem, not a pass', JSON.stringify(res));
    } finally { repo.cleanup(); }
  }
  {
    // an ignored, uncommitted symbolic link on disk changes nothing: lint reads the head tree only
    const g = await makeGoodPacketCopy();
    try {
      writeFileSync(join(g.root, '.gitignore'), 'link-out\n'); commitAll(g.root, withRefs('ignore', g.beadRef)); await reprove(g);
      await injectRun(g, 'bash link-out/x.sh');
      const without = x4(await lint(g)).map(v => v.reason);
      symlinkSync('/tmp', join(g.root, 'link-out'));
      const withLink = x4(await lint(g)).map(v => v.reason);
      assert(without.length === 0 && JSON.stringify(without) === JSON.stringify(withLink), 'X4: an ignored uncommitted symbolic link on disk adds no X4 line', `${without} / ${withLink}`);
    } finally { g.cleanup(); }
  }
  {
    // one head-tree read per lint: a command of 60 path words costs a fixed number of git processes for X4
    const g = await makeGoodPacketCopy();
    const wrap = join(g.repo.tmp, 'gitwrap'); const log = join(g.repo.tmp, 'git.log');
    const realGit = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf-8' }).stdout.trim();
    const oldPath = process.env.PATH;
    try {
      mkdirSync(wrap, { recursive: true });
      writeExe(join(wrap, 'git'), `#!/bin/sh\necho "$@" >> "${log}"\nexec "${realGit}" "$@"\n`);
      rmSync(log, { force: true }); // the warm-up run of writeExe logged its call
      const words = Array.from({ length: 60 }, (_, i) => `d${i}/e${i}/f${i}.txt`).join(' ');
      await injectRun(g, `bash scripts/x.sh ${words}`);
      process.env.PATH = `${wrap}:${oldPath}`;
      await lint(g);
      const n = readFileSync(log, 'utf-8').split('\n').filter(l => /\b(ls-tree|cat-file)\b/.test(l) || /\bshow\b.*(Makefile|package\.json)$/.test(l)).length;
      assert(n <= 6, `X4: a command of 60 path words reads the head with at most 6 git processes (got ${n})`, String(n));
    } finally { process.env.PATH = oldPath; g.cleanup(); }
  }
}

// U4b: a short packet. Placeholders fail P3 (the short text is a P3 source, in the packet files and in the bead);
// once every placeholder is filled, the failing-test proof is captured and the tasks are ticked, `lint --complete` is clean.
{
  const fx = makePrProject();
  try {
    const fill = (s: string) => s.replace(/<[^<>\n]+>/g, 'Concrete text.');
    const rulesOf = (out: string) => [...new Set([...out.matchAll(/^([A-Z]\d+) /gm)].map(m => m[1]))];
    gitc(fx.root, 'checkout', '-q', '-b', 'fix/quick');
    writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void exportInvoices() { /* fixed */ }\n');
    commitAll(fx.root, withRefs('fix', 'upcozm-short01'));
    const epic = readFileSync(join(shippedTemplatesDir(), 'short', 'EPIC.md'), 'utf-8');
    const epicBody = epic.slice(epic.indexOf('\n') + 1);
    writeBead(fx.kgDir, 'upcozm-short01', 'Export crash', epicBody, 1);
    assert(fx.kg(['pr', 'new', 'quick', '--bead', 'upcozm-short01', '--short']).status === 0, 'short packet: kg pr new --short');
    const dir = join(packetsDir(fx.kgDir), 'quick');
    const before = fx.kg(['pr', 'lint', '--complete']);
    const bRules = rulesOf(before.out);
    assert(before.status === 1 && bRules.includes('P3') && before.out.includes('P3 EPIC.md') && before.out.includes('P3 TODO.md') && before.out.includes('P3 OUTPUT.md') && before.out.includes('P3 EVIDENCE.md'), 'short packet with placeholders: P3 in the bead and in every file', before.out);
    writeBead(fx.kgDir, 'upcozm-short01', 'Export crash', fill(epicBody), 1);
    for (const f of ['TODO.md', 'OUTPUT.md']) {
      let t = fill(readFileSync(join(dir, f), 'utf-8'));
      if (f === 'OUTPUT.md') t = t.replace('- [ ] [R-1]', '- [x] [R-1]').replace('- [ ] [EV-1] Concrete text.', '- [ ] [EV-1] Fix test `test:test/export_test.dart::exports selected invoices`');
      writeFileSync(join(dir, f), t);
    }
    writeFileSync(join(dir, 'ACCOUNT.md'), fill(readFileSync(join(dir, 'ACCOUNT.md'), 'utf-8')).replace(/(## Risks\n)[^\n]*\n/, '$1None.\n')); // a risk text must name its ruling, so the filled account has none
    assert(fx.kg(['pr', 'tick', 'T-1.1']).status !== 0, 'short packet: T-1.1 (E-1, EV-1) is refused before the proof exists');
    assert(fx.kg(['pr', 'tick', 'T-1.2']).status !== 0, 'short packet: T-1.2 (R-1, EV-1) is refused before the proof exists');
    assert(fx.kg(['pr', 'tick', 'T-1.3']).status !== 0, 'short packet: T-1.3 (EV-1) is refused before the proof exists');
    assert(fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'make', 'gate', 'TEST=test/export_test.dart']).status === 0, 'short packet: the proof run is recorded');
    assert(fx.kg(['pr', 'evidence', 'sync']).status === 0, 'short packet: evidence sync');
    assert(['T-1.1', 'T-1.2', 'T-1.3'].every(t => fx.kg(['pr', 'tick', t]).status === 0), 'short packet: every task ticks once the proof passes');
    const after = fx.kg(['pr', 'lint', '--complete']);
    assert(after.status === 0 && !/^[A-Z]\d+ /m.test(after.out), 'a filled short packet: lint --complete has no violation (no C, E3, P3, X)', after.out);
    // what remains is info only: P4 (a stamped file edited since), "step beads not synced" (the fixture has no session id),
    // the bead read from the sync folder, the bead edited after the packet was written (this test filled it in), and the
    // boundaries gate's one off line (the fixture has a docs folder and no modules.import_graph setting)
    const infos = after.errOut.split('\n').filter(l => l.startsWith('info:')).filter(l => !/^info: (P4 |step beads not synced|bead read from the sync folder|bead content changed|boundaries check off: no modules\.import_graph setting)/.test(l));
    assert(infos.length === 0, 'a filled short packet: only the P4, step-sync, bead-read, bead-changed and boundaries-off info lines remain', infos.join('; '));
  } finally { fx.cleanup(); }
}

// U6b: an attached file is a proof like a run (kind file): its table (E1), its integrity (X3) and its staleness (E2) are judged
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-u6b-lint-')));
  try {
    const shot = join(scratch, 'shot.png'); writeFileSync(shot, 'png-bytes');
    const rec = attachFile({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-1'], source: shot, steps: 'Open the app; tap export', by: 'test' });
    const unsynced = await lint(g, false);
    assert(unsynced.violations.some(v => v.rule === 'E1' && v.reason === 'evidence files table differs from the ledger' && v.fix === 'kg change evidence sync'), 'U6b E1: an attached file missing from the evidence-files table', unsynced.lines.join('; '));
    await g.resync();
    const clean = await lint(g, false);
    assert(clean.violations.length === 0, 'U6b: after evidence sync the packet lints clean', clean.lines.join('; '));
    edit(g, 'EVIDENCE.md', s => s.replace('| Open the app; tap export |', '| something else |'));
    const hand = await lint(g, false);
    assert(ids(hand) === 'E1' && hand.violations[0].reason === 'evidence files table differs from the ledger', 'U6b E1: a hand-edited cell of the files table (and nothing else fires)', hand.lines.join('; '));
    await g.resync();
    // X3: the stored copy must be what was recorded; a missing copy is info (a teammate's restored packet)
    writeFileSync(join(g.dir, rec.file_name as string), 'tampered');
    const tampered = await lint(g, false);
    assert(tampered.violations.some(v => v.rule === 'X3' && v.reason.includes('the file changed after it was attached')) && tampered.info.some(l => l.startsWith('info: E rules skipped')), 'U6b X3: a stored file edited after attach', tampered.lines.join('; '));
    unlinkSync(join(g.dir, rec.file_name as string));
    const gone = await lint(g, false);
    assert(gone.violations.length === 0 && gone.info.some(l => l.startsWith(`info: X3 ${rec.file_name}`) && l.includes('is not on this machine')), 'U6b X3: a stored file missing on this machine is an info line, not a violation', gone.lines.join('; ') + gone.info.join('; '));
    writeFileSync(join(g.dir, rec.file_name as string), 'png-bytes');
    // E2: after a commit the file is stale like a run, and the fix names attach
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n'); commitAll(g.root, withRefs('later', g.beadRef));
    const stale = await lint(g);
    assert(stale.violations.some(v => v.rule === 'E2' && v.reason.startsWith(`file ${rec.id} was captured for diff`) && v.fix?.startsWith('kg change evidence attach --row EV-1 ')), 'U6b E2: a stale attached file, with an attach fix', stale.lines.join('; '));
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

// EV-1 (packet epic-citations-at-base): the Epic's file and test citations are read at the merge base, the other files' at the head
{
  const rev = (g: GoodPacket) => gitc(g.root, 'rev-parse', 'HEAD').slice(0, 7);
  const base = (g: GoodPacket) => gitc(g.root, 'merge-base', 'HEAD', 'origin/main').slice(0, 7);
  /** The Epic with one citation added to its BR-1 line (same ids, same text otherwise). */
  const epicCite = (g: GoodPacket, cite: string) => {
    const content: string = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8')).content;
    const description = content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', `Only accessible invoices can be exported. \`${cite}\``);
    writeBead(g.kgDir, g.beadRef, 'Bulk invoice export', description, 1, 'Kiet');
  };
  const fileCite = (g: GoodPacket, file: string, from: string, cite: string) => edit(g, file, s => s.replace(from, from.replace(/ \(/, ` \`${cite}\` (`)));
  const inOutput = (g: GoodPacket, cite: string) => fileCite(g, 'OUTPUT.md', 'Audit log test (R-5)', cite);
  const inTask = (g: GoodPacket, cite: string) => fileCite(g, 'TODO.md', 'Define the request type. (R-3, EV-1)', cite);
  const delExport = (g: GoodPacket) => { gitc(g.root, 'rm', '-q', 'lib/export.dart'); };
  const dropFail = (g: GoodPacket) => writeFileSync(join(g.root, 'Makefile'), 'gate:\n\t@echo gate $(TEST)\n');
  const renameTest = (g: GoodPacket) => {
    writeFileSync(join(g.root, 'test', 'export_test.dart'), "test('exports selected invoices', () {});\ntest('turns away 501 invoices', () {});\n");
    edit(g, 'OUTPUT.md', s => s.replace('::rejects 501 invoices', '::turns away 501 invoices'));
  };
  interface Cite { name: string; repo?: (g: GoodPacket) => void; edit: (g: GoodPacket) => void; noDiff?: boolean; rule: string; reason?: (g: GoodPacket) => RegExp }
  const CITES: Cite[] = [
    { name: 'an Epic citing a file the change deletes passes', repo: delExport, edit: g => epicCite(g, 'file:lib/export.dart'), rule: '' },
    { name: 'the same citation in the output contract is X1 at the head', repo: delExport, edit: g => inOutput(g, 'file:lib/export.dart'), rule: 'X1', reason: g => new RegExp(`^lib/export\\.dart does not exist at the head ${rev(g)}$`) },
    { name: 'an Epic citing a line the change removes passes', repo: dropFail, edit: g => epicCite(g, 'file:Makefile:4'), rule: '' },
    { name: 'the same line in the output contract is X1 at the head', repo: dropFail, edit: g => inOutput(g, 'file:Makefile:4'), rule: 'X1', reason: g => new RegExp(`^Makefile has no line 4 at the head ${rev(g)}$`) },
    { name: 'an Epic naming a test the change renames passes X2', repo: g => { /* the rename is in edit */ renameTest(g); }, edit: g => epicCite(g, 'test:test/export_test.dart::rejects 501 invoices'), rule: '' },
    { name: 'the same test name in the task file is X2 at the head', repo: renameTest, edit: g => inTask(g, 'test:test/export_test.dart::rejects 501 invoices'), rule: 'X2', reason: g => new RegExp(`^no test named "rejects 501 invoices" in test/export_test\\.dart at the head ${rev(g)}$`) },
    { name: 'an Epic citing a file the change adds passes (guard)', repo: g => writeFileSync(join(g.root, 'lib', 'added.dart'), 'void added() {}\n'), edit: g => epicCite(g, 'file:lib/added.dart'), rule: '' },
    { name: 'an Epic citing a path at neither revision is X1 at both', edit: g => epicCite(g, 'file:lib/nowhere.dart'), rule: 'X1', reason: g => new RegExp(`^lib/nowhere\\.dart does not exist at the merge base ${base(g)} or the head ${rev(g)}$`) },
    { name: 'an Epic line past the end at the merge base fails though the head has it', repo: g => writeFileSync(join(g.root, 'Makefile'), 'gate:\n\t@echo gate $(TEST)\nfail:\n\t@exit 1\n' + '# c\n'.repeat(6)), edit: g => epicCite(g, 'file:Makefile:9'), rule: 'X1', reason: g => new RegExp(`^Makefile has no line 9 at the merge base ${base(g)}$`) },
    { name: 'an Epic test name missing at the merge base fails X2', repo: g => writeFileSync(join(g.root, 'test', 'export_test.dart'), "test('exports selected invoices', () {});\ntest('rejects 501 invoices', () {});\ntest('brand new test', () {});\n"), edit: g => epicCite(g, 'test:test/export_test.dart::brand new test'), rule: 'X2', reason: g => new RegExp(`^no test named "brand new test" in test/export_test\\.dart at the merge base ${base(g)}$`) },
    { name: 'no diff: an Epic citation of an existing file passes', noDiff: true, edit: g => epicCite(g, 'file:Makefile'), rule: '' },
    { name: 'no diff: a missing file is X1 at HEAD', noDiff: true, edit: g => epicCite(g, 'file:lib/nowhere.dart'), rule: 'X1', reason: () => /^lib\/nowhere\.dart does not exist at HEAD$/ },
  ];
  for (const c of CITES) {
    const g = await makeGoodPacketCopy();
    try {
      if (c.repo) { c.repo(g); commitAll(g.root, withRefs('change', g.beadRef)); }
      c.edit(g);
      if (c.noDiff) { gitc(g.root, 'update-ref', '-d', 'refs/remotes/origin/main'); gitc(g.root, 'branch', '-D', 'main'); /* BR-7: a local target would now stand in */ } else await reprove(g);
      const r = await lint(g, !c.noDiff);
      const hits = r.violations.filter(v => v.rule === 'X1' || v.rule === 'X2');
      const shown = r.violations.map(v => `${v.rule} ${v.file} ${v.reason}`).join(' / ');
      if (c.noDiff) assert((c.rule === '' ? hits.length === 0 : hits.length === 1 && hits[0].rule === c.rule && c.reason!(g).test(hits[0].reason)), `EV-1: ${c.name}`, shown);
      // an OUTPUT citation is echoed into EVIDENCE.md too, so every violation must match, not just one
      else assert(ids(r) === c.rule && (!c.reason || (r.violations.length > 0 && r.violations.every(v => c.reason!(g).test(v.reason)))), `EV-1: ${c.name}`, shown);
    } finally { g.cleanup(); }
  }
}

// dogfood5b (Epic knowle-hx04pu1, E-6): the plan lint judges the first backticked command of each proof line, and a shell started with -c is refused
{
  const { checkProofCommand } = await import('../src/pr/proof-command.js');
  const { splitCommand } = await import('../src/pr/evidence.js');
  const { runLint } = await import('../src/pr/lint.js');
  const judge = (cmd: string) => checkProofCommand({ mode: 'lint', root: process.cwd(), head: 'HEAD', words: splitCommand(cmd) });
  const refusedByCheck = [`bash -c 'make a'`, 'sh -lc x', 'bash -o pipefail -c x', 'bash --norc -c x', 'env FOO=1 sh -c x', 'env -u FOO sh -c x', 'env -- sh -c x', 'env -i sh -c x', 'env sh -c x', `env -S 'sh -c x'`, `env --split-string='sh -c x'`, '"bash" -c x', 'tools/zsh -c x', 'ksh -ec x'];
  for (const cmd of refusedByCheck) {
    const r = judge(cmd);
    assert(r.some(p => p.reason === 'shell code'), `E-6: the shared check refuses ${cmd} as shell code`, JSON.stringify(r));
  }
  for (const cmd of ['bash -- -c', 'bash scripts/x.sh -c ci', `python3 -c 'print(1)'`, `node -e 'x'`, 'sh scripts/x.sh', 'env FOO=1 make gate']) {
    assert(!judge(cmd).some(p => p.reason === 'shell code'), `E-6: the shared check does not refuse ${cmd} as shell code`, JSON.stringify(judge(cmd)));
  }
  // R-8 / R-9 (evidence-flow): the shared temporary folder and the null device are not machine paths; every other path still is
  for (const cmd of ['env TMPDIR=/tmp make gate', 'make gate --out=/tmp/', 'cp Makefile /dev/null', 'make gate OUT=/tmp', 'ls /tmp', 'ls /tmp/']) {
    const r = judge(cmd);
    assert(r.length === 0, `R-8: lint mode accepts ${cmd}`, JSON.stringify(r));
  }
  for (const cmd of ['node /tmp/x.js', 'cat /Users/a/x', 'cat ~/x', 'cat /tmp/x', 'cat /tmpfoo', 'make gate OUT=/tmp/x']) {
    assert(judge(cmd).some(p => p.reason === 'machine path'), `R-9: lint mode still refuses ${cmd} as a machine path`, JSON.stringify(judge(cmd)));
  }
  assert(judge('npx tsx scripts/x-test.ts 2>/dev/null').some(p => p.reason === 'shell code'), 'E-9: 2>/dev/null is still shell code in lint mode');
  // handover-flow R-7 (A3): a row that runs the KG's own validate or gate would record what the verdict is made for
  const OWN = `runs the KG's own validate or gate: the gate checks that result itself, and recording it changes the packet the verdict is made for`;
  const OWN_FIX = 'drop the row; verdict.json and the gate carry this result';
  for (const cmd of ['kg change gate', 'npx kg pr validate', 'node dist/cli.js change validate', 'kg change validate --force', 'npx tsx src/cli.ts pr gate']) {
    const r = judge(cmd);
    assert(r.some(p => p.reason === OWN && p.fix === OWN_FIX), `R-7: the shared check refuses ${cmd}`, JSON.stringify(r));
  }
  for (const cmd of ['npx tsx scripts/pr-gate-test.ts', 'kg change lint', 'kg change lint --complete', 'node dist/cli.js change status', 'make gate']) {
    assert(!judge(cmd).some(p => p.reason === OWN), `R-7/E-6: the shared check does not refuse ${cmd}`, JSON.stringify(judge(cmd)));
  }
  const gr = await makeGoodPacketCopy();
  try {
    const recorded = (extra: string[]) => loadLedger(gr.dir).records.filter(r => extra.every(w => (r.command ?? '').includes(w)));
    const okTmp = gr.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'env', 'TMPDIR=/tmp', 'true']);
    assert(okTmp.status === 0 && recorded(['TMPDIR=/tmp']).length === 1, 'R-8: evidence run -- env TMPDIR=/tmp true is recorded', `${okTmp.status} ${okTmp.out}${okTmp.errOut}`);
    const okNull = gr.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'cp', 'Makefile', '/dev/null']);
    assert(okNull.status === 0 && recorded(['/dev/null']).length === 1, 'R-8: evidence run -- cp Makefile /dev/null is recorded', `${okNull.status} ${okNull.out}${okNull.errOut}`);
    const badTmp = gr.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'node', '/tmp/x.js']);
    assert(badTmp.status === 2 && (badTmp.out + badTmp.errOut).includes('machine path') && recorded(['/tmp/x.js']).length === 0, 'R-9: evidence run -- node /tmp/x.js is refused as a machine path', `${badTmp.status} ${badTmp.out}${badTmp.errOut}`);
    const ownGate = gr.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'kg', 'change', 'gate']);
    assert(ownGate.status === 2 && (ownGate.out + ownGate.errOut).includes("runs the KG's own validate or gate") && (ownGate.out + ownGate.errOut).includes('drop the row; verdict.json and the gate carry this result'), 'R-7: evidence run -- kg change gate is refused with its own fix', `${ownGate.status} ${ownGate.out}${ownGate.errOut}`);
    const badNull = gr.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'npx', 'tsx', 'scripts/x-test.ts', '2>/dev/null']);
    assert(badNull.status === 2 && (badNull.out + badNull.errOut).includes('shell code'), 'E-9: evidence run with 2>/dev/null is refused as shell code', `${badNull.status} ${badNull.out}${badNull.errOut}`);
  } finally { gr.cleanup(); }
  const g = await makeGoodPacketCopy();
  try {
    const ev2 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').split('\n').find(l => l.includes('[EV-2]'))!;
    const withSpan = (span: string) => ev2.replace('Authorization test', `Authorization test ${span}`);
    const planning = () => runLint({ root: g.root, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const x4ev = (r: { violations: Array<{ rule: string; file: string; item?: string; reason: string }> }) => r.violations.filter(v => v.rule === 'X4' && v.file === 'OUTPUT.md' && v.item === 'EV-2');
    const planned = ['make a && make b', `bash -c 'make a'`, 'sh -lc x', '/usr/bin/env node x.js', '~/x.sh --check', 'bash -o pipefail -c x', 'bash --norc -c x', 'env FOO=1 sh -c x', 'env -u FOO sh -c x', 'env -- sh -c x', 'env -i sh -c x', 'env sh -c x', `env -S 'sh -c x'`, `env --split-string='sh -c x'`, '"bash" -c x', 'kg change gate', 'node dist/cli.js change validate'];
    for (const cmd of planned) {
      edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpan(`\`${cmd}\``)));
      const rp = await planning();
      assert(x4ev(rp).length >= 1, `E-6: --planning refuses the planned command ${cmd}`, rp.lines.join('; '));
      if (cmd === 'make a && make b' || cmd === `bash -c 'make a'`) assert(x4ev(await lint(g, false)).length >= 1 && x4ev(await lint(g, true)).length >= 1, `E-6: plain and complete lint refuse ${cmd} too`);
      edit(g, 'OUTPUT.md', s => s.replace(withSpan(`\`${cmd}\``), ev2));
    }
    for (const span of ['`npx tsx scripts/new-test.ts`', '`bash -- -c`', '`bash scripts/x.sh -c ci`', '`python3 -c \'print(1)\'`', '`make gate` then `a | b`']) {
      edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpan(span)));
      const rp = await planning();
      assert(x4ev(rp).length === 0, `E-6: --planning passes ${span}`, rp.lines.join('; '));
      if (span.startsWith('`npx')) assert(x4ev(await lint(g, false)).length === 0, 'E-6: plain lint passes a command naming a file not yet committed');
      edit(g, 'OUTPUT.md', s => s.replace(withSpan(span), ev2));
    }
    assert(x4ev(await planning()).length === 0, 'E-6: a proof line with no backticked text is skipped');
    const run = g.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'bash', '-c', 'make a']);
    assert(run.status === 2 && (run.out + run.errOut).includes('shell code') && (run.out + run.errOut).includes('fix: run several test files through'), 'E-6, R-8: evidence run -- bash -c is refused as shell code with the runner fix line', `${run.status} ${run.out}${run.errOut}`);
  } finally { g.cleanup(); }
}

// lint-agree-c6: R-6 (an uncommitted file is named as such), R-7 (the planned command is the spaced span), R-8 (a placeholder word in a plan)
{
  const { checkProofCommand } = await import('../src/pr/proof-command.js');
  const { splitCommand } = await import('../src/pr/evidence.js');
  const { runLint } = await import('../src/pr/lint.js');
  const g = await makeGoodPacketCopy();
  try {
    const planning = () => runLint({ root: g.root, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const x1 = (r: { violations: Array<{ rule: string; file: string; item?: string; reason: string; fix?: string }> }) => r.violations.filter(v => v.rule === 'X1');
    const content: string = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8')).content;
    const epicCite = (cite: string) => writeBead(g.kgDir, g.beadRef, 'Bulk invoice export', content.split('\n').slice(2).join('\n').replace('Only accessible invoices can be exported.', `Only accessible invoices can be exported. \`${cite}\``), 1, 'Kiet');
    // R-6 / E-6
    mkdirSync(join(g.root, 'docs'), { recursive: true });
    writeFileSync(join(g.root, 'docs', 'draft.md'), 'not committed\n');
    epicCite('file:docs/draft.md');
    const viaCheck = g.kg(['pr', 'epic', 'check', g.beadRef]);
    assert(/is on this machine but not committed at HEAD/.test(viaCheck.out) && viaCheck.out.includes('docs/draft.md') && viaCheck.out.includes('cite the bead instead (source: bead:<ref>), or commit the file'), 'R-6: the Epic check names an uncommitted file present on disk', viaCheck.out + viaCheck.errOut);
    const viaPlan = x1(await planning());
    assert(viaPlan.length >= 1 && viaPlan.every(v => /^docs\/draft\.md is on this machine but not committed at /.test(v.reason) && (v.fix ?? '').includes('cite the bead instead (source: bead:<ref>), or commit the file')), 'R-6: the plan check says the same, with the fix', JSON.stringify(viaPlan));
    epicCite('file:docs/nowhere.md');
    const nowhere = x1(await planning());
    const nowhereCheck = g.kg(['pr', 'epic', 'check', g.beadRef]);
    assert(nowhere.length >= 1 && nowhere.every(v => /^docs\/nowhere\.md does not exist at /.test(v.reason)) && nowhereCheck.out.includes('does not exist at HEAD'), 'E-6: a path present nowhere keeps "does not exist"', JSON.stringify(nowhere) + nowhereCheck.out);
    epicCite('file:Makefile'); // back to a citation that holds: the rows below judge proof commands only
    // R-7 / E-7
    const ev2 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').split('\n').find(l => l.includes('[EV-2]'))!;
    const withSpans = (spans: string) => ev2.replace('Authorization test', `Authorization test ${spans}`);
    const x4ev = (r: { violations: Array<{ rule: string; file: string; item?: string; reason: string }> }) => r.violations.filter(v => v.rule === 'X4' && v.file === 'OUTPUT.md' && v.item === 'EV-2');
    const spans: Array<[string, boolean, string]> = [
      ['`scripts/x.ts` run as `bash -c x`', true, 'R-7: a file name span first, the spaced command second: the command is judged'],
      ['`scripts/new-test.ts` run as `npx tsx scripts/new-test.ts`', false, 'R-7: a file name span first and a clean command second passes'],
      ['`~/x.sh`', false, 'plan-checks R-10: a row whose only span is one word names a file, so no X4 (evidence run still judges a one-word command)'],
      ['`~/x.sh` and `y.sh`', false, 'plan-checks R-10: no span holds white space: nothing is judged'],
    ];
    for (const [text, bad, name] of spans) {
      edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpans(text)));
      const r = await planning();
      assert(bad ? x4ev(r).length >= 1 : x4ev(r).length === 0, name, r.lines.join('; '));
      edit(g, 'OUTPUT.md', s => s.replace(withSpans(text), ev2));
    }
    // R-8 / E-8
    const planWith = async (cmd: string) => { edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpans(`\`${cmd}\``))); const r = await planning(); edit(g, 'OUTPUT.md', s => s.replace(withSpans(`\`${cmd}\``), ev2)); return x4ev(r); };
    assert((await planWith('kg change evidence attach --row EV-1 --id <id> scripts/x.log')).length === 0, 'R-8: a separate <id> word is no shell code in a plan');
    for (const cmd of ['kg change evidence run --row EV-1 -- cat <id>.log', 'kg change evidence run --row EV-1 -- tool --id=<id>']) {
      assert((await planWith(cmd)).length >= 1, `E-8: ${cmd} stays shell code in a plan`);
    }
    const lintJudge = (cmd: string, mode: 'lint' | 'record') => checkProofCommand({ mode, root: g.root, head: 'HEAD', words: splitCommand(cmd) });
    assert(lintJudge('tool --id <id>', 'lint').some(p => p.reason === 'shell code') && lintJudge('tool --id <id>', 'record').some(p => p.reason === 'shell code'), 'E-8: without the plan flag, <id> is shell code in lint and record mode');
    const rec = g.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'true', '<id>']);
    assert(rec.status === 2 && (rec.out + rec.errOut).includes('shell code'), 'E-8: a recorded run with <id> is refused as shell code', `${rec.status} ${rec.out}${rec.errOut}`);
  } finally { g.cleanup(); }
}

// lint-cites: R-1 / E-1 / E-2 (a placeholder of several words in a plan), R-2 (record mode unchanged)
{
  const { checkProofCommand } = await import('../src/pr/proof-command.js');
  const { splitCommand } = await import('../src/pr/evidence.js');
  const { runLint } = await import('../src/pr/lint.js');
  const g = await makeGoodPacketCopy();
  try {
    const planning = () => runLint({ root: g.root, complete: false, planning: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
    const ev2 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8').split('\n').find(l => l.includes('[EV-2]'))!;
    const withSpan = (cmd: string) => ev2.replace('Authorization test', `Authorization test \`${cmd}\``);
    const x4ev = (r: { violations: Array<{ rule: string; file: string; item?: string; reason: string }> }) => r.violations.filter(v => v.rule === 'X4' && v.file === 'OUTPUT.md' && v.item === 'EV-2');
    const planWith = async (cmd: string) => { edit(g, 'OUTPUT.md', s => s.replace(ev2, withSpan(cmd))); const r = await planning(); edit(g, 'OUTPUT.md', s => s.replace(withSpan(cmd), ev2)); return x4ev(r); };
    for (const cmd of ['gh run view <run id> --exit-status', 'kg change evidence attach --row EV-2 --steps "<replay steps>" scripts/x.log', 'kg change evidence attach --row EV-2 --steps <replay steps> scripts/x.log']) {
      const r = await planWith(cmd);
      assert(r.length === 0, `R-1: a placeholder of several words passes the plan check: ${cmd}`, JSON.stringify(r));
    }
    for (const bad of ['<run id>.log', '--id=<run id>', '< run id >', '<run  id>']) {
      const r = await planWith(`tool ${bad}`);
      assert(r.length >= 1 && r.some(v => v.reason.includes(bad.split(' ')[0])), `E-1: ${bad} stays shell code in a plan, quoted as written`, JSON.stringify(r));
    }
    assert((await planWith('tool <id>')).length === 0, 'E-2: <id> keeps passing in a plan');
    assert((await planWith('tool <id>.log')).length >= 1, 'E-2: <id>.log stays shell code in a plan');
    const judge = (cmd: string, mode: 'lint' | 'record') => checkProofCommand({ mode, root: g.root, head: 'HEAD', words: splitCommand(cmd) });
    assert(judge('tool <run id>', 'lint').some(p => p.reason === 'shell code') && judge('tool <run id>', 'record').some(p => p.reason === 'shell code'), 'R-2: without the plan flag, <run id> is shell code in lint and record mode');
    for (const args of [['<run id>'], ['<run', 'id>']]) {
      const rec = g.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'true', ...args]);
      assert(rec.status === 2 && (rec.out + rec.errOut).includes('shell code'), `R-2: a recorded run with ${JSON.stringify(args)} is refused as shell code`, `${rec.status} ${rec.out}${rec.errOut}`);
    }
  } finally { g.cleanup(); }
}

// handover-cmds R-8: a shell started with -c names the runner script when the head holds it, the general words when it does not
{
  const { checkProofCommand } = await import('../src/pr/proof-command.js');
  const { splitCommand } = await import('../src/pr/evidence.js');
  const RUNNER = 'run several test files through the committed runner script: bash scripts/run-suite-parallel.sh <file> <file>';
  const GENERAL = 'run several test files through a committed runner script that takes them as arguments (bash <script> <file> <file>), or a Makefile target or package script';
  for (const withScript of [true, false]) {
    const repo = makeRepo('kg-pr-runner-');
    try {
      if (withScript) { mkdirSync(join(repo.root, 'scripts'), { recursive: true }); writeFileSync(join(repo.root, 'scripts', 'run-suite-parallel.sh'), '#!/bin/sh\n'); }
      writeFileSync(join(repo.root, 'notes.txt'), 'a committed file, so the head commit holds a change in both cases\n');
      commitAll(repo.root, 'head');
      for (const cmd of [`bash -c 'make a'`, `sh -c 'make a && make b'`]) {
        const r = checkProofCommand({ mode: 'lint', root: repo.root, head: 'HEAD', words: splitCommand(cmd) });
        const p = r.find(x => x.reason === 'shell code');
        assert(p?.fix === (withScript ? RUNNER : GENERAL), `R-8: ${cmd} with ${withScript ? 'the runner script at head' : 'no runner script'}: ${withScript ? 'the runner fix line' : 'the general words'}`, JSON.stringify(p));
      }
      const other = checkProofCommand({ mode: 'lint', root: repo.root, head: 'HEAD', words: splitCommand('npx tsx scripts/x-test.ts 2>/dev/null') }).find(x => x.reason === 'shell code');
      assert(other?.fix === 'commit the script and run it by its path relative to the project, or make it a Makefile target or package script', 'R-8: another shell-code problem keeps the general fix', JSON.stringify(other));
    } finally { repo.cleanup(); }
  }
}

// flow-faults R-7 / R-8: a folder option of npm, pnpm or yarn names the package.json that is read
{
  const g = await makeGoodPacketCopy();
  try {
    const pkg = (dir: string, scripts: Record<string, string>) => { mkdirSync(join(g.root, dir), { recursive: true }); writeFileSync(join(g.root, dir, 'package.json'), JSON.stringify({ scripts })); };
    pkg('.', { test: 'x', build: 'x' }); pkg('sub', { test: 'x' }); pkg('noscript', {});
    mkdirSync(join(g.root, 'bare'), { recursive: true }); writeFileSync(join(g.root, 'bare', 'keep'), 'x');
    symlinkSync('sub', join(g.root, 'link'));
    commitAll(g.root, withRefs('packages', g.beadRef));
    await reprove(g);
    const judge = async (cmd: string): Promise<{ v: string[]; info: string[] }> => {
      const id = await injectRun(g, cmd);
      const r = await lint(g);
      return { v: r.violations.filter(x => x.rule === 'X4' && x.item === id).map(x => x.reason), info: r.info.filter(l => l.startsWith('info: X4') && l.includes(id)) };
    };
    const clean = ['npm test --prefix sub', 'npm test --prefix=sub', 'npm test --prefix ./sub', 'npm -C sub test', 'npm run test -C sub', 'pnpm -C sub test', 'pnpm --dir sub run test', 'pnpm --dir=sub test', 'yarn --cwd sub test', 'yarn --cwd=sub run test',
      'pnpm test --filter x' /* E-24 */, 'npm test -- --prefix sub' /* E-9 */, 'npm start', 'yarn workspace app test', 'npm t'];
    for (const cmd of clean) { const r = await judge(cmd); assert(r.v.length === 0 && r.info.length === 0, `R-7: ${cmd}: no X4 line`, JSON.stringify(r)); }
    const bad: Array<[string, string]> = [
      ['npm --prefix sub run build', 'sub/package.json has no script "build"'], // E-10
      ['npm test --prefix noscript', 'noscript/package.json has no script "test"'],
      ['npm test --prefix bare', 'no bare/package.json at the head'],
      ['pnpm -C bare test', 'no bare/package.json at the head'],
      ['npm test -C=noscript', 'noscript/package.json has no script "test"'], // npm reads -C=X as -C X
    ];
    for (const [cmd, why] of bad) { const r = await judge(cmd); assert(r.v.length === 1 && r.v[0] === why, `R-7 / E-10: ${cmd}: ${why}`, JSON.stringify(r)); }
    const unchecked = ['npm test -w app', 'npm test --workspaces', 'npm -ws test', 'pnpm -r test', 'pnpm --filter app test', 'npm run --silent test' /* E-12 */, 'npm --loglevel silent test',
      'npm --prefix sub --prefix noscript test', 'pnpm test --dir sub', 'yarn test --cwd sub', 'npm test --prefix /tmp', 'npm test --prefix link', 'yarn --cwd bare test', 'npm test -w=app', 'npm test -ws=true'];
    for (const cmd of unchecked) { const r = await judge(cmd); assert(r.v.length === 0 && r.info.length === 1, `R-8: ${cmd}: the "not checked" line, no violation`, JSON.stringify(r)); }
  } finally { g.cleanup(); }
}

// flow-faults E-11: the kg project in a subfolder of the repository: the folder under the project decides, never the same name at the top
{
  const repo = makeRepo('kg-pr-e11-');
  try {
    const mod = await import('../src/pr/lint.js') as unknown as { packageScriptCheck?: (root: string, rev: string, words: string[], read?: Map<string, string | null>) => { kind: string; reason?: string } };
    const pkg = (dir: string, scripts: Record<string, string>) => { mkdirSync(join(repo.root, dir), { recursive: true }); writeFileSync(join(repo.root, dir, 'package.json'), JSON.stringify({ scripts })); };
    pkg('proj/sub', { test: 'x' }); pkg('sub', { build: 'x' }); pkg('other', { test: 'x' });
    writeFileSync(join(repo.root, 'proj', 'keep'), 'x');
    commitAll(repo.root, 'packages');
    const at = (cmd: string) => mod.packageScriptCheck?.(join(repo.root, 'proj'), 'HEAD', cmd.split(' '));
    assert(at('npm test --prefix sub')?.kind === 'ok', 'E-11: proj/sub/package.json is read', JSON.stringify(at('npm test --prefix sub')));
    assert(at('npm --prefix sub run build')?.reason === 'sub/package.json has no script "build"', 'E-11: the top sub/ does not count', JSON.stringify(at('npm --prefix sub run build')));
    // one lint shares one cache: the project's own file and `--prefix ..` (the top one) are two files, in either order
    pkg('.', { lint: 'x' }); pkg('proj', { build: 'x' }); commitAll(repo.root, 'two more packages');
    for (const order of [['npm run build', 'npm run build --prefix ..'], ['npm run build --prefix ..', 'npm run build']]) {
      const read = new Map<string, string | null>();
      const got = order.map(cmd => [cmd, mod.packageScriptCheck!(join(repo.root, 'proj'), 'HEAD', cmd.split(' '), read).kind] as const);
      assert(got.every(([cmd, kind]) => kind === (cmd.includes('--prefix') ? 'problem' : 'ok')), `R-7: a shared cache keeps the two files apart (${order.join(' then ')})`, JSON.stringify(got));
    }
    assert(at('npm test --prefix other')?.reason === 'no other/package.json at the head', 'E-11: a folder missing under the project is not looked up at the top', JSON.stringify(at('npm test --prefix other')));
  } finally { repo.cleanup(); }
}

finish();
