/**
 * `kg pr ...` and `kg settings ...`: the routing table (spec 4.1). Each command, with its help line, lives in a file of commands/;
 * the helpers they share are in commands/shared.ts, which also names the exit codes.
 */
import { cliSessionId } from '../session-store.js';
import { approvalHandlers } from '../approvals/cli.js';
import * as setup from './commands/setup.js';
import * as packet from './commands/packet.js';
import * as status from './commands/status.js';
import * as bead from './commands/bead.js';
import * as tasks from './commands/tasks.js';
import * as evidence from './commands/evidence.js';
import * as modules from './commands/modules.js';
import * as checks from './commands/checks.js';
import * as reviews from './commands/reviews.js';
import * as coverage from './commands/coverage.js';
import * as handover from './commands/handover.js';
import * as settings from './commands/settings.js';
import { EXIT, out, err, UsageError, parseFlags, requireAdopted, open, rootSessionOf, type Handler } from './commands/shared.js';

export { EXIT, out, err, startDir, UsageError, parseFlags, loadProjectSettings, requireAdopted } from './commands/shared.js';
export type { FlagKind, ParsedFlags, ProjectContext } from './commands/shared.js';

/** One entry per command file. A new command of a group needs no edit here; the approval commands have their own file. */
const CHANGE_GROUPS = [setup, packet, status, bead, tasks, evidence, modules, checks, reviews, coverage, handover];

const PR_COMMANDS: Record<string, Handler> = Object.assign({},
  ...CHANGE_GROUPS.map(g => g.commands),
  approvalHandlers({ out, err, UsageError, parseFlags, requireAdopted, open, cliSessionId, rootSessionOf }),
);

const SETTINGS_COMMANDS: Record<string, Handler> = settings.commands;

/**
 * The usage line of each subcommand, for `--help` (Epic knowle-gmk6t27, item bf). The text of a subcommand's own usage error
 * where it has one; the others list their flags. A subcommand with its own subcommands prints them all on one line.
 */
const SUBCOMMAND_USAGE: Record<string, Record<string, string>> = {
  change: Object.assign({}, ...CHANGE_GROUPS.map(g => g.usage)),
  settings: settings.usage,
};

function usage(family: string): void {
  const table = family === 'settings' ? SETTINGS_COMMANDS : PR_COMMANDS;
  const names = Object.keys(table).sort();
  err(`usage: kg ${family} <subcommand> [flags]`);
  err(`subcommands: ${names.length ? names.join(', ') : '(none built yet)'}`);
}

/** argv = process.argv.slice(2), so argv[0] is 'change', 'pr' (the old name of `change`) or 'settings'. Returns the exit code. */
export async function runPrCli(argv: string[]): Promise<number> {
  const [name, sub, ...rest] = argv;
  const family = name === 'settings' ? 'settings' : 'change'; // both names print `kg change` (R-3)
  if (!sub) { usage(family); return EXIT.USAGE; }
  if (sub === '--help' || sub === '-h') { usage(family); return EXIT.OK; }
  const table = family === 'settings' ? SETTINGS_COMMANDS : PR_COMMANDS;
  const handler = table[sub];
  if (!handler) {
    err(`kg ${family}: unknown or not yet available subcommand "${sub}"`);
    usage(family);
    return EXIT.USAGE;
  }
  // `--help` before any `--` prints the subcommand's usage and runs nothing (the words after `--` belong to a command)
  const dashes = rest.indexOf('--');
  if ((dashes < 0 ? rest : rest.slice(0, dashes)).includes('--help')) {
    const line = SUBCOMMAND_USAGE[family]?.[sub];
    if (line) { out(line); return EXIT.OK; }
  }
  try {
    const code = await handler(rest);
    return code;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(`kg ${family} ${sub}: ${msg}`);
    return e instanceof UsageError ? EXIT.USAGE : EXIT.TOOL;
  }
}
