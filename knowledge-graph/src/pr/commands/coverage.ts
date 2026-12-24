/** The table that closes a large bead: `kg change coverage`. */
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { activeTemplateSet } from '../templates.js';
import { getSetting } from '../settings.js';
import { fullTemplateCheck } from '../lint.js';
import { cliSessionId } from '../../session-store.js';
import { checkCoverage, coverageFrame, decisionsFromDaemon, decisionsFromSync, runCoverageReview } from '../coverage.js';
import { EXIT, out, UsageError, parseFlags, requireAdopted, readTextFile, takeAnswers, type Handler } from './shared.js';

const COVERAGE_USAGE = 'usage: kg change coverage check|review --umbrella REF --file TABLE --commit SHA --ci FILE [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]... (review only: --runner, --answer, --rule) | kg change coverage new --umbrella REF (prints a table frame, one fixed row per child)';

/** `kg change coverage check|review` (Epic knowle-quswalr): the checks U1 to U8 on a coverage table; `review` then asks the output reviewer. */
async function coverageCommand(sub: 'check' | 'review', args: string[]): Promise<number> {
  const { rest, answers, rulings } = takeAnswers(args);
  const { flags } = parseFlags(rest, { umbrella: 'string', file: 'string', commit: 'string', ci: 'string', runner: 'string' });
  for (const k of ['umbrella', 'file', 'commit', 'ci']) if (typeof flags[k] !== 'string') throw new UsageError(COVERAGE_USAGE);
  if (sub === 'check' && (flags.runner !== undefined || Object.keys(answers).length || Object.keys(rulings).length)) throw new UsageError(COVERAGE_USAGE);
  const ctx = requireAdopted();
  const ref = String(flags.umbrella);
  const table = readTextFile(String(flags.file));
  const ciPath = resolve(process.cwd(), String(flags.ci));
  const ci = existsSync(ciPath) ? readFileSync(ciPath, 'utf-8') : null;
  const decisions = await decisionsFromDaemon(ctx.project, cliSessionId());
  const c = checkCoverage({ project: ctx.project, umbrella: ref, table, commit: String(flags.commit), ci, decisions });
  for (const l of c.info) out(l);
  for (const l of c.problems) out(l);
  if (c.problems.length) return EXIT.NEGATIVE;
  if (sub === 'check') { out(`ok: coverage of ${ref} passes the checks (${c.rows.length} rows, ${c.children.length} children)`); return EXIT.OK; }
  const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
  const r = await runCoverageReview({ project: ctx.project, settings: ctx.settings, set: active.set, umbrella: ref, table, check: c, ci: ci ?? '', runner: typeof flags.runner === 'string' ? flags.runner : undefined, answers, rulings, decisions: Object.keys(rulings).length ? decisions ?? decisionsFromSync(ctx.project.kgDir) : undefined });
  for (const l of r.lines) out(l);
  return r.exitCode;
}

/** `kg change coverage new --umbrella REF` (Epic knowle-e7erx1q): print the table frame, one fixed row per child; it writes no file. */
function coverageNew(args: string[]): number {
  const { flags } = parseFlags(args, { umbrella: 'string' });
  if (typeof flags.umbrella !== 'string') throw new UsageError(COVERAGE_USAGE);
  const f = coverageFrame(requireAdopted().project, flags.umbrella);
  for (const l of f.lines) out(l);
  return f.code ? EXIT.NEGATIVE : EXIT.OK;
}

export const commands: Record<string, Handler> = {
  coverage: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'new') return coverageNew(rest);
    if (sub !== 'check' && sub !== 'review') throw new UsageError(COVERAGE_USAGE);
    return coverageCommand(sub, rest);
  },
};

export const usage: Record<string, string> = {
  coverage: COVERAGE_USAGE,
};
