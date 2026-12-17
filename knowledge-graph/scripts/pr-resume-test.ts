#!/usr/bin/env npx tsx
/**
 * `kg pr status --resume` (Epic knowle-zs1ifqo, R-3, E-6, BR-2): after a restart, the ticked tasks that no longer hold.
 * Usage: npx tsx scripts/pr-resume-test.ts
 */
import { createHash } from 'crypto';
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { makeGoodPacketCopy, withRefs, type GoodPacket } from './fixtures/pr-fixture.js';
import { commitAll } from './fixtures/pr-git.js';
import { openPacket } from '../src/pr/packet-store.js';
import { fullTemplateCheck } from '../src/pr/lint.js';
import { tickTask } from '../src/pr/steps.js';
import { resumeList } from '../src/pr/resume.js';
import { diffHash } from '../src/pr/diff-hash.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const opened = (g: GoodPacket) => openPacket({ root: g.root, packetId: g.id, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {}, parse: true, check: fullTemplateCheck });
const todo = (g: GoodPacket) => join(g.dir, 'TODO.md');
const TASKS = ['T-1.1', 'T-1.2', 'T-2.1', 'T-2.2', 'T-3.1', 'T-3.2', 'T-4.1'];
const resume = async (g: GoodPacket) => { const o = await opened(g); return resumeList(o, diffHash(o.project.workDir, 'origin', o.packet.target)); };
const digest = (g: GoodPacket) => createHash('sha256').update(readdirSync(g.dir).filter(n => n.endsWith('.md') || n === 'packet.json').sort().map(n => readFileSync(join(g.dir, n), 'utf-8')).join('\0')).digest('hex');

/** The fixture ticks by editing the file; here every task is ticked for real, so each has a tick record. */
async function tickAll(g: GoodPacket): Promise<void> {
  writeFileSync(todo(g), readFileSync(todo(g), 'utf-8').replace(/- \[x\]/g, '- [ ]'));
  for (const tid of TASKS) {
    const r = await tickTask(() => opened(g), { tid, undo: false, sessionId: '' });
    if (r.exitCode !== 0) throw new Error(`tick ${tid}: ${r.lines.join('; ')}`);
  }
}

const g = await makeGoodPacketCopy();
try {
  await tickAll(g);
  let r = await resume(g);
  assert(r.length === 0, 'R-3: a clean packet lists no task', JSON.stringify(r));
  const cli = g.kg(['pr', 'status', '--resume', '--packet', g.id]);
  assert(cli.status === 0 && !/\bT-\d/.test(cli.out) && cli.out.includes('still holds'), 'R-3: the CLI prints no task for a clean packet', cli.out + cli.errOut);

  // a served item changed
  const out = readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8');
  writeFileSync(join(g.dir, 'OUTPUT.md'), out.replace('User can export up to 500 invoices.', 'User can export up to 1000 invoices.'));
  r = await resume(g);
  assert(r.some(i => i.tid === 'T-2.1' && i.reasons.some(x => x.startsWith('R-1 changed'))), 'R-3: a task whose served item changed is listed', JSON.stringify(r));
  assert(r.find(i => i.tid === 'T-2.1')?.untick === true, 'R-4: a changed served item is marked for --undo');
  assert(r.every(i => i.reasons.every(x => !x.startsWith('proof'))), 'R-3: the text change alone does not make a proof stale');
  const before = digest(g);
  const view = g.kg(['pr', 'status', '--resume', '--packet', g.id]);
  assert(view.status === 0 && view.out.includes('T-2.1') && view.out.includes('R-1 changed') && view.out.split('\n').filter(l => l.startsWith('T-')).every(l => /kg change tick T-\d\.\d --undo$/.test(l)), 'R-3: each line ends with the untick command', view.out);
  assert(digest(g) === before, 'E-6/BR-2: --resume changes no packet file');

  // a served item gone
  writeFileSync(join(g.dir, 'OUTPUT.md'), out.replace(/- \[E-1\].*\n/, ''));
  r = await resume(g);
  assert(r.some(i => i.tid === 'T-2.1' && i.reasons.some(x => x === 'E-1 is gone')), 'R-3: a task whose served item is gone is listed', JSON.stringify(r));
  writeFileSync(join(g.dir, 'OUTPUT.md'), out);
  assert((await resume(g)).length === 0, 'R-3: back to the ticked text, nothing is listed');

  // a hand tick: the file says ticked, the packet has no record
  const p = JSON.parse(readFileSync(join(g.dir, 'packet.json'), 'utf-8'));
  delete p.ticks['T-3.2'];
  writeFileSync(join(g.dir, 'packet.json'), JSON.stringify(p, null, 2));
  r = await resume(g);
  assert(r.length === 1 && r[0].tid === 'T-3.2' && r[0].reasons[0].includes('ticked by hand'), 'R-3: a task ticked by hand is listed', JSON.stringify(r));
  assert(r[0].untick === true, 'R-4: a task ticked by hand is marked for --undo', JSON.stringify(r));
  p.ticks['T-3.2'] = { at: new Date().toISOString(), diff_hash: '', served: {} };
  writeFileSync(join(g.dir, 'packet.json'), JSON.stringify(p, null, 2));

  // a stale proof: the code changed after the runs
  writeFileSync(join(g.root, 'lib', 'export.dart'), 'void later() {}\n');
  commitAll(g.root, withRefs('after the runs', g.beadRef));
  r = await resume(g);
  assert(r.length > 0 && r.every(i => i.reasons.some(x => x.startsWith('proof') && x.includes('was captured for diff'))), 'R-3: with new code every task serving a proof is listed as stale', JSON.stringify(r));
  assert(r.every(i => i.untick === false), 'R-4: a stale proof alone is not marked for --undo', JSON.stringify(r));
  const stale = g.kg(['pr', 'status', '--resume', '--packet', g.id]);
  const taskLines = stale.out.split('\n').filter(l => /^T-\d/.test(l));
  assert(taskLines.length === r.length && taskLines.every(l => l.endsWith('| kg change evidence rerun') && !l.includes('--undo')), 'R-4: a proof-only task ends with the re-run command, not --undo', stale.out);
  assert(stale.out.includes('re-run the proofs') && /untick, prove and tick each one marked --undo/.test(stale.out), 'R-4: the header says which tasks to untick and which to re-run', stale.out);
  const json = g.kg(['pr', 'status', '--resume', '--json', '--packet', g.id]);
  let parsed: { resume?: Array<{ tid: string }> } = {};
  try { parsed = JSON.parse(json.out); } catch { /* reported below */ }
  assert(json.status === 0 && Array.isArray(parsed.resume) && parsed.resume.length === r.length, 'R-3: --json gives the same list', json.out);
} finally { g.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
