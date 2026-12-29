#!/usr/bin/env npx tsx
/** [knowle-k16elvi] No test holds a bare rule-code match on command output text; the scan's own shapes are proven on temp files. */
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { findBareRuleMatches } from './fixtures/rule-id-scan.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const root = mkdtempSync(join(tmpdir(), 'kg-rid-scan-'));
/** The lines of one fake test file; the findings are the line numbers the scan reports. */
function scan(...lines: string[]): number[] {
  const dir = mkdtempSync(join(root, 'd-'));
  writeFileSync(join(dir, 'sample-test.ts'), lines.join('\n'));
  return findBareRuleMatches(dir).map(f => f.line);
}

try {
  assert(scan("assert(/W4/.test(out), 'x');").length === 1 && scan("assert(/W4/.test(r.out + r.errOut));").length === 1 && scan("assert(!/P3/.test(prev3));").length === 1 && scan("assert(/F3/.test(text(r)));").length === 1, 'the scan flags a bare W4 pattern tested on out');
  assert(scan("assert(output.includes('W4'));").length === 1 && scan("assert(err.includes(\"W4\"));").length === 1 && scan("assert(prev3.includes('P1'));").length === 1, 'the scan flags a bare text search on a value named output, err or prev3');
  assert(scan("assert(r.out.includes('W4'));").length === 1 && scan("assert((r.out + r.errOut).includes('F6'));").length === 1 && scan("assert(call(a, b).stderr.includes('W4'));").length === 1, 'the scan flags a bare text search on r.out, on a joined text in brackets and on stderr');
  assert(scan("assert(r.lines.join('\\n').includes('V5'));").length === 1, 'the scan flags a bare text search on a joined line list');
  assert(scan("assert(/W4/.exec(out));", "assert(out.match(/W4/));", "expect(out).toMatch(/W4/);", "expect(out).toContain('W4');").length === 4, 'the scan flags exec, match, toMatch and toContain on bare codes');
  for (const p of ['/A[123]/', '/A[123]/g', '/P\\d/', '/\\bP\\d+/', '/[AB]3/i', '/A3|W4/', '/(?:W4|W5)/', '/(W)4/', '/[A-Z]\\d/m', '/A3\\b/', '/A3.*/', '/A[123]\\w*/', '/-A3/', '/A3$/m', '/A[123]$/m', '/A3[A-Y]/', '/\\dA3/', '/W100/', '/A3$/', '/A[123]$/', '/P\\d$/', '/^.*A3/', '/A3[a-y]/', '/[a-f]A3/', '/[^zQ5]A3/', '/A(?=[123])/', '/(?<=A)3/', '/A3\\s/', '/A3\\n/', '/A-?3/', '/A\\s*3/', '/-\\wA3/', '/A3\\w{3}$/', '/-\\w{3}A3/', '/-\\wA12/']) {
    assert(scan(`assert(!${p}.test(out));`, `${p}.exec(out);`, `out.match(${p});`, `[...out.matchAll(${p})];`, `expect(out).toMatch(${p});`, `out.search(${p});`, `assert.match(out, ${p});`, `assert.doesNotMatch(out, ${p});`, `refuse('x', [${p}]);`, `const re = ${p};`).length === 10, `the scan flags ${p} wherever it stands`);
  }
  assert(scan('assert(/^A[123] /m.test(out));', 'assert(/^A[123]/m.test(out));', 'assert(/\\d/.test(out));', 'assert(/[A-Z<]/.test(w));', 'assert(/.+/.test(out));', 'assert(/A[123] packet/.test(out));', 'assert(/A3:/.test(out));', 'assert(/A3 /.test(out));', 'assert(/\\w{7}/.test(out));', 'assert(/[a-z0-9]{7}/i.test(out));', 'assert(/^A[123]$/.test(out));', 'assert(/[a-z][A-Z]/.test(out));', 'assert(/\\d[A-Z]/.test(out));', 'assert(/A\\w/.test(out));', 'assert(/^[^"]*"/.test(out));', 'const x = a / 2; // A3 / b', '// /A[123]/', "const t = '/A[123]/';", 'out.replace(/A[123]/, y);', 'out.split(/A[123]/);', 'out.replaceAll(/A[123]/g, y);').length === 0, 'the scan skips a pattern that needs a line start or more text, and one that a folder without a code answers too, a comment, a text, replace and split');
  assert(scan('/* no A-rule */ assert(!/A[123]/.test(out));').length === 1, 'the scan flags a regex behind a comment on its line');
  assert(JSON.stringify(scan('assert.match(', '  out,', '  /A[123]/,', ');')) === '[3]' && JSON.stringify(scan('const re = /A[123]/;', '', 'assert(re.test(out));')) === '[1]', 'the scan names the line the regex is written on');
  assert(JSON.stringify(scan('const a = 1;', '', "assert(/W4/.test(out));", '// /K2/.test(out) is a comment', "assert(ok);", "assert(out.includes('E50'));")) === '[3,6]', 'the scan reports the exact line number of a finding');
  assert(scan("assert(codes.includes('V3'));", "assert(gateIssues.includes('V3'));", "assert(bRules.includes('P3'));", "assert((await gateIssues()).includes('V2'));", "assert(rules(x).includes('P5'));", "assert(rules(copy()).includes('T7'));").length === 0, 'the scan skips a search on a list of rule codes');
  assert(scan("assert(rules(prose).includes('P5'));", "assert(rules(out).includes('P5'));").length === 0, 'the scan skips a search on the result of the rules helper');
  assert(scan("assert(/^P1 slot 4 EVIDENCE\\.md: missing/m.test(r.out));", "assert(out.includes('W4 TODO.md: not done'));", "assert(/^(K2|P1|I\\d)$/.test(r));", "assert(/W4 /.test(out));").length === 0, 'the scan skips a line-shape pattern that starts with the code and holds more text');
  // the scan's own file and a file in a subfolder hold bare matches and are skipped
  const dir = mkdtempSync(join(root, 'e-'));
  writeFileSync(join(dir, 'rule-id-scan-test.ts'), "assert(/W4/.test(out));");
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'inner-test.ts'), "assert(/W4/.test(out));");
  writeFileSync(join(dir, 'helper.ts'), "assert(/W4/.test(out));");
  assert(findBareRuleMatches(dir).length === 0, 'the scan skips its own file, a file in a subfolder and a file that is not a test');

  // the real tests: a copy of scripts/ with one planted bare match fails the scan again
  const here = dirname(fileURLToPath(import.meta.url));
  const real = findBareRuleMatches(here);
  assert(real.length === 0, 'no test in scripts holds a bare rule code match on output text', real.map(f => `${f.file}:${f.line} ${f.text}`).join('\n'));
  const copy = join(root, 'copy');
  mkdirSync(copy);
  for (const f of ['rule-id-test.ts', 'change-name-test.ts']) cpSync(join(here, f), join(copy, f));
  assert(findBareRuleMatches(copy).length === 0, 'the temp copy of two real tests is clean before the plant');
  writeFileSync(join(copy, 'planted-test.ts'), "const out = '';\nassert(/W4/.test(out), 'planted');\n");
  const planted = findBareRuleMatches(copy);
  assert(planted.length === 1 && planted[0].file === 'planted-test.ts' && planted[0].line === 2, 'a planted bare match in a temp copy makes the scan fail', JSON.stringify(planted));
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
