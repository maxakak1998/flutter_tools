#!/usr/bin/env npx tsx
/**
 * The docs of packet daemon-tools say the new rules (R-7). Plain text checks of docs and source: a missing wording or a
 * left old phrase fails. No daemon, no Ollama.
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf-8');
let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}`); failed++; }
}

const has = (p: string, text: string, name: string) => assert(read(p).includes(text), `${p}: ${name}`);
has('docs/tools.md', 'No current_issue anchor set: knowledge_store and life_store calls made now join no bead', 'the no-anchor line of decision_record');
has('docs/tools.md', 'also after that goal ended', 'goal_set rules survive an ended goal');
has('docs/storage.md', '| `decision` | 1500 chars', 'decision size target 1500');
has('docs/metadata.md', 'decision: 1500', 'decision size target 1500 in the metadata table');
has('docs/engine.md', 'do embedding request:', 'the runner-fault 400');
has('docs/storage.md', 'id === sync_id', 'one id per new chunk');
has('docs/storage.md', 'creates a chunk under the file\'s `sync_id`', 'the import id');
has('.claude/rules/sync.md', 'id === sync_id', 'one id per new chunk');
has('.claude/rules/sync.md', '`remote.sync_id` as the local id', 'the import id');
has('.claude/rules/sessions-goals.md', 'newest ended goal', 'rules after an ended goal');
for (const p of ['src/client.ts', 'src/tools/goal.ts', 'docs/tools.md']) assert(!read(p).includes('rules of the goal you replace'), `${p}: no old "rules of the goal you replace"`);
assert(!read('docs/tools.md').includes("the replaced goal's rules stay"), 'docs/tools.md: no old "the replaced goal\'s rules stay"');
assert(!/decision: 800/.test(read('docs/metadata.md')) && !read('docs/storage.md').includes('| `decision` | 800 chars |'), 'no decision target of 800 left in the docs');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
