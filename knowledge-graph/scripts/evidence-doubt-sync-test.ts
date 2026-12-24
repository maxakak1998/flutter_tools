#!/usr/bin/env npx tsx
/**
 * evidence-doubt (knowle-d129tsb) R-10, R-12, E-2, E-7: verdicts travel and merge between two machines (team-sync
 * fixture: two clones, one bare remote). The second machine's write is not yet exported when it pulls, so both sides
 * judged the same base. New modules are loaded inside each case. `guard` cases pass on the old code by design.
 * Run one case by name: npx tsx scripts/evidence-doubt-sync-test.ts P-1
 */
import { createHash } from 'crypto';
import { rmSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { newTop, firstMachine, cloneMachine, chunkInput, type Machine } from './fixtures/team-sync.js';
import { exportChunk } from '../src/sync/export.js';
import { canonicalSyncFile, stableStringify } from '../src/sync/format.js';
import { syncBasePath } from '../src/sync/sync-base.js';
import { writeGuardFor } from '../src/sync/kg-format.js';
import { exportChunkToFile } from '../src/sync/export.js';
import { handleValidate } from '../src/tools/validate.js';
import { loadConfig } from '../src/config.js';
import { KG_FORMAT } from '../src/version.js';
import { checkForNewerSyncFiles } from '../src/sync/sync-gate.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const only = process.argv[2];
const learning = loadConfig().learning;
const V = async (): Promise<any> => import('../src/verdicts.js' as string);

type Keep = (m: Machine) => Machine;
async function run(name: string, fn: (top: string, bare: string, keep: Keep) => Promise<void>): Promise<void> {
  if (only && !name.startsWith(only)) return;
  console.error(`\n📋 ${name}`);
  const { top, bare } = newTop('kg-doubt-sync-');
  const machines: Machine[] = [];
  try { await fn(top, bare, (m) => { machines.push(m); return m; }); }
  catch (e) { assert(false, name, `threw: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`); }
  finally {
    for (const m of machines) { try { await m.close(); } catch { /* ignore */ } }
    rmSync(top, { recursive: true, force: true });
  }
}

async function pair(top: string, bare: string, keep: Keep, extra: Record<string, unknown> = {}): Promise<[Machine, Machine]> {
  const A = keep(await firstMachine(top, bare, 'A'));
  await A.write(() => A.store(chunkInput('x', extra as any)));
  await A.flush(); A.commit('seed'); A.push();
  const B = keep(await cloneMachine(top, bare, 'B'));
  await B.sync();
  return [A, B];
}
/** A new millisecond, so two verdicts made one after the other have different times. */
async function tick(): Promise<void> { const t = Date.now(); while (Date.now() === t) await new Promise(r => setTimeout(r, 1)); }
type Op = (m: Machine) => Promise<void>;
const judge = (action: 'confirm' | 'refute', kind?: string, evidence = `${action} ${kind ?? 'unstated'}`): Op => async (m) => {
  const c = await m.byS('x');
  await (handleValidate as any)(m.storage, c.id, action, learning, evidence, undefined, { kind, by: m.name });
  m.exporter.queueChunkExport(c.id);
};
const evolve = (content: string): Op => (m) => m.evolve('x', content);
const then = (...ops: Op[]): Op => async (m) => { for (const o of ops) { await o(m); await tick(); } };

async function ship(m: Machine, msg: string): Promise<void> { await m.flush(); m.commit(msg); m.push(); }
/**
 * `opA` happens first in time, `opB` second, neither machine having seen the other. `first` ships; the other pulls while
 * its own write is still in the debounce, imports, exports and ships; `first` pulls and imports.
 */
async function meet(A: Machine, B: Machine, opA: Op, opB: Op, first: 'A' | 'B'): Promise<{ second: Machine; winner: Machine }> {
  await A.write(() => opA(A));
  await tick();
  await B.write(() => opB(B));
  const [w, s] = first === 'A' ? [A, B] : [B, A];
  await ship(w, 'first ships');
  const p = s.pull();
  if (p.code !== 0) throw new Error(`pull refused: ${p.out.split('\n')[0]}`);
  await s.sync();
  return { second: s, winner: w };
}
async function settle(second: Machine, other: Machine): Promise<void> {
  await ship(second, 'second ships');
  const p = other.pull();
  if (p.code !== 0) throw new Error(`pull refused: ${p.out.split('\n')[0]}`);
  await other.sync();
  await other.flush();
}
const verdicts = async (m: Machine): Promise<string[]> => ((await m.byS('x')) as any).verdicts ?? [];
const line = async (m: Machine): Promise<string | undefined> => (await V()).doubtLine(await m.byS('x'));
/** Both machines end equal: verdicts, lifecycle, content and file. */
async function same(id: string, A: Machine, B: Machine): Promise<void> {
  const [a, b] = [await A.byS('x'), await B.byS('x')];
  assert(((a as any).verdicts ?? []).length > 0 && JSON.stringify((a as any).verdicts) === JSON.stringify((b as any).verdicts) && a.lifecycle === b.lifecycle && a.content === b.content && A.rawFile('x') === B.rawFile('x') && A.conflicts().length === 0 && B.conflicts().length === 0,
    `${id}: both end with equal verdicts, lifecycle and file and no conflict entry`, JSON.stringify([(a as any).verdicts, (b as any).verdicts, a.lifecycle, b.lifecycle]));
}
const has = (l: string[], kind: string, action: string): boolean => l.some(x => x.startsWith(`${kind}|${action}|`));

interface Pair { id: string; opA: Op; opB: Op; extra?: Record<string, unknown>; expect: (A: Machine, B: Machine, id: string) => Promise<void> }
const PAIRS: Pair[] = [
  { id: 'R-10 confirm then doubt', opA: judge('confirm', 'owner'), opB: judge('refute', 'reasoning'), expect: async (A, B, id) => {
    for (const m of [A, B]) assert(!!(await line(m)) && has(await verdicts(m), 'owner', 'confirm') && has(await verdicts(m), 'reasoning', 'refute'), `${id}: ${m.name} keeps both and shows the line`, JSON.stringify(await verdicts(m)));
  } },
  { id: 'R-10 doubt then confirm', opA: judge('refute', 'reasoning'), opB: judge('confirm', 'owner'), expect: async (A, B, id) => {
    for (const m of [A, B]) assert((await line(m)) === undefined && has(await verdicts(m), 'owner', 'confirm') && has(await verdicts(m), 'reasoning', 'refute'), `${id}: ${m.name} keeps both and shows no line`, JSON.stringify(await verdicts(m)));
  } },
  { id: 'R-10 reality refute and reality confirm', opA: judge('refute', 'reality'), opB: judge('confirm', 'reality'), expect: async (A, B, id) => {
    for (const m of [A, B]) assert((await m.byS('x')).lifecycle === 'refuted' && has(await verdicts(m), 'reality', 'refute') && has(await verdicts(m), 'reality', 'confirm'), `${id}: hidden on ${m.name}, both texts kept`, JSON.stringify(await verdicts(m)));
  } },
  { id: 'R-10 evolve and doubt of the old text', opA: evolve('A corrected text'), opB: judge('refute', 'reasoning'), expect: async (A, B, id) => {
    for (const m of [A, B]) assert((await m.byS('x')).content === 'A corrected text' && (await line(m)) === undefined && has(await verdicts(m), 'reasoning', 'refute'), `${id}: ${m.name} has the new text and no line`, JSON.stringify(await verdicts(m)));
  } },
  { id: 'R-10 evolve and plain confirm of the old text', opA: judge('confirm'), opB: evolve('B corrected text'), expect: async (A, B, id) => {
    for (const m of [A, B]) assert((await m.byS('x')).content === 'B corrected text' && has(await verdicts(m), 'unstated', 'confirm') && (await line(m)) === undefined, `${id}: ${m.name} has the new text, the confirm kept, no line`, JSON.stringify(await verdicts(m)));
  } },
];

/** A refute on one machine against an edit that changes the state or the text on the other: a person decides. */
async function conflictCase(label: string, opA: Op, opB: Op, extra: Record<string, unknown>, prepare: ((m: Machine) => Promise<void>) | null): Promise<void> {
  for (const action of ['keep-local', 'accept-remote'] as const) {
    await run(`R-10 ${label}: ${action}`, async (top, bare, keep) => {
      const [A, B] = await pair(top, bare, keep, extra);
      if (prepare) await prepare(B);
      const { second, winner } = await meet(A, B, opA, opB, 'A');
      const cs = second.conflicts();
      assert(cs.length === 1 && cs[0].sync_id === 'x', `R-10 ${label}: one conflict entry`, JSON.stringify(cs));
      const refuteKey = 'reality|refute|';
      const otherVerdicts = await verdicts(second);
      await second.resolve('x', action);
      const merged = await verdicts(second);
      assert(merged.some(x => x.startsWith(refuteKey)) && otherVerdicts.every(v => merged.includes(v)), `R-10 ${label}: after ${action} both sides' verdicts are kept`, JSON.stringify(merged));
      await settle(second, winner);
      await same(`R-10 ${label} ${action}`, A, B);
    });
  }
}

async function main(): Promise<void> {
  console.error('🧪 evidence-doubt sync test (two clones, one bare remote)');

  let n = 0;
  for (const p of PAIRS) {
    n++;
    for (const first of ['A', 'B'] as const) {
      await run(`P-${n} ${p.id} (${first} ships first)`, async (top, bare, keep) => {
        const [A, B] = await pair(top, bare, keep, p.extra);
        const { second, winner } = await meet(A, B, p.opA, p.opB, first);
        await settle(second, winner);
        await same(p.id, A, B);
        await p.expect(A, B, p.id);
      });
    }
  }

  await run('R-10 a cleared doubt against an old copy', async (top, bare, keep) => {
    const [A, B] = await pair(top, bare, keep);
    await A.write(() => judge('refute', 'reasoning')(A));
    await ship(A, 'A doubts');
    B.pull(); await B.sync();
    assert(!!(await line(B)), 'R-10 a cleared doubt: B has the doubt first', JSON.stringify(await verdicts(B)));
    await tick();
    await A.write(() => judge('confirm', 'owner')(A));
    await ship(A, 'A clears');
    await B.write(() => B.edit('x', { summary: 'B still holds the old doubt' }));
    const p = B.pull();
    if (p.code !== 0) throw new Error(p.out);
    await B.sync();
    await settle(B, A);
    await same('R-10 a cleared doubt', A, B);
    assert((await line(A)) === undefined && (await line(B)) === undefined && has(await verdicts(B), 'owner', 'confirm'), 'R-10 a cleared doubt stays cleared', JSON.stringify(await verdicts(B)));
  });

  await conflictCase('refute against evolve', judge('refute', 'reality'), then(judge('refute', 'reasoning'), evolve('B new text')), {}, null);
  await conflictCase('refute against a third confirm that validates', judge('refute', 'reality'), judge('confirm', 'owner'),
    { lifecycle: 'hypothesis' }, async (m) => { const c = await m.byS('x'); await m.storage.updateChunk(c.id, { confidence: 0.8, validation_count: 2 }); });

  // ---------------- R-12: the upgrade from sync_extra
  const kept = 'owner|confirm|agent:old|2026-12-01T00:00:00.000Z|12345678|kept by the old build';
  /** A database the older build left: `verdicts` as an unknown field, and the base hash that build computed. */
  async function oldBuild(m: Machine, withBase: boolean, held: string[] = [kept]): Promise<void> {
    const c = await m.byS('x');
    const file: Record<string, unknown> = { ...exportChunk(c), verdicts: held };
    writeFileSync(m.filePath('x'), stableStringify(file) + '\n');
    await m.storage.updateChunk(c.id, { sync_extra: JSON.stringify({ verdicts: held }) });
    const projected: Record<string, unknown> = { ...canonicalSyncFile(file as any), verdicts: held };
    for (const k of ['updated_at', 'version', 'attachment_refs', 'blocked_by', 'bead_links']) delete projected[k];
    const path = syncBasePath(m.storage);
    if (!withBase) { rmSync(path, { force: true }); return; }
    const map = JSON.parse(readFileSync(path, 'utf-8'));
    map.x = { h: createHash('sha256').update(stableStringify(projected)).digest('hex').slice(0, 16) };
    writeFileSync(path, JSON.stringify(map) + '\n');
  }
  const adopt = async (m: Machine): Promise<void> => (await import('../src/sync/sync-base.js') as any).adoptKnownExtras(m.storage, m.syncDir);
  for (const withBase of [true, false]) {
    const id = withBase ? 'R-12' : 'E-7';
    await run(`${id} adoption${withBase ? '' : ' with no base map'}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep);
      await oldBuild(A, withBase);
      await adopt(A);
      const c = (await A.byS('x')) as any;
      assert(JSON.stringify(c.verdicts) === JSON.stringify([kept]) && !/verdicts/.test(c.sync_extra ?? ''), `${id}: the column holds what sync_extra held`, JSON.stringify([c.verdicts, c.sync_extra]));
      const before = JSON.stringify([c.verdicts, c.sync_extra, readFileSync(syncBasePath(A.storage), 'utf-8')]);
      await adopt(A);
      const again = (await A.byS('x')) as any;
      assert(JSON.stringify([again.verdicts, again.sync_extra, readFileSync(syncBasePath(A.storage), 'utf-8')]) === before, `${id}: a second run changes nothing`);
      if (!withBase) return;
      const file = A.fileOf('x');
      writeFileSync(A.filePath('x'), stableStringify({ ...file, summary: 'changed on another machine', updated_at: new Date().toISOString() }) + '\n');
      await A.sync();
      assert((await A.byS('x')).summary === 'changed on another machine' && A.conflicts().length === 0, 'R-12: a file changed remotely is taken with no conflict', JSON.stringify(A.conflicts()));
      await A.write(() => judge('refute', 'reasoning', 'a new doubt')(A));
      await A.flush();
      const v = A.fileOf('x').verdicts ?? [];
      assert(v.includes(kept) && v.some((x: string) => x.startsWith('reasoning|refute|')), 'R-12: the next validate exports them with the new one', JSON.stringify(v));
    });
  }

  await run('R-12 the format', async (top, bare, keep) => {
    assert(KG_FORMAT > 41, 'R-12: KG_FORMAT is above 41, the format before the verdicts column', `${KG_FORMAT}`);
    const [A] = await pair(top, bare, keep);
    await A.write(() => judge('refute', 'reality')(A));
    await A.flush();
    assert((A.fileOf('x').verdicts ?? []).length === 1, 'R-12: a chunk with verdicts exports them', A.rawFile('x') ?? '');
    writeFileSync(A.configPath, JSON.stringify({ version: 2, project_id: 'team', project_name: 'team', kg_format: KG_FORMAT }) + '\n');
    const before = A.rawFile('x');
    const c = await A.byS('x');
    await A.storage.updateChunk(c.id, { summary: 'an older build tries' });
    const outcome = await exportChunkToFile(await A.byS('x'), A.syncDir, { guard: writeGuardFor(A.configPath, KG_FORMAT - 1) });
    assert(outcome === 'refused_format' && A.rawFile('x') === before && (A.fileOf('x').verdicts ?? []).length === 1, 'R-12: a build one format lower is refused and the file stays byte-identical', String(outcome));
  });

  await run('R-12 guard: old files are not rewritten', async (top, bare, keep) => {
    const [, B] = await pair(top, bare, keep);
    await B.importNow();
    await B.flush();
    assert(B.porcelain().length === 0, 'R-12: guard: an import does not rewrite a sync file without the field', B.porcelain().join(' | '));
  });

  await run('E-2 a hand-edited file', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep);
    const good = 'owner|refute|agent:h|2026-12-01T00:00:00.000Z|12345678|hand';
    writeFileSync(A.filePath('x'), stableStringify({ ...A.fileOf('x'), verdicts: ['garbage', 'a|b|c', good] }) + '\n');
    await A.sync();
    assert(JSON.stringify(await verdicts(A)) === JSON.stringify([good]) && A.conflicts().length === 0, 'E-2: the malformed elements are dropped on import, no throw, no conflict', JSON.stringify(await verdicts(A)));
  });

  // ---------------- K2 (knowle-1urqg80): a note edited here on the older build, then the upgrade
  const older = 'unstated|confirm|agent:old|2026-12-01T00:00:00.000Z|12345678|kept by the old build';
  const added = (kind: string, action: string): string => `${kind}|${action}|agent:other|2026-12-02T00:00:00.000Z|12345678|from another machine`;
  const EDIT = 'edited here on the older build';
  /** A confirm is no change of the note only where the note is already validated: it then moves no state. */
  const proven = (action: string): Record<string, unknown> => (action === 'confirm' ? { lifecycle: 'validated' } : {});
  const editSummary = async (m: Machine): Promise<void> => { await m.storage.updateChunk((await m.byS('x')).id, { summary: EDIT }); };
  const editedHere = async (m: Machine): Promise<void> => { await oldBuild(m, true, [older]); await editSummary(m); };
  const changeFile = (m: Machine, patch: Record<string, unknown>): void => writeFileSync(m.filePath('x'), stableStringify({ ...m.fileOf('x'), ...patch, updated_at: new Date().toISOString() }) + '\n');
  const upgrade = async (m: Machine): Promise<void> => { await adopt(m); await m.importNow(); await m.flush(); };
  /** The edit stands, no clash, and note and file hold every verdict in `held`. */
  const stands = async (m: Machine, held: string[], name: string): Promise<void> => {
    const c = (await m.byS('x')) as any;
    const f = m.fileOf('x');
    assert(m.conflicts().length === 0 && c.summary === EDIT && f.summary === EDIT && held.every(v => (c.verdicts ?? []).includes(v) && (f.verdicts ?? []).includes(v)),
      name, JSON.stringify([m.conflicts().map((x: any) => x.fields), c.summary, f.summary, c.verdicts, f.verdicts]));
  };

  await run('K2 R-3 edited only here', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep);
    await editedHere(A);
    await upgrade(A);
    await stands(A, [older], 'R-3: the edit stands, no conflict, and the file gets the edit and the held verdicts');
  });
  for (const [kind, action] of [['owner', 'confirm'], ['reasoning', 'refute']]) {
    await run(`K2 R-4 the file got a ${kind} ${action}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep, proven(action));
      await editedHere(A);
      changeFile(A, { verdicts: [older, added(kind, action)] });
      await upgrade(A);
      await stands(A, [older, added(kind, action)], `R-4: one more ${kind} ${action} in the file: no conflict, the edit stands, both verdicts in note and file`);
    });
  }
  await run('K2 R-5 the file got a confirm that moved its state', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep, { lifecycle: 'hypothesis' });
    await editedHere(A);
    changeFile(A, { lifecycle: 'validated', verdicts: [older, added('owner', 'confirm')] });
    const before = A.rawFile('x');
    await upgrade(A);
    assert(A.conflicts().length === 1 && (await A.byS('x')).summary === EDIT && (await A.byS('x')).lifecycle === 'hypothesis' && A.rawFile('x') === before,
      'R-5: guard: a confirm that moved the note to validated: one conflict entry, both versions kept', JSON.stringify(A.conflicts()));
  });
  await run('K2 R-5 the file got a confirm that brought a hidden note back', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep, { lifecycle: 'refuted' });
    await editedHere(A);
    changeFile(A, { lifecycle: 'hypothesis', verdicts: [older, added('owner', 'confirm')] });
    const before = A.rawFile('x');
    await upgrade(A);
    assert(A.conflicts().length === 1 && (await A.byS('x')).summary === EDIT && (await A.byS('x')).lifecycle === 'refuted' && A.rawFile('x') === before,
      'R-5: guard: a confirm that brought the note back to hypothesis: one conflict entry, both versions kept', JSON.stringify(A.conflicts()));
  });
  // What the older build leaves: the clash listed, and an import time later than every sync file, so only the upgrade can ask for one.
  const listed: Array<[string, (m: Machine) => Promise<void>, string[]]> = [
    ['R-4 the older build already listed the clash', editedHere, [older, added('owner', 'confirm')]],
    ['E-4 no verdict held and the older build already listed the clash', editSummary, [added('owner', 'confirm')]],
  ];
  for (const [label, edit, verdictsInFile] of listed) {
    const id = label.split(' ')[0];
    await run(`K2 ${label}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep, proven('confirm'));
      await edit(A);
      changeFile(A, { verdicts: verdictsInFile });
      writeFileSync(join(A.syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'x', kind: 'edit', summary: EDIT, fields: ['summary'] }]) + '\n');
      await new Promise(r => setTimeout(r, 20));
      const importedAt = new Date().toISOString();
      writeFileSync(join(A.syncDir, 'manifest.json'), JSON.stringify({ last_import_at: importedAt }) + '\n');
      assert(!checkForNewerSyncFiles(A.syncDir, importedAt), `${id}: before the upgrade the usual import has nothing to do`);
      await new Promise(r => setTimeout(r, 20));
      await adopt(A);
      await A.sync();
      await A.flush();
      await stands(A, verdictsInFile, `${id}: a clash the older build listed for one side only is gone after the usual startup import`);
    });
  }
  const changes: Array<[string, Record<string, unknown>]> = [
    ['another domain', { domain: 'other' }],
    ['a reality refute that hides it', { lifecycle: 'refuted', verdicts: [older, added('reality', 'refute')] }],
    ['an owner refute that hides it', { lifecycle: 'refuted', verdicts: [older, added('owner', 'refute')] }],
  ];
  for (const [label, patch] of changes) {
    await run(`K2 R-5 the file got ${label}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep);
      await editedHere(A);
      changeFile(A, patch);
      const before = A.rawFile('x');
      await upgrade(A);
      assert(A.conflicts().length === 1 && (await A.byS('x')).summary === EDIT && A.rawFile('x') === before,
        `R-5: guard: ${label}: one conflict entry, the note keeps the edit, the file stays byte-identical`, JSON.stringify(A.conflicts()));
    });
  }
  await run('K2 E-5 a listed clash of a note both sides changed', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep);
    await editedHere(A);
    changeFile(A, { domain: 'other' });
    writeFileSync(join(A.syncDir, '.conflicts.json'), JSON.stringify([{ sync_id: 'x', kind: 'edit', summary: EDIT, fields: ['domain', 'summary'] }]) + '\n');
    const before = A.rawFile('x');
    const mtime = statSync(A.filePath('x')).mtimeMs;
    await adopt(A);
    assert(statSync(A.filePath('x')).mtimeMs === mtime, 'E-5: guard: the file of a two-sided clash is not touched');
    await A.sync();
    await A.flush();
    assert(A.conflicts().length === 1 && (await A.byS('x')).summary === EDIT && A.rawFile('x') === before, 'E-5: guard: the entry stays, the note keeps the edit, the file stays byte-identical', JSON.stringify(A.conflicts()));
  });
  await run('K2 E-6 listed clashes with no readable file', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep);
    const list = join(A.syncDir, '.conflicts.json');
    writeFileSync(A.filePath('x'), '{ not json');
    writeFileSync(list, JSON.stringify([{ sync_id: 'x', kind: 'edit' }, { sync_id: 'gone', kind: 'delete' }]) + '\n');
    const before = readFileSync(list, 'utf-8');
    await adopt(A);
    assert(readFileSync(list, 'utf-8') === before && A.rawFile('x') === '{ not json', 'E-6: guard: a listed entry with a missing or broken file: no throw, nothing changes');
    writeFileSync(list, '{ not json');
    await adopt(A);
    assert(readFileSync(list, 'utf-8') === '{ not json', 'E-6: guard: a list that is not JSON: no throw, nothing changes');
  });
  const broken: Array<[string, (m: Machine) => void]> = [
    ['missing', (m) => rmSync(m.filePath('x'))],
    ['not JSON', (m) => writeFileSync(m.filePath('x'), '{ not json')],
  ];
  for (const [label, spoil] of broken) {
    await run(`K2 E-2 the sync file is ${label}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep);
      await editedHere(A);
      spoil(A);
      const base = readFileSync(syncBasePath(A.storage), 'utf-8');
      await adopt(A);
      const c = (await A.byS('x')) as any;
      assert(JSON.stringify(c.verdicts) === JSON.stringify([older]) && !/verdicts/.test(c.sync_extra ?? '') && readFileSync(syncBasePath(A.storage), 'utf-8') === base,
        `E-2: guard: a sync file that is ${label}: no throw, the verdicts move into the column, the base mark is unchanged`, JSON.stringify([c.verdicts, c.sync_extra]));
    });
  }
  await run('K2 E-3 a second adoption', async (top, bare, keep) => {
    const [A] = await pair(top, bare, keep);
    await editedHere(A);
    await adopt(A);
    const snap = async (): Promise<string> => { const c = (await A.byS('x')) as any; return JSON.stringify([c.summary, c.verdicts, c.sync_extra, readFileSync(syncBasePath(A.storage), 'utf-8'), A.rawFile('x')]); };
    const first = await snap();
    await adopt(A);
    assert(await snap() === first, 'E-3: guard: a second adoption changes nothing in the note, the base map or the file');
  });
  for (const [kind, action] of [['owner', 'confirm'], ['reasoning', 'refute']]) {
    await run(`K2 E-4 no verdict held, the file got a ${kind} ${action}`, async (top, bare, keep) => {
      const [A] = await pair(top, bare, keep, proven(action));
      await editSummary(A);
      changeFile(A, { verdicts: [added(kind, action)] });
      await upgrade(A);
      await stands(A, [added(kind, action)], `E-4: guard: a note with no held verdict and a first ${kind} ${action} in the file: no conflict, the edit stands`);
    });
  }
  await run('K2 R-9 the sync rule', async () => {
    const rule = readFileSync(join(import.meta.dirname, '..', '.claude', 'rules', 'sync.md'), 'utf-8');
    const l = rule.split('\n').find(x => x.includes('adoptKnownExtras')) ?? '';
    assert(/\bedited\b/.test(l), 'R-9: the adoptKnownExtras line of .claude/rules/sync.md says what happens to an edited note', l.slice(-200));
  });

  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
