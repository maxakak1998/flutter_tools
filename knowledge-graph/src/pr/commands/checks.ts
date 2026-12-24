/** Judge a packet: `kg change lint`, `gate`, `validate`. */
import { resolve } from 'path';
import { runLint } from '../lint.js';
import { runValidate } from '../validate.js';
import { runGate, hookDecision } from '../gate.js';
import { EXIT, out, err, startDir, UsageError, parseFlags, stepsAfter, type Handler } from './shared.js';

/** The hook entry's fallback when its input holds no `cwd`: the session's project dir, else the cwd. */
function hookStartDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

export const commands: Record<string, Handler> = {
  gate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', branch: 'string', hook: 'bool', json: 'bool', 'no-handoff': 'bool' });
    if (flags.hook) {
      // Hook mode (spec 9.4): JSON on stdin; only exit 0 (run) or 2 (block); lines on stderr.
      try {
        let raw = '';
        for await (const c of process.stdin) raw += c;
        const j = JSON.parse(raw || '{}') as { tool_name?: string; cwd?: string; session_id?: string; tool_input?: { command?: string } };
        if (j.tool_name && j.tool_name !== 'Bash') return EXIT.OK;
        const r = await hookDecision({ command: String(j.tool_input?.command ?? ''), cwd: j.cwd || hookStartDir(), sessionId: j.session_id ?? '' }, { handoff: !flags['no-handoff'] });
        if (r.code === 2) err('kg-pr-gate: blocked');
        for (const l of r.lines) err(l);
        return r.code;
      } catch (e) {
        err(`kg-pr-gate: not gated: internal error: ${(e as Error).message}`);
        return EXIT.OK;
      }
    }
    const r = await runGate({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, branch: typeof flags.branch === 'string' ? flags.branch : undefined });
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
    const { flags } = parseFlags(args, { packet: 'string', runner: 'string', base: 'string', 'print-prompt': 'string' });
    const r = await runValidate({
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
  validate: 'usage: kg change validate [--packet ID] [--runner NAME] [--base REF] [--print-prompt FILE]',
};
