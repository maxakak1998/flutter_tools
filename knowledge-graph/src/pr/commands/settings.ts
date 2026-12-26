/** `kg settings show`, `set` and `unset`. */
import { discoverProject, type ProjectInfo } from '../../project.js';
import { projectSettingsRoots, SettingsError, SOURCE_OF } from '../settings.js';
import { setSetting, unsetSetting, SettingsWriteError, WRITE_LAYERS, type WriteLayer } from '../settings-write.js';
import { EXIT, out, startDir, UsageError, parseFlags, loadProjectSettings, type Handler } from './shared.js';

function valueAt(values: Record<string, unknown>, key: string): unknown {
  let cur: unknown = values;
  for (const p of key.split('.')) { if (typeof cur !== 'object' || cur === null) return undefined; cur = (cur as Record<string, unknown>)[p]; }
  return cur;
}

/** What a shared write made in a linked worktree adds to its answer. */
const mainFileNote = (layer: WriteLayer, project: ProjectInfo | null): string =>
  layer === 'shared' && project?.mainCheckout ? " (the main checkout's file: every worktree uses it; commit it there if git tracks it)" : '';

/** The layer flag (default --local), the project (null outside one) and the positional words of `kg settings set|unset`. */
function settingsTarget(args: string[]): { layer: WriteLayer; project: ProjectInfo | null; positional: string[] } {
  const { flags, positional } = parseFlags(args, { local: 'bool', shared: 'bool', user: 'bool' });
  const named = WRITE_LAYERS.filter(l => flags[l]);
  if (named.length > 1) throw new UsageError(`pick one layer, not ${named.map(l => `--${l}`).join(' and ')}`);
  return { layer: named[0] ?? 'local', project: discoverProject(startDir()), positional };
}

export const commands: Record<string, Handler> = {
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
      out(`set ${key} = ${JSON.stringify(value)} in ${SOURCE_OF[layer]} (${layer}): ${file}${mainFileNote(layer, project)}`);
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
      out(`unset ${key} in ${SOURCE_OF[layer]} (${layer}): ${r.file}${mainFileNote(layer, project)}`);
    } catch (e) { if (e instanceof SettingsWriteError || e instanceof SettingsError) throw new UsageError(e.message); throw e; }
    return EXIT.OK;
  },
};

export const usage: Record<string, string> = {
  show: 'usage: kg settings show [--json]',
  set: "usage: kg settings set <key> <JSON value> [--local | --shared | --user]  (strings need quotes: '\"text\"')",
  unset: 'usage: kg settings unset <key> [--local | --shared | --user]',
};
