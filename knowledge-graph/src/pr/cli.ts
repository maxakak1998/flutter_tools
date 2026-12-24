/**
 * `kg pr ...` and `kg settings ...`: the routing table (spec 4.1). Each command, with its help line, lives in a file of commands/;
 * the helpers they share are in commands/shared.ts, which also names the exit codes.
 */
import { discoverProject, type ProjectInfo } from '../project.js';
import { projectSettingsRoots, SettingsError, SOURCE_OF } from './settings.js';
import { setSetting, unsetSetting, SettingsWriteError, WRITE_LAYERS, type WriteLayer } from './settings-write.js';
import { resolve } from 'path';
import { cliSessionId } from '../session-store.js';
import { recordReview, ReviewRefusal } from './review.js';
import { runExport } from './export.js';
import { stampSlot, StampError } from './stamp.js';
import { runFeedback } from './feedback.js';
import { homedir } from 'os';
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
import { EXIT, out, err, startDir, UsageError, parseFlags, loadProjectSettings, requireAdopted, open, rootSessionOf, type Handler } from './commands/shared.js';

export { EXIT, out, err, startDir, UsageError, parseFlags, loadProjectSettings, requireAdopted } from './commands/shared.js';
export type { FlagKind, ParsedFlags, ProjectContext } from './commands/shared.js';

function valueAt(values: Record<string, unknown>, key: string): unknown {
  let cur: unknown = values;
  for (const p of key.split('.')) { if (typeof cur !== 'object' || cur === null) return undefined; cur = (cur as Record<string, unknown>)[p]; }
  return cur;
}

const PR_COMMANDS: Record<string, Handler> = {
  ...setup.commands,
  ...packet.commands,
  ...status.commands,
  ...bead.commands,
  ...tasks.commands,
  ...evidence.commands,
  ...modules.commands,
  ...checks.commands,
  ...reviews.commands,
  ...coverage.commands,
  stamp: async (args) => {
    const { flags, positional } = parseFlags(args, { producer: 'string', model: 'string', packet: 'string' });
    const slot = positional[0];
    if (!slot) throw new UsageError('usage: kg change stamp <SLOT> [--producer person] [--model M]');
    if (flags.producer !== undefined && flags.producer !== 'person') throw new UsageError('--producer takes only "person" (a runner records itself)');
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const e = await stampSlot(o, slot, { person: flags.producer === 'person', model: typeof flags.model === 'string' ? flags.model : undefined, sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? '', home: homedir() });
      out(`stamped ${slot}: producer ${e.producer}, model ${e.model} (${e.model_source})`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof StampError) throw new UsageError(e2.message); throw e2; }
  },
  review: async (args) => {
    const { flags } = parseFlags(args, { person: 'bool', packet: 'string' });
    if (!flags.person) throw new UsageError('usage: kg change review --person [--packet ID]  (records the person\'s one review of an urgent packet)');
    const o = await open(flags); if (typeof o === 'number') return o;
    const sid = cliSessionId();
    try {
      const r = await recordReview(o, rootSessionOf(sid), sid);
      out(`review recorded for ${o.packet.id}: "${r.words.slice(0, 80)}" at ${r.at}`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof ReviewRefusal) throw new UsageError(e2.message); throw e2; }
  },
  export: async (args) => {
    const { flags } = parseFlags(args, { url: 'string', draft: 'bool', uploads: 'string' });
    const r = await runExport({
      root: startDir(), draft: !!flags.draft,
      uploads: typeof flags.uploads === 'string' ? flags.uploads : undefined,
      url: typeof flags.url === 'string' ? flags.url : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  feedback: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', mark: 'string', json: 'bool' });
    const file = positional[0];
    if (!file) throw new UsageError('usage: kg change feedback <file> [--mark KEYS] [--json] [--packet ID]');
    const r = await runFeedback({
      root: startDir(), file: resolve(process.cwd(), file),
      packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      mark: typeof flags.mark === 'string' ? flags.mark.split(',').map(s => s.trim()).filter(Boolean) : [],
      json: !!flags.json, sessionId: cliSessionId(),
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  ...approvalHandlers({ out, err, UsageError, parseFlags, requireAdopted, open, cliSessionId, rootSessionOf }),
};
/** The layer flag (default --local), the project (null outside one) and the positional words of `kg settings set|unset`. */
function settingsTarget(args: string[]): { layer: WriteLayer; project: ProjectInfo | null; positional: string[] } {
  const { flags, positional } = parseFlags(args, { local: 'bool', shared: 'bool', user: 'bool' });
  const named = WRITE_LAYERS.filter(l => flags[l]);
  if (named.length > 1) throw new UsageError(`pick one layer, not ${named.map(l => `--${l}`).join(' and ')}`);
  return { layer: named[0] ?? 'local', project: discoverProject(startDir()), positional };
}

const SETTINGS_COMMANDS: Record<string, Handler> = {
  show: async (args) => {
    const { flags } = parseFlags(args, { json: 'bool' });
    const { settings } = loadProjectSettings();
    const rows = Object.keys(settings.layerOf).sort().map(key => ({ key, value: valueAt(settings.values, key), layer: settings.layerOf[key] }));
    if (flags.json) { out(JSON.stringify({ settings: rows, findings: settings.findings, overrides: settings.overrides }, null, 2)); return EXIT.OK; }
    for (const r of rows) out(`${r.key} = ${JSON.stringify(r.value)}  (${r.layer})`);
    return EXIT.OK;
  },
  set: async (args) => {
    const { layer, project, positional } = settingsTarget(args);
    const [key, raw] = positional;
    if (!key || raw === undefined || positional.length > 2) throw new UsageError("usage: kg settings set <key> <JSON value> [--local | --shared | --user]  (strings need quotes: '\"text\"')");
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new UsageError(`${raw} is not JSON | fix: quote a string, like kg settings set ${key} '"text"'`); }
    try {
      const { file } = setSetting({ ...(project ? projectSettingsRoots(project) : { projectRoot: null }), layer, key }, value);
      out(`set ${key} = ${JSON.stringify(value)} in ${SOURCE_OF[layer]} (${layer}): ${file}`);
    } catch (e) { if (e instanceof SettingsWriteError || e instanceof SettingsError) throw new UsageError(e.message); throw e; }
    return EXIT.OK;
  },
  unset: async (args) => {
    const { layer, project, positional } = settingsTarget(args);
    const [key] = positional;
    if (!key || positional.length > 1) throw new UsageError('usage: kg settings unset <key> [--local | --shared | --user]');
    try {
      const r = unsetSetting({ ...(project ? projectSettingsRoots(project) : { projectRoot: null }), layer, key });
      if (!r.changed) { out(`nothing to change: ${key} is not set in ${SOURCE_OF[layer]} (${layer})`); return EXIT.NEGATIVE; }
      out(`unset ${key} in ${SOURCE_OF[layer]} (${layer}): ${r.file}`);
    } catch (e) { if (e instanceof SettingsWriteError || e instanceof SettingsError) throw new UsageError(e.message); throw e; }
    return EXIT.OK;
  },
};

/**
 * The usage line of each subcommand, for `--help` (Epic knowle-gmk6t27, item bf). The text of a subcommand's own usage error
 * where it has one; the others list their flags. A subcommand with its own subcommands prints them all on one line.
 */
const SUBCOMMAND_USAGE: Record<string, Record<string, string>> = {
  change: {
    ...setup.usage,
    ...packet.usage,
    ...status.usage,
    ...bead.usage,
    ...tasks.usage,
    ...evidence.usage,
    ...modules.usage,
    ...checks.usage,
    ...reviews.usage,
    ...coverage.usage,
    export: 'usage: kg change export [--url ADDRESS] [--draft]',
    feedback: 'usage: kg change feedback <file> [--mark KEYS] [--json] [--packet ID]',
    review: "usage: kg change review --person [--packet ID]  (records the person's one review of an urgent packet)",
    stamp: 'usage: kg change stamp <SLOT> [--producer person] [--model M] [--packet ID]',
  },
  settings: {
    show: 'usage: kg settings show [--json]',
    set: "usage: kg settings set <key> <JSON value> [--local | --shared | --user]  (strings need quotes: '\"text\"')",
    unset: 'usage: kg settings unset <key> [--local | --shared | --user]',
  },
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
