#!/usr/bin/env npx tsx
/**
 * The test helper that hands input to a child (scripts/fixtures/child-input.ts, dogfood 9 item 30). A bare `child.stdin.end(...)` on
 * a child that exits before reading everything ends the test process with EPIPE; `endInput` ignores EPIPE and rethrows any other error.
 * Parts a to c run child test processes (inline below, written to a temp file outside scripts/ so part d never sees their bare call);
 * part d scans scripts/ so no test goes back to the bare call.
 */
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'fs';
import { join, relative, sep } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const SCRIPTS = join(fileURLToPath(new URL('.', import.meta.url)));
const REPO = join(SCRIPTS, '..');
const HELPER = join(SCRIPTS, 'fixtures', 'child-input.ts');
const TSX = join(REPO, 'node_modules', '.bin', 'tsx');

const tmp = mkdtempSync(join(tmpdir(), 'kg-child-input-'));
const runChild = (name: string, code: string): { status: number | null; stderr: string; stdout: string } => {
  const file = join(tmp, name);
  writeFileSync(file, code);
  const r = spawnSync(TSX, [file], { cwd: tmp, encoding: 'utf-8', timeout: 60_000 });
  return { status: r.status, stderr: r.stderr, stdout: r.stdout };
};
const PROLOGUE = `import { spawn } from 'child_process';\nimport { endInput } from ${JSON.stringify(HELPER)};\n`;
const BIG = `'x'.repeat(1024 * 1024)`;

console.error('🧪 child input helper test');
console.error('a: the helper, a child that exits without reading');
const a = runChild('a.ts', `${PROLOGUE}
const c = spawn('/bin/bash', ['-c', 'exit 0']);
endInput(c, ${BIG});
c.on('close', (code) => { console.log('child exit ' + code); });
`);
assert(a.status === 0 && a.stdout.includes('child exit 0'), 'endInput: 1 MiB to a child that exits at once ends the test process with 0', `${a.status} ${a.stdout} ${a.stderr.slice(-300)}`);

console.error('b: the bare call (the hazard)');
const b = runChild('b.ts', `import { spawn } from 'child_process';
const c = spawn('/bin/bash', ['-c', 'exit 0']);
c.stdin.end(${BIG});
c.on('close', (code) => { console.log('child exit ' + code); });
`);
assert(b.status !== 0 && b.stderr.includes('EPIPE'), 'a bare stdin.end: the same case ends the test process with EPIPE', `${b.status} ${b.stderr.slice(-300)}`);

console.error('c: any other error is rethrown');
const c = runChild('c.ts', `${PROLOGUE}
const c = spawn('/bin/bash', ['-c', 'cat > /dev/null']);
endInput(c, 'hello');
c.stdin.emit('error', Object.assign(new Error('write EIO'), { code: 'EIO' }));
`);
assert(c.status !== 0 && c.stderr.includes('EIO'), 'endInput: an EIO error on the input ends the test process with EIO', `${c.status} ${c.stderr.slice(-300)}`);
rmSync(tmp, { recursive: true, force: true });

console.error('d: no bare stdin.end( in scripts/');
const ALLOWED = new Set(['scripts/fixtures/child-input.ts', 'scripts/shell-edit-hook-test.ts']);
const self = relative(REPO, fileURLToPath(import.meta.url)).split(sep).join('/');
const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  if (n === 'node_modules') return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
});
const hits: string[] = [];
for (const f of walk(SCRIPTS)) {
  const rel = relative(REPO, f).split(sep).join('/');
  if (rel === self || ALLOWED.has(rel)) continue;
  readFileSync(f, 'utf-8').split('\n').forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*')) return;
    if (/stdin[!?]?\.end\(/.test(line)) hits.push(`${rel}:${i + 1}`);
  });
}
assert(hits.length === 0, 'no test calls stdin.end( itself: they use endInput', hits.length + ' calls: ' + hits.join(', '));

console.error(`\n📊 Results: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
