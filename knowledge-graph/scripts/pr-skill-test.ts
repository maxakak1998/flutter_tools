#!/usr/bin/env npx tsx
/**
 * The generator skill kg-pr-flow and what it relies on (spec 11.1, 11.2, 12, 4.2; workflow-tools appendix A8).
 *   Part A (task B1): kg pr new --grounding records grounding.kg; lint reports it.
 *   Part B (task B2): the skill: frontmatter, description, the kg pr subcommands and MCP tools it names exist, the rules it must state.
 *   Part C (task B3): kg pr setup copies the shipped skill flat; --check without the installed source.
 * Usage: npx tsx scripts/pr-skill-test.ts [A|B|C]
 */
import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { makePrProject, writeBead, epicDescription, BEAD_REF, FIX_TITLE, TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const SKILL = join(REPO, 'skills', 'kg-pr-flow', 'SKILL.md');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: kg pr new --grounding (task B1)');
  const fx = makePrProject({ prefix: 'kg-skill-a-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/x');
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    const packetOf = (id: string) => JSON.parse(readFileSync(join(fx.kgDir, 'state', 'pr', id, 'packet.json'), 'utf-8'));
    let r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'maybe']);
    assert(r.status === 2 && r.errOut.includes('--grounding takes used, empty or unavailable') && !existsSync(join(fx.kgDir, 'state', 'pr', 'x')), 'an unknown value exits 2 before any packet is written', r.errOut);
    r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'empty']);
    assert(r.status === 0 && packetOf('x').grounding.kg === 'empty', '--grounding empty is recorded in packet.json (11.1)', r.out + r.errOut);
    r = fx.kg(['pr', 'lint']);
    assert(r.errOut.includes('info: packet.json grounding.kg is "empty"'), 'kg pr lint reports it as an info line', r.errOut);
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/y');
    r = fx.kg(['pr', 'new', 'y', '--bead', BEAD_REF]);
    assert(r.status === 0 && packetOf('y').grounding.kg === 'used', 'without the flag the packet says used (the default is unchanged)', r.out + r.errOut);
  } finally { fx.cleanup(); }
}

async function partB(): Promise<void> {
  console.error('\n📋 Part B: the skill (task B2)');
  assert(existsSync(SKILL), 'skills/kg-pr-flow/SKILL.md ships in the KG source (spec 15 item 5)');
  if (!existsSync(SKILL)) return;
  const text = readFileSync(SKILL, 'utf-8');
  const flat = text.replace(/\s+/g, ' ');
  const fm = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
  assert(fm?.[1] === 'kg-pr-flow', 'frontmatter name kg-pr-flow');
  const desc = fm?.[2] ?? '';
  assert(desc.startsWith('Use when') && desc.length <= 300, 'the description starts with "Use when" and is at most 300 characters (workflow-tools 3A.3)', `${desc.length}: ${desc}`);
  const help = spawnSync(TSX, [CLI, 'pr', '--help'], { cwd: REPO, encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
  const subs = new Set((/subcommands: (.*)/.exec(help.stderr ?? '')?.[1] ?? '').split(', '));
  const named = [...new Set([...text.matchAll(/kg pr ([a-z-]+)/g)].map(m => m[1]))];
  const unknownSubs = named.filter(s => !subs.has(s));
  assert(named.length >= 12 && unknownSubs.length === 0, 'every kg pr subcommand the skill names exists', `named ${named.join(',')}; unknown ${unknownSubs.join(',')}`);
  const client = readFileSync(join(REPO, 'src', 'client.ts'), 'utf-8');
  const tools = [...new Set([...text.matchAll(/`((?:knowledge|issue|state|life|goal|decision|attachment|session)_[a-z_]+)(?: \{[^`]*)?`/g)].map(m => m[1]))];
  const unregistered = tools.filter(t => !client.includes(`'${t}'`));
  assert(tools.length >= 12 && unregistered.length === 0, 'every MCP tool the skill names is registered in src/client.ts (workflow-tools WT-3)', `tools ${tools.join(',')}; unregistered ${unregistered.join(',')}`);
  const must: Array<[string, string]> = [
    ['kg pr epic check --file', '8.1, 11.1: the draft is checked before the bead exists'],
    ['reviews the Epic and the output contract with you in chat', '8.4: the person reviews the Epic in chat'],
    ['--grounding empty|unavailable', '11.1: an empty or unreachable KG is recorded'],
    ['pr.grounding.min_confidence', '11.1: the trust rule'],
    ['sources.json', '7.3, 11.1: every grounded item records its source'],
    ['kg pr modules --paths', '11.1: finding the touched modules'],
    ['adversarial subagent', '11.1: edge cases'],
    ['filters: {layer: "operational", tags: ["pr-finding"]}', '11.1, 11.3: the next Output step queries past findings with the layer filter'],
    ['issue_link {issue_ref: <bead ref>, chunk_id: <id>}', '11.2: a kept rule is linked to the bead'],
    ['user-confirmed:', '11.2: the interview protocol source'],
    ['kg pr todo sync', 'decision 6c0e065f: the tasks become step beads through the projection'],
    ['Never create, edit, close or reopen a step bead', 'decisions 6c0e065f, 3c9c977a'],
    ['kg pr feedback <file> --mark <keys>', '11.3: mark after storing'],
    ['the class of gap to cover next time', '11.3: a learning states what was missing, not how to word a file'],
    ['life_feedback {id, outcome: "success"}', '11.3: a later pass reports success'],
    ['there is no hotfix mode', 'decision 311b346c: a hotfix is a normal packet'],
  ];
  for (const [phrase, why] of must) assert(flat.includes(phrase), `the skill states: ${why}`, phrase);
  assert(!text.includes('issue_steps_sync'), 'the skill never calls the daemon-only step method');
  assert(!/EXPECTED_SKILLS = \[[^\]]*kg-pr-flow/.test(readFileSync(join(REPO, 'src', 'cli.ts'), 'utf-8')), 'kg setup-skills does not install it: only kg pr setup does (spec 4.2 step 2)');
}

async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr setup copies the shipped skill (task B3)');
  const fx = makePrProject({ prefix: 'kg-skill-c-' });
  try {
    const src = join(fx.home, '.knowledge-graph', 'skills', 'kg-pr-flow', 'SKILL.md');
    const dst = join(fx.root, '.claude', 'skills', 'kg-pr-flow', 'SKILL.md');
    let r = fx.kg(['pr', 'setup']);
    assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills') && r.out.includes('fix: bash install.sh') && !existsSync(dst), 'no installed skill: setup names the fix and copies nothing', r.out);
    r = fx.kg(['pr', 'setup', '--check']);
    assert(/^FAIL: skill kg-pr-flow is not in .*\| fix: bash install\.sh/m.test(r.out), '--check: a missing installed skill is a FAIL now that it ships', r.out);
    mkdirSync(dirname(src), { recursive: true });
    copyFileSync(SKILL, src); // what install.sh does: skills/ -> ~/.knowledge-graph/skills/
    r = fx.kg(['pr', 'setup']);
    assert(r.status === 0 && existsSync(dst) && readFileSync(dst, 'utf-8') === readFileSync(SKILL, 'utf-8'), 'setup copies the shipped skill byte for byte, flat (4.2 step 2, A8)', r.out);
    assert(!existsSync(join(fx.root, '.claude', 'skills', 'knowledge-graph', 'kg-pr-flow')), 'never the nested layout');
    r = fx.kg(['pr', 'setup', '--check']);
    assert(r.out.includes('ok: .claude/skills/kg-pr-flow/SKILL.md is current'), '--check: the skill is current', r.out);
    r = fx.kg(['pr', 'setup']);
    assert(r.out.includes('.claude/skills/kg-pr-flow/SKILL.md is current'), 'a second setup changes nothing', r.out);
  } finally { fx.cleanup(); }
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  if (!only || only === 'B') await partB();
  if (!only || only === 'C') await partC();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
