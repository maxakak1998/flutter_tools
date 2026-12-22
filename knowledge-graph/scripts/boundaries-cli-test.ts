#!/usr/bin/env npx tsx
/**
 * Architecture gate 2 (boundaries) through the commands: `kg change lint --complete` scoping and, once gate 1's
 * `kg change modules --check` exists, check mode, flags and exit codes, in temp git repositories (Epic knowle-kj87o8r,
 * R-6 to R-8, E-3, E-4, E-6, E-8 to E-11).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { createHash } from 'crypto';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { assert, lint, finish } from './fixtures/pr-lint-helpers.js';
import type { LintRun } from '../src/pr/lint.js';
import { baselinePathOf } from '../src/pr/boundaries.js';
import { gitc } from './fixtures/pr-git.js';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const put = (g: GoodPacket, rel: string, text: string): void => { mkdirSync(dirname(join(g.root, rel)), { recursive: true }); writeFileSync(join(g.root, rel), text); };
const dRules = (r: LintRun): string => r.violations.filter(v => /^D\d$/.test(v.rule)).map(v => v.rule).sort().join(',');
const dText = (r: LintRun): string => r.violations.filter(v => /^D\d$/.test(v.rule)).map(v => `${v.rule} ${v.reason}`).join(' / ');
const GRAPH = '.knowledge-graph/cache/import-graph.json';

/** M01 owns lib/**, M02 owns svc/**; lib/export.dart imports svc/a.ts in the graph. `command` is the graph setting's command. */
function setup(g: GoodPacket, o: { setting?: 'shared' | 'local' | 'none'; command?: string; deps?: string; importsSvc?: boolean } = {}): void {
  const exportText = readFileSync(join(g.root, 'lib/export.dart'), 'utf-8');
  put(g, 'docs/architect/M02-svc/module.yaml', 'id: M02\nname: "Svc"\nowns:\n  - "svc/**"\n');
  put(g, 'docs/architect/M02-svc/contract.yaml', 'module: M02\n');
  put(g, 'docs/architect/M01-export/contract.yaml', `module: M01\n${o.deps ?? ''}`);
  put(g, 'docs/architect/arch-kit.yaml', 'title: fixture\ncheck:\n  ownership: {include: ["lib/**", "svc/**"], exclude: []}\n');
  put(g, 'svc/a.ts', 'a');
  const files = { 'lib/export.dart': { sha256: sha(exportText), imports: o.importsSvc === false ? [] : ['svc/a.ts'] }, 'svc/a.ts': { sha256: sha('a'), imports: [] } };
  put(g, GRAPH, JSON.stringify({ version: 1, include: ['lib/**', 'svc/**'], files }));
  writeFileSync(join(g.root, '.git/info/exclude'), '.knowledge-graph/cache/\n');
  const setting = { import_graph: { path: GRAPH, command: o.command ?? 'npm run arch:graph' } };
  const file = join(g.root, '.knowledge-graph', o.setting === 'local' ? 'settings.local.json' : 'settings.json');
  if (o.setting !== 'none') {
    const s = existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) : {};
    s.modules = { ...(s.modules ?? {}), ...setting };
    writeFileSync(file, JSON.stringify(s, null, 2));
  }
  commitAll(g.root, withRefs('boundaries setup', g.beadRef));
}
const withCase = async (f: (g: GoodPacket) => Promise<void>): Promise<void> => { const g = await makeGoodPacketCopy(); try { await f(g); } finally { g.cleanup(); } };

// no setting, with docs: exactly the off info line, no D fault (E-6)
await withCase(async g => {
  setup(g, { setting: 'none' });
  const r = await lint(g);
  assert(dRules(r) === '' && r.info.filter(l => l.includes('boundaries check off')).join() === 'info: boundaries check off: no modules.import_graph setting', 'E-6: no setting: one off line and no D fault', r.info.join('|'));
});
// only a local layer sets it (locked key): the F2 line and the off line, no check (E-9)
await withCase(async g => {
  setup(g, { setting: 'local' });
  const r = await lint(g);
  assert(dRules(r) === '' && r.info.some(l => l === 'info: boundaries check off: no modules.import_graph setting'), 'E-9: a local-layer value is ignored: off line, no check', `${dText(r)} ${r.info.join('|')}`);
  assert(r.lines.some(l => /F2 .*modules\.import_graph/.test(l)) || r.info.some(l => /F2 .*modules\.import_graph/.test(l)), 'E-9: the settings loader reports F2 for it', r.lines.join('|'));
});
// the planning and the plain lint do not run it
await withCase(async g => {
  setup(g);
  const plain = await lint(g, false);
  assert(dRules(plain) === '' && !plain.info.some(l => l.includes('boundaries')), 'the plain lint does not run the boundaries part', dText(plain));
});
// D1 for a touched module (owned path lib/export.dart changed), fixed by a depends_on line, D2 by an unbacked line (E-3)
await withCase(async g => {
  setup(g);
  const r = await lint(g);
  assert(dRules(r) === 'D1' && /M01 imports M02/.test(dText(r)), 'R-8: D1 for the touched module', dText(r));
});
await withCase(async g => {
  setup(g, { deps: 'depends_on:\n  - {to: M02, transport: import}\n' });
  assert(dRules(await lint(g)) === '', 'R-8: a depends_on line fixes the D1');
});
await withCase(async g => {
  setup(g, { importsSvc: false, deps: 'depends_on:\n  - {to: M02, transport: import}\n' });
  const r = await lint(g);
  assert(dRules(r) === 'D2', 'E-3: a change that only adds an unbacked import line gives D2', dText(r));
});
// stale graph: D3 names the command and never runs it (E-10)
await withCase(async g => {
  const marker = join(g.root, '..', 'marker-ran');
  setup(g, { command: `touch ${marker}` });
  put(g, 'svc/a.ts', 'changed');
  commitAll(g.root, withRefs('svc change', g.beadRef));
  const r = await lint(g);
  assert(dRules(r) === 'D3' && /stale/.test(dText(r)) && dText(r).includes(`run touch ${marker}`), 'D3 for a stale graph names the command', dText(r));
  assert(!existsSync(marker), 'E-10: the command is named, not run');
});
// E-8: a committed new file in include that the graph lacks is D3; an untracked one gives nothing
await withCase(async g => {
  setup(g);
  put(g, 'svc/new.ts', 'n');
  const untracked = await lint(g);
  assert(dRules(untracked) === 'D1', 'E-8: an untracked new file gives nothing', dText(untracked));
  commitAll(g.root, withRefs('new file', g.beadRef));
  const committed = await lint(g);
  assert(committed.violations.some(v => v.rule === 'D3' && /svc\/new\.ts/.test(v.reason)), 'E-8: a committed new file missing from the graph is D3', dText(committed));
});
// E-4: a change that only breaks the baseline file is D7
await withCase(async g => {
  setup(g, { deps: 'depends_on:\n  - {to: M02, transport: import}\n' });
  put(g, baselinePathOf('docs/architect'), '{nope');
  commitAll(g.root, withRefs('break the baseline', g.beadRef));
  const r = await lint(g);
  assert(dRules(r) === 'D7', 'E-4: a broken baseline file is D7', dText(r));
});

// ---------- check mode: kg change modules --check [--base] [--write-baseline | --shrink-baseline] ----------
const BASELINE = baselinePathOf('docs/architect');
const check = (g: GoodPacket, ...a: string[]) => g.kg(['change', 'modules', '--check', ...a]);
const rewriteGraph = (g: GoodPacket, imports: string[]): void => {
  const f = join(g.root, GRAPH);
  const o = JSON.parse(readFileSync(f, 'utf-8'));
  o.files['lib/export.dart'].imports = imports;
  writeFileSync(f, JSON.stringify(o));
};
await withCase(async g => {
  const marker = join(g.root, '..', 'check-marker');
  setup(g, { command: `touch ${marker}` });
  const bad = check(g);
  assert(bad.status === 1 && /D1 .*M01 imports M02/.test(bad.out), 'R-7: check mode exits 1 on a D1 and names it', `${bad.status} ${bad.out} ${bad.errOut}`);
  assert(!existsSync(marker), 'E-10: check mode names the command, never runs it');
  assert(check(g, '--base', 'no-such-ref').status === 2, 'R-7: an unknown base exits 2', String(check(g, '--base', 'no-such-ref').status));
  put(g, 'svc/a.ts', 'changed');
  const stale = check(g);
  assert(stale.status === 1 && /D3 .*stale/.test(stale.out) && stale.out.includes(`run touch ${marker}`), 'check mode: a stale graph is D3 naming the command', stale.out);
  assert(!existsSync(marker), 'E-10: still not run with a stale graph');
});
await withCase(async g => {
  setup(g, { deps: 'depends_on:\n  - {to: M02, transport: import}\n' });
  const ok = check(g, '--base', 'origin/main');
  assert(ok.status === 0 && /module dependencies match the docs/.test(ok.out), 'R-7: a declared dependency exits 0', `${ok.status} ${ok.out} ${ok.errOut}`);
});
await withCase(async g => {
  setup(g, {});
  // untracked new file in include: check mode judges tracked files only; staged, it is D3 (E-8)
  put(g, 'svc/new.ts', 'n');
  assert(!/new\.ts/.test(check(g).out), 'E-8: an untracked new file is not judged in check mode');
  gitc(g.root, 'add', 'svc/new.ts');
  assert(/D3 .*svc\/new\.ts/.test(check(g).out), 'E-8: a staged new file missing from the graph is D3 in check mode', check(g).out);
});
await withCase(async g => {
  setup(g, {});
  const w = check(g, '--write-baseline');
  assert(w.status === 0 && existsSync(join(g.root, BASELINE)) && /"rule": "D1", "from": "M01", "to": "M02"/.test(readFileSync(join(g.root, BASELINE), 'utf-8')), 'R-6: --write-baseline writes the current D1 lines', `${w.status} ${w.errOut}`);
  assert(check(g, '--base', 'HEAD').status === 0, 'R-6: the written baseline accepts the current state (adoption: no file at the base needed with --base HEAD)');
  const again = check(g, '--write-baseline');
  assert(again.status === 1 && /baseline exists: it may only shrink/.test(again.errOut), 'R-6: --write-baseline refuses when the file exists', again.errOut);
  rewriteGraph(g, []);
  const d4 = check(g, '--base', 'HEAD');
  assert(d4.status === 1 && /D4 /.test(d4.out) && /no longer occurs/.test(d4.out), 'R-6: a fixed mismatch is D4', d4.out);
  const sh = check(g, '--shrink-baseline');
  assert(sh.status === 0 && check(g, '--base', 'HEAD').status === 0, 'R-6: --shrink-baseline drops the D4 line and the check passes', `${sh.status} ${sh.errOut}`);
  put(g, BASELINE, '{nope');
  const refused = check(g, '--shrink-baseline');
  assert(refused.status === 1 && /^D7 /m.test(refused.out), 'R-6: both flags are refused while D7 stands', `${refused.status} ${refused.out}`);
});
// D5 against --base, and E-11: on the target branch itself no line counts as added
await withCase(async g => {
  setup(g, {});
  const baseFile = '{"version": 1, "accepted": [\n]}\n';
  put(g, BASELINE, baseFile);
  commitAll(g.root, withRefs('empty baseline', g.beadRef));
  const base = gitc(g.root, 'rev-parse', 'HEAD').trim();
  put(g, BASELINE, '{"version": 1, "accepted": [\n  {"rule": "D1", "from": "M01", "to": "M02", "reason": "x"}\n]}\n');
  commitAll(g.root, withRefs('add a baseline line', g.beadRef));
  const d5 = check(g, '--base', base);
  assert(d5.status === 1 && /D5 .*baseline line D1 M01 -> M02 was added/.test(d5.out), 'R-6: a line added since the base is D5', d5.out);
  gitc(g.root, 'push', '-q', 'origin', 'HEAD:main');
  gitc(g.root, 'checkout', '-q', '-B', 'main', 'origin/main');
  const onTarget = check(g);
  assert(onTarget.status === 0, 'E-11: on the target branch with a line added in HEAD and no --base: no D5', `${onTarget.status} ${onTarget.out} ${onTarget.errOut}`);
});
await withCase(async g => {
  setup(g, { setting: 'none' });
  const r = check(g, '--write-baseline');
  assert(r.status === 2, 'no modules.import_graph setting: --write-baseline is a usage error', String(r.status));
});

// ---------- touched and untouched modules (R-8): the old state sits on the target branch, the change on the feature branch ----------
/** M03 owns old/**; svc/a.ts imports old/b.ts (M02 -> M03). The state is committed on main and the feature branch rebased on it. */
async function onMain(g: GoodPacket, baseline: string | null, f: () => void): Promise<void> {
  const branch = gitc(g.root, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  gitc(g.root, 'checkout', '-q', 'main');
  f();
  if (baseline !== null) put(g, baselinePathOf('docs/architect'), baseline);
  commitAll(g.root, 'old state on the target branch');
  gitc(g.root, 'push', '-q', 'origin', 'main');
  gitc(g.root, 'checkout', '-q', branch);
  gitc(g.root, 'rebase', '-q', 'main');
}
/** The graph is not committed (ignored), so it is written after the rebase, from the files as they are then. */
const oldGraph = (g: GoodPacket, exportImports: string[]): void => {
  const files = { 'lib/export.dart': { sha256: sha(readFileSync(join(g.root, 'lib/export.dart'), 'utf-8')), imports: exportImports }, 'svc/a.ts': { sha256: sha('a'), imports: ['old/b.ts'] }, 'old/b.ts': { sha256: sha('b'), imports: [] } };
  put(g, GRAPH, JSON.stringify({ version: 1, include: ['lib/**', 'svc/**', 'old/**'], files }));
};
const oldState = (g: GoodPacket): void => {
  put(g, 'docs/architect/arch-kit.yaml', 'title: fixture\ncheck:\n  ownership: {include: ["lib/**", "svc/**", "old/**"], exclude: []}\n');
  put(g, 'docs/architect/M02-svc/module.yaml', 'id: M02\nname: "Svc"\nowns:\n  - "svc/**"\n');
  put(g, 'docs/architect/M02-svc/contract.yaml', 'module: M02\n');
  put(g, 'docs/architect/M03-old/module.yaml', 'id: M03\nname: "Old"\nowns:\n  - "old/**"\n');
  put(g, 'docs/architect/M03-old/contract.yaml', 'module: M03\n');
  put(g, 'svc/a.ts', 'a'); put(g, 'old/b.ts', 'b');
  writeFileSync(join(g.root, '.git/info/exclude'), '.knowledge-graph/cache/\n');
  const f = join(g.root, '.knowledge-graph/settings.json');
  const o = JSON.parse(readFileSync(f, 'utf-8'));
  o.modules = { import_graph: { path: GRAPH, command: 'npm run arch:graph' } };
  writeFileSync(f, JSON.stringify(o, null, 2));
};
await withCase(async g => {
  // lib/export.dart is the only changed file of the branch, and it now imports svc/a.ts (M01 -> M02): hash the new text into the graph
  await onMain(g, null, () => oldState(g));
  oldGraph(g, ['svc/a.ts']);
  const r = await lint(g);
  assert(dRules(r) === 'D1' && /M01 imports M02/.test(dText(r)), 'R-8: the old M02 -> M03 mismatch is not reported for an untouched change; the touched module is', dText(r));
  assert(check(g, '--base', 'origin/main').out.split('\n').filter(l => l.startsWith('D1')).length === 2, 'check mode judges every module: both D1 lines');
});
await withCase(async g => {
  // main accepts M02 -> M03 in the baseline; the branch removes that line: M02 and M03 are touched by the changed baseline line
  const line = '{"version": 1, "accepted": [\n  {"rule": "D1", "from": "M02", "to": "M03", "reason": "x"}\n]}\n';
  await onMain(g, line, () => oldState(g));
  oldGraph(g, []);
  const before = await lint(g);
  assert(dRules(before) === '', 'R-8: with the line accepted and nothing touching M02 or M03 there is no D1', dText(before));
  put(g, baselinePathOf('docs/architect'), '{"version": 1, "accepted": [\n]}\n');
  commitAll(g.root, withRefs('drop the baseline line', g.beadRef));
  const after = await lint(g);
  assert(dRules(after) === 'D1' && /M02 imports M03/.test(dText(after)), 'R-8: a changed baseline line touches the modules it names', dText(after));
});

finish();
