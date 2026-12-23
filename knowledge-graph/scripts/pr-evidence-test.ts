#!/usr/bin/env npx tsx
/** Evidence capture (spec 7.4, 9.2; tests 14.3 "Evidence"). Scratch repos; real `make`, `true`, `false`. */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, unlinkSync, existsSync, mkdtempSync, rmSync, symlinkSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { createHash } from 'crypto';
import { gitc, commitAll } from './fixtures/pr-git.js';
import { makePrProject, writeBead, makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { loadLedger, recordId, recordManual } from '../src/pr/evidence.js';
import { packetsDir, readPacket } from '../src/pr/packet-store.js';
import { canonicalJson } from '../src/pr/diff-hash.js';
import { withBeadEvidence } from '../src/client.js';
import { evidenceFilePath } from '../src/pr/evidence.js';
import { lint } from './fixtures/pr-lint-helpers.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ shared: { evidence: { tail_lines: 2 } } });
try {
  writeBead(fx.kgDir, 'upcozm-ev00001', 'Bulk export', '# Problem\nSlow.');
  gitc(fx.root, 'checkout', '-q', '-b', 'feat/ev');
  writeFileSync(join(fx.root, 'lib', 'export.dart'), 'void x() {}\n');
  // knowle-sjc6cup: a committed script prints chosen lines and exits as told (the runner refuses inline code)
  writeFileSync(join(fx.root, 'emit.js'), "const [code, ...lines] = process.argv.slice(2);\nfor (const l of lines) console.log(l);\nprocess.exit(Number(code));\n");
  commitAll(fx.root, 'feature');
  fx.kg(['pr', 'new', 'ev', '--bead', 'upcozm-ev00001']);
  const dir = join(packetsDir(fx.kgDir), 'ev');
  // `--row` takes evidence row ids of the packet only (Epic knowle-li625md): the packet lists the four rows the cases below use
  const out = join(dir, 'OUTPUT.md');
  writeFileSync(out, readFileSync(out, 'utf-8').replace('## Evidence Required', `## Evidence Required\n${[1, 2, 3, 4].map(n => `- [ ] [EV-${n}] Row ${n}`).join('\n')}`));
  const packet = () => JSON.parse(readFileSync(join(dir, 'packet.json'), 'utf-8'));

  const ok = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1,EV-3', '--', 'true']);
  assert(ok.status === 0, 'a passing command: exit 0', ok.errOut);
  const bad = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-2', '--', 'false']);
  assert(bad.status === 1, 'kg exits with the command exit code (1)');
  let ledger = loadLedger(dir);
  assert(ledger.records.length === 2 && ledger.bad.length === 0, 'two records, none bad');
  const rTrue = ledger.records.find(r => r.command === 'true');
  const rFalse = ledger.records.find(r => r.command === 'false');
  assert(rTrue?.exit_code === 0 && rFalse?.exit_code === 1, 'exit codes 0 and 1 recorded');
  assert(rTrue?.rows.join() === 'EV-1,EV-3' && /^r-[0-9a-f]{8}$/.test(rTrue.id) && rTrue.dirty === false && /^sha256:/.test(rTrue.diff_hash), 'rows, id form, clean, diff hash');
  assert(rTrue?.schema === 'kg-pr-run/1' && rTrue.kind === 'run' && typeof rTrue.kg_version === 'string' && rTrue.head_sha.length === 40, 'schema, kind, kg_version, head sha');
  assert(packet().origin_diff_hashes.includes(rTrue?.diff_hash), 'on the origin branch the diff hash joins origin_diff_hashes');

  // tail and log
  fx.kg(['pr', 'evidence', 'run', '--', 'printf', 'one\\ntwo\\nthree\\n']); // no shell code: a word with `;` is refused
  const rEcho = loadLedger(dir).records.find(r => r.command.startsWith('printf'));
  assert(rEcho?.tail === 'two\nthree' && rEcho.rows.length === 0, 'tail keeps evidence.tail_lines lines; no --row proves nothing', JSON.stringify(rEcho));
  assert(readFileSync(join(dir, 'runs', `${rEcho?.id}.log`), 'utf-8') === 'one\ntwo\nthree\n', 'the .log file holds the whole output');
  assert(rEcho?.command === 'printf "one\\\\ntwo\\\\nthree\\\\n"', 'command quoting', rEcho?.command);
  // knowle-sjc6cup: a failed run keeps the lines that name the failure in front of the tail (r-47e51556 lost its failing line)
  fx.kg(['pr', 'evidence', 'run', '--', 'node', 'emit.js', '1', '  ❌ the failing check — detail', 'l1', 'l2', 'l3']);
  const rFail = loadLedger(dir).records.find(r => r.command.includes('emit.js 1') && r.command.includes('l3'));
  assert(rFail?.exit_code === 1 && rFail.tail === '  ❌ the failing check — detail\nl2\nl3', 'a failed run keeps its failing line in front of the last tail_lines lines', JSON.stringify(rFail));
  fx.kg(['pr', 'evidence', 'run', '--', 'node', 'emit.js', '1', 'l0', '  ❌ near the end', 'l9']);
  const rNear = loadLedger(dir).records.find(r => r.command.includes('emit.js 1') && r.command.includes('l9'));
  assert(rNear?.tail === '  ❌ near the end\nl9', 'a failed run whose last lines already hold the failing line: no duplicate', JSON.stringify(rNear));
  // R-7 (evidence-flow): the failing line sits 30 lines before the end of a long output and is still kept (pins the behaviour a suite log relies on)
  const long = ['  ❌ failing check far from the end — detail', ...Array.from({ length: 30 }, (_, i) => `far${i}`)];
  fx.kg(['pr', 'evidence', 'run', '--', 'node', 'emit.js', '1', ...long]);
  const rFar = loadLedger(dir).records.find(r => r.command.includes('emit.js 1') && r.command.includes('far29'));
  assert(rFar?.exit_code === 1 && rFar.tail === '  ❌ failing check far from the end — detail\nfar28\nfar29', 'R-7: a failed run keeps an indented ❌ line that is 30 lines before the end', JSON.stringify(rFar));
  fx.kg(['pr', 'evidence', 'run', '--', 'node', 'emit.js', '0', '  ❌ printed by a passing run', 'p1', 'p2', 'p3']);
  const rPass = loadLedger(dir).records.find(r => r.command.includes('emit.js 0') && r.command.includes('p3'));
  assert(rPass?.exit_code === 0 && rPass.tail === 'p2\np3', 'a passing run keeps the last tail_lines lines only', JSON.stringify(rPass));

  // dirty tree
  writeFileSync(join(fx.root, 'scratch.txt'), 'x\n');
  const dirty = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', 'true']);
  assert(dirty.status === 2 && dirty.errOut.includes('--allow-dirty'), 'a dirty tree is refused (exit 2)');
  const allowed = fx.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--allow-dirty', '--', 'true']);
  assert(allowed.status === 0 && loadLedger(dir).records.some(r => r.dirty), '--allow-dirty runs and records dirty: true');
  unlinkSync(join(fx.root, 'scratch.txt'));
  mkdirSync(join(fx.kgDir, 'sync'), { recursive: true });
  writeFileSync(join(fx.kgDir, 'sync', 'x.json'), '{}');
  assert(fx.kg(['pr', 'evidence', 'run', '--', 'true']).status === 0, 'a change only under .knowledge-graph/sync/ is not dirty');
  mkdirSync(join(fx.kgDir, 'packets', 'x'), { recursive: true });
  writeFileSync(join(fx.kgDir, 'packets', 'x', 'TODO.md'), '# Tasks\n');
  assert(fx.kg(['pr', 'evidence', 'run', '--', 'true']).status === 0, 'U5b: a change only under .knowledge-graph/packets/ (the mirror) is not dirty');

  // record ids: canonical JSON, tamper evidence
  ledger = loadLedger(dir);
  const f = join(dir, 'runs', `${rTrue?.id}.json`);
  const rec = JSON.parse(readFileSync(f, 'utf-8'));
  const reordered = Object.fromEntries(Object.entries(rec).reverse());
  writeFileSync(f, JSON.stringify(reordered, null, 4));
  assert(loadLedger(dir).bad.length === 0 && recordId(reordered) === rec.id, 'the id does not depend on key order or spacing');
  assert(canonicalJson(reordered) === canonicalJson(rec), 'canonical JSON equal');
  writeFileSync(f, JSON.stringify({ ...rec, exit_code: 1 }, null, 2));
  assert(loadLedger(dir).bad.some(b => b.reason.includes('does not match its id')), 'an exit code edited by hand breaks the id');
  writeFileSync(f, JSON.stringify(rec, null, 2));

  // manual needs a terminal
  const man = fx.kg(['pr', 'evidence', 'manual', '--row', 'EV-4'], 'steps\nseen\ny\nKiet\n');
  assert(man.status === 2 && man.errOut.includes('terminal'), 'manual with stdin not a terminal is refused (exit 2)');
  assert(readdirSync(join(dir, 'runs')).filter(n => n.endsWith('.json')).length === loadLedger(dir).records.length, 'and wrote no record');
  const c1 = fx.kg(['pr', 'evidence', 'claim', 'Login no longer crashes']);
  assert(c1.status === 2, 'evidence claim is gone: usage error', c1.out + c1.errOut);
} finally {
  fx.cleanup();
}
// --- proof commands: a run names only committed files (EV-1)
{
  const evMod = await import('../src/pr/evidence.js');
  const splitCommand = (evMod as unknown as { splitCommand?: (s: string) => string[] }).splitCommand;
  const sets = [['a', 'b'], ['sh', '-c', 'echo "x y"; echo z'], ['a b', '', 'c"d', 'e\\f', '--o=v w']];
  assert(!!splitCommand && sets.every(w => JSON.stringify(splitCommand(w.map(evMod.quoteArg).join(' '))) === JSON.stringify(w)), 'splitCommand is the exact inverse of quoteArg (bare, spaced, quoted, empty)');

  const pc = makePrProject();
  try {
    writeBead(pc.kgDir, 'upcozm-pc00001', 'Proof commands', '# Problem\nx');
    gitc(pc.root, 'checkout', '-q', '-b', 'feat/pc');
    mkdirSync(join(pc.root, 'scripts'), { recursive: true });
    writeFileSync(join(pc.root, 'scripts', 'ok.sh'), 'echo ok\n');
    writeFileSync(join(pc.root, '.gitignore'), 'dist/\ncoverage/\ntmp/\nbuild/\n');
    symlinkSync('/tmp', join(pc.root, 'link-out'));
    commitAll(pc.root, 'scripts');
    mkdirSync(join(pc.root, 'dist'), { recursive: true }); writeFileSync(join(pc.root, 'dist', 'cli.js'), '1\n');
    mkdirSync(join(pc.root, 'build'), { recursive: true }); writeFileSync(join(pc.root, 'build', 'out.txt'), '1\n'); // an ignored build folder
    mkdirSync(join(pc.root, 'coverage'), { recursive: true }); writeFileSync(join(pc.root, 'coverage', 'lcov.info'), '1\n');
    pc.kg(['pr', 'new', 'pc', '--bead', 'upcozm-pc00001']);
    const pdir = join(packetsDir(pc.kgDir), 'pc');
    const pout = join(pdir, 'OUTPUT.md'); // `--row EV-1` must name an evidence row of the packet
    writeFileSync(pout, readFileSync(pout, 'utf-8').replace('## Evidence Required', '## Evidence Required\n- [ ] [EV-1] Row 1'));
    const nRuns = () => (existsSync(join(pdir, 'runs')) ? readdirSync(join(pdir, 'runs')).length : 0);
    writeFileSync(join(pc.root, 'scripts', 'new.sh'), 'echo new\n'); // on disk, not committed
    writeFileSync(join(pc.root, 'ev3.sh'), 'echo ev3\n'); writeFileSync(join(pc.root, 'check.mjs'), '1\n');
    mkdirSync(join(pc.root, 'tmp'), { recursive: true }); writeFileSync(join(pc.root, 'tmp', 'x.ts'), '1\n'); // ignored input
    const refused: Array<[string[], string]> = [
      [['/tmp/x.sh'], 'machine path'], [['bash', '/abs/path/x.sh'], 'machine path'], [['bash', '../outside/x.sh'], 'machine path'],
      [['make', 'gate', 'SCRIPT=/tmp/x.sh'], 'machine path'], [['node', '--import=/tmp/h.mjs', 'x'], 'machine path'],
      [['sh', '-c', 'bash /tmp/x.sh'], 'machine path'], [['sh', '-c', 'bash $HOME/x.sh'], 'shell code'], [['sh', '-c', 'cd ..; bash x.sh'], 'shell code'],
      [['node', 'dist/cli.js'], 'not committed'], [['bash', 'scripts/new.sh'], 'not committed'], [['bash', 'link-out/x.sh'], 'symbolic link'],
      // code review findings (EV-6)
      [['bash', 'ev3.sh'], 'not committed'], [['node', 'check.mjs'], 'not committed'], [['npx', 'tsx', 'tmp/x.ts'], 'not committed'],
      [['sh', '-c', '$HOME/x.sh'], 'shell code'], [['sh', '-c', 'x;/tmp/y.sh'], 'shell code'],
      [['env', 'NODE_OPTIONS=--import=/tmp/h.mjs', 'npm', 'test'], 'machine path'], [['env', 'PYTHONPATH=src:/tmp/x', 'make', 'gate'], 'machine path'],
      [['node', '--import=file:///tmp/h.mjs', 'x'], 'machine path'],
    ];
    for (const [argv, why] of refused) {
      const before = nRuns();
      const r = pc.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', ...argv]);
      assert(r.status === 2 && r.errOut.includes(why) && r.errOut.includes('fix:') && nRuns() === before, `refused (exit 2, ${why}, nothing recorded): ${argv.join(' ')}`, `${r.status} ${r.errOut}`);
    }
    for (const f of ['scripts/new.sh', 'ev3.sh', 'check.mjs']) unlinkSync(join(pc.root, f));
    const accepted: string[][] = [
      ['bash', 'scripts/ok.sh'], ['make', 'gate', 'TEST=test/export_test.dart'], ['sh', 'scripts/ok.sh', 'a'], ['git', 'diff', 'origin/main'],
      ['bash', 'scripts/ok.sh', '--coverage-path=coverage/lcov.info'], ['echo', './...'], ['echo', 'tests/a.py::name'],
      ['make', 'build'], ['echo', 'build', 'apk'], // a bare word naming an ignored folder is an argument
    ];
    for (const argv of accepted) {
      for (const turn of ['first', 'second']) {
        const before = nRuns();
        const r = pc.kg(['pr', 'evidence', 'run', '--row', 'EV-1', '--', ...argv]);
        assert(r.status === 0 && nRuns() === before + 2, `recorded (${turn} time): ${argv.join(' ')}`, `${r.status} ${r.errOut}`);
      }
    }
  } finally { pc.cleanup(); }
}

// --- C4: statuses and sync
{
  const g = await makeGoodPacketCopy();
  try {
    const ev = () => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    const text = ev();
    assert(text.includes('| [R-1] User can export up to 500 invoices. | EV-3 | PASS |'), 'an R row: its EV ids and PASS', text);
    assert(/\| \[EV-1\] Happy-path test `test:test\/export_test.dart::exports selected invoices` \| run:r-[0-9a-f]{8} make gate TEST=test\/export_test.dart, exit 0 \| PASS \|/.test(text), 'an EV row: its proof and PASS');
    assert(/^Diff hash: sha256:[0-9a-f]{64} \(base origin\/main [0-9a-f]{40}, head [0-9a-f]{40}\)$/m.test(text), 'the test result section starts with the Diff hash line');
    assert(text.includes('- PR: feat/bulk-export') && text.includes('- Related: none') && /- Commit: [0-9a-f]{40}/.test(text), 'change line = branch, related = none, commit = head');
    await g.resync();
    assert(ev() === text, 'sync twice changes nothing');

    // a requirement text with | renders one cell
    const out0 = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0.replace('Export returns an export id.', 'Export returns an id | a link.'));
    await g.resync();
    assert(ev().includes('| [R-3] Export returns an id \\| a link. | EV-1 | PASS |'), 'a | in an item text is escaped, one cell');
    writeFileSync(join(g.dir, 'OUTPUT.md'), out0);
    await g.resync();

    // a commit after the run: rows become not_proven on the next sync
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void changed() {}\n'); commitAll(g.root, 'later');
    await g.resync();
    assert(ev().includes('| EV-3 | NOT_PROVEN |'), 'after a commit the R-1 row is NOT_PROVEN');
    // a failing run fails its row
    await g.capture(['EV-4'], ['make', 'fail']);
    await g.resync();
    assert(/\[EV-4\][^\n]*\| FAIL \|/.test(ev()) && /\[R-4\][^\n]*\| FAIL \|/.test(ev()), 'a failing run for the current diff: EV-4 and R-4 FAIL');
    assert(/- run:r-[0-9a-f]{8} exit 2 at [^:]+:\d\d:\d\d\.\d+Z: make fail/.test(ev()) || /- run:r-[0-9a-f]{8} exit \d+ at .*: make fail/.test(ev()), 'each run is written out in the test result section');
    // a manual check is written out in the test result section (spec 14.3); recorded in-process because the CLI needs a terminal
    recordManual({ root: g.root, packetDir: g.dir, packet: readPacket(g.dir), remote: 'origin', rows: ['EV-2'], steps: 'Open the export page as a viewer', observed: 'The export button is hidden', held: true, by: 'Kiet' });
    await g.resync();
    assert(/^- manual:r-[0-9a-f]{8} exit 0 at \S+ by Kiet\n {4}steps: Open the export page as a viewer\n {4}seen: The export button is hidden$/m.test(ev()), 'a manual check is written out in the test result section', ev());
  } finally { g.cleanup(); }
}

// --- U6b: kg pr evidence attach (any file, a ledger record of kind file, the evidence-files table)
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-u6b-ev-')));
  try {
    const shot = join(scratch, 'my shot.png'); writeFileSync(shot, 'fake-png-bytes');
    const log = join(scratch, 'api.log'); writeFileSync(log, 'GET /export 200\n');
    const ev = () => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    const ledgerCount = () => loadLedger(g.dir).records.length;
    const base = ledgerCount();
    const a = g.kg(['pr', 'evidence', 'attach', '--row', 'EV-1,EV-3', '--steps', 'Open the app;  tap export', shot]);
    assert(a.status === 0 && /^attached:r-[0-9a-f]{8} evidence\/[0-9a-f]{8}-my_shot\.png \(image, [0-9a-f]{12}, 14 bytes\) for EV-1, EV-3$/m.test(a.out), 'attach: exit 0 and one line naming the record, copy, kind, sha, size, rows', a.out + a.errOut);
    const rec = loadLedger(g.dir).records.find(r => r.kind === 'file');
    const sha = createHash('sha256').update('fake-png-bytes').digest('hex');
    assert(rec?.rows.join() === 'EV-1,EV-3' && rec.file_sha256 === sha && rec.file_kind === 'image' && rec.file_bytes === 14 && rec.exit_code === 0 && rec.dirty === false, 'the record holds rows, sha256, kind, size, exit 0, clean', JSON.stringify(rec));
    assert(typeof rec?.by === 'string' && rec.by.length > 0, 'M3: the record says who attached it (session id or git user.name)', String(rec?.by));
    assert(rec?.steps === 'Open the app; tap export' && /^sha256:/.test(rec.diff_hash), 'steps are whitespace-normalised; the record is tied to the diff hash at attach time');
    assert(readFileSync(join(g.dir, rec?.file_name ?? 'x'), 'utf-8') === 'fake-png-bytes', 'the file is copied under the packet evidence folder');
    assert(loadLedger(g.dir).bad.length === 0, 'the record passes the ledger id check (X3-hashed like a run)');
    assert(!existsSync(join(g.kgDir, 'packets', g.id, 'evidence')), 'the tracked mirror never receives the evidence folder');

    // refusals
    writeFileSync(join(scratch, 'empty.png'), '');
    const n0 = ledgerCount();
    const link = join(scratch, 'link.png'); symlinkSync(shot, link);
    const refusals: [string, string[]][] = [
      ['no --steps', ['--row', 'EV-1', shot]],
      ['empty --steps', ['--row', 'EV-1', '--steps', '  ', shot]],
      ['no --row', ['--steps', 's', shot]],
      ['a symlink', ['--row', 'EV-1', '--steps', 's', link]],
      ['a folder', ['--row', 'EV-1', '--steps', 's', scratch]],
      ['a missing file', ['--row', 'EV-1', '--steps', 's', join(scratch, 'nope.png')]],
      ['no file', ['--row', 'EV-1', '--steps', 's']],
      ['an empty file', ['--row', 'EV-1', '--steps', 's', join(scratch, 'empty.png')]],
    ];
    for (const [what, args] of refusals) assert(g.kg(['pr', 'evidence', 'attach', ...args]).status === 2, `attach refuses ${what} (exit 2)`);
    assert(ledgerCount() === n0 + 0 && loadLedger(g.dir).records.length === base + 1, 'a refusal records nothing');
    assert(g.kg(['pr', 'evidence', 'attach', '--row', 'EV-1', '--steps', 's', link]).errOut.includes('symbolic link'), 'the symlink refusal names the reason');

    // a log; the kind comes from the extension
    assert(g.kg(['pr', 'evidence', 'attach', '--row', 'EV-2', '--steps', 'curl /export', log]).status === 0 && loadLedger(g.dir).records.some(r => r.file_kind === 'log' && r.rows.join() === 'EV-2'), 'a log file: kind log');

    // sync: the evidence-files table is computed; the EV row names the file proof
    const s1 = g.kg(['pr', 'evidence', 'sync']);
    assert(s1.status === 0, 'evidence sync after an attach: exit 0', s1.errOut);
    const text = ev();
    const short = (rec?.file_sha256 ?? '').slice(0, 12);
    assert(text.includes(`| EV-1 | ${rec?.file_name} | image | ${short} | Open the app; tap export |`) && text.includes(`| EV-3 | ${rec?.file_name} | image | ${short} | Open the app; tap export |`), 'the files table has one row per proof row and file');
    assert(/\| EV-2 \| evidence\/[0-9a-f]{8}-api\.log \| log \| [0-9a-f]{12} \| curl \/export \|/.test(text), 'the log row');
    assert(/\[EV-1\][^\n]*attached:r-[0-9a-f]{8} evidence\/[0-9a-f]{8}-my_shot\.png, exit 0[^\n]*\| PASS \|/.test(text), 'the EV row cites the file proof and stays PASS', text);
    assert(new RegExp(`^- attached:${rec?.id} exit 0 at \\S+: ${rec?.file_name?.replace('.', '\\.')} \\(image, ${short}\\)\\n {4}steps: Open the app; tap export$`, 'm').test(text), 'the test result section writes the file out');
    assert(g.kg(['pr', 'evidence', 'sync']).out.startsWith('unchanged'), 'a second sync changes nothing');

    // issue_show: the evidence of the bead's packet on this machine; no key without a packet
    const shown = withBeadEvidence({ issue: { issue_ref: g.beadRef } }, g.kgDir, g.beadRef) as { issue: unknown; evidence?: { packet: string; folder: string; files: { rows: string[]; file: string; kind: string; sha256: string; bytes: number; steps: string; on_disk: boolean }[] }[] };
    const sf = shown.evidence?.[0]?.files ?? [];
    assert(shown.evidence?.length === 1 && shown.evidence[0].packet === g.id && sf.length === 2, 'issue_show: an evidence section with one entry per distinct file', JSON.stringify(shown.evidence));
    const sShot = sf.find(x => x.kind === 'image');
    assert(sShot?.rows.join() === 'EV-1,EV-3' && sShot.sha256 === short && sShot.bytes === 14 && sShot.steps === 'Open the app; tap export' && sShot.file === rec?.file_name && sShot.on_disk === true && sf.some(x => x.kind === 'log' && x.rows.join() === 'EV-2') && shown.evidence?.[0]?.folder === join(g.dir, 'evidence'), 'issue_show (L10: with the absolute evidence folder): rows, kind, short sha256, size, replay steps and whether the copy is on this machine', JSON.stringify(sf));
    assert(!('evidence' in withBeadEvidence({ a: 1 }, g.kgDir, 'upcozm-nopacket')) && withBeadEvidence({ a: 1 }, join(scratch, 'no-kg-dir'), g.beadRef).a === 1, 'issue_show: no evidence key (and no failure) without a packet or a packet folder');
    unlinkSync(join(g.dir, rec?.file_name ?? 'x'));
    assert((withBeadEvidence({}, g.kgDir, g.beadRef) as { evidence: { files: { on_disk: boolean; kind: string }[] }[] }).evidence[0].files.find(x => x.kind === 'image')?.on_disk === false, 'issue_show: a missing copy shows on_disk false');
    writeFileSync(join(g.dir, rec?.file_name ?? 'x'), 'fake-png-bytes');

    // dirty tree: recorded, warned
    writeFileSync(join(g.root, 'scratch.txt'), 'x\n');
    const d = g.kg(['pr', 'evidence', 'attach', '--row', 'EV-4', '--steps', 'dirty', shot]);
    assert(d.errOut.includes('scratch.txt') && d.errOut.includes('/tmp'), 'M4: the dirty message names the paths and says to capture outside the work tree', d.errOut);
    assert(d.status === 0 && d.errOut.includes('dirty') && loadLedger(g.dir).records.some(r => r.kind === 'file' && r.dirty), 'a dirty tree still attaches, records dirty and warns');
    unlinkSync(join(g.root, 'scratch.txt'));

    // a later commit makes the file stale, like a run
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void changed() {}\n'); commitAll(g.root, 'later');
    await g.resync();
    assert(/\[R-1\][^\n]*\| NOT_PROVEN \|/.test(ev()), 'after a commit the attached file no longer proves its row (tied to the diff hash at attach time)');
    // H1: a new capture after the commit replaces the row's old file; detach removes one by hand
    const shot2 = join(scratch, 'shot2.png'); writeFileSync(shot2, 'a-new-capture');
    assert(g.kg(['pr', 'evidence', 'attach', '--row', 'EV-1', '--steps', 'Open the app again', shot2]).status === 0, 'H1: attach a new capture after the commit');
    g.kg(['pr', 'evidence', 'sync']);
    const newRec = loadLedger(g.dir).records.filter(r => r.kind === 'file').pop();
    assert(ev().includes(`| EV-1 | ${newRec?.file_name} |`) && !ev().includes(`| EV-1 | ${rec?.file_name} |`) && ev().includes(`| EV-3 | ${rec?.file_name} |`), 'H1: EV-1 lists only the new capture; a row not re-captured keeps its (now stale) file');
    const det = g.kg(['pr', 'evidence', 'detach', newRec?.id ?? 'x']);
    assert(det.status === 0 && !loadLedger(g.dir).records.some(r => r.id === newRec?.id) && !existsSync(join(g.dir, newRec?.file_name ?? 'x')), 'H1: detach drops the record and its copy', det.out + det.errOut);
    const runRec = loadLedger(g.dir).records.find(r => r.kind === 'run');
    assert(g.kg(['pr', 'evidence', 'detach', runRec?.id ?? 'x']).status === 2 && g.kg(['pr', 'evidence', 'detach', 'r-00000000']).status === 2, 'detach refuses a run record and an unknown id (exit 2)');
    // M2: only evidence/<one segment> is a safe recorded name
    assert(evidenceFilePath('/p', { file_name: 'evidence/a.png' }) === '/p/evidence/a.png' && [undefined, '../../secrets.json', 'evidence/../../s.json', 'evidence/a/b.png', 'evidence/', '/etc/passwd'].every(n => evidenceFilePath('/p', { file_name: n }) === null), 'M2: one shared path check accepts evidence/<name> and nothing else');
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

// --- knowle-1csz67m E-7: attach names the captures the new capture hides
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-hidden-ev-')));
  try {
    const mk = (n: string, c: string) => { const f = join(scratch, n); writeFileSync(f, c); return f; };
    const attach = (rows: string, f: string) => g.kg(['pr', 'evidence', 'attach', '--row', rows, '--steps', 'look', f]);
    const idOf = (out: string) => /^attached:(r-[0-9a-f]{8}) (\S+)/m.exec(out) ?? [];
    const MARK = 'was captured for an earlier diff'; // handover-cmds R-5: the line says what happened to the old capture, not that this attach replaced it
    const a = attach('EV-3,EV-4', mk('a.png', 'capture-a'));
    const [, aId, aFile] = idOf(a.out);
    assert(a.status === 0 && !a.errOut.includes(MARK), 'E-7: the first attach of a row prints no left-out line', a.errOut);
    const a2 = attach('EV-3', mk('a2.png', 'capture-a2'));
    const [, a2Id, a2File] = idOf(a2.out);
    assert(a2.status === 0 && !a2.errOut.includes(MARK), 'E-7: a second file for the same code state hides nothing', a2.errOut);
    writeFileSync(join(g.root, 'lib', 'export.dart'), 'void changed() {}\n'); commitAll(g.root, 'later');
    const b = attach('EV-3,EV-4', mk('b.png', 'capture-b'));
    const lines = b.errOut.split('\n').filter(l => l.includes(MARK));
    const lineA = lines.find(l => l.includes(`attached:${aId} `)) ?? '';
    const lineA2 = lines.find(l => l.includes(`attached:${a2Id} `)) ?? '';
    assert(b.status === 0 && lines.length === 2, 'E-7: one line per hidden record after a new capture on a changed tree', b.errOut);
    assert(lineA === `attached:${aId} ${aFile} for EV-3, EV-4 ${MARK}, so it stopped counting when the code changed and now leaves the evidence files table; capture it again if EV-3, EV-4 still need it`, 'R-5: a record left out for two rows gives one line naming both', lineA);
    assert(lineA2 === `attached:${a2Id} ${a2File} for EV-3 ${MARK}, so it stopped counting when the code changed and now leaves the evidence files table; capture it again if EV-3 still needs it`, 'R-5: the other left-out record names its own row, with "needs" for one row', lineA2);
    const again = attach('EV-3,EV-4', mk('b-again.png', 'capture-b'));
    assert(again.status === 0 && !again.errOut.includes(MARK), 'E-7: the same content attached again at the same code state hides nothing', again.errOut);
    assert(/^attached:r-[0-9a-f]{8} /m.test(b.out) && !b.out.includes(MARK), 'E-7: the attached line stays on stdout and the left-out lines go to stderr', b.out);
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

// --- knowle-jt539zw R-4: kg pr evidence retire
{
  const g = await makeGoodPacketCopy();
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kg-retire-ev-')));
  try {
    const ev = () => readFileSync(join(g.dir, 'EVIDENCE.md'), 'utf-8');
    const recFile = (id: string) => readFileSync(join(g.dir, 'runs', `${id}.json`), 'utf-8');
    const shot = join(scratch, 'shot.png'); writeFileSync(shot, 'retire-png');
    g.kg(['pr', 'evidence', 'attach', '--row', 'EV-1', '--steps', 'look', shot]);
    const att = loadLedger(g.dir).records.find(r => r.kind === 'file');
    const run = loadLedger(g.dir).records.find(r => r.kind === 'run' && r.command === 'make gate');
    const retiredFiles = () => (existsSync(join(g.dir, 'retired')) ? readdirSync(join(g.dir, 'retired')) : []);
    assert(!!att && !!run, 'retire setup: a run and an attached file are in the ledger');

    // refusals write nothing (E-5)
    for (const [what, args] of [['no --reason', [run!.id]], ['an empty reason', [run!.id, '--reason', '  ']], ['an unknown id', ['r-00000000', '--reason', 'x']], ['no id', ['--reason', 'x']]] as [string, string[]][]) {
      assert(g.kg(['pr', 'evidence', 'retire', ...args]).status === 2, `retire refuses ${what} (exit 2)`);
    }
    assert(retiredFiles().length === 0, 'a refusal writes nothing');

    // retire an attached file and a run: the record files are byte-identical afterwards
    const before = { a: recFile(att!.id), r: recFile(run!.id) };
    const t1 = g.kg(['pr', 'evidence', 'retire', att!.id, '--reason', 'wrong screen']);
    const t2 = g.kg(['pr', 'evidence', 'retire', run!.id, '--reason', 'ran on the old tree']);
    assert(t1.status === 0 && t2.status === 0 && /^retired r-[0-9a-f]{8}: wrong screen/m.test(t1.out), 'retire: exit 0 and one line', t1.out + t1.errOut + t2.errOut);
    assert(recFile(att!.id) === before.a && recFile(run!.id) === before.r, 'the retired record files are byte-identical');
    const led = loadLedger(g.dir);
    assert(led.bad.length === 0 && !led.records.some(r => r.id === att!.id || r.id === run!.id) && led.retired.length === 2, 'the ledger no longer counts them and lists the retirements', JSON.stringify(led.retired));
    const again = g.kg(['pr', 'evidence', 'retire', run!.id, '--reason', 'again']);
    assert(again.status === 2, 'a second retire of the same record is refused (no undo, no overwrite)');

    // sync: the proof file names them with who, when, why; the file table drops the retired file
    const sy = g.kg(['pr', 'evidence', 'sync']);
    assert(sy.status === 0, 'sync after a retire: exit 0', sy.errOut);
    const text = ev();
    assert(new RegExp(`^- retired:${att!.id} by \\S+ at \\S+: wrong screen$`, 'm').test(text) && new RegExp(`^- retired:${run!.id} by \\S+ at \\S+: ran on the old tree$`, 'm').test(text), 'the test result names each retirement with who, when and why', text);
    assert(!text.includes(att!.file_name ?? 'zz') && !text.includes(`run:${run!.id}`), 'the retired file and run are gone from the tables and run lines');
    const r = await lint(g);
    assert(!r.violations.some(v => v.rule === 'X3' || v.rule === 'E1'), 'X3 and E1 still pass after a retire', r.violations.map(v => `${v.rule} ${v.reason}`).join('; '));
  } finally { rmSync(scratch, { recursive: true, force: true }); g.cleanup(); }
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
