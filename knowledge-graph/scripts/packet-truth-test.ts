#!/usr/bin/env npx tsx
/**
 * Packet truth (bead knowle-dpwtrnc, packet packet-truth): the change checks judge a packet by its recorded facts.
 *   Item 29: E1 judges kind, id, exit code and retirements of the proof file, not its wording (R-1 to R-3, E-1, E-2).
 *   Item 30: a gate skip written to packet.json only is not an E1 fault; the export copy lists it (R-4, E-3).
 *   Item 36: K2 reads a packet written before the template added an optional section (R-5, E-4).
 *   Item 37: the bead line compares the text fingerprint, not the version (R-6, E-5).
 * Every case goes through the commands (lint, sync, open, export copy), never through a new function, so the
 * file runs on the code before the fix. Needs `npm run build`.
 * Usage: npx tsx scripts/packet-truth-test.ts
 */
import { cpSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, type GoodPacket } from './fixtures/pr-fixture.js';
import { loadLedger, recordId, syncEvidence, type RunRecord } from '../src/pr/evidence.js';
import { openPacket, loadPacketModel, readPacket, writePacket, OpenError } from '../src/pr/packet-store.js';
import { readBead } from '../src/pr/bead.js';
import { rolesHash, shippedTemplatesDir } from '../src/pr/templates.js';
import { commitAll } from './fixtures/pr-git.js';
import { packetHash } from '../src/pr/validation-rules.js';
import { writeBodyCopies } from '../src/pr/pr-body.js';
import { o3Lines } from '../src/pr/module-coverage.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const OLD = 'sha256:' + 'a'.repeat(64);
const SECTION = 'test result section differs from the ledger';
const TABLE = 'table differs from the ledger';
let tick = 0;

/** A record as `evidence run` writes it, with its real id (X3). */
function rec(over: Record<string, unknown>): RunRecord {
  const base: Record<string, unknown> = {
    schema: 'kg-pr-run/1', kind: 'run', rows: ['EV-5'], command: 'make gate', exit_code: 0,
    started_at: `2026-12-22T10:00:${String(10 + tick++).padStart(2, '0')}.000Z`, duration_ms: 5, output_sha256: 'e'.repeat(64), output_bytes: 3, tail: 'x',
    diff_hash: OLD, head_sha: 'c'.repeat(40), dirty: false, kg_version: 'test', ...over,
  };
  base.id = recordId(base);
  return base as unknown as RunRecord;
}
const put = (g: GoodPacket, r: RunRecord): void => { mkdirSync(join(g.dir, 'runs'), { recursive: true }); writeFileSync(join(g.dir, 'runs', `${r.id}.json`), `${JSON.stringify(r, null, 2)}\n`); };
const evFile = (g: GoodPacket): string => join(g.dir, 'EVIDENCE.md');
const read = (g: GoodPacket): string => readFileSync(evFile(g), 'utf-8');
const open = (g: GoodPacket, parse = true) => openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse });
const sync = async (g: GoodPacket) => syncEvidence(await open(g), '');
const lint = (g: GoodPacket): string => { const r = g.kg(['pr', 'lint', '--complete', '--packet', g.id]); return `${r.out}\n${r.errOut}`; };
const flags = (g: GoodPacket) => { const t = lint(g); return { section: t.includes(SECTION), table: t.includes(TABLE), bypass: t.includes('bypass lines differ'), text: t }; };
const hashOf = async (g: GoodPacket): Promise<string> => packetHash(await open(g), null);

/** Run `edit` on the proof file text, lint, restore. */
async function withEdit(g: GoodPacket, edit: (t: string) => string): Promise<ReturnType<typeof flags>> {
  const keep = read(g);
  writeFileSync(evFile(g), edit(keep));
  try { return flags(g); } finally { writeFileSync(evFile(g), keep); }
}
const lines = (t: string): string[] => t.split('\n');
const mapLine = (t: string, re: RegExp, f: (l: string) => string | null): string => lines(t).flatMap(l => (re.test(l) ? (f(l) === null ? [] : [f(l) as string]) : [l])).join('\n');

// ---------------------------------------------------------------- item 29
console.error('\n== item 29: E1 judges facts (R-1, R-2, R-3, E-1, E-2) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const oldRec = rec({ old_code: true, exit_code: 1, command: 'make gate TEST=old', rows: ['EV-5'], started_at: '2026-12-24T10:00:00.000Z' });
    const olderRec = rec({ rows: [], command: 'make older', started_at: '2026-12-20T10:00:00.000Z' }); // an older change fingerprint, listed by builds before #96
    put(g, oldRec); put(g, olderRec);
    await g.resync();
    const hash = /^Diff hash: (sha256:[0-9a-f]{64})/m.exec(read(g))?.[1] ?? '';
    // the command holds ", exit 3" itself (E-1)
    const cur = rec({ command: 'echo done, exit 3', rows: ['EV-4'], started_at: '2026-12-24T11:00:00.000Z', diff_hash: hash });
    put(g, cur);
    await g.resync();
    const base = read(g);
    const olderLine = `- run:${olderRec.id} exit 0 at ${olderRec.started_at}: make older`;
    const addOlder = (t: string): string => t.replace(/\n## 4\./, `\n${olderLine}\n## 4.`);
    const f0 = flags(g);
    assert(base.includes('old-code proofs count') && base.includes(', old code at ccccccc'), 'fixture: the file carries the old-code line and the cell mark', base);
    assert(!f0.section && !f0.table, 'baseline: the file as written has no E1 on the ledger', f0.text);

    // R-1: wording edits pass
    const noWordingLine = await withEdit(g, t => mapLine(t, /^- old-code proofs count/, () => null));
    assert(!noWordingLine.section, 'R-1: the "old-code proofs count" line removed gives no E1', noWordingLine.text);
    const tailEdit = await withEdit(g, t => t.replace('    gate\n', '    gate, edited by hand\n'));
    assert(!tailEdit.section, 'R-1: a captured-output line edited gives no E1', tailEdit.text);
    const reordered = await withEdit(g, t => {
      const ls = lines(t); const i = ls.findIndex(l => l.startsWith('- run:')); const j = ls.findIndex((l, k) => k > i && l.startsWith('- run:'));
      return [...ls.slice(0, i), ls[j], ls[j + 1], ls[i], ls[i + 1], ...ls.slice(j + 2)].join('\n');
    });
    assert(!reordered.section, 'R-1: two record lines swapped gives no E1', reordered.text);
    const olderOk = await withEdit(g, addOlder);
    assert(!olderOk.section, 'R-1: the older-fingerprint record line (exit 0) gives no E1', olderOk.text);
    // R-1: fact edits fail
    const exit3 = await withEdit(g, t => t.replace(/(- run:r-[0-9a-f]{8}) exit 0/, '$1 exit 3'));
    assert(exit3.section, 'R-1: an exit code edited gives E1', exit3.text);
    const olderExit = await withEdit(g, t => addOlder(t).replace(`run:${olderRec.id} exit 0`, `run:${olderRec.id} exit 2`));
    assert(olderExit.section, 'R-1: the older-fingerprint line with an edited exit code gives E1', olderExit.text);
    const gone = await withEdit(g, t => mapLine(t, new RegExp(`^- run:${cur.id} `), () => null));
    assert(gone.section, 'R-1: a record line removed gives E1', gone.text);
    const dup = await withEdit(g, t => addOlder(addOlder(t)));
    assert(dup.section, 'R-1: a record line duplicated gives E1', dup.text);
    const made = await withEdit(g, t => addOlder(t).replace(olderLine, `${olderLine}\n- run:r-deadbeef exit 0 at 2026-12-20T10:00:00.000Z: made up`));
    assert(made.section, 'R-1: a made-up record line gives E1', made.text);

    // retirements
    const dir = join(g.dir, 'retired'); mkdirSync(dir, { recursive: true });
    const gonesoon = rec({ command: 'make retired', rows: ['EV-3'], started_at: '2026-12-24T12:00:00.000Z', diff_hash: hash });
    put(g, gonesoon);
    await g.resync();
    writeFileSync(join(dir, `${gonesoon.id}.json`), `${JSON.stringify({ schema: 'kg-pr-retire/1', id: gonesoon.id, reason: 'wrong command', by: 'test', at: '2026-12-24T13:00:00.000Z' })}\n`);
    await g.resync();
    assert(!flags(g).section, 'fixture: a retirement written by sync is fine', flags(g).text);
    const noRetireLine = await withEdit(g, t => mapLine(t, /^- retired:/, () => null));
    assert(noRetireLine.section, 'R-1: a retirement line removed gives E1', noRetireLine.text);
    const retiredNamed = await withEdit(g, t => addOlder(t).replace(olderLine, `${olderLine}\n- run:${gonesoon.id} exit 0 at ${gonesoon.started_at}: make retired`));
    assert(retiredNamed.section, 'R-1: a record line naming a retired record gives E1', retiredNamed.text);

    // R-2: proof cells
    const noMark = await withEdit(g, t => t.replace(', old code at ccccccc', ''));
    assert(!noMark.table, 'R-2: a cell without the ", old code at" mark gives no E1', noMark.text);
    const cellExit = await withEdit(g, t => t.replace('make gate, exit 0 | PASS |', 'make gate, exit 4 | PASS |'));
    assert(cellExit.table, 'R-2: a cell exit code changed gives E1', cellExit.text);
    const extraId = await withEdit(g, t => t.replace('| EV-5 | PASS |', '| EV-5, EV-3 | PASS |'));
    assert(extraId.table, 'R-2: a requirement row naming an extra proof row gives E1', extraId.text);
    const extraRun = await withEdit(g, t => t.replace(/(\| \[EV-3\][^\n]*, exit 0)( \| PASS \|)/, `$1; run:${olderRec.id} make older, exit 0$2`));
    assert(extraRun.table, 'R-2: an extra run id in a cell gives E1', extraRun.text);
    // the old run sits before or after the fixture's own run, which carries the wall clock: drop it from either place
    const missRun = await withEdit(g, t => t.replace(/(; )?run:r-[0-9a-f]{8} make gate TEST=old, exit 1(, old code at c{7})?(; )?/, ''));
    assert(missRun.table, 'R-2: a missing run id in a cell gives E1', missRun.text);
    const e1 = flags(g);
    assert(!e1.table && !e1.section && read(g).includes('echo done, exit 3, exit 0'), 'E-1: the cell with a command holding ", exit 3" passes', e1.text);

    // R-3: sync keeps matching text
    const edited = mapLine(mapLine(addOlder(read(g)), /^- old-code proofs count/, () => null), /^    gate$/, () => '    gate, edited').replace(', old code at ccccccc', '');
    writeFileSync(evFile(g), edited);
    const before = await hashOf(g);
    const s = await sync(g);
    assert(!s.changed && read(g) === edited, 'R-3: a sync after the wording edits changes nothing, byte for byte', `changed=${s.changed}`);
    assert(await hashOf(g) === before, 'R-3: the packet hash is the same after that sync');
    await g.capture(['EV-5'], ['true'], true);
    const s2 = await sync(g);
    const text2 = read(g);
    assert(s2.changed && text2.includes('old-code proofs count') && lines(text2).filter(l => l.startsWith('- run:')).length >= 3, 'R-3: after a new run the sync rewrites the section in today\'s wording', text2);
    assert(loadLedger(g.dir).records.length >= 5, 'fixture: the ledger kept every record');
  } finally { g.cleanup(); }
}

console.error('\n== item 29: E-2 no test result section ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const r = await withEdit(g, t => t.replace(/^Diff hash: .*$/m, 'Nothing here'));
    assert(r.text.includes('test result section has no Diff hash line'), 'E-2: the Diff hash line missing gives today\'s E1 line', r.text);
  } finally { g.cleanup(); }
}

// ---------------------------------------------------------------- item 30
console.error('\n== item 30: a skip in packet.json only (R-4, E-3) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const noteSection = (t: string): string => t.slice(t.indexOf('## 5. Notes'));
    const o0 = await open(g);
    const copy0 = writeBodyCopies(o0, null, t => t).find(c => c.name === 'EVIDENCE');
    assert(!!copy0 && noteSection(copy0.text).trim() === noteSection(read(g)).trim() && noteSection(copy0.text).includes('None.'), 'E-3: no skips and notes None.: the copy has the file\'s notes', copy0?.text);
    const p = readPacket(g.dir);
    p.gate_bypass.push({ at: '2026-12-16T01:00:00Z', kind: 'hook', reason: 'test skip', command: 'git push', diff_hash: OLD });
    writePacket(g.dir, p);
    const f = flags(g);
    assert(!f.bypass, 'R-4: a skip only in packet.json gives no "bypass lines differ" line', f.text);
    const o = await open(g);
    const copy = writeBodyCopies(o, null, t => t).find(c => c.name === 'EVIDENCE');
    assert(!!copy && copy.text.includes('test skip'), 'R-4: the export copy lists the skip', copy?.text);
    await sync(g);
    assert(read(g).includes('test skip'), 'R-4: sync still writes the skip into the notes');
  } finally { g.cleanup(); }
}

console.error('\n== item 30: one-line skip lines (R-9, E-6) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const command = 'git push\n  --force   origin\n\nmain';
    const oneLine = '- Gate bypassed 2026-12-16T01:00:00Z: newer build (git push --force origin main)';
    const p = readPacket(g.dir);
    p.gate_bypass.push({ at: '2026-12-16T01:00:00Z', kind: 'hook', reason: 'newer build', command, diff_hash: OLD });
    writePacket(g.dir, p);
    const notes = (): string[] => read(g).split('\n').slice(read(g).split('\n').indexOf('## 5. Notes') + 1);
    await sync(g);
    const first = read(g);
    assert(notes().filter(l => l.startsWith('- Gate bypassed ')).join('|') === oneLine && notes().filter(l => l.trim() !== '').length === 2, 'R-9: a skip with a multi-line command is ONE line in the notes', notes().join('|'));
    assert(readPacket(g.dir).gate_bypass[0].command === command, 'R-9: packet.json keeps the command verbatim');
    await sync(g);
    assert(read(g) === first, 'R-9: a second sync gives the same file', notes().join('|'));
    const o = await open(g);
    const copy = writeBodyCopies(o, null, t => t).find(c => c.name === 'EVIDENCE');
    assert(!!copy && copy.text.includes(oneLine), 'R-9: the export copy has the same one line', copy?.text);

    // the older multi-line form of the record, plus author lines (E-6)
    const legacy = `- Gate bypassed 2026-12-16T01:00:00Z: newer build (${command})`.split('\n');
    const author = ['A note of the author.', '--force   origin'];
    const fixedNotes = notes();
    const head = read(g).split('\n').slice(0, read(g).split('\n').indexOf('## 5. Notes') + 1);
    writeFileSync(evFile(g), [...head, ...author, ...legacy, ''].join('\n'));
    await sync(g);
    const after = notes().filter(l => l.trim() !== '');
    assert(JSON.stringify(after) === JSON.stringify([...author, oneLine]), 'R-9, E-6: one sync repairs the older form and keeps the author lines, even one equal to a continuation line', after.join('|'));
    void fixedNotes;
  } finally { g.cleanup(); }
}

// ---------------------------------------------------------------- item 36
console.error('\n== item 36: K2 and added optional sections (R-5, E-4) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const o = await open(g, false);
    const files = readPacket(g.dir).template.files;
    const variant = (edit: (set: any) => void): string => { const s = structuredClone(o.set); edit(s); return rolesHash(s, files); };
    const optional = (s: any): { file: string; i: number; role: string }[] => files.flatMap((f: string) => (s.roles[f].sections ?? []).map((x: any, i: number) => ({ file: f, i, role: x.role, req: x.required })).filter((x: any) => x.req === false));
    const drop = (s: any, n: number) => { for (const x of optional(s).slice(0, n).reverse()) s.roles[x.file].sections.splice(x.i, 1); };
    const withStored = async (hash: string) => { const p = readPacket(g.dir); p.template.roles_hash = hash; writePacket(g.dir, p); try { return { o: await open(g), err: null as OpenError | null }; } catch (e) { return { o: null, err: e as OpenError }; } };
    const k2Lines = (r: { o: Awaited<ReturnType<typeof open>> | null }): string[] => (r.o?.notes ?? []).filter(l => l.includes('K2 the template adds optional section'));
    const have = optional(o.set as any).length;
    assert(have >= 2, 'fixture: the shipped set has at least two optional sections', String(have));

    const one = await withStored(variant(s => drop(s, 1)));
    assert(one.err === null && k2Lines(one).length === 1, 'R-5: a packet written before one optional section is read, with one info line', JSON.stringify(one.err?.lines ?? k2Lines(one)));
    const two = await withStored(variant(s => drop(s, 2)));
    assert(two.err === null && k2Lines(two).length === 2, 'R-5: a packet written before two optional sections is read, with two info lines', JSON.stringify(two.err?.lines ?? k2Lines(two)));
    assert(!lint(g).includes('K2 packet.json'), 'R-5: lint prints no K2 fault for it');

    const removed = await withStored(variant(s => { s.roles[files[0]].sections.splice(0, 1); }));
    assert(removed.err !== null && removed.err.lines.join('\n').includes('K2 packet.json'), 'R-5: a stored set with a required section removed gives K2', JSON.stringify(removed.err?.lines));
    const renamed = await withStored(variant(s => { s.roles[files[0]].sections[0].heading += ' renamed'; }));
    assert(renamed.err !== null && renamed.err.lines.join('\n').includes('K2 packet.json'), 'R-5: a stored set with a section renamed gives K2', JSON.stringify(renamed.err?.lines));
    const madeReq = await withStored(variant(s => { const x = optional(s)[0]; s.roles[x.file].sections[x.i].required = true; }));
    assert(madeReq.err !== null && madeReq.err.lines.join('\n').includes('K2 packet.json'), 'R-5: a stored set with an optional section made required gives K2', JSON.stringify(madeReq.err?.lines));
    const column = await withStored(variant(s => { const t = s.roles.EVIDENCE?.sections?.find((x: any) => x.table)?.table; if (t) t.columns[0].header += ' x'; }));
    assert(column.err !== null && column.err.lines.join('\n').includes('K2 packet.json'), 'R-5: a stored set with a table column renamed gives K2', JSON.stringify(column.err?.lines));

    // E-4: a project template whose added optional section sits between two required ones is found; 11 added ones are not searched for
    const proj = join(g.root, '.knowledge-graph', 'pr-templates');
    cpSync(shippedTemplatesDir(), proj, { recursive: true });
    const extra = (n: number) => Array.from({ length: n }, (_, i) => ({ role: 'section', key: `extra${i}`, heading: `## Extra ${i}`, required: false, none_text: 'None.' }));
    const addExtra = (n: number) => {
      const tf = files.find((x: string) => x.startsWith('TODO')) as string;
      const f = join(proj, `${tf}.roles.json`);
      const j = JSON.parse(readFileSync(f, 'utf-8'));
      j.sections.push(...extra(n));
      writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`);
      writeFileSync(join(proj, `${tf}.md`), `${readFileSync(join(proj, `${tf}.md`), 'utf-8').trimEnd()}\n${extra(n).map(x => `\n${x.heading}\nNone.`).join('\n')}\n`);
      commitAll(g.root, 'project templates');
    };
    const shippedHash = rolesHash(o.set, files);
    const p = readPacket(g.dir); p.template.roles_hash = shippedHash; writePacket(g.dir, p);
    {
      // E-4: one added optional section between two required ones of OUTPUT
      const rf = join(proj, 'OUTPUT.roles.json');
      const j = JSON.parse(readFileSync(rf, 'utf-8'));
      j.sections.splice(1, 0, { role: 'section', key: 'extramid', heading: '## Extra middle', required: false, none_text: 'None.' });
      writeFileSync(rf, `${JSON.stringify(j, null, 2)}\n`);
      const mf = join(proj, 'OUTPUT.md');
      writeFileSync(mf, readFileSync(mf, 'utf-8').replace('## Expected Development Workflow', '## Extra middle\nNone.\n## Expected Development Workflow'));
      commitAll(g.root, 'project templates, one added section');
      const mid = await open(g).then(r => ({ r, e: null as OpenError | null }), (e: OpenError) => ({ r: null, e }));
      assert(mid.e === null && (mid.r?.notes ?? []).filter(l => l.includes('K2 the template adds optional section ## Extra middle to OUTPUT')).length === 1, 'E-4: an added optional section between two required ones is found and named', JSON.stringify(mid.e?.lines ?? mid.r?.notes));
    }
    addExtra(11);
    const many = await open(g).then(() => null, (e: OpenError) => e);
    assert(many !== null && many.lines.join('\n').includes('K2 packet.json') && many.lines.join('\n').includes('; more than 10 optional sections: added sections not looked for | fix:'), 'R-5: a set with 11 added optional sections and a changed fingerprint gives K2 with the clause', JSON.stringify(many?.lines ?? 'opened'));
  } finally { g.cleanup(); }
}

// ---------------------------------------------------------------- item 37
console.error('\n== item 37: the bead line compares the text (R-6, E-5) ==');
{
  const g = await makeGoodPacketCopy();
  try {
    const o = await open(g, false);
    const read0 = await readBead(o.project, g.beadRef, '');
    const bead = read0.bead as NonNullable<typeof read0.bead>;
    const up = await loadPacketModel(o, '', { bead: { ...bead, version: bead.version + 1 }, info: [] });
    assert(!up.info.some(l => l.includes('bead is v') || l.includes('bead content changed')), 'R-6: version up, same text: no bead line', JSON.stringify(up.info));
    const changed = await loadPacketModel(o, '', { bead: { ...bead, version: bead.version + 1, contentSha256: 'f'.repeat(64) }, info: [] });
    const content = changed.info.filter(l => l === 'info: bead content changed since the packet was written | fix: kg change bead refresh');
    assert(content.length === 1 && !changed.info.some(l => l.includes('bead is v')), 'E-5: text changed and version up: the content line once, no version line', JSON.stringify(changed.info));
    const none = o3Lines(['M01'], { ref: 'upcozm-x', modules: [] })[0];
    const other = o3Lines(['M01'], { ref: 'upcozm-x', modules: ['M05'] })[0];
    assert(none.fix.endsWith('}') && !none.fix.includes('kg change bead refresh'), 'R-6: the O3 fix of a bead with no modules ends at the issue_update call', none.fix);
    assert(other.fix.endsWith('}') && !other.fix.includes('kg change bead refresh'), 'R-6: the O3 fix of a bead with other modules ends at the issue_update call', other.fix);
  } finally { g.cleanup(); }
}

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
