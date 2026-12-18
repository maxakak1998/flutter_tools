#!/usr/bin/env npx tsx
/** `kg pr stamp` (spec 5.3, 14.5): provenance per slot; the model from the session transcript, never guessed. */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { makeGoodPacketCopy } from './fixtures/pr-fixture.js';
import { TSX, CLI } from './fixtures/pr-fixture.js';
import { readPacket, openPacket } from '../src/pr/packet-store.js';
import { runLint } from '../src/pr/lint.js';
import { stampDrift, transcriptModel } from '../src/pr/stamp.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const g = await makeGoodPacketCopy();
try {
  const kg = (args: string[], session: string) => {
    const r = spawnSync(TSX, [CLI, ...args], { cwd: g.root, env: { ...g.env, CLAUDE_CODE_SESSION_ID: session }, encoding: 'utf-8' });
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  };
  const tdir = join(g.home, '.claude', 'projects', '-tmp-some-project');
  mkdirSync(tdir, { recursive: true });
  writeFileSync(join(tdir, 'sess-9.jsonl'), [
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-test-1', content: [] } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-test-2', content: [] } }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: 'later' } }),
  ].join('\n') + '\n');
  assert(transcriptModel(g.home, 'sess-9') === 'claude-test-2', 'transcriptModel: the last assistant row wins');
  assert(transcriptModel(g.home, 'sess-none') === null && transcriptModel(g.home, '') === null, 'no transcript, or no session: null');

  // knowle-1csz67m E-6: a packet never stamped prints no "nobody is recorded as its writer" line
  const before = await runLint({ root: g.root, complete: true, sessionId: '', userFile: join(g.home, '.knowledge-graph', 'knowledge.json'), env: {} });
  assert(!before.info.some(l => l.includes('nobody is recorded as its writer')), 'E-6: lint --complete of a never-stamped packet has no "nobody is recorded" line', before.info.join('\n'));

  let r = kg(['pr', 'stamp', 'OUTPUT'], 'sess-9');
  let e = (readPacket(g.dir).provenance as any).OUTPUT;
  assert(r.status === 0 && e?.producer === 'session' && e.model === 'claude-test-2' && e.model_source === 'transcript' && e.session_id === 'sess-9', 'inside a session: producer session, the transcript model', r.out + r.err);
  assert(e?.sha256 === sha(readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8')) && e.runner === '' && !('launcher' in e), 'sha256 of the file; no runner, no launcher');

  r = kg(['pr', 'stamp', 'TODO', '--model', 'my-model'], 'sess-elsewhere');
  e = (readPacket(g.dir).provenance as any).TODO;
  assert(r.status === 0 && e.model === 'my-model' && e.model_source === 'self-reported', 'no transcript: --model is self-reported');
  r = kg(['pr', 'stamp', 'EVIDENCE'], 'sess-elsewhere');
  e = (readPacket(g.dir).provenance as any).EVIDENCE;
  assert(r.status === 0 && e.model === 'unknown' && e.model_source === 'none', 'no transcript and no --model: unknown');
  r = kg(['pr', 'stamp', 'EVIDENCE', '--producer', 'person'], 'sess-9');
  e = (readPacket(g.dir).provenance as any).EVIDENCE;
  assert(r.status === 0 && e.producer === 'person' && e.session_id === '' && e.model === 'unknown', '--producer person: no session, no model guessed');
  r = kg(['pr', 'stamp', 'OUTPUT'], '');
  assert((readPacket(g.dir).provenance as any).OUTPUT.producer === 'person', 'without a session id the producer is person');

  const beadFile = JSON.parse(readFileSync(join(g.kgDir, 'sync', 'chunks', `${g.beadRef}.json`), 'utf-8'));
  r = kg(['pr', 'stamp', 'EPIC'], 'sess-9');
  assert(r.status === 0 && (readPacket(g.dir).provenance as any).EPIC.sha256 === sha(beadFile.content), "the bead's slot: sha256 is the bead's content hash", r.out + r.err);
  assert(kg(['pr', 'stamp', 'NOPE'], 'sess-9').status === 2, 'an unknown slot is a usage error');
  assert(kg(['pr', 'stamp', 'OUTPUT', '--producer', 'robot'], 'sess-9').status === 2, '--producer accepts only person');

  const uf = join(g.home, '.knowledge-graph', 'knowledge.json');
  const o = await openPacket({ root: g.root, sessionId: '', userFile: uf, env: {} });
  assert(stampDrift(o, sha(beadFile.content)).length === 0, 'nothing edited: no drift line');
  writeFileSync(join(g.dir, 'OUTPUT.md'), readFileSync(join(g.dir, 'OUTPUT.md'), 'utf-8') + '\nEdited.\n');
  const o2 = await openPacket({ root: g.root, sessionId: '', userFile: uf, env: {} });
  assert(JSON.stringify(stampDrift(o2, sha(beadFile.content))) === JSON.stringify(['info: P4 OUTPUT.md: edited since stamped']), 'an edit after the stamp: one info line');
  const after = await runLint({ root: g.root, complete: true, sessionId: '', userFile: uf, env: {} });
  assert(after.info.filter(l => l.includes('P4 OUTPUT.md: edited since stamped')).length === 1 && !after.info.some(l => l.includes('nobody is recorded')), 'E-6: lint --complete still prints the drift line for a stamped file edited later', after.info.join('\n'));
} finally { g.cleanup(); }

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
