/** Prepare a project: `kg change setup` and `templates`. */
import { discoverProject } from '../../project.js';
import { setupSettings, setupCheck, setupInstructionFiles, formatCheckLine } from '../setup.js';
import { cpSync, existsSync, renameSync } from 'fs';
import { join, resolve, relative } from 'path';
import { activeTemplateSet, effectiveModes, ignoredModesInfo, formatProblem, loadTemplateSet, rolesHash, shippedTemplatesDir, PROJECT_TEMPLATES_REL } from '../templates.js';
import { getSetting, projectSettingsRoots } from '../settings.js';
import { fullTemplateCheck, shortCheckProblems } from '../lint.js';
import { EXIT, out, err, startDir, UsageError, parseFlags, requireAdopted, type Handler } from './shared.js';

export const commands: Record<string, Handler> = {
  setup: async (args) => {
    const { flags } = parseFlags(args, { check: 'bool' });
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init first');
    if (flags.check) {
      const lines = setupCheck(project.projectDir, { fullPaths: projectSettingsRoots(project).fullPaths });
      for (const l of lines) out(formatCheckLine(l));
      return lines.some(l => l.status === 'fail') ? EXIT.NEGATIVE : EXIT.OK;
    }
    const r = setupSettings(project.projectDir);
    out(r.wroteSection ? `wrote the pr section of ${r.settingsPath}` : r.removedDisabled ? `removed "enabled": false from the pr section of ${r.settingsPath}; the flow is on again` : `${r.settingsPath} already has a pr section; left as it is`);
    for (const m of r.messages) out(m);
    out('ignored: .knowledge-graph/settings.local.json');
    let files: ReturnType<typeof setupInstructionFiles>;
    try { files = setupInstructionFiles(project.projectDir); } catch (e) { throw new UsageError((e as Error).message); }
    for (const f of files) {
      out(f.action === 'unchanged' ? `${f.file} already holds the change-flow block; left as it is`
        : f.action === 'created' ? `wrote ${f.file} with the change-flow block`
        : f.action === 'appended' ? `appended the change-flow block to ${f.file}` : `rewrote the change-flow block in ${f.file}`);
    }
    out('next: run kg setup-hooks (installs the gate hook; every teammate runs it on their own machine)');
    return EXIT.OK;
  },
  templates: async (args) => {
    const [sub, ...rest] = args;
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    if (sub === 'init') {
      const { flags } = parseFlags(rest, { force: 'bool' });
      const dest = join(project.projectDir, PROJECT_TEMPLATES_REL);
      if (existsSync(dest)) {
        if (!flags.force) throw new UsageError(`${PROJECT_TEMPLATES_REL}/ exists | fix: edit it, or kg change templates init --force (moves it aside and writes a fresh copy)`);
        // BR-4: never delete the old copy: move it next to itself under a stamped name, a number added when that name is taken
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
        let aside = `${dest}.old-${stamp}`;
        for (let n = 2; existsSync(aside); n++) aside = `${dest}.old-${stamp}-${n}`;
        renameSync(dest, aside);
        out(`moved the old copy to ${relative(project.projectDir, aside)}/`);
      }
      cpSync(shippedTemplatesDir(), dest, { recursive: true });
      out(`copied the shipped template set to ${PROJECT_TEMPLATES_REL}/`);
      out(`next: commit it (git add ${PROJECT_TEMPLATES_REL}); until then it is not used (K1)`);
      return EXIT.OK;
    }
    if (sub === 'check') {
      const { flags } = parseFlags(rest, { dir: 'string' });
      if (typeof flags.dir === 'string') {
        const loaded = loadTemplateSet(resolve(process.cwd(), flags.dir), 'project');
        const full = loaded.set ? fullTemplateCheck(loaded.set, effectiveModes(loaded.set, modesSetting)) : { problems: [], info: [] };
        const probs = [...loaded.problems, ...full.problems, ...(loaded.set && !full.problems.length ? shortCheckProblems(loaded.set) : [])];
        for (const l of full.info) err(l);
        if (loaded.set) for (const l of ignoredModesInfo(loaded.set, modesSetting)) err(l);
        for (const p of probs) out(formatProblem(p));
        if (probs.length) return EXIT.TOOL;
        out(`ok: ${flags.dir}`);
        return EXIT.OK;
      }
      const a = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
      const shortProbs = a.set ? shortCheckProblems(a.set) : [];
      const lines = a.problems.length ? a.problems.map(formatProblem) : a.k1;
      for (const l of lines) out(l);
      for (const p of shortProbs) out(formatProblem(p));
      for (const l of a.info) err(l);
      if (!a.set || shortProbs.length) return EXIT.TOOL;
      out(`ok: ${a.set.set.name} v${a.set.set.version} (${a.source}, ${a.dir})`);
      return EXIT.OK;
    }
    if (sub === 'show') {
      const { flags, positional } = parseFlags(rest, { json: 'bool', short: 'bool' });
      const a = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
      if (!a.set) { for (const l of a.k1) out(l); return EXIT.TOOL; }
      const s = a.set;
      if (positional[0] !== undefined) {
        const text = s.texts[positional[0]];
        if (text === undefined) throw new UsageError(`${positional[0]} is not a file of the template set ${s.set.name} | fix: pick one of ${s.set.files.join(', ')}`);
        out(text.replace(/\n$/, ''));
        return EXIT.OK;
      }
      if (flags.short) {
        const text = s.shortTexts?.[s.set.bead];
        if (text === undefined) throw new UsageError(`--short needs short_dir in the active template set (${a.dir})`);
        // the bead holds the title itself, so the first line (the one with {name}) is left out
        out(text.slice(text.indexOf('\n') + 1).replace(/\n$/, ''));
        return EXIT.OK;
      }
      const modes = effectiveModes(s, modesSetting);
      const packet_template = Object.fromEntries(Object.entries(modes).map(([m, files]) => [m, { name: s.set.name, version: s.set.version, files, roles_hash: rolesHash(s, files) }]));
      if (flags.json) {
        out(JSON.stringify({ name: s.set.name, version: s.set.version, source: a.source, dir: a.dir, files: s.set.files, modes, bead: s.set.bead, step_prompts: s.set.step_prompts, roles: s.roles, packet_template }, null, 2));
        return EXIT.OK;
      }
      out(`${s.set.name} v${s.set.version} (${a.source}: ${a.dir})`);
      out(`files: ${s.set.files.join(', ')}; bead: ${s.set.bead}`);
      for (const [m, files] of Object.entries(modes)) out(`mode ${m}: ${files.join(', ')}`);
      return EXIT.OK;
    }
    throw new UsageError('usage: kg change templates init | check [--dir D] | show [<FILE> | --json | --short]');
  },
};

export const usage: Record<string, string> = {
  setup: 'usage: kg change setup [--check]',
  templates: 'usage: kg change templates init [--force] | check [--dir D] | show [<FILE> | --json | --short]',
};
