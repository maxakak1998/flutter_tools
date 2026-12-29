/**
 * For early-read-test.ts: a fixture packet with a stand-in `claude` on PATH, and one run of the check through the real code.
 * `hook(n, sh)` runs shell lines inside the stand-in before its start n (0 based) answers: a change made while a run works.
 */
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { answer } from './validation-answer.js';
import { writeExe } from './exe.js';
import { tempDir } from './test-cleanup.js';
import type { GoodPacket } from './pr-fixture.js';
import { runValidate, type ValidateOptions, type ValidateRun } from '../../src/pr/validate.js';

const FAKE = new URL('./fake-runner.mjs', import.meta.url).pathname;
// a PATH holding only node: the node folder itself may hold a real ccs, which a test must never start
const NODE_BIN = tempDir('kg-early-node-');
symlinkSync(process.execPath, join(NODE_BIN, 'node'));
export const NO_AI_PATH = `${NODE_BIN}:/usr/bin:/bin`;

export const IDS = ['R-1', 'R-2', 'R-3', 'R-4', 'R-5'];
export const kindRow = (id: string, last = 'holds'): string => `| ${id} | empty list | lib/export.dart:1 | no test | ${last} |`;
export const kindsTable = (rows: string[] = IDS.map(id => kindRow(id))): string =>
  ['### Kinds of input', '', '| Id | Kind | Code | Test | holds or breaks |', '|---|---|---|---|---|', ...rows, '', ''].join('\n');
/** An answer of the early read: the table of kinds, then the required output. */
export const early = (a: Parameters<typeof answer>[0] = {}, rows?: string[]): string => `${kindsTable(rows)}${answer(a)}`;

export interface Ran {
  r: ValidateRun;
  /** Starts of the AI program for the effect list and for the check. */
  lists: Array<{ argv: string[]; files: string[]; prompt: string }>;
  checks: Array<{ argv: string[]; files: string[] }>;
  /** The question of the last check run. */
  question: string;
}

export interface Stand {
  env(extra?: Record<string, string>): Record<string, string>;
  options(o?: Partial<ValidateOptions>, extra?: Record<string, string>): ValidateOptions;
  run(o?: { answers?: string[]; effects?: string[]; env?: Record<string, string>; validate?: Partial<ValidateOptions> }): Promise<Ran>;
  hook(n: number, sh: string): void;
  log: string;
  userFile: string;
}

export function standIn(g: GoodPacket): Stand {
  const dir = join(g.repo.tmp, 'stand');
  const bin = join(dir, 'bin');
  const log = join(dir, 'fake.log');
  const count = join(dir, 'count');
  writeExe(join(bin, 'claude'), `#!/bin/sh\nn=$(cat "${count}" 2>/dev/null || echo 0)\necho $((n+1)) > "${count}"\n[ -f "${dir}/hook-$n" ] && . "${dir}/hook-$n"\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
  const userFile = join(g.home, '.knowledge-graph', 'knowledge.json');
  const lines = (f: string): any[] => (existsSync(f) ? readFileSync(f, 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const env = (extra: Record<string, string> = {}): Record<string, string> => ({
    PATH: `${bin}:${NO_AI_PATH}`, FAKE_RUNNER_LOG: log, FAKE_RUNNER_ANSWERS: join(dir, 'answers.json'), FAKE_RUNNER_PROMPT_OUT: join(dir, 'question'), ...extra,
  });
  const options = (o: Partial<ValidateOptions> = {}, extra: Record<string, string> = {}): ValidateOptions =>
    ({ root: g.root, sessionId: '', userFile, early: true, env: env(extra), ...o });
  return {
    env, options, log, userFile,
    hook: (n, sh) => writeFileSync(join(dir, `hook-${n}`), `${sh}\n`),
    async run(o = {}) {
      for (const f of [log, `${log}.effects`, count, join(dir, 'question'), join(dir, 'effects.json')]) rmSync(f, { force: true });
      writeFileSync(join(dir, 'answers.json'), JSON.stringify(o.answers ?? [early()]));
      if (o.effects) writeFileSync(join(dir, 'effects.json'), JSON.stringify(o.effects));
      const r = await runValidate(options(o.validate, { ...(o.effects ? { FAKE_RUNNER_EFFECTS: join(dir, 'effects.json') } : {}), ...o.env }));
      const question = existsSync(join(dir, 'question')) ? readFileSync(join(dir, 'question'), 'utf-8') : '';
      return { r, lists: lines(`${log}.effects`), checks: lines(log).filter(l => l.argv), question };
    },
  };
}
