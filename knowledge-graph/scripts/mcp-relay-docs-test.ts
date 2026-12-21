/**
 * mcp-relay-docs-test (bead knowle-8w8nntq, R-9): the docs name the relay. Each file must name `mcp-relay`; the rule file must
 * also hold the env names and the restart rule words, the testing doc both test commands, D002 `chosen: B` and both evidence files.
 * Run: npx tsx scripts/mcp-relay-docs-test.ts
 */
import { existsSync, readFileSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function assert(c: boolean, name: string, detail?: string): void {
  if (c) { console.error(`  ok   ${name}`); passed++; } else { console.error(`  FAIL ${name}${detail ? ` -- ${detail}` : ''}`); failed++; }
}
const read = (p: string): string => { try { return readFileSync(join(ROOT, p), 'utf-8'); } catch { return ''; } };

const named: Array<[string, string[]]> = [
  ['docs/architect/M01-mcp-proxy/module.yaml', ['"src/mcp-relay.ts"']],
  ['docs/key-files.md', ['`src/mcp-relay.ts`', '`scripts/mcp-relay-test.ts`']],
  ['docs/testing.md', ['scripts/mcp-relay-test.ts', 'scripts/mcp-relay-docs-test.ts']],
  ['CLAUDE.md', ['mcp-relay.ts']],
  ['.claude/rules/daemon-client.md', ['`mcp-relay.ts`', 'KG_MCP_RELAY_PROTOCOL', 'KG_MCP_HOST_PID', 'tools/list_changed', '-32603']],
];
for (const [file, words] of named) {
  const text = read(file);
  for (const w of words) assert(text.includes(w), `${file} names ${w}`);
}
const d2 = 'docs/architect/M01-mcp-proxy/decisions/D002-relay-restarts-the-server-part.yaml';
assert(existsSync(join(ROOT, d2)), 'D002 exists');
const text = read(d2);
assert(/^chosen: B$/m.test(text), 'D002 has chosen: B');
assert(text.includes('scripts/mcp-relay-test.ts') && text.includes('scripts/stale-client-test.ts'), 'D002 evidence names both test files');
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
