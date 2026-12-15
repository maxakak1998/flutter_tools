#!/usr/bin/env npx tsx
/** `kg pr list [--bead REF] [--json]` (spec 4.1, Epic knowle-uwl16pz R-3): packets of this machine, read only. Temp project; no daemon. */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { makePrProject, writeBead, epicDescription, BEAD_REF } from './fixtures/pr-fixture.js';
import { createPacket, packetsDir } from '../src/pr/packet-store.js';
import { readBead } from '../src/pr/bead.js';
import { effectiveModes } from '../src/pr/templates.js';
import { getSetting } from '../src/pr/settings.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const fx = makePrProject({ prefix: 'kg-pr-list-' });
const text = (r: { out: string; errOut: string }): string => r.out + r.errOut;
/** Every file under the packet folders with its size and mtime: a read-only command leaves it equal. */
const tree = (): string => {
  const base = packetsDir(fx.kgDir);
  if (!existsSync(base)) return '';
  const rows: string[] = [];
  const walk = (d: string): void => { for (const n of readdirSync(d).sort()) { const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else rows.push(`${p} ${s.size} ${s.mtimeMs}`); } };
  walk(base);
  return rows.join('\n');
};

(async () => {
  try {
    console.error('\n📋 no packet (R-3)');
    let r = fx.kg(['pr', 'list']);
    assert(r.status === 0 && r.out.includes('no packets on this machine'), 'an empty machine prints the no-packets line, exit 0', text(r));
    assert(JSON.parse(fx.kg(['pr', 'list', '--json']).out).packets.length === 0, '--json: an empty list');

    console.error('\n📋 two packets and a broken one');
    const set = fx.set();
    const modeFiles = effectiveModes(set, getSetting(fx.settings(), 'pr.gate.modes')).full;
    const mk = async (id: string, branch: string, ref: string): Promise<string> => {
      writeBead(fx.kgDir, ref, `Title of ${ref}`, epicDescription(set), 1, 'Kiet');
      const bead = (await readBead(fx.project(), ref, '')).bead;
      if (!bead) throw new Error('bead unreadable');
      return createPacket(fx.kgDir, { id, mode: 'full', branch, target: 'main', bead, scope: [], set, modeFiles, architectDocs: [] }).dir;
    };
    const dirA = await mk('alpha', 'feat/alpha', BEAD_REF);
    await mk('beta', 'feat/beta', 'upcozm-fix0002');
    const evidenceFile = modeFiles.filter(n => n !== set.set.bead)[modeFiles.filter(n => n !== set.set.bead).length - 1];
    unlinkSync(join(dirA, `${evidenceFile}.md`));
    mkdirSync(join(packetsDir(fx.kgDir), 'broken'), { recursive: true });
    writeFileSync(join(packetsDir(fx.kgDir), 'broken', 'packet.json'), '{ not json');
    const before = tree();
    r = fx.kg(['pr', 'list']);
    const lines = r.out.split('\n').filter(Boolean);
    const a = lines.find(l => l.startsWith('alpha')) ?? '';
    const b = lines.find(l => l.startsWith('beta')) ?? '';
    assert(r.status === 0 && a.includes('feat/alpha') && a.includes(BEAD_REF), 'a line per packet: id, branch, bead', r.out);
    assert(a.includes(`${evidenceFile} missing`) && !b.includes('missing'), 'a deleted slot file shows as missing, a whole packet shows ok only', r.out);
    assert(a.includes(`${set.set.bead} ok`), `the bead slot (${set.set.bead}) shows ok`, a);
    assert(lines.some(l => l.startsWith('broken') && /unreadable|does not parse|JSON/i.test(l)), 'E-5: an unreadable folder is listed with its error and the rest still lists', r.out);
    assert(tree() === before, 'BR-3: nothing under the packet folders changed');

    r = fx.kg(['pr', 'list', '--bead', BEAD_REF]);
    assert(r.status === 0 && r.out.includes('alpha') && !r.out.includes('beta'), '--bead keeps the packets of one bead', r.out);
    r = fx.kg(['pr', 'list', '--bead', 'upcozm-nobody']);
    assert(r.status === 0 && r.out.includes('no packets on this machine') && !r.out.includes('alpha'), 'E-5: --bead with no match prints the no-packets line', r.out);

    const j = JSON.parse(fx.kg(['pr', 'list', '--json']).out) as { packets: { id: string; branch: string; bead: string; slots: { name: string; state: string }[]; error?: string }[] };
    const ja = j.packets.find(p => p.id === 'alpha');
    assert(j.packets.length === 3 && ja?.bead === BEAD_REF && ja.branch === 'feat/alpha' && ja.slots.some(s => s.name === evidenceFile && s.state === 'missing'), '--json: the same rows', JSON.stringify(j));
    assert(!!j.packets.find(p => p.id === 'broken')?.error, '--json: the broken packet carries its error');
    assert(tree() === before, 'still nothing written after every form');

    const out2 = fx.kg(['pr', 'list', '--nope']);
    assert(out2.status === 2, 'an unknown flag is a usage error', text(out2));
    assert(readFileSync(join(dirA, 'packet.json'), 'utf-8').includes('feat/alpha'), 'sanity: the packet file is as written');
  } finally {
    fx.cleanup();
  }
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
