/**
 * [knowle-k16elvi] Finds a bare rule-code match on command output in the test files of one folder.
 * A bare `/W4/.test(out)` or `out.includes('W4')` also matches a random temp folder name such as kg-x-W4abc and fails (or passes)
 * by luck; hasRule / lacksRule (./rule-id.ts) read the code only as a rule line.
 *
 * Flagged: a regex literal holding only a code, used with test, exec, match or toMatch (whatever value it is tested on); a text
 * search (includes, indexOf, toContain) for only a code on a value named in OUTPUT_NAMES (a trailing number and a leading property
 * such as `r.` are allowed) or on a joined line list. Skipped: a search on a list of codes, on the result of the `rules` helper,
 * a pattern that holds a whole line shape, comment lines, subfolders and the files named in `skipFiles`.
 * A new name for command output is a known blind spot: add it to OUTPUT_NAMES.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export interface BareRuleMatch { file: string; line: number; text: string }

/** The names the tests give to command output text; the one place to add a new name. */
export const OUTPUT_NAMES = ['out', 'err', 'errOut', 'stdout', 'stderr', 'output', 'all', 'text', 'prev'];

const CODE = '[A-Z]\\d+';
const REGEX_SHAPE = new RegExp(`(?<![\\w/\\\\])/${CODE}/[a-z]*\\.(?:test|exec)\\(|\\.(?:match|toMatch)\\(/${CODE}/[a-z]*\\)`);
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

export function findBareRuleMatches(dir: string, skipFiles: string[] = ['rule-id-scan-test.ts']): BareRuleMatch[] {
  const found: BareRuleMatch[] = [];
  for (const file of readdirSync(dir).filter(f => f.endsWith('-test.ts') && !skipFiles.includes(f)).sort()) {
    readFileSync(join(dir, file), 'utf-8').split('\n').forEach((text, i) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(text)) return;
      let hit = REGEX_SHAPE.test(text);
      for (const m of text.matchAll(SEARCH)) {
        const receiver = receiverOf(text.slice(0, m.index));
        if (/^rules\(/.test(receiver)) continue;
        if (NAME_TOKEN.test(receiver) || /\blines\.join\(/.test(receiver)) hit = true;
      }
      if (hit) found.push({ file, line: i + 1, text: text.trim() });
    });
  }
  return found;
}
