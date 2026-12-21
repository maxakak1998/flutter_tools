#!/usr/bin/env npx tsx
/**
 * [knowle-xplvsyx] The validator instructions ask only for what the sealed validator can do: it starts with the tools
 * named after `--tools` in BUILTIN_RUNNERS.claude.args (Read, Grep, Glob), so the text must say so and must not ask for
 * a run, another agent or an outside call. Reads the shipped text and the runner config; no daemon, no model.
 */
import { readFileSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { shippedTemplatesDir, loadTemplateSet, formatProblem } from '../src/pr/templates.js';
import { BUILTIN_RUNNERS } from '../src/pr/runner.js';

let passed = 0; let failed = 0;
function assert(ok: boolean, name: string, detail?: string): void {
  if (ok) { console.error(`  ✅ ${name}`); passed++; } else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');

/** What the instructions must not ask for: each needs a run, another agent or an outside call. */
const FORBIDDEN = ['spawn', 'subagent', 'API behavior', 'run the test', 'run the tests', 'call the API', 'knowledge_query'];
/** Phrases rule 5 must hold: how a check that needs a run is judged, and the red-proof exception. */
const RULE5 = ['captured runs and attached files', 'run not current', 'says it is the red proof', 'is proven by that failure', 'goes under Missing Evidence', 'could not run its check itself'];

/** One problem line per broken check; an empty list means the instructions fit the tools. */
export function instructionProblems(text: string, tools: string[]): string[] {
  const out: string[] = [];
  const lines = text.split('\n');
  for (const t of tools) {
    if (!lines.some((l) => l.includes(t) && l.includes('cannot run a command'))) out.push(`no line holds the tool "${t}" and the words "cannot run a command"`);
  }
  for (const l of lines) {
    for (const f of FORBIDDEN) if (l.toLowerCase().includes(f.toLowerCase())) out.push(`asks for more than the tools allow ("${f}"): ${l}`);
  }
  const r5 = /^5\. [\s\S]*?(?=^6\. )/m.exec(text)?.[0] ?? '';
  if (r5.length === 0) out.push('no rule 5 before rule 6');
  for (const p of RULE5) if (!r5.includes(p)) out.push(`rule 5 lacks the phrase "${p}"`);
  if (!lines.some((l) => l.startsWith('8. '))) out.push('no line starts with "8. "');
  if (!lines.some((l) => l.startsWith('9. '))) out.push('no line starts with "9. "');
  return out;
}

// --- R-4: the shipped instructions against the tools the runner starts with
const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped');
assert(shipped.set !== null && shipped.problems.length === 0, 'the shipped template set loads with no problem', shipped.problems.map(formatProblem).join('; '));
const validation = shipped.set?.texts.VALIDATION_PROMPT ?? '';
assert(validation.length > 0, 'the loaded set holds VALIDATION_PROMPT');

const args = BUILTIN_RUNNERS.claude.args ?? [];
const toolsArg = args[args.indexOf('--tools') + 1] ?? '';
const tools = toolsArg.split(',').filter(Boolean);
assert(args.includes('--tools') && tools.length > 0, 'BUILTIN_RUNNERS.claude.args carries --tools with a list', toolsArg);

const problems = instructionProblems(validation, tools);
assert(problems.length === 0, 'the instructions ask only for what the tools can do', '\n      ' + problems.join('\n      '));

// --- E-4: a fourth tool makes the check fail until the tool line names it
const withExtra = instructionProblems(validation, [...tools, 'WebFetch']);
const naming = withExtra.filter((l) => l.includes('WebFetch'));
assert(naming.length === 1, 'a fourth tool gives one problem line that names it', withExtra.join(' | '));

// --- R-7: the docs list the test
assert(read('docs/testing.md').includes('npx tsx scripts/validator-tools-test.ts'), 'docs/testing.md lists the test command');
assert(/`scripts\/validator-tools-test\.ts`/.test(read('docs/key-files.md')), 'docs/key-files.md has a line for the test');

console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
