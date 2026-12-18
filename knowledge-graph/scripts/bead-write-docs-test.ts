#!/usr/bin/env npx tsx
/**
 * The docs and skills name `kg change bead write` and the 30,000 cap, and none of them tells anyone to send a bead change to the
 * daemon by hand (Epic knowle-qhvtilb, R-7). Plain text checks; no daemon.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const PKG = new URL('..', import.meta.url).pathname;
const read = (rel: string): string => readFileSync(join(PKG, rel), 'utf-8');

for (const f of ['skills/kg-work/SKILL.md', 'docs/cli.md', 'docs/tools.md', 'docs/architecture.md']) {
  const t = read(f);
  assert(t.includes('kg change bead write') || t.includes('change bead write'), `${f} names the command`);
  assert(t.includes('30,000'), `${f} names the 30,000 cap`);
  assert(!t.includes('20,000'), `${f} holds no 20,000 cap`);
}

// Epic knowle-zgymje5 R-9: the bare-title refusal and the close-note read are named where they are explained
for (const [f, needles] of [
  ['docs/tools.md', ['withoutCloseNotes', 'trailing close notes']],
  ['.claude/rules/pr-flow.md', ['withoutCloseNotes', "starts with the bead's title"]],
  ['docs/cli.md', ['bare title']],
  ['docs/testing.md', ['close-note-hash-test.ts']],
  ['docs/key-files.md', ['close-note-hash-test.ts', 'bare-title']],
] as Array<[string, string[]]>) {
  const t = read(f);
  for (const n of needles) assert(t.includes(n), `${f} names "${n}"`);
}

const files = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(n => {
    if (n === 'node_modules' || n === 'superpowers') return [];
    const p = join(dir, n);
    const st = statSync(p);
    return st.isDirectory() ? files(p) : /\.(md|json|sh|txt)$/.test(n) ? [p] : [];
  });
};
const REPO = join(PKG, '..');
const scanned = [
  ...files(join(PKG, 'skills')), ...files(join(PKG, 'docs')), ...files(join(PKG, '.claude')),
  ...['CLAUDE.md', 'AGENTS.md', 'README.md'].flatMap(n => [join(PKG, n), join(REPO, n)]).filter(existsSync),
];
const bad: string[] = [];
for (const p of scanned) {
  const text = readFileSync(p, 'utf-8');
  if (/append_to_bead|kgrpc/.test(text)) bad.push(`${p}: names append_to_bead or kgrpc`);
  // one code block or paragraph (blank-line separated) that holds /rpc together with issue_update or issue_create and a POST
  for (const block of text.split(/\n\s*\n/)) {
    if (/curl/.test(block) && /\/rpc/.test(block) && /issue_(update|create)/.test(block)) bad.push(`${p}: a block with curl, /rpc and issue_update or issue_create`);
    else if (/\/rpc/.test(block) && /issue_(update|create)/.test(block) && /\bPOST\b/i.test(block) && /\b(send|call|run|use)\b/i.test(block) && !/refus|never|no raw|not a raw/i.test(block)) bad.push(`${p}: a block that tells the reader to POST a bead change to /rpc`);
  }
}
assert(scanned.length > 10, 'the scan covers skills, docs, .claude and the root files', String(scanned.length));
assert(bad.length === 0, 'no file names a raw-call script or tells anyone to POST a bead change to /rpc', bad.join('; '));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
