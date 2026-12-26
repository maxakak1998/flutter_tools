/** Which module owns a file, and the fingerprint of a change: `kg change modules` and `diff-hash`. */
import { getSetting } from '../settings.js';
import { findPacket, PacketLookupError } from '../packet-store.js';
import { diffHash, diffRange, changedPaths, git } from '../diff-hash.js';
import { formatViolation, importGraphSetting, fileAtRev } from '../lint.js';
import { runBoundaries, writeBaselines, shrinkBaselines } from '../boundaries.js';
import { architectDocFolders, readModules, mapPaths } from '../modules.js';
import { writeImpact } from '../module-impact.js';
import { judgePaths, judgedPaths, o0Line } from '../module-coverage.js';
import { EXIT, out, err, UsageError, parseFlags, type ProjectContext, requireAdopted, open, type Handler } from './shared.js';

/** The packet's target when the current branch has one packet, else pr.target_branch. */
function targetOf(ctx: ProjectContext): string {
  try { return findPacket(ctx.project.kgDir, ctx.project.workDir, {}).packet.target; }
  catch (e) {
    if (e instanceof PacketLookupError && e.kind === 'none') return String(getSetting(ctx.settings, 'pr.target_branch'));
    throw new UsageError((e as Error).message);
  }
}

export const commands: Record<string, Handler> = {
  'diff-hash': async (args) => {
    const { flags } = parseFlags(args, { base: 'string', head: 'string' });
    const ctx = requireAdopted();
    const d = diffHash(ctx.project.workDir, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx), { // plain-diff-hash: prints git's hash for any range
      base: typeof flags.base === 'string' ? flags.base : undefined, head: typeof flags.head === 'string' ? flags.head : undefined,
    });
    out(d.hash);
    err(`base ${d.range.targetRef} ${d.range.base} head ${d.range.head}`);
    return EXIT.OK;
  },
  modules: async (args) => {
    const { flags, positional } = parseFlags(args, { diff: 'bool', paths: 'bool', json: 'bool', check: 'bool', base: 'string', 'write-baseline': 'bool', 'shrink-baseline': 'bool', write: 'bool', packet: 'string' });
    const ctx = requireAdopted();
    // the map and the files are the WORK folder's: in a linked worktree the branch's module files, not the main checkout's
    const root = ctx.project.workDir;
    const folders = architectDocFolders(root, (getSetting(ctx.settings, 'pr.grounding.architect_docs') as string[]) ?? []);
    if (flags.check) {
      if (flags.paths || flags.json || flags.diff) throw new UsageError('kg change modules --check cannot be combined with --paths, --diff or --json');
      let range;
      try { range = diffRange(root, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx), { base: typeof flags.base === 'string' ? flags.base : undefined }); }
      catch (e) { if (e instanceof UsageError) throw e; throw new UsageError(`kg change modules --check: ${(e as Error).message.split('\n')[0]} | fix: fetch the target branch, or name the base with --base <ref>`); }
      // gate 2 (boundaries): D1 to D7 over every module, when the shared settings name an import graph; the command is named, never run
      const setting = importGraphSetting(ctx.settings);
      const boundaries = setting
        ? runBoundaries({ root, folders, setting, candidates: git(root, ['ls-files', '--', '.']).stdout.split('\n').filter(Boolean), baseText: p => fileAtRev(root, p, range.base) })
        : null;
      if (flags['write-baseline'] || flags['shrink-baseline']) {
        if (flags['write-baseline'] && flags['shrink-baseline']) throw new UsageError('use --write-baseline or --shrink-baseline, not both');
        if (!boundaries) throw new UsageError('no modules.import_graph setting in .knowledge-graph/settings.json: nothing to baseline');
        const r = flags['write-baseline'] ? writeBaselines(root, boundaries, new Date().toISOString().slice(0, 10)) : shrinkBaselines(root, boundaries);
        if (r.error) { err(r.error); for (const f of boundaries.faults.filter(x => x.rule === 'D3' || x.rule === 'D6' || x.rule === 'D7')) out(formatViolation(f)); return EXIT.NEGATIVE; }
        for (const w of r.written) out(`wrote ${w}`);
        return EXIT.OK;
      }
      const j = judgePaths(root, folders, judgedPaths(root, range.base, range.head));
      for (const l of j.info) err(l);
      for (const l of boundaries?.info ?? []) err(l);
      const lines = [...(j.declared === 0 ? [o0Line(true, ctx.settings.names.shared)] : j.faults), ...(boundaries?.faults ?? []).map(f => ({ rule: f.rule, file: f.file, line: f.line, reason: f.reason, fix: f.fix }))];
      for (const l of lines) out(formatViolation(l));
      if (lines.length) return EXIT.NEGATIVE;
      out(`ok: ${j.judged} changed source files, each owned by one module${boundaries ? '; module dependencies match the docs' : ''}`);
      return EXIT.OK;
    }
    if (flags['write-baseline'] || flags['shrink-baseline']) throw new UsageError('--write-baseline and --shrink-baseline are --check options');
    if (typeof flags.base === 'string') throw new UsageError('--base is a --check option');
    if (flags.write || typeof flags.packet === 'string') {
      // gate 3 (knowle-qmv1pu3): write the module verdict record of the packet from the diff
      if (!flags.write || !flags.diff || flags.paths || flags.json) throw new UsageError('usage: kg change modules --diff --write [--packet ID]');
      const o = await open(flags); if (typeof o === 'number') return o;
      const w = writeImpact(o);
      for (const l of w.lines) out(l);
      return w.exitCode;
    }
    let paths: string[];
    if (flags.diff) {
      const d = diffHash(root, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx)); // plain-diff-hash: needs the git range of the changed paths
      paths = changedPaths(root, d.range.base, d.range.head);
    } else if (flags.paths) paths = positional;
    else throw new UsageError('usage: kg change modules --diff [--write [--packet ID]] | --paths P... [--json] | --check [--base REF] [--write-baseline | --shrink-baseline]');
    const m = mapPaths(readModules(root, folders), paths);
    if (flags.json) {
      out(JSON.stringify({ modules: m.modules.map(x => ({ id: x.module.id, name: x.module.name, module_yaml: x.module.moduleYaml, contract_yaml: x.module.contractYaml, decisions: x.module.decisionsDir, paths: x.paths })), unowned: m.unowned }, null, 2));
      return EXIT.OK;
    }
    for (const x of m.modules) {
      out(`${x.module.id} ${x.module.name}`);
      out(`  ${x.module.moduleYaml}`); out(`  ${x.module.contractYaml}`); out(`  ${x.module.decisionsDir}`);
      out(`  paths: ${x.paths.join(', ')}`);
    }
    if (m.unowned.length) out(`unowned: ${m.unowned.join(', ')}`);
    return EXIT.OK;
  },
};

export const usage: Record<string, string> = {
  'diff-hash': 'usage: kg change diff-hash [--base REF] [--head REF]',
  modules: 'usage: kg change modules --diff | --paths P... [--json]',
};
