#!/usr/bin/env npx tsx
/**
 * Guard for the two team pages (Epic knowle-0xlvmyk, BR-7):
 *   docs/QUICKSTART.md and docs/superpowers/acceptance/owner-rollout-upcoz.md.
 * Needs `npm run build`: the command list is read from dist/cli.js.
 *   - every command (a `kg` word in a backtick span or fenced code block) must exist in `kg --help` / `kg change`;
 *   - the README links the quick start between the install command and the next heading;
 *   - the quick start: at most 150 lines, fixed headings in order, required texts, no machine path;
 *   - the rollout list: Step 0..8 headings, a doer and a Proof: line per step, `kg pr new` written at most once.
 * Part 1 is a self-test on inline text (one case per rule); part 2 checks the real files.
 */
import { readFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { userInfo } from 'os';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const QS = 'docs/QUICKSTART.md';
const RL = 'docs/superpowers/acceptance/owner-rollout-upcoz.md';
const RM = 'README.md';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

// ---------------------------------------------------------------- pure checks

interface Found { line: number; words: string[]; }
interface Problem { line: number; text: string; }

/** Per line: true when the line is inside a fenced block (the fence lines themselves count as inside). */
function fenceMap(lines: string[]): boolean[] {
  const out: boolean[] = [];
  let inside = false;
  for (const l of lines) {
    if (/^\s*```/.test(l)) { out.push(true); inside = !inside; } else out.push(inside);
  }
  return out;
}

/** BR-7: commands are `kg` whole words in backtick spans and fenced blocks (a `#` comment in a block is dropped). */
export function findCommands(text: string): Found[] {
  const lines = text.split('\n');
  const fenced = fenceMap(lines);
  const found: Found[] = [];
  const scan = (segment: string, line: number): void => {
    const re = /(?<![A-Za-z0-9_])kg(?![A-Za-z0-9_])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(segment)) !== null) {
      if (segment[m.index - 1] === '(' && segment[m.index + 2] === ')') continue; // a commit scope: chore(kg): ...
      const rest = segment.slice(m.index + 2).trim();
      const words = rest === '' ? [] : rest.split(/\s+/).map(w => w.replace(/[.,;:)"']+$/, '')).filter(w => w !== '');
      found.push({ line, words });
    }
  };
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) return;
    if (fenced[i]) { scan(l.replace(/#.*$/, ''), i + 1); return; }
    for (const span of l.matchAll(/`([^`]+)`/g)) scan(span[1], i + 1);
  });
  return found;
}

/** A word is skipped (not a command name) when it is a flag, holds an upper-case letter or a `<`. */
const skipped = (w: string): boolean => w.startsWith('-') || /[A-Z<]/.test(w);

export function checkCommands(text: string, commands: Set<string>, subs: Set<string>): Array<Problem & { ok: boolean; cmd: string }> {
  return findCommands(text).map(f => {
    const [w1, w2] = f.words;
    let ok = true;
    let cmd = 'kg' + (f.words.length ? ' ' + f.words.slice(0, 2).join(' ') : '');
    if (w1 !== undefined && !skipped(w1)) {
      const name = w1 === 'pr' ? 'change' : w1; // `kg pr` is the old name of `kg change`
      if (!commands.has(name)) ok = false;
      else if (name === 'change' && w2 !== undefined && !skipped(w2) && !subs.has(w2)) ok = false;
    }
    return { line: f.line, text: cmd, cmd, ok };
  });
}

export function checkReadme(text: string): string[] {
  const lines = text.split('\n');
  const fenced = fenceMap(lines);
  const problems: string[] = [];
  const install = lines.findIndex(l => l.includes('raw.githubusercontent.com') && l.includes('install.sh'));
  if (install < 0) return ['no line with the remote install command'];
  let next = lines.length;
  for (let i = install + 1; i < lines.length; i++) if (!fenced[i] && /^#/.test(lines[i])) { next = i; break; }
  const link = lines.findIndex(l => l.includes('](docs/QUICKSTART.md)'));
  if (link < 0) problems.push('no link to docs/QUICKSTART.md');
  else if (link <= install) problems.push('the link is before the install command');
  else if (link >= next) problems.push('the link is after the next heading');
  return problems;
}

export function checkPaths(text: string, user: string): string[] {
  const out: string[] = [];
  text.split('\n').forEach((l, i) => {
    if (/\/(Users|home|private)\/|\/var\/folders\//.test(l)) out.push(`line ${i + 1}: machine path`);
    else if (user && (l.includes(`/${user}/`) || l.includes(`~${user}`))) out.push(`line ${i + 1}: user name as a path`);
  });
  return out;
}

const QS_HEADINGS = ['Install', 'Check', 'First start', 'Your first change', 'Update', 'New project', 'Trouble'];
const REMOTE_INSTALL = 'raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh';

function sections(text: string, level: string): Map<string, string[]> {
  const lines = text.split('\n');
  const fenced = fenceMap(lines);
  const map = new Map<string, string[]>();
  let cur: string[] | null = null;
  lines.forEach((l, i) => {
    const m = !fenced[i] && l.startsWith(level + ' ') ? l.slice(level.length + 1).trim() : null;
    if (m !== null) { cur = []; map.set(m, cur); } else if (cur) cur.push(l);
  });
  return map;
}

function headingOrder(text: string, level: string, want: string[]): string[] {
  const lines = text.split('\n');
  const fenced = fenceMap(lines);
  // a heading may carry a title after a colon: `### Step 0: prepare` counts as `Step 0`
  const got = lines.filter((l, i) => !fenced[i] && l.startsWith(level + ' ')).map(l => l.slice(level.length + 1).trim().replace(/:.*$/, ''));
  const p: string[] = [];
  let at = -1;
  for (const w of want) {
    const i = got.indexOf(w);
    if (i < 0) p.push(`missing heading ${level} ${w}`);
    else if (i < at) p.push(`heading ${level} ${w} out of order`);
    else at = i;
  }
  return p;
}

export function checkQuickstart(text: string, user: string): string[] {
  const p: string[] = [];
  if (text.split('\n').length > 150) p.push('more than 150 lines');
  p.push(...checkPaths(text, user));
  p.push(...headingOrder(text, '##', QS_HEADINGS));
  const sec = sections(text, '##');
  const body = (n: string): string => (sec.get(n) ?? []).join('\n');
  const need = (name: string, section: string, re: RegExp): void => {
    if (!re.test(body(section))) p.push(`${section}: missing ${name}`);
  };
  if (!text.includes('macOS')) p.push('missing macOS');
  need('flutter_tools/', 'Install', /flutter_tools\//);
  need('old build', 'Install', /old build/);
  need('Ollama', 'Install', /Ollama/);
  const installLines = (sec.get('Install') ?? []).filter(l => l.includes('install.sh'));
  if (!installLines.some(l => l.includes(REMOTE_INSTALL))) p.push('Install: missing the env/live remote install command');
  if (installLines.some(l => !l.includes(REMOTE_INSTALL))) p.push('Install: another install command');
  need('All checks passed!', 'Check', /All checks passed!/);
  need('pull', 'Update', /pull/);
  need('restart', 'Update', /restart/);
  need('urgent', 'Your first change', /urgent/);
  need('never', 'New project', /never/);
  // Trouble: one list item (a `- ` line plus its continuation lines) holds each text.
  const items: string[] = [];
  for (const l of sec.get('Trouble') ?? []) {
    if (/^\s*[-*] /.test(l)) items.push(l); else if (items.length && l.trim()) items[items.length - 1] += '\n' + l;
  }
  const inItem = (name: string, re: RegExp): void => {
    if (!items.some(i => re.test(i))) p.push(`Trouble: no item with ${name}`);
  };
  inItem('PATH', /PATH/);
  inItem('root', /root/);
  inItem('<n> to <m> minutes', /\b\d+ to \d+ minutes\b/);
  inItem('Ollama', /Ollama/);
  inItem('restart', /restart/);
  inItem('installed KG is newer', /installed KG is newer/);
  inItem('branch is newer', /branch is newer/);
  inItem('.knowledge-graph/sync/', /\.knowledge-graph\/sync\//);
  inItem('a live-YYYY.MM.DD-rN tag', /live-\d{4}\.\d{2}\.\d{2}-r\d+/);
  return p;
}

export function checkRollout(text: string, user: string): string[] {
  const p: string[] = [];
  p.push(...checkPaths(text, user));
  const steps = Array.from({ length: 9 }, (_, i) => `Step ${i}`);
  const order = headingOrder(text, '###', steps);
  p.push(...order);
  const lines = text.split('\n');
  const fenced = fenceMap(lines);
  const sec = new Map<string, string[]>();
  let cur: string[] | null = null;
  lines.forEach((l, i) => {
    const m = !fenced[i] ? /^###\s+(Step \d+)\b/.exec(l) : null;
    if (m) { cur = []; sec.set(m[1], cur); } else if (!fenced[i] && /^#{1,3}\s/.test(l)) cur = null; else if (cur) cur.push(l);
  });
  for (const s of steps) {
    const body = sec.get(s);
    if (!body) continue;
    if (!body.some(l => /\((agent|owner|owner, then each teammate)\)\s*$/.test(l.trimEnd()))) p.push(`${s}: no doer`);
    const proofs = body.filter(l => /^Proof:/.test(l));
    if (proofs.length === 0) p.push(`${s}: no Proof: line`);
    for (const l of proofs) {
      if (!/EV-\d+|person step, no command \(BR-3\)|not provable before it happens/.test(l)) p.push(`${s}: Proof: line names no proof row`);
    }
  }
  const count = (text.match(/\bkg pr new\b/g) ?? []).length;
  if (count > 1) p.push(`kg pr new written ${count} times`);
  return p;
}

// ---------------------------------------------------------------- CLI lists

function run(args: string[]): { out: string; err: string } {
  const r = spawnSync('node', [`${ROOT}/dist/cli.js`, ...args], { encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
  return { out: r.stdout ?? '', err: r.stderr ?? '' };
}

function readCommandList(): { commands: Set<string>; subs: Set<string> } {
  const help = run(['--help']);
  const lines = (help.out + help.err).split('\n');
  const start = lines.findIndex(l => l.trim() === 'COMMANDS');
  const commands = new Set<string>();
  if (start >= 0) {
    for (let i = start + 1; i < lines.length && lines[i].trim() !== ''; i++) {
      const m = /^ {2}(\S+)/.exec(lines[i]);
      if (m) commands.add(m[1].replace(/[[:].*$/, ''));
    }
  }
  const ch = run(['change']);
  const sub = /^subcommands:\s*(.+)$/m.exec(ch.out + ch.err);
  const subs = new Set<string>(sub ? sub[1].split(',').map(s => s.trim()).filter(Boolean) : []);
  return { commands, subs };
}

// ---------------------------------------------------------------- part 1: self-test

function selfTest(): void {
  console.error('part 1: self-test on inline text');
  const cmds = new Set(['init', 'doctor', 'change', 'sync', 'query']);
  const subs = new Set(['new', 'status', 'lint']);
  const bad = (t: string): boolean => checkCommands(t, cmds, subs).some(r => !r.ok);
  const good = (t: string): boolean => checkCommands(t, cmds, subs).every(r => r.ok) && checkCommands(t, cmds, subs).length > 0;

  const e2 = checkCommands('a\nb `kg nosuch` c\n```\nkg change approve\n```\n', cmds, subs).filter(r => !r.ok);
  assert(e2.length === 2 && e2[0].line === 2 && e2[1].line === 4, 'E-2: kg nosuch and kg change approve fail with their lines');
  assert(good('`kg --help`'), 'E-1: a flag passes');
  assert(findCommands('```\n# then kg asks you\n```\n').length === 0, 'E-1: a code-block comment is skipped');
  assert(findCommands('the kg is nice, and pkg install, kgx foo').length === 0, 'E-1: prose kg is skipped');
  assert(findCommands('`pkg install` `kgx run`').length === 0, 'pkg install is not a command');
  assert(good('`kg <word>` `kg Foo`'), 'placeholder and upper-case words are skipped');
  assert(findCommands('`git commit -m "chore(kg): sync"`').length === 0, 'a commit scope (kg) is not a command');
  assert(good('`kg pr new`') && good('git x `kg pr new"`') && bad('`kg pr nosuch`'), 'E-3: kg pr new passes, kg pr nosuch fails');
  assert(good('`kg`') && good('`kg change`') && good('`kg:`'), 'E-13: a bare kg and a bare kg change pass');

  const readmeOk = 'x\n```bash\ncurl https://raw.githubusercontent.com/o/r/install.sh | bash\n```\nLink [q](docs/QUICKSTART.md)\n## Releases\n';
  assert(checkReadme(readmeOk).length === 0, 'E-4: a link after the install block and before the next heading passes');
  assert(checkReadme('```bash\ncurl https://raw.githubusercontent.com/o/r/install.sh | bash\n```\n## Releases\n[q](docs/QUICKSTART.md)\n').length > 0, 'E-4: a link below the next heading fails');
  assert(checkReadme(readmeOk.replace('QUICKSTART', 'QUICK')).length > 0, 'E-4: a link to docs/QUICK.md fails');
  assert(checkReadme('```bash\ncurl https://raw.githubusercontent.com/o/r/install.sh | bash\n```\n').length > 0, 'E-4: no link fails');
  assert(checkReadme('[q](docs/QUICKSTART.md)\n```bash\ncurl https://raw.githubusercontent.com/o/r/install.sh | bash\n```\n').length > 0, 'a link before the install command fails');
  assert(checkReadme('```bash\ncurl https://raw.githubusercontent.com/o/r/install.sh | bash\n# not a heading\n```\n[q](docs/QUICKSTART.md)\n## Releases\n').length === 0, 'E-4: a # line inside a fenced block is not a heading');

  const qsOk = goodQuickstart();
  assert(checkQuickstart(qsOk, 'someone').length === 0, 'a complete quick start passes', checkQuickstart(qsOk, 'someone').join('; '));
  assert(checkQuickstart(qsOk + '\n'.repeat(150), 'someone').some(x => x.includes('150')), 'E-12: 151 lines fails');
  assert(checkQuickstart(qsOk + '\n/Users/x/p', 'someone').length > 0, 'E-12: a /Users/ path fails');
  assert(checkRollout(goodRollout() + '\n/Users/x/p', 'someone').length > 0, 'E-12: a /Users/ path fails on the rollout list');
  assert(checkQuickstart(qsOk + '\nat /someone/ here', 'someone').length > 0, 'a /<user>/ path segment fails');
  assert(checkQuickstart(qsOk + '\nsomeone is a word', 'someone').length === 0, 'a plain user-name word does not clash');
  assert(checkQuickstart(qsOk.replace('## Check\n', ''), 'u').length > 0, 'R-11: a missing heading fails');
  assert(checkQuickstart(qsOk.replace('## Check', '## Zcheck').replace('## Update', '## Check').replace('## Zcheck', '## Update'), 'u').length > 0, 'R-11: headings out of order fail');
  assert(checkQuickstart(qsOk.replace('macOS', 'a Mac'), 'u').length > 0, 'R-11: a missing required text fails');
  assert(checkQuickstart(qsOk.replace('## Check', '    KG_REF=env/dev bash install.sh\n## Check'), 'u').length > 0, 'R-11: a KG_REF= install line in Install fails');

  const rl = goodRollout();
  assert(checkRollout(rl, 'u').length === 0, 'a complete rollout list passes', checkRollout(rl, 'u').join('; '));
  assert(checkRollout(rl.replace('### Step 3', '### Stepx 3'), 'u').length > 0, 'R-8: a missing step heading fails');
  assert(checkRollout(rl.replace('Do 2 (agent)', 'Do 2'), 'u').length > 0, 'R-8: a step without a doer fails');
  assert(checkRollout(rl.replace('Proof: EV-9 line 2', ''), 'u').length > 0, 'R-8: a step without a Proof: line fails');
  assert(checkRollout(rl.replace('Proof: EV-9 line 2', 'Proof: fine'), 'u').length > 0, 'R-8: a Proof: line with other text fails');
  assert(checkRollout(rl + '\nStep 3 again: `kg pr new`\n', 'u').length > 0, 'R-8: kg pr new written twice fails');
}

function goodQuickstart(): string {
  return [
    '# Quick start', 'KG for teammates, macOS only.',
    '## Install', `\`curl -fsSL https://${REMOTE_INSTALL} | bash\``, 'Installs Ollama too. The copy under flutter_tools/ is an old build.',
    '## Check', '`kg doctor`', 'All checks passed!',
    '## First start', 'Start claude.',
    '## Your first change', 'Say urgent only when it is.',
    '## Update', 'Run the install again, pull main, restart Claude.',
    '## New project', '`kg init` — never in upcoz-mobile.',
    '## Trouble',
    '- `kg` not found: PATH', '- root: not run as root', '- slow: 15 to 25 minutes', '- Ollama is down', '- restart it',
    '- installed KG is newer', '- branch is newer', '- pull stops: .knowledge-graph/sync/', '- back: live-2026.12.16-r1',
    '',
  ].join('\n');
}

function goodRollout(): string {
  const steps: string[] = [];
  for (let i = 0; i <= 8; i++) {
    steps.push(`### Step ${i}`, `Do ${i} (agent)`, i === 3 ? 'Proof: EV-9 line 2' : 'Proof: EV-9', '');
  }
  steps.push('Notes: `kg pr new` is the old text in the notes.');
  return steps.join('\n');
}

// ---------------------------------------------------------------- part 2: real files

function realFiles(): void {
  console.error('part 2: the real files');
  const user = process.env.USER || process.env.LOGNAME || userInfo().username;
  const { commands, subs } = readCommandList();
  assert(commands.size > 0, 'command list read from dist/cli.js --help', `${commands.size} commands`);
  assert(subs.size > 0, 'subcommand list read from dist/cli.js change', `${subs.size} subcommands`);

  const read = (f: string): string | null => (existsSync(`${ROOT}/${f}`) ? readFileSync(`${ROOT}/${f}`, 'utf-8') : null);
  const qs = read(QS);
  const rl = read(RL);
  const rm = read(RM);

  assert(qs !== null, `${QS} exists`);
  assert(rl !== null, `${RL} exists`);
  assert(rm !== null && checkReadme(rm).length === 0, 'README links the quick start after the install command', rm ? checkReadme(rm).join('; ') : 'no README');

  if (commands.size > 0 && subs.size > 0) {
    for (const [f, t] of [[QS, qs], [RL, rl]] as const) {
      if (t === null) continue;
      for (const r of checkCommands(t, commands, subs)) {
        console.error(`  ${r.ok ? 'ok' : 'FAIL'} ${f}:${r.line} ${r.cmd}`);
        if (!r.ok) failed++; else passed++;
      }
    }
  }
  if (qs !== null) {
    const p = checkQuickstart(qs, user);
    assert(p.length === 0, 'quick start: length, paths, headings, required texts', p.join('; '));
  }
  if (rl !== null) {
    const p = checkRollout(rl, user);
    assert(p.length === 0, 'rollout list: steps, doers, proof lines, kg pr new once', p.join('; '));
  }
}

selfTest();
realFiles();
console.error(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
