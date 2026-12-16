#!/usr/bin/env npx tsx
/**
 * The journey of dogfood item 4 (Epic knowle-n1z37og, E-11): an Epic drafted as a file whose first line is "# T" is
 * reviewed with `kg change epic review --file`, then stored as a bead (title T, the rest as description); `kg change new`
 * must find that review. Two files shaped like /tmp/dogfood4a-epic.md (bead knowle-x8jj4wv) and /tmp/dogfood4b-epic.md
 * (bead knowle-3gym1f1). The fake runner stands in for the model (scripts/fixtures/fake-runner.mjs); the expected
 * `epic_key` is computed here with plain SHA-256, so the red run on the unfixed code fails only on the missing review.
 * Usage: npx tsx scripts/epic-file-review-test.ts
 */
import { createHash } from 'crypto';
import { spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { writeExe } from './fixtures/exe.js';
import { CLI, TSX, makePrProject, writeBead } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';
import { reviewAnswer } from './fixtures/review-answer.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const FAKE = join(REPO, 'scripts', 'fixtures', 'fake-runner.mjs');
const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

const CASES = [
  { ref: 'knowle-x8jj4wv', slug: 'case-a', title: 'A timed run is judged by its own time', body: '# In short\nA run is judged by its time.\n\n# Problem\nA slow run passes.\n\n# Goal\nA slow run fails.\n\n# Business rules\n- BR-1: A run over its limit fails.\n' },
  { ref: 'knowle-3gym1f1', slug: 'case-b', title: 'The review parser reads every heading', body: '# In short\nThe parser reads headings.\n\n# Problem\nA heading is skipped.\n\n# Goal\nNo heading is skipped.\n\n# Business rules\n- BR-1: Every heading is read.\n' },
];

function main(): void {
  console.error('\n📋 A reviewed "# T" Epic file counts for its bead (E-11)');
  const fx = makePrProject({ prefix: 'kg-epic-file-' });
  const node = mkdtempSync(join(tmpdir(), 'kg-efr-node-'));
  symlinkSync(process.execPath, join(node, 'node'));
  const bin = join(fx.repo.tmp, 'bin');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const answers = join(fx.repo.tmp, 'answers.json');
  writeFileSync(answers, JSON.stringify([reviewAnswer()]));
  const env = { ...fx.env, PATH: `${bin}:${node}:/usr/bin:/bin`, FAKE_RUNNER_ANSWERS: answers };
  const cli = (args: string[]) => { const r = spawnSync(TSX, [CLI, ...args], { cwd: fx.root, encoding: 'utf-8', env }); return { status: r.status, out: r.stdout ?? '', errOut: r.stderr ?? '' }; };
  try {
    for (const c of CASES) {
      const file = join(fx.repo.tmp, `${c.slug}-epic.md`);
      writeFileSync(file, `# ${c.title}\n\n${c.body}`);
      let r = cli(['change', 'epic', 'review', '--file', file]);
      assert(r.status === 0 && r.out.includes('Epic review pass'), `${c.slug}: the file review passes`, r.out + r.errOut);
      // the bead as the kg-work flow stores it: title T, the rest of the file as the description (no title line left in it)
      writeBead(fx.kgDir, c.ref, c.title, c.body.trim(), 1, undefined, false);
      gitc(fx.root, 'checkout', '-q', '-b', `feat/${c.slug}`);
      r = cli(['change', 'new', c.slug, '--bead', c.ref]);
      assert(r.status === 0 && existsSync(join(fx.kgDir, 'state', 'pr', c.slug)), `${c.slug}: kg change new opens the packet with no new review`, r.errOut || r.out);
      const dir = join(fx.kgDir, 'state', 'reviews');
      const recs = readdirSync(dir).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(dir, n), 'utf-8')) as Record<string, unknown>)
        .filter(x => x.source === `${c.slug}-epic.md`);
      const want = sha(`${c.title}\n\n${c.body.trim()}`);
      assert(recs.length === 1 && recs[0].schema === 'kg-review/1' && typeof recs[0].sha256 === 'string' && recs[0].epic_key === want,
        `${c.slug}: the record holds epic_key (sha256 of title, blank line, body) next to sha256`, JSON.stringify(recs.map(x => x.epic_key)));
    }
  } finally { fx.cleanup(); }
  console.error(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
