/** Judge a packet: `kg change lint`, `gate`, `validate`. */
import { resolve } from 'path';
import { runLint } from '../lint.js';
import { runValidate } from '../validate.js';
import { repeatStop } from '../repeat-stop.js';
import { runGate, hookDecision, type GateRun } from '../gate.js';
import { readBead } from '../bead.js';
import { changeToCheck, NothingToCheckError } from '../diff-hash.js';
import { currentBranch } from '../packet-store.js';
import { getSetting } from '../settings.js';
import { errorResult } from '../validation-rules.js';
import { EXIT, out, err, startDir, UsageError, parseFlags, stepsAfter, type Handler } from './shared.js';
import { keepPlainLimits } from '../../links/daemon-limit.js';

/** The hook entry's fallback when its input holds no `cwd`: the session's project dir, else the cwd. */
function hookStartDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** The findings that do not hold the code validator back: the missing or outdated result, and the answers a person still has to give. */
const NOT_BLOCKING = ['V1', 'V2', 'A1', 'A2', 'U1', 'U2'];

/**
 * Whether the `gate` command starts the code validator for what it just judged (knowle-u1n678b): only the result is
 * missing, the last run on this state did not fail, and this folder holds the judged change. `why` says why a folder
 * that does not gets no run; `held` are the lines of a packet that keeps failing. `runGate` itself starts nothing, so the hook
 * and the export never do.
 */
export async function validatorStart(r: GateRun, sessionId?: string): Promise<{ start: boolean; why?: string; held?: string[] }> {
  const o = r.opened;
  if (!o || !r.violations.some(v => v.rule === 'V1' || v.rule === 'V2') || r.violations.some(v => !NOT_BLOCKING.includes(v.rule))) return { start: false };
  if (errorResult(o, r.diff, (await readBead(o.project, o.packet.bead.ref, sessionId)).bead?.contentSha256 ?? null)) return { start: false };
  // a merged change is read from its commits, so any folder of the repository will do
  const here = currentBranch(o.project.workDir);
  if (!r.diff?.merged && here !== o.packet.branch) return { start: false, why: `this folder has ${here ?? 'no branch'} checked out, the packet is on ${o.packet.branch} | fix: run it in a checkout of ${o.packet.branch}` };
  let read: string;
  try { read = changeToCheck(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet).hash; }
  catch (e) { if (e instanceof NothingToCheckError) return { start: false, why: e.message }; throw e; }
  if (read !== r.diff?.hash) return { start: false, why: `the HEAD of this folder is not the change the gate judged | fix: check out the head of ${o.packet.branch}` };
  // Epic knowle-6ce0k8n: the packet is asked at the moment a check would start
  const held = await repeatStop(o, sessionId);
  return held.length ? { start: false, held } : { start: true };
}

export const commands: Record<string, Handler> = {
  gate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', branch: 'string', hook: 'bool', json: 'bool', 'no-handoff': 'bool' });
    if (flags.hook) {
      keepPlainLimits();   // the commit check is judged now, from the shared folder when the daemon repairs its database
      // Hook mode (spec 9.4): JSON on stdin; only exit 0 (run) or 2 (block); lines on stderr.
      try {
        let raw = '';
        for await (const c of process.stdin) raw += c;
        const j = JSON.parse(raw || '{}') as { tool_name?: string; cwd?: string; session_id?: string; tool_input?: { command?: string } };
        if (j.tool_name && j.tool_name !== 'Bash') return EXIT.OK;
        const r = await hookDecision({ command: String(j.tool_input?.command ?? ''), cwd: j.cwd || hookStartDir(), sessionId: j.session_id ?? '', sessionDir: process.env.CLAUDE_PROJECT_DIR }, { handoff: !flags['no-handoff'] });
        if (r.code === 2) err('kg-pr-gate: blocked');
        for (const l of r.lines) err(l);
        return r.code;
      } catch (e) {
        err(`kg-pr-gate: not gated: internal error: ${(e as Error).message}`);
        return EXIT.OK;
      }
    }
    const judge = (): Promise<GateRun> => runGate({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, branch: typeof flags.branch === 'string' ? flags.branch : undefined });
    let r = await judge();
    const next = await validatorStart(r);
    if (next.why) err(`kg change gate: no code check started: ${next.why}`);
    for (const l of next.held ?? []) (flags.json ? err : out)(l);
    if (next.start && r.opened) {
      const { settings, packet } = r.opened;
      const of = (field: string): string => String(getSetting(settings, `pr.code_validator.${field}`));
      const limit = of('timeout_seconds');
      const takes = r.opened.set.roles[r.opened.set.set.step_prompts.validate]?.output?.effects
        ? `it has two runs, each can take up to ${limit} s, twice that when an answer cannot be read`
        : `it can take up to ${limit} s, twice that when its first answer cannot be read`;
      err(`kg change gate: starting the code validator (${of('runner')}, ${of('model')}); ${takes}; run this command in the background`);
      const run = await runValidate({ root: startDir(), packetId: packet.id });
      for (const l of run.lines) (flags.json ? err : out)(l); // --json keeps stdout to the one object of the second judgement
      for (const l of run.info) err(l);
      if (run.exitCode === 130) return run.exitCode;
      r = await judge();
    }
    if (flags.json) out(JSON.stringify({ exit: r.exitCode, violations: r.violations, info: r.info, lines: r.lines }, null, 2));
    else { for (const l of r.lines) out(l); for (const l of r.info) err(l); }
    return r.exitCode;
  },
  lint: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', complete: 'bool', planning: 'bool', json: 'bool' });
    if (flags.planning && flags.complete) throw new UsageError('--planning and --complete exclude each other: planning judges the plan before any code, --complete the finished change');
    const r = await runLint({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, complete: !!flags.complete, planning: !!flags.planning });
    if (flags.json) out(JSON.stringify({ exit: r.exitCode, violations: r.violations, info: r.info, lines: r.lines }, null, 2));
    else { for (const l of r.lines) out(l); for (const l of r.info) err(l); }
    if (r.exitCode !== 2 && r.exitCode !== 4) {
      // the plan lint syncs the steps only when the plan passes; plain and complete lint keep syncing (a tick closes its step through them)
      if (flags.planning && r.exitCode !== 0) err('info: step beads not synced: the plan fails kg change lint --planning');
      else await stepsAfter(flags);
    }
    return r.exitCode;
  },
  validate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', runner: 'string', base: 'string', 'print-prompt': 'string', early: 'bool' });
    const r = await runValidate({
      early: !!flags.early,
      root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      runner: typeof flags.runner === 'string' ? flags.runner : undefined, base: typeof flags.base === 'string' ? flags.base : undefined,
      printPrompt: typeof flags['print-prompt'] === 'string' ? resolve(process.cwd(), flags['print-prompt']) : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
};

export const usage: Record<string, string> = {
  gate: 'usage: kg change gate [--packet ID] [--branch B] [--hook [--no-handoff]] [--json]',
  lint: 'usage: kg change lint [--packet ID] [--complete | --planning] [--json]',
  validate: 'usage: kg change validate [--packet ID] [--runner NAME] [--base REF] [--print-prompt FILE] [--early]',
};
