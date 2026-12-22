#!/usr/bin/env npx tsx
/**
 * The package's own committed install copies (.claude/skills/kg-*, .claude/hooks/kg-*, the KG registrations of .claude/settings.json)
 * match the shipped artifact set (artifacts.json). Part A inspects the package folder; part B proves the check itself on a
 * temporary copy of the package's .claude folder with one skill edited and one hook deleted.
 * Usage: npx tsx scripts/repo-artifacts-test.ts [A|B]
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { inspectProject } from '../src/artifacts.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const FIX = 'delete a modified copy, then run kg setup-skills and kg setup-hooks in the knowledge-graph folder, and commit the copies with .knowledge-graph/installed.json';

/** One line per target whose state is not ok. */
function driftLines(root: string): string[] {
  return inspectProject(root, REPO).targets.filter(t => t.state !== 'ok').map(t => `${t.target}: ${t.state} | fix: ${FIX}`);
}

function partA(): void {
  console.error('\n📋 Part A: the package folder');
  const lines = driftLines(REPO);
  assert(lines.length === 0, 'every shipped target of the package folder is ok', `\n${lines.join('\n')}`);
}

function partB(): void {
  console.error('\n📋 Part B: the check names a modified skill and a deleted hook');
  const tmp = mkdtempSync(join(tmpdir(), 'kg-repo-artifacts-'));
  try {
    cpSync(join(REPO, '.claude'), join(tmp, '.claude'), { recursive: true });
    mkdirSync(join(tmp, '.knowledge-graph'), { recursive: true });
    cpSync(join(REPO, '.knowledge-graph', 'installed.json'), join(tmp, '.knowledge-graph', 'installed.json'));
    assert(driftLines(tmp).length === 0, 'the untouched copy of the .claude folder is ok');
    const skill = join(tmp, '.claude', 'skills', 'kg-beads', 'SKILL.md');
    writeFileSync(skill, readFileSync(skill, 'utf-8') + '\nlocal edit\n');
    rmSync(join(tmp, '.claude', 'hooks', 'kg-pr-gate.sh'));
    const lines = driftLines(tmp).sort();
    assert(lines.length === 2, 'exactly two lines', lines.join('\n'));
    assert(lines[0] === `.claude/hooks/kg-pr-gate.sh: missing | fix: ${FIX}` && lines[1] === `.claude/skills/kg-beads/SKILL.md: modified | fix: ${FIX}`, 'the lines name the deleted hook (missing) and the edited skill (modified) with the fix text', lines.join('\n'));
    assert(existsSync(join(REPO, '.claude', 'hooks', 'kg-pr-gate.sh')), 'the package folder itself was not touched');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const which = process.argv[2];
if (!which || which === 'A') partA();
if (!which || which === 'B') partB();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
