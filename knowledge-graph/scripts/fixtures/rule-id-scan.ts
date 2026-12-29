/**
 * [knowle-k16elvi] Finds a bare rule-code match on command output in the test files of one folder.
 * A bare `/W4/.test(out)` or `out.includes('W4')` also matches a random temp folder name such as kg-x-W4abc and fails (or passes)
 * by luck; hasRule / lacksRule (./rule-id.ts) read the code only as a rule line.
 *
 * Flagged: a regex literal that finds a code in a random folder name and nothing in one without a code, however it is written (`W4`,
 * `A[123]`, `P\d`) and wherever it stands, but not in replace, replaceAll or split, which check nothing; a text
 * search (includes, indexOf, toContain) for only a code on a value named in OUTPUT_NAMES (a trailing number and a leading property
 * such as `r.` are allowed) or on a joined line list. Skipped: a search on a list of codes, on the result of the `rules` helper,
 * a pattern that holds a whole line shape, comment lines, subfolders and the files named in `skipFiles`.
 * A new name for command output is a known blind spot: add it to OUTPUT_NAMES.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';

export interface BareRuleMatch { file: string; line: number; text: string }

/** The names the tests give to command output text; the one place to add a new name. */
export const OUTPUT_NAMES = ['out', 'err', 'errOut', 'stdout', 'stderr', 'output', 'all', 'text', 'prev'];

const CODE = '[A-Z]\\d+';
/** The six random characters of a temporary folder, printed with something behind the folder and as the last thing of a line. */
const lines = (names: string[]): string => names.flatMap(n => [`/tmp/kg-x-${n}/work`, `/tmp/kg-x-${n}`]).join('\n');
const WITHOUT_CODE = lines(['zzzzzz', 'QQQQQQ', '555555', 'zQzQzQ']);
/** Every code of one or two digits (a rule code has no more) first, in the middle and last, between small letters, capitals and digits. */
const WITH_CODE = lines(Array.from({ length: 26 * 100 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 100)) + (i % 100))
  .flatMap(code => ['z', 'Q', '5'].flatMap(c => [0, 2, 6 - code.length].map(at => (c.repeat(at) + code).padEnd(6, c)))));

/** True when the pattern is a code itself, or finds a code in the random folder names and nothing in those without one. */
function luckCanAnswer(literal: string): boolean {
  const end = literal.lastIndexOf('/');
  const [source, flags] = [literal.slice(1, end), literal.slice(end + 1)];
  const re = new RegExp(source, flags.replace(/[gy]/g, ''));
  return new RegExp(`^${CODE}$`).test(source) || (/[A-Z]\d/i.test(re.exec(WITH_CODE)?.[0] ?? '') && !re.test(WITHOUT_CODE));
}

const SEARCH = new RegExp(`\\.(?:includes|indexOf|toContain)\\((['"\`])${CODE}\\1\\)`, 'g');
const NAME_TOKEN = new RegExp(`\\b(?:${OUTPUT_NAMES.join('|')})\\d*\\b`);

/** The expression a `.includes(` call at `end` is made on: a balanced (...) group with its callee, or a dotted name. */
function receiverOf(before: string): string {
  if (!before.endsWith(')')) return /[\w.]+$/.exec(before)?.[0] ?? '';
  let depth = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    if (before[i] === ')') depth++;
    else if (before[i] === '(' && --depth === 0) return /[\w.]*$/.exec(before.slice(0, i))![0] + before.slice(i);
  }
  return before;
}

/** The lines (from 0) of the regex literals that luck can answer; one that changes or cuts a text checks nothing and is left out. */
function regexLines(code: string): Set<number> {
  const lines = new Set<number>();
  const file = ts.createSourceFile('t.ts', code, ts.ScriptTarget.Latest, true);
  const walk = (node: ts.Node): void => {
    if (ts.isRegularExpressionLiteral(node) && luckCanAnswer(node.text)) {
      const call = ts.isCallExpression(node.parent) && ts.isPropertyAccessExpression(node.parent.expression) ? node.parent.expression.name.text : '';
      if (!['replace', 'replaceAll', 'split'].includes(call)) lines.add(file.getLineAndCharacterOfPosition(node.getStart()).line);
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return lines;
}

export function findBareRuleMatches(dir: string, skipFiles: string[] = ['rule-id-scan-test.ts']): BareRuleMatch[] {
  const found: BareRuleMatch[] = [];
  for (const file of readdirSync(dir).filter(f => f.endsWith('-test.ts') && !skipFiles.includes(f)).sort()) {
    const code = readFileSync(join(dir, file), 'utf-8');
    const loose = regexLines(code);
    code.split('\n').forEach((text, i) => {
      let hit = loose.has(i);
      const comment = /^\s*(\/\/|\/\*|\*)/.test(text); // the parser leaves comments out by itself
      for (const m of comment ? [] : text.matchAll(SEARCH)) {
        const receiver = receiverOf(text.slice(0, m.index));
        if (/^rules\(/.test(receiver)) continue;
        if (NAME_TOKEN.test(receiver) || /\blines\.join\(/.test(receiver)) hit = true;
      }
      if (hit) found.push({ file, line: i + 1, text: text.trim() });
    });
  }
  return found;
}
