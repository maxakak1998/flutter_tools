#!/usr/bin/env npx tsx
/**
 * A proof from the CI run of the checked-out commit: `npx tsx scripts/ci-proof.ts scripts/<name>-test.ts...`.
 * It reads GitHub Actions (workflow kg-ci.yml) through `gh` and nothing else, and works with GitHub only. It does not wait
 * and does not ask twice. On success it prints the marker `ci-run: <run number> <commit>` (kg reads it as a CI proof),
 * the run's address, the joined commit of the checkout and the `PASS` line of each named file.
 * Every refusal exits 126, one line per missing thing on stderr, and prints no marker: kg reads 126 as "the command did
 * not start", so a refusal never proves a row, an old-code row included (exit 1 would).
 */
import { spawnSync } from 'child_process';

/** The suite part of a log runs from this line to the `WALL <n>s` line of the runner. The step column is not read: in an older log GitHub writes `UNKNOWN STEP` there. */
const FIRST = '##[group]Run bash scripts/run-suite-parallel.sh';
const USAGE = 'usage: npx tsx scripts/ci-proof.ts scripts/<name>-test.ts...';

class Refusal extends Error {
  constructor(readonly lines: string[]) { super(lines.join('\n')); }
}
const refuse = (line: string): never => { throw new Refusal([line]); };

/** The log part, with no call outside: the joined commit of the checkout, the PASS lines, and one line per file not proven. */
export function judge(log: string, files: string[]): { joined: string | null; passes: string[]; problems: string[] } {
  let joined: string | null = null;
  const suite: string[] = [];
  let begun = false;
  let ended = false;
  for (const raw of log.split('\n')) {
    const cols = raw.split('\t'); // job, step, "<time> <text>"
    if (cols.length < 3) continue;
    const text = cols.slice(2).join('\t').replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/\r$/, '');
    if (!begun) {
      begun = text.startsWith(FIRST);
      if (!joined && text.startsWith('HEAD is now at ')) joined = text;
    } else if (/^WALL \d+s$/.test(text)) { ended = true; break; }
    else suite.push(text);
  }
  if (!begun) refuse(`the log holds no suite part (no line "${FIRST}")`);
  if (!ended) refuse('the log holds the first line of the suite part and no WALL line after it');
  const passes: string[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const own = suite.map(line => ({ line, m: /^(PASS|FAIL|FLAKY|REAL|LEFTOVER|SKIP|NOT RUN) (\S+)(?: (.*))?$/.exec(line) })).filter(x => x.m?.[2] === file);
    const of = (word: string) => own.find(x => x.m?.[1] === word);
    const skip = of('SKIP');
    const other = of('REAL') ?? own.find(x => x.m?.[1] !== 'PASS');
    const pass = of('PASS');
    if (of('FLAKY')) problems.push(`${file}: flaky in this run; fix the cause first, a green run here does not answer it`);
    else if (skip) problems.push(`${file}: on the CI skip list: ${skip.m?.[3] ?? ''}`);
    else if (other) problems.push(`${file}: not a pass: ${other.line}`);
    else if (pass) passes.push(pass.line);
    else problems.push(`${file}: no result line in the log`);
  }
  return { joined, passes, problems };
}

/** Standard output of a program, or a one-line refusal that holds the message it got. */
function read(program: string, args: string[]): string {
  const r = spawnSync(program, args, { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  const call = `${program} ${args.slice(0, 2).join(' ')}`;
  if (r.error) refuse((r.error as NodeJS.ErrnoException).code === 'ENOENT' ? `${program} is not installed` : `${call} failed: ${r.error.message}`);
  if (r.status !== 0) refuse(`${call} failed: ${r.stderr.trim().replace(/\s*\n\s*/g, ' ') || `exit ${r.status}`}`);
  return r.stdout;
}

interface Run { databaseId: number; headSha: string; status: string; conclusion: string; attempt: number; url: string }

function isRun(x: unknown): x is Run {
  const r = x as Partial<Record<keyof Run, unknown>> | null;
  return !!r && typeof r === 'object' && typeof r.databaseId === 'number' && typeof r.attempt === 'number' && /^[0-9a-f]{40}$/.test(String(r.headSha))
    && [r.status, r.conclusion, r.url].every(v => typeof v === 'string');
}

function proof(files: string[]): string {
  if (files.length === 0 || !files.every(f => /^scripts\/[\w.-]+-test\.ts$/.test(f))) refuse(USAGE);
  const head = read('git', ['rev-parse', 'HEAD']).trim();
  const answer = read('gh', ['run', 'list', '--workflow', 'kg-ci.yml', '--commit', head, '--json', 'databaseId,headSha,status,conclusion,attempt,url']);
  let runs: unknown;
  try { runs = JSON.parse(answer); } catch { runs = null; }
  if (!Array.isArray(runs)) refuse(`gh run list gave no JSON list: ${answer.trim().split('\n')[0]}`);
  const bad = (runs as unknown[]).find(x => !isRun(x));
  if (bad !== undefined) refuse(`gh run list gave an entry that is not of the expected form: ${JSON.stringify(bad)}`);
  const list = runs as Run[];
  const at = `commit ${head.slice(0, 7)}`;
  if (list.length === 0) refuse(`${at}: no CI run`);
  if (list.length > 1) refuse(`${at}: ${list.length} CI runs, one is needed`);
  const run = list[0];
  if (run.status !== 'completed') refuse(`${at}: the CI run is not completed (status ${run.status})`);
  if (run.conclusion !== 'success') refuse(`${at}: the CI run is not green (conclusion ${run.conclusion})`);
  if (run.attempt > 1) refuse(`${at}: the CI run was started again (attempt ${run.attempt})`);
  const { joined, passes, problems } = judge(read('gh', ['run', 'view', String(run.databaseId), '--log']), files);
  if (problems.length > 0) throw new Refusal(problems);
  return [
    `ci-run: ${run.databaseId} ${run.headSha}`,
    `run ${run.url} conclusion ${run.conclusion} attempt ${run.attempt}`,
    `CI tested: ${joined ?? 'the log does not name the joined commit'}`,
    ...passes,
  ].join('\n') + '\n';
}

try {
  process.stdout.write(proof(process.argv.slice(2)));
} catch (e) {
  // 126 for any other fault too: exit 1 would count as a failing test on the old code
  const lines = e instanceof Refusal ? e.lines : [String((e as Error)?.message ?? e).replace(/\s*\n\s*/g, ' ')];
  process.stderr.write(`${lines.join('\n')}\n`);
  process.exitCode = 126;
}
