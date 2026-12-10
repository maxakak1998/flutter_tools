/**
 * `kg pr ...` and `kg settings ...`: argument parsing and dispatch (spec 4.1).
 * The ONLY file under src/pr that writes to stdout / stderr. Every other module
 * returns data. Exit codes (spec 4.1): 0 ok, 1 negative result, 2 usage / config /
 * not adopted, 3 needs-review, 4 a template or a tool failed.
 */
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, SettingsError, type LoadedSettings } from './settings.js';
import { setupSettings, setupSkill, setupCheck, removePr, formatCheckLine } from './setup.js';
import { cpSync, existsSync, readFileSync } from 'fs';
import { join, resolve, basename } from 'path';
import { activeTemplateSet, checkTemplateSet, effectiveModes, formatProblem, loadTemplateSet, rolesHash, fileDeclaring, shippedTemplatesDir, PROJECT_TEMPLATES_REL } from './templates.js';
import { getSetting } from './settings.js';
import { createPacket, currentBranch, findPacket, PacketLookupError, listPackets, rebindPacket, RebindRefused } from './packet-store.js';
import { diffHash, changedPaths, git } from './diff-hash.js';
import { runLint, fullTemplateCheck, checkEpic, formatViolation } from './lint.js';
import { epicText } from './render.js';
import { slotStates, approveLine } from './status.js';
import { createInterface } from 'readline/promises';
import { captureRun, recordManual, addClaim, syncEvidence, DirtyTreeError } from './evidence.js';
import { openPacket, OpenError, type Opened } from './packet-store.js';
import { readBead, approvalLabel, approveBead, waitForSyncApproval, approvalValid } from './bead.js';
import { applyEpicGoal } from './epic-goal.js';
import { cliSessionId } from '../session-store.js';
import { runExport } from './export.js';
import { architectDocFolders, globMatch, readModules, mapPaths } from './modules.js';
import { stampSlot, StampError } from './stamp.js';
import { syncSteps, abandonPacket, tickTask } from './steps.js';
import { runValidate, verdictLine } from './validate.js';
import { runFeedback } from './feedback.js';
import { runGate, runGateDir, hookDecision } from './gate.js';
import { runLintDir } from './handover.js';
import { homedir } from 'os';

export const EXIT ={ OK: 0, NEGATIVE: 1, USAGE: 2, NEEDS_REVIEW: 3, TOOL: 4 } as const;

export function out(line = ''): void { process.stdout.write(`${line}\n`); }
export function err(line: string): void { process.stderr.write(`${line}\n`); }

/** The folder project discovery starts from: the session's project dir when a Claude hook sets it, else the cwd (same as cliStartDir() in src/cli.ts, TR1). */
export function startDir(): string {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

/** A caller mistake: printed as one line, exit 2. */
export class UsageError extends Error {}

export type FlagKind = 'bool' | 'string';
export interface ParsedFlags {
  flags: Record<string, string | boolean>;
  positional: string[];
  /** Everything after a bare `--` (the command of `kg pr evidence run -- CMD...`). */
  rest: string[];
}

/** Parse `--name value` / `--name` flags by spec; unknown flags are a UsageError. */
export function parseFlags(args: string[], spec: Record<string, FlagKind>): ParsedFlags {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return { flags, positional, rest: args.slice(i + 1) };
    if (a.startsWith('--')) {
      const name = a.slice(2);
      const kind = spec[name];
      if (!kind) throw new UsageError(`unknown flag ${a}`);
      if (kind === 'bool') { flags[name] = true; continue; }
      const v = args[i + 1];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      flags[name] = v;
      i++;
      continue;
    }
    positional.push(a);
  }
  return { flags, positional, rest: [] };
}

function valueAt(values: Record<string, unknown>, key: string): unknown {
  let cur: unknown = values;
  for (const p of key.split('.')) { if (typeof cur !== 'object' || cur === null) return undefined; cur = (cur as Record<string, unknown>)[p]; }
  return cur;
}

export interface ProjectContext { project: ProjectInfo; settings: LoadedSettings }

/** Load the settings of the project found from the cwd; print F lines; F1/F3 or a parse error -> UsageError (exit 2). */
export function loadProjectSettings(flags?: Record<string, unknown>): { project: ProjectInfo | null; settings: LoadedSettings } {
  const project = discoverProject(startDir());
  let settings: LoadedSettings;
  try {
    settings = loadSettings({ projectRoot: project?.projectDir ?? null, flags });
  } catch (e) {
    if (e instanceof SettingsError) throw new UsageError(e.message);
    throw e;
  }
  for (const f of settings.findings) err(f.message);
  if (settings.findings.some(f => f.fatal)) throw new UsageError('settings refused (see the F lines above)');
  return { project, settings };
}

/** Spec 5 "Adoption": every kg pr command except setup needs a project whose shared file has a pr section. */
export function requireAdopted(flags?: Record<string, unknown>): ProjectContext {
  const { project, settings } = loadProjectSettings(flags);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init, then kg pr setup');
  if (!settings.adopted) throw new UsageError('this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg pr setup');
  return { project, settings };
}

/** The packet's target when the current branch has one packet, else pr.target_branch. */
function targetOf(ctx: ProjectContext): string {
  try { return findPacket(ctx.project.kgDir, ctx.project.projectDir, {}).packet.target; }
  catch (e) {
    if (e instanceof PacketLookupError && e.kind === 'none') return String(getSetting(ctx.settings, 'pr.target_branch'));
    throw new UsageError((e as Error).message);
  }
}

/** openPacket for the cwd; prints notes; OpenError -> its lines and exit code. */
async function open(flags: Record<string, string | boolean>): Promise<Opened | number> {
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}

/** openPacket with the parsed model (the step beads need the tasks). */
async function openParsed(flags: Record<string, string | boolean>, sessionId: string): Promise<Opened | number> {
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}

/** After lint and evidence sync (decision 6c0e065f): project the tasks into step beads; stderr only, the exit code is the command's. */
async function stepsAfter(flags: Record<string, string | boolean>): Promise<void> {
  const sid = cliSessionId();
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId: sid });
    const r = await syncSteps(o, sid);
    for (const l of [...r.lines, ...r.info]) err(l);
  } catch { /* the command itself already said why the packet cannot be read */ }
}

export interface ApproveOptions {
  root: string; ref: string; by: string; sessionId: string; waitMs: number;
  userFile?: string; env?: NodeJS.ProcessEnv;
  /** Shows the Epic and returns the person's answer. */
  confirm: (epic: string) => Promise<boolean>;
  print: (line: string) => void;
}

/** `kg pr approve` after the terminal and session checks (spec 4.1, 8.4). Exit 0 approved and exported, 1 refused or export pending, 4 template set broken. */
export async function runApprove(o: ApproveOptions): Promise<number> {
  const project = discoverProject(o.root);
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level');
  const settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env });
  const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) o.print(l); return EXIT.TOOL; }
  const set = active.set;
  const { bead } = await readBead(project, o.ref, o.sessionId);
  if (!bead || bead.via !== 'daemon') throw new UsageError('no running daemon of this project answered for this bead (kg pr approve never starts one) | fix: open a Claude Code session in this project, or start one with `kg serve-standalone` in another terminal, then run the command again');
  const text = epicText(set.roles[set.set.bead], bead.title, bead.description);
  const v = checkEpic(set, text, `bead ${o.ref}`);
  if (v.length) { for (const x of v) o.print(formatViolation(x)); o.print('not approved: the Epic fails the role check'); return EXIT.NEGATIVE; }
  if (approvalValid(bead)) {
    o.print(`already approved by ${bead.approval!.by} ${bead.approval!.at.slice(0, 10)}`);
    // W3 (design 5.2): an approved Epic becomes the root's goal; re-running approve is the way back after a kept goal
    for (const l of applyEpicGoal({ kgDir: project.kgDir, sessionId: o.sessionId, bead, approval: bead.approval!, set, scope: [], by: 'person' })) o.print(l);
    return EXIT.OK;
  }
  if (!(await o.confirm(text))) { o.print('not approved'); return EXIT.NEGATIVE; }
  const a = await approveBead(project, { ref: o.ref, by: o.by, expectedVersion: bead.version, expectedContentSha256: bead.contentSha256, sessionId: o.sessionId });
  for (const l of applyEpicGoal({ kgDir: project.kgDir, sessionId: o.sessionId, bead, approval: a, set, scope: [], by: 'person' })) o.print(l);
  if (await waitForSyncApproval(project.kgDir, o.ref, a.content_sha256, o.waitMs)) {
    o.print(`approved ${o.ref} by ${a.by}; the bead's sync file carries it`);
    return EXIT.OK;
  }
  o.print(`approved ${o.ref} by ${a.by} in the database; the sync export is still pending (check .knowledge-graph/sync/chunks before pushing)`);
  return EXIT.NEGATIVE;
}

type Handler = (args: string[]) => Promise<number>;

// Each task of sub-project 2 adds its handlers inside these blocks (take /tmp/kg-prcli.lock).
const PR_COMMANDS: Record<string, Handler> = {
  // <pr-commands>
  setup: async (args) => {
    const { flags } = parseFlags(args, { check: 'bool' });
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init first');
    if (flags.check) {
      const lines = setupCheck(project.projectDir);
      for (const l of lines) out(formatCheckLine(l));
      return lines.some(l => l.status === 'fail') ? EXIT.NEGATIVE : EXIT.OK;
    }
    const r = setupSettings(project.projectDir);
    out(r.wroteSection ? `wrote the pr section of ${r.settingsPath}` : `${r.settingsPath} already has a pr section; left as it is`);
    out('ignored: .knowledge-graph/settings.local.json');
    const s = setupSkill(project.projectDir);
    out(s === 'copied' ? 'copied the kg-pr-flow skill to .claude/skills/kg-pr-flow/SKILL.md'
      : s === 'replaced' ? 'replaced .claude/skills/kg-pr-flow/SKILL.md with the installed skill; the old file is kept as SKILL.md.bak'
      : s === 'current' ? '.claude/skills/kg-pr-flow/SKILL.md is current'
      : 'info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills (a KG install older than PR sub-project 5) | fix: bash install.sh in the knowledge-graph source, then kg pr setup');
    out('next: run kg setup-hooks (installs the gate hook; every teammate runs it on their own machine)');
    return EXIT.OK;
  },
  remove: async (args) => {
    const { flags } = parseFlags(args, { purge: 'bool' });
    const project = discoverProject(startDir());
    if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level');
    for (const l of removePr(project.projectDir, !!flags.purge)) out(l);
    return EXIT.OK;
  },
  templates: async (args) => {
    const [sub, ...rest] = args;
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    if (sub === 'init') {
      parseFlags(rest, {});
      const dest = join(project.projectDir, PROJECT_TEMPLATES_REL);
      if (existsSync(dest)) throw new UsageError(`${PROJECT_TEMPLATES_REL}/ exists (init --force is deferred, spec 16.2) | fix: edit it, or delete it first`);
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
        const probs = [...loaded.problems, ...full.problems];
        for (const l of full.info) err(l);
        for (const p of probs) out(formatProblem(p));
        if (probs.length) return EXIT.TOOL;
        out(`ok: ${flags.dir}`);
        return EXIT.OK;
      }
      const a = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
      const lines = a.problems.length ? a.problems.map(formatProblem) : a.k1;
      for (const l of lines) out(l);
      for (const l of a.info) err(l);
      if (!a.set) return EXIT.TOOL;
      out(`ok: ${a.set.set.name} v${a.set.set.version} (${a.source}, ${a.dir})`);
      return EXIT.OK;
    }
    if (sub === 'show') {
      const { flags } = parseFlags(rest, { json: 'bool' });
      const a = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
      if (!a.set) { for (const l of a.k1) out(l); return EXIT.TOOL; }
      const s = a.set;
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
    throw new UsageError('usage: kg pr templates init | check [--dir D] | show [--json]');
  },
  new: async (args) => {
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', hotfix: 'bool', grounding: 'string' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix] [--grounding used|empty|unavailable]');
    const grounding = typeof flags.grounding === 'string' ? flags.grounding : 'used';
    if (grounding !== 'used' && grounding !== 'empty' && grounding !== 'unavailable') throw new UsageError('--grounding takes used, empty or unavailable (spec 11.1)');
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    const active = activeTemplateSet(project.projectDir, modesSetting);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    const branch = typeof flags.branch === 'string' ? flags.branch : currentBranch(project.projectDir);
    if (!branch) throw new UsageError('HEAD is detached; pass --branch B');
    const target = typeof flags.target === 'string' ? flags.target : String(getSetting(settings, 'pr.target_branch'));
    const remote = String(getSetting(settings, 'pr.remote'));
    let mode: 'full' | 'hotfix' = 'full';
    if (flags.hotfix) {
      const bp = (getSetting(settings, 'pr.hotfix.branch_patterns') as string[]) ?? [];
      const tp = (getSetting(settings, 'pr.hotfix.target_patterns') as string[]) ?? [];
      const t = `${remote}/${target}`;
      if (!bp.some(g => globMatch(g, branch))) out(`hotfix mode refused: branch ${branch} matches no hotfix.branch_patterns (${bp.join(', ')}); the packet is created in full mode`);
      else if (!tp.some(g => globMatch(g, t))) out(`hotfix mode refused: ${t} matches no hotfix.target_patterns (${tp.length ? tp.join(', ') : 'empty: name the branches hotfixes are cut from in .knowledge-graph/settings.json'}); the packet is created in full mode`);
      else mode = 'hotfix';
    }
    const { bead, info } = await readBead(project, flags.bead);
    for (const l of info) err(l);
    if (!bead) { out(`B1 packet.json: bead ${flags.bead} not found | fix: create it with issue_create, or kg pr new --bead <ref>`); return EXIT.NEGATIVE; }
    const modeFiles = effectiveModes(active.set, modesSetting)[mode];
    const scope = typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [];
    try {
      const r = createPacket(project.kgDir, {
        id, mode, branch, target, bead, set: active.set, modeFiles,
        scope, grounding,
        architectDocs: architectDocFolders(project.projectDir, (getSetting(settings, 'pr.grounding.architect_docs') as string[]) ?? []),
      });
      out(`created packet ${id} (${mode}) for ${branch} -> ${remote}/${target}, bead ${bead.ref} v${bead.version}`);
      out(`folder: ${r.dir}`);
      for (const f of r.files) out(`  ${f}`);
      // W3 (design 5.2): on an approved Epic the packet's scope becomes the root's goal; a hotfix's free-text bead says nothing
      const goalLines = bead.approval && approvalValid(bead)
        ? applyEpicGoal({ kgDir: project.kgDir, sessionId: cliSessionId(), bead, approval: bead.approval, set: active.set, scope, packet: id, by: 'agent' })
        : mode === 'full' ? [`info: no goal written: bead ${bead.ref} has no valid approval (kg pr approve ${bead.ref})`] : [];
      for (const l of goalLines) (l.startsWith('info:') ? err : out)(l);
      return EXIT.OK;
    } catch (e) {
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
  'diff-hash': async (args) => {
    const { flags } = parseFlags(args, { base: 'string', head: 'string' });
    const ctx = requireAdopted();
    const d = diffHash(ctx.project.projectDir, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx), {
      base: typeof flags.base === 'string' ? flags.base : undefined, head: typeof flags.head === 'string' ? flags.head : undefined,
    });
    out(d.hash);
    err(`base ${d.range.targetRef} ${d.range.base} head ${d.range.head}`);
    return EXIT.OK;
  },
  modules: async (args) => {
    const { flags, positional } = parseFlags(args, { diff: 'bool', paths: 'bool', json: 'bool' });
    const ctx = requireAdopted();
    let paths: string[];
    if (flags.diff) {
      const d = diffHash(ctx.project.projectDir, String(getSetting(ctx.settings, 'pr.remote')), targetOf(ctx));
      paths = changedPaths(ctx.project.projectDir, d.range.base, d.range.head);
    } else if (flags.paths) paths = positional;
    else throw new UsageError('usage: kg pr modules --diff | --paths P... [--json]');
    const folders = architectDocFolders(ctx.project.projectDir, (getSetting(ctx.settings, 'pr.grounding.architect_docs') as string[]) ?? []);
    const m = mapPaths(readModules(ctx.project.projectDir, folders), paths);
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
  evidence: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'run') {
      const { flags, rest: argv } = parseFlags(rest, { row: 'string', 'allow-dirty': 'bool', packet: 'string' });
      if (argv.length === 0) throw new UsageError('usage: kg pr evidence run [--row IDS] [--allow-dirty] -- CMD...');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const r = await captureRun({
          root: o.project.projectDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [],
          argv, allowDirty: !!flags['allow-dirty'], tailLines: Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20),
          onOutput: (c, s) => (s === 'out' ? process.stdout : process.stderr).write(c),
        });
        err(`kg pr evidence: recorded ${r.record.id} (exit ${r.exitCode})`);
        return r.exitCode;
      } catch (e) { if (e instanceof DirtyTreeError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'manual') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      if (!process.stdin.isTTY) throw new UsageError('kg pr evidence manual needs a terminal: a person records a manual check');
      if (typeof flags.row !== 'string') throw new UsageError('usage: kg pr evidence manual --row IDS');
      const o = await open(flags); if (typeof o === 'number') return o;
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const steps = (await rl.question('Steps you followed: ')).trim();
      const observed = (await rl.question('What you saw: ')).trim();
      const held = /^y/i.test((await rl.question('Did it hold? [y/n] ')).trim());
      const defaultBy = git(o.project.projectDir, ['config', 'user.name']).stdout.trim();
      const by = (await rl.question(`Your name [${defaultBy}]: `)).trim() || defaultBy;
      rl.close();
      const rec = recordManual({ root: o.project.projectDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')), rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), steps, observed, held, by });
      out(rec.id);
      return EXIT.OK;
    }
    if (sub === 'claim') {
      const { flags, positional } = parseFlags(rest, { packet: 'string' });
      const text = positional.join(' ').trim();
      if (!text) throw new UsageError('usage: kg pr evidence claim "<text>"');
      const o = await open(flags); if (typeof o === 'number') return o;
      const evName = fileDeclaring(o.set, 'evidence_table');
      const table = evName ? (o.set.roles[evName].sections ?? []).find(s => s.table)?.table : undefined;
      if (!table?.claim_id_prefix) throw new UsageError('the evidence table declares no claim_id_prefix');
      out(addClaim(o.dir, o.packet, text, table.claim_id_prefix));
      return EXIT.OK;
    }
    if (sub === 'sync') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const r = await syncEvidence(o);
      out(r.changed ? `synced ${r.path}` : `unchanged ${r.path}`);
      await stepsAfter(flags);
      return EXIT.OK;
    }
    throw new UsageError('usage: kg pr evidence run | manual | claim | sync');
  },
  stamp: async (args) => {
    const { flags, positional } = parseFlags(args, { producer: 'string', model: 'string', packet: 'string' });
    const slot = positional[0];
    if (!slot) throw new UsageError('usage: kg pr stamp <SLOT> [--producer person] [--model M]');
    if (flags.producer !== undefined && flags.producer !== 'person') throw new UsageError('--producer takes only "person" (a runner records itself)');
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const e = await stampSlot(o, slot, { person: flags.producer === 'person', model: typeof flags.model === 'string' ? flags.model : undefined, sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? '', home: homedir() });
      out(`stamped ${slot}: producer ${e.producer}, model ${e.model} (${e.model_source})`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof StampError) throw new UsageError(e2.message); throw e2; }
  },
  rebind: async (args) => {
    const { flags } = parseFlags(args, { branch: 'string', target: 'string', packet: 'string', full: 'bool', bypass: 'string' });
    if (typeof flags.branch !== 'string') throw new UsageError('usage: kg pr rebind --branch B [--target T] [--packet ID] [--full | --bypass REASON]');
    if (flags.full && flags.bypass !== undefined) throw new UsageError('--full and --bypass exclude each other');
    if (flags.bypass !== undefined && !String(flags.bypass).trim()) throw new UsageError('--bypass needs a reason');
    // The author is usually already on the new branch, which has no packet yet: use the project's only packet then.
    const proj = discoverProject(startDir());
    if (proj && typeof flags.packet !== 'string') {
      try { findPacket(proj.kgDir, proj.projectDir, {}); }
      catch (e) {
        if (e instanceof PacketLookupError && e.kind === 'none') {
          const all = listPackets(proj.kgDir).filter(x => x.packet);
          if (all.length === 1) flags.packet = all[0].id;
        }
      }
    }
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const r = rebindPacket({
        root: o.project.projectDir, kgDir: o.project.kgDir, dir: o.dir, packet: o.packet, set: o.set, modes: o.modes,
        branch: flags.branch, target: typeof flags.target === 'string' ? flags.target : undefined, remote: String(getSetting(o.settings, 'pr.remote')),
        full: !!flags.full, bypass: typeof flags.bypass === 'string' ? flags.bypass : undefined, command: ['kg', 'pr', 'rebind', ...args].join(' '),
      });
      out(`packet ${r.packet.id} -> ${r.packet.branch} (target ${r.packet.target}), mode ${r.packet.mode}${r.matched ? ', diff matches a run captured on the origin branch' : ''}`);
      for (const f of r.created) out(`  wrote skeleton ${f}`);
      out('next: kg pr evidence sync (the change line names the new branch), then kg pr gate');
      return EXIT.OK;
    } catch (e) {
      if (e instanceof RebindRefused) { out(e.message); return EXIT.NEGATIVE; }
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
  gate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', branch: 'string', hook: 'bool', json: 'bool', 'packet-dir': 'string', base: 'string', head: 'string' });
    if (flags['packet-dir'] !== undefined) {
      if (typeof flags['packet-dir'] !== 'string') throw new UsageError('usage: kg pr gate --packet-dir DIR --base REF [--head REF] [--json]');
      if (flags.hook || flags.packet !== undefined || flags.branch !== undefined) throw new UsageError('--packet-dir excludes --hook, --packet and --branch');
      if (typeof flags.base !== 'string') throw new UsageError('usage: kg pr gate --packet-dir DIR --base REF [--head REF] [--json]: --base is required, a CI job names the target ref itself');
      const d = await runGateDir({ root: startDir(), dir: flags['packet-dir'], base: typeof flags.base === 'string' ? flags.base : undefined, head: typeof flags.head === 'string' ? flags.head : undefined });
      if (flags.json) out(JSON.stringify({ exit: d.exitCode, violations: d.violations, info: d.info, lines: d.lines }, null, 2));
      else { for (const l of d.lines) out(l); for (const l of d.info) err(l); }
      return d.exitCode;
    }
    if (flags.hook) {
      // Hook mode (spec 9.4): JSON on stdin; only exit 0 (run) or 2 (block); lines on stderr.
      try {
        let raw = '';
        for await (const c of process.stdin) raw += c;
        const j = JSON.parse(raw || '{}') as { tool_name?: string; cwd?: string; session_id?: string; tool_input?: { command?: string } };
        if (j.tool_name && j.tool_name !== 'Bash') return EXIT.OK;
        const r = await hookDecision({ command: String(j.tool_input?.command ?? ''), cwd: j.cwd || startDir(), sessionId: j.session_id ?? '' });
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
    const { flags } = parseFlags(args, { packet: 'string', 'packet-dir': 'string', complete: 'bool', json: 'bool' });
    if (flags['packet-dir'] !== undefined) {
      if (typeof flags['packet-dir'] !== 'string') throw new UsageError('usage: kg pr lint --packet-dir DIR [--complete] [--json]');
      if (flags.packet !== undefined) throw new UsageError('--packet and --packet-dir exclude each other');
      const d = await runLintDir({ root: startDir(), dir: flags['packet-dir'], complete: !!flags.complete });
      if (flags.json) out(JSON.stringify({ exit: d.exitCode, violations: d.violations, info: d.info, lines: d.lines }, null, 2));
      else { for (const l of d.lines) out(l); for (const l of d.info) err(l); }
      return d.exitCode; // a hand-over syncs no step beads
    }
    const r = await runLint({ root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, complete: !!flags.complete });
    if (flags.json) out(JSON.stringify({ exit: r.exitCode, violations: r.violations, info: r.info, lines: r.lines }, null, 2));
    else { for (const l of r.lines) out(l); for (const l of r.info) err(l); }
    if (r.exitCode !== 2 && r.exitCode !== 4) await stepsAfter(flags);
    return r.exitCode;
  },
  status: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', json: 'bool' });
    const packetId = typeof flags.packet === 'string' ? flags.packet : undefined;
    const r = await runLint({ root: startDir(), packetId, complete: true });
    if (r.exitCode === 2 || r.exitCode === 4) { for (const l of r.lines) out(l); return r.exitCode; }
    const o = await openPacket({ root: startDir(), packetId, check: fullTemplateCheck });
    const { slots, other } = slotStates(o, r.violations);
    if (flags.json) {
      out(JSON.stringify({ packet: o.packet.id, mode: o.packet.mode, branch: o.packet.branch, target: o.packet.target, bead: o.packet.bead, slots, other, info: r.info }, null, 2));
      return r.exitCode;
    }
    out(`Branch ${o.packet.branch} -> packet ${o.packet.id} (${o.packet.mode}), bead ${o.packet.bead.ref}`);
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) out(`  ${s.n} ${s.name.padEnd(width)}${s.state}`);
    if (other) out(`  other: ${other} problems`);
    if (o.packet.mode === 'full') {
      const { bead } = await readBead(o.project, o.packet.bead.ref);
      if (bead && !approvalValid(bead)) out(approveLine(bead.ref, o.project.projectDir));
    }
    let sd: ReturnType<typeof diffHash> | null = null;
    try { sd = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target); } catch { /* lint reported X0 */ }
    const vl = verdictLine(o, sd, o.packet.mode === 'full' ? (await readBead(o.project, o.packet.bead.ref)).bead?.contentSha256 ?? null : null);
    if (vl) out(vl);
    out('Next: kg pr lint --complete (lists each problem with its fix).');
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  epic: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'check') throw new UsageError('usage: kg pr epic check <ref> | --file F');
    const { flags, positional } = parseFlags(rest, { file: 'string' });
    const ref = positional[0];
    if (!ref && typeof flags.file !== 'string') throw new UsageError('usage: kg pr epic check <ref> | --file F');
    const { project, settings } = requireAdopted();
    const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    const set = active.set;
    let text: string;
    let label: string;
    if (typeof flags.file === 'string') {
      const path = resolve(process.cwd(), flags.file);
      if (!existsSync(path)) throw new UsageError(`${flags.file} does not exist`);
      text = readFileSync(path, 'utf-8');
      label = basename(path);
    } else {
      const { bead, info } = await readBead(project, ref);
      for (const l of info) err(l);
      label = `bead ${ref}`;
      if (!bead) { out(`B1 ${label}: not found | fix: create it with issue_create`); return EXIT.NEGATIVE; }
      text = epicText(set.roles[set.set.bead], bead.title, bead.description);
      err(`info: B2 ${label}: ${approvalLabel(bead)}`);
    }
    const v = checkEpic(set, text, label);
    for (const x of v) out(formatViolation(x));
    if (v.length) return EXIT.NEGATIVE;
    out(`ok: ${label} passes the Epic roles of ${set.set.name} v${set.set.version}`);
    return EXIT.OK;
  },
  approve: async (args) => {
    const { flags, positional } = parseFlags(args, { by: 'string', session: 'string' });
    const ref = positional[0];
    if (!ref) throw new UsageError('usage: kg pr approve <ref> [--by NAME] [--session ID]');
    if (!process.stdin.isTTY) throw new UsageError('kg pr approve needs a terminal: a person approves an Epic (run it yourself, not through an agent)');
    const sessionId = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    if (!sessionId) throw new UsageError('no session id | fix: pass --session <id> (kg pr status prints the line to copy; `kg session list` lists ids; CLAUDE_CODE_SESSION_ID is set only inside Claude Code)');
    const { project } = requireAdopted();
    const by = typeof flags.by === 'string' ? flags.by : git(project.projectDir, ['config', 'user.name']).stdout.trim();
    if (!by) throw new UsageError('no name | fix: pass --by NAME, or set git config user.name');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await runApprove({
        root: startDir(), ref, by, sessionId, waitMs: Number(process.env.KG_PR_APPROVE_WAIT_MS ?? 30000),
        confirm: async (epic) => { out(epic); return /^y/i.test((await rl.question(`Approve this Epic as ${by}? [y/N] `)).trim()); },
        print: out,
      });
    } finally { rl.close(); }
  },
  export: async (args) => {
    const { flags } = parseFlags(args, { url: 'string', out: 'string', draft: 'bool' });
    const r = await runExport({
      root: startDir(), draft: !!flags.draft,
      url: typeof flags.url === 'string' ? flags.url : undefined,
      out: typeof flags.out === 'string' ? resolve(process.cwd(), flags.out) : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  todo: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'sync') throw new UsageError('usage: kg pr todo sync [--packet ID] [--session ID]');
    const { flags } = parseFlags(rest, { packet: 'string', session: 'string' });
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    const o = await openParsed(flags, sid); if (typeof o === 'number') return o;
    const r = await syncSteps(o, sid);
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.synced ? EXIT.OK : EXIT.USAGE;
  },
  tick: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', session: 'string', undo: 'bool' });
    if (positional.length !== 1) throw new UsageError('usage: kg pr tick <T-id> [--undo] [--packet ID] [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    try {
      const r = await tickTask(
        () => openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId: sid }),
        { tid: positional[0], undo: flags.undo === true, sessionId: sid },
      );
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exitCode;
    } catch (e) {
      if (e instanceof OpenError) { for (const l of e.lines) out(l); return e.exitCode; }
      throw e;
    }
  },
  abandon: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', reason: 'string', session: 'string' });
    if (typeof flags.reason !== 'string' || !flags.reason.trim()) throw new UsageError('usage: kg pr abandon [--packet ID] --reason TEXT [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    const o = await open(flags); if (typeof o === 'number') return o;
    const r = await abandonPacket(o, { sessionId: sid, reason: flags.reason.trim() });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  validate: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', 'packet-dir': 'string', runner: 'string', base: 'string', 'print-prompt': 'string' });
    if (flags['packet-dir'] !== undefined) throw new UsageError("--packet-dir is deferred for kg pr validate (spec 16.2): validation in CI is the project's job");
    const r = await runValidate({
      root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      runner: typeof flags.runner === 'string' ? flags.runner : undefined, base: typeof flags.base === 'string' ? flags.base : undefined,
      printPrompt: typeof flags['print-prompt'] === 'string' ? resolve(process.cwd(), flags['print-prompt']) : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  feedback: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', mark: 'string', json: 'bool' });
    const file = positional[0];
    if (!file) throw new UsageError('usage: kg pr feedback <file> [--mark KEYS] [--json] [--packet ID]');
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
  // </pr-commands>
};
const SETTINGS_COMMANDS: Record<string, Handler> = {
  // <settings-commands>
  show: async (args) => {
    const { flags } = parseFlags(args, { json: 'bool' });
    const { settings } = loadProjectSettings();
    const rows = Object.keys(settings.layerOf).sort().map(key => ({ key, value: valueAt(settings.values, key), layer: settings.layerOf[key] }));
    if (flags.json) { out(JSON.stringify({ settings: rows, findings: settings.findings, overrides: settings.overrides }, null, 2)); return EXIT.OK; }
    for (const r of rows) out(`${r.key} = ${JSON.stringify(r.value)}  (${r.layer})`);
    return EXIT.OK;
  },
  set: async () => { throw new UsageError('kg settings set is deferred in this version (spec 16.2); edit the settings file by hand'); },
  unset: async () => { throw new UsageError('kg settings unset is deferred in this version (spec 16.2); edit the settings file by hand'); },
  // </settings-commands>
};

function usage(family: string): void {
  const table = family === 'pr' ? PR_COMMANDS : SETTINGS_COMMANDS;
  const names = Object.keys(table).sort();
  err(`usage: kg ${family} <subcommand> [flags]`);
  err(`subcommands: ${names.length ? names.join(', ') : '(none built yet)'}`);
}

/** argv = process.argv.slice(2), so argv[0] is 'pr' or 'settings'. Returns the exit code. */
export async function runPrCli(argv: string[]): Promise<number> {
  const [family, sub, ...rest] = argv;
  if (!sub) { usage(family); return EXIT.USAGE; }
  if (sub === '--help' || sub === '-h') { usage(family); return EXIT.OK; }
  const table = family === 'pr' ? PR_COMMANDS : SETTINGS_COMMANDS;
  const handler = table[sub];
  if (!handler) {
    err(`kg ${family}: unknown or not yet available subcommand "${sub}"`);
    usage(family);
    return EXIT.USAGE;
  }
  try {
    return await handler(rest);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(`kg ${family} ${sub}: ${msg}`);
    return e instanceof UsageError ? EXIT.USAGE : EXIT.TOOL;
  }
}
