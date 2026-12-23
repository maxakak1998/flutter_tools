/**
 * `kg pr ...` and `kg settings ...`: argument parsing and dispatch (spec 4.1).
 * The ONLY file under src/pr that writes to stdout / stderr. Every other module
 * returns data. Exit codes (spec 4.1): 0 ok, 1 negative result, 2 usage / config /
 * not adopted, 3 needs-review, 4 a template or a tool failed.
 */
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, projectSettingsRoots, SettingsError, SOURCE_OF, type LoadedSettings } from './settings.js';
import { setSetting, unsetSetting, SettingsWriteError, WRITE_LAYERS, type WriteLayer } from './settings-write.js';
import { setupSettings, setupCheck, setupInstructionFiles, formatCheckLine } from './setup.js';
import { cpSync, existsSync, readFileSync, renameSync } from 'fs';
import { join, resolve, basename, relative } from 'path';
import { fileDeclaring, activeTemplateSet, checkTemplateSet, effectiveModes, ignoredModesInfo, formatProblem, loadTemplateSet, rolesHash, shippedTemplatesDir, PROJECT_TEMPLATES_REL } from './templates.js';
import { getSetting } from './settings.js';
import { createPacket, currentBranch, findPacket, isTargetBranch, PacketLookupError, listPackets, rebindPacket, refreshBead } from './packet-store.js';
import { diffHash, diffRange, packetDiffHash, changedPaths, git } from './diff-hash.js';
import { shq } from './pr-body.js';
import { runLint, fullTemplateCheck, shortCheckProblems, checkEpic, projectRefPrefix, formatViolation, importGraphSetting, fileAtRev } from './lint.js';
import { runBoundaries, writeBaselines, shrinkBaselines } from './boundaries.js';
import { epicText } from './render.js';
import { slotStates, urgentLine, reviewLine, settingsSourceLine } from './status.js';
import { rerunEvidence } from './rerun.js';
import { resumeList, resumeLine, resumeHeader } from './resume.js';
import { createInterface } from 'readline/promises';
import { captureRun, recordManual, syncEvidence, evidenceShowLines, attachFile, detachFile, hiddenCaptureLines, fileProofs, loadLedger, retireRecord, dirtyPaths, rowIdProblem, AttachError, DirtyTreeError, CommandRefusedError } from './evidence.js';
import { openPacket, OpenError, type Opened } from './packet-store.js';
import { readBead } from './bead.js';
import { applyEpicGoal } from './epic-goal.js';
import { cliSessionId, resolveRoot } from '../session-store.js';
import { latestUrgent, readPersonPrompts } from './person-prompt.js';
import { consentFor, consentRefusal } from './consent.js';
import { briefsFromSync } from '../links/bead-links.js';
import { recordReview, ReviewRefusal } from './review.js';
import { runExport } from './export.js';
import { architectDocFolders, readModules, mapPaths } from './modules.js';
import { writeImpact } from './module-impact.js';
import { judgePaths, judgedPaths, o0Line } from './module-coverage.js';
import { stampSlot, StampError } from './stamp.js';
import { syncSteps, abandonPacket, abandonEpic, tickTask } from './steps.js';
import { runValidate, verdictLine } from './validate.js';
import { checkCoverage, coverageFrame, decisionsFromDaemon, decisionsFromSync, runCoverageReview } from './coverage.js';
import { runReview, currentRecord, currentEpicRecord, missingRecordLine, REVIEW_FIX, type ReviewKind } from './agent-review.js';
import { runFeedback } from './feedback.js';
import { listRows, formatRow } from './pr-list.js';
import { runGate, hookDecision } from './gate.js';
import { runBeadWrite, BEAD_WRITE_USAGE } from './bead-write.js';
import { homedir } from 'os';
import { approvalHandlers } from '../approvals/cli.js';

/** The options of a refused `kg change new`, re-rendered in a fixed order for the hint's command (a value is quoted only when it needs it). */
function newHintOptions(flags: Record<string, string | boolean>): string {
  const q = (v: string): string => (/^[A-Za-z0-9._/,:@=-]+$/.test(v) ? v : shq(v));
  let out = '';
  for (const k of ['bead', 'branch', 'target', 'scope', 'grounding'] as const) if (typeof flags[k] === 'string') out += ` --${k} ${q(flags[k] as string)}`;
  if (flags.short) out += ' --short';
  if (flags.urgent) out += ' --urgent';
  if (typeof flags.review === 'string') out += ` --review ${q(flags.review)}`;
  if (typeof flags['author-model'] === 'string') out += ` --author-model ${q(flags['author-model'])}`;
  return out;
}

/** The root of a session through the dictionary; the id itself when the dictionary cannot say. */
function rootSessionOf(sessionId: string): string {
  if (!sessionId) return '';
  try { return resolveRoot(sessionId); } catch { return sessionId; }
}

/**
 * BR-2: the person's consent to drop `ref`, read from the person records of the caller's root. null = consented; else the one
 * refusal line. The session comes from the environment when it is set (an agent inside a session cannot point the check at
 * another root), else from `--session` (BR-9, choice 9).
 */
function dropRefusal(kgDir: string, ref: string, sessionFlag: unknown): string | null {
  const sid = (process.env.CLAUDE_CODE_SESSION_ID ?? '').trim() || (typeof sessionFlag === 'string' ? sessionFlag.trim() : '');
  if (!sid) return `abandon: dropping ${ref} needs the person's consent, but no session id, so no words of the person can be read | fix: run it inside the Claude Code session where the person asked`;
  const c = consentFor(readPersonPrompts(rootSessionOf(sid)), ref, briefsFromSync(kgDir).map(b => b.ref), new Date());
  if (c.kind === 'drop') return null;
  return consentRefusal('drop', ref, c);
}

export const EXIT ={ OK: 0, NEGATIVE: 1, USAGE: 2, NEEDS_REVIEW: 3, TOOL: 4 } as const;

export function out(line = ''): void { process.stdout.write(`${line}\n`); }
export function err(line: string): void { process.stderr.write(`${line}\n`); }

/**
 * The folder project discovery starts from for a command typed in a shell: the current folder (dogfood item 46). Claude Code sets
 * CLAUDE_PROJECT_DIR for hook processes only, at the session's start folder; a shell that exports or inherits it would bind
 * `kg pr new` in a worktree to the main checkout's branch. The hook entry (`gate --hook`) uses its input `cwd` (see hookStartDir).
 */
export function startDir(): string {
  return process.cwd();
}

/** The hook entry's fallback when its input holds no `cwd`: the session's project dir, else the cwd. */
function hookStartDir(): string {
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
    settings = loadSettings({ ...(project ? projectSettingsRoots(project) : { projectRoot: null }), flags });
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
  if (!project) throw new UsageError('no .knowledge-graph/ up to the git top level | fix: kg init');
  if (!settings.adopted) throw new UsageError('this project has not adopted the change flow (no pr section in .knowledge-graph/settings.json) | fix: kg init');
  return { project, settings };
}

/** The packet's target when the current branch has one packet, else pr.target_branch. */
function targetOf(ctx: ProjectContext): string {
  try { return findPacket(ctx.project.kgDir, ctx.project.workDir, {}).packet.target; }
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

/** `open`, and when `--row` is given the packet parsed and every id checked: a refused id is a UsageError before anything runs or is recorded. */
async function openChecked(flags: Record<string, string | boolean>): Promise<Opened | number> {
  if (typeof flags.row !== 'string') return open(flags);
  const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
  const problem = rowIdProblem(o, o.model, flags.row.split(',').map(s => s.trim()).filter(Boolean));
  if (problem) throw new UsageError(problem);
  return o;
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


/** Epic knowle-mpwa6d9 BR-5: an urgent packet's hotfix goes on whatever the review did; say so after a review that did not finish. */
function urgentReviewNote(ctx: ProjectContext, exitCode: number): void {
  if (exitCode !== EXIT.USAGE && exitCode !== EXIT.TOOL) return;
  try { if (findPacket(ctx.project.kgDir, ctx.project.workDir, {}).packet.urgent) out('note: this packet is urgent: the review never blocks it, the hotfix goes on'); }
  catch { /* no packet on this branch: nothing to note */ }
}

/** The bead's Epic as the reviewer and the record read it (the same text `kg pr epic check` parses). */
async function beadEpicText(ctx: ProjectContext, ref: string): Promise<{ text: string; label: string } | number> {
  const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
  const { bead, info } = await readBead(ctx.project, ref);
  for (const l of info) err(l);
  if (!bead) { out(`B1 bead ${ref}: not found | fix: create it with issue_create`); return EXIT.NEGATIVE; }
  return { text: epicText(active.set.roles[active.set.set.bead], bead.title, bead.description), label: `bead ${ref}` };
}

function readTextFile(file: string): string {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) throw new UsageError(`${file} does not exist`);
  return readFileSync(path, 'utf-8');
}

/**
 * Epic knowle-t9aqmft BR-6: every `--answer P<n>=<text>` and, since the review rulings, every `--rule P<n>=<decision id>` (both repeatable,
 * so taken out before the flag parser, which keeps the last value of a flag).
 */
function takeAnswers(args: string[]): { rest: string[]; answers: Record<string, string>; rulings: Record<string, string> } {
  const rest: string[] = [];
  const answers: Record<string, string> = {};
  const rulings: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag !== '--answer' && flag !== '--rule') { rest.push(flag); continue; }
    const v = args[++i];
    const m = v === undefined ? null : /^(P\d+)=([\s\S]*)$/.exec(v);
    const into = flag === '--answer' ? answers : rulings;
    if (!m) throw new UsageError(flag === '--answer' ? '--answer takes P<n>=<text>, for example --answer P2="the term is defined above"' : '--rule takes P<n>=<decision id>, for example --rule P2=1a2b3c4d');
    if (!m[2].trim()) throw new UsageError(`${flag} ${m[1]} has no ${flag === '--answer' ? 'text' : 'decision id'}`);
    if (into[m[1]] !== undefined) throw new UsageError(`${flag} ${m[1]} is given twice | fix: one ${flag === '--answer' ? 'answer' : 'ruling'} per finding`);
    into[m[1]] = flag === '--answer' ? m[2] : m[2].trim();
  }
  return { rest, answers, rulings };
}

/** The decisions a `--rule` may name: the KG service's list, else the sync folder; read only when a ruling is given. */
async function rulingDecisions(ctx: ProjectContext, rulings: Record<string, string>): Promise<Array<{ id?: string; sync_id: string }> | undefined> {
  if (!Object.keys(rulings).length) return undefined;
  return (await decisionsFromDaemon(ctx.project, cliSessionId())) ?? decisionsFromSync(ctx.project.kgDir);
}

async function runReviewCommand(ctx: ProjectContext, kind: ReviewKind, text: string, epic: string, source: string, runner: string | undefined, answers: Record<string, string>, rulings: Record<string, string>): Promise<number> {
  const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
  const r = await runReview({ kgDir: ctx.project.kgDir, settings: ctx.settings, set: active.set, kind, text, epic, source, runner, answers, rulings, decisions: await rulingDecisions(ctx, rulings) });
  for (const l of r.lines) out(l);
  urgentReviewNote(ctx, r.exitCode);
  return r.exitCode;
}

/** `kg pr epic review <ref> | --file F [--runner NAME]` (Epic knowle-mpwa6d9, AC-1). */
async function reviewEpic(args: string[]): Promise<number> {
  const usage = 'usage: kg change epic review <ref> | --file F [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...';
  const { rest, answers, rulings } = takeAnswers(args);
  const { flags, positional } = parseFlags(rest, { file: 'string', runner: 'string' });
  const ref = positional[0];
  if (!ref && typeof flags.file !== 'string') throw new UsageError(usage);
  const ctx = requireAdopted();
  let text: string;
  let source: string;
  if (typeof flags.file === 'string') { text = readTextFile(flags.file); source = basename(flags.file); }
  else { const b = await beadEpicText(ctx, ref); if (typeof b === 'number') return b; text = b.text; source = b.label; }
  // the Epic check first (decision b05b8a1b): a text it rejects is not reviewed, so no round is spent on it
  const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
  if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
  const faults = checkEpic(active.set, text, source, ctx.project.workDir, { requireTitle: true, prefix: projectRefPrefix(ctx.project.kgDir) });
  if (faults.length) {
    for (const x of faults) out(formatViolation(x));
    const same = typeof flags.file === 'string' ? `--file ${flags.file}` : ref;
    out(`the Epic check reports ${faults.length} fault(s), so no review was started | fix: fix them (kg change epic check ${same}), then run kg change epic review ${same} again`);
    urgentReviewNote(ctx, EXIT.USAGE);
    return EXIT.USAGE;
  }
  return runReviewCommand(ctx, 'epic', text, text, source, typeof flags.runner === 'string' ? flags.runner : undefined, answers, rulings);
}

/** `kg pr output review [--file F] [--bead REF | --epic-file F] [--packet ID] [--runner NAME]`: the same review of an output contract against its Epic. */
async function reviewOutput(args: string[]): Promise<number> {
  const { rest, answers, rulings } = takeAnswers(args);
  const { flags } = parseFlags(rest, { file: 'string', bead: 'string', 'epic-file': 'string', packet: 'string', runner: 'string' });
  const ctx = requireAdopted();
  let text: string;
  let source: string;
  let epic: string | null = null;
  let beadRef = typeof flags.bead === 'string' ? flags.bead : '';
  if (typeof flags.file === 'string') { text = readTextFile(flags.file); source = basename(flags.file); }
  else {
    const o = await open(flags); if (typeof o === 'number') return o;
    const name = fileDeclaring(o.set, 'requirements');
    const path = name ? join(o.dir, `${name}.md`) : '';
    if (!path || !existsSync(path)) throw new UsageError(`the packet ${o.packet.id} has no output contract file`);
    text = readFileSync(path, 'utf-8');
    source = `${name}.md of packet ${o.packet.id}`;
    if (!beadRef && typeof flags['epic-file'] !== 'string') beadRef = o.packet.bead.ref;
  }
  if (typeof flags['epic-file'] === 'string') epic = readTextFile(flags['epic-file']);
  else {
    if (!beadRef) {
      try { beadRef = findPacket(ctx.project.kgDir, ctx.project.workDir, {}).packet.bead.ref; } catch { /* named below */ }
    }
    if (!beadRef) throw new UsageError('name the Epic the output contract answers: --bead REF or --epic-file F');
    const b = await beadEpicText(ctx, beadRef); if (typeof b === 'number') return b;
    epic = b.text;
  }
  return runReviewCommand(ctx, 'output', text, epic, source, typeof flags.runner === 'string' ? flags.runner : undefined, answers, rulings);
}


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
  new: async (args) => {
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', grounding: 'string', short: 'bool', urgent: 'bool', review: 'string', 'author-model': 'string' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg change new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--grounding used|empty|unavailable] [--short | --urgent] [--review agent --author-model M]');
    // Epic knowle-mpwa6d9 BR-6: autonomy mode; the author's model is needed so rule V4 can compare it with the validator's
    if (flags.review !== undefined && flags.review !== 'agent') throw new UsageError('--review takes agent (the person\'s review is the default)');
    if (flags['author-model'] !== undefined && flags.review !== 'agent') throw new UsageError('--author-model needs --review agent');
    if (flags.review === 'agent' && (typeof flags['author-model'] !== 'string' || !flags['author-model'].trim())) throw new UsageError('--review agent needs --author-model M, the model that writes the code (rule V4 compares it with the validator\'s) | fix: kg change new <slug> --bead REF --review agent --author-model sonnet');
    if (flags.review === 'agent' && flags.urgent) throw new UsageError('an urgent packet takes the person\'s one review before merge, not the agent\'s');
    const grounding = typeof flags.grounding === 'string' ? flags.grounding : 'used';
    if (grounding !== 'used' && grounding !== 'empty' && grounding !== 'unavailable') throw new UsageError('--grounding takes used, empty or unavailable (spec 11.1)');
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    const active = activeTemplateSet(project.projectDir, modesSetting);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    if ((flags.short || flags.urgent) && !active.set.shortTexts) throw new UsageError(`--short needs short_dir in the active template set (${active.dir})`);
    const branch = typeof flags.branch === 'string' ? flags.branch : currentBranch(project.workDir);
    if (!branch) throw new UsageError('HEAD is detached; pass --branch B');
    const target = typeof flags.target === 'string' ? flags.target : String(getSetting(settings, 'pr.target_branch'));
    const remote = String(getSetting(settings, 'pr.remote'));
    // D2: a packet never lives on its own target branch
    if (isTargetBranch(branch, target, String(getSetting(settings, 'pr.target_branch')))) throw new UsageError(branch + ' is the target branch | fix: git switch -c <type>/<slug> first, then kg change new');
    // Epic knowle-0579qjm: only the person's own prompt, seen by the hook, makes a packet urgent (BR-1)
    let urgent;
    if (flags.urgent) {
      if (!branch.startsWith('hotfix/')) throw new UsageError(`an urgent packet lives on a hotfix/<slug> branch, this is ${branch} | fix: git worktree add -b hotfix/<slug> <repo>/.claude/worktrees/<slug> ${target}`);
      const root = rootSessionOf(cliSessionId());
      const rec = root ? latestUrgent(root) : null;
      if (!rec) throw new UsageError('no declaration of urgent by the person in the last 30 minutes for this session | fix: the person writes "urgent" (or /kg-work urgent) with the task; an agent cannot declare it');
      urgent = { words: rec.words, at: rec.at, sha256: rec.sha256 };
    }
    const { bead, info } = await readBead(project, flags.bead);
    for (const l of info) err(l);
    if (!bead) { out(`B1 packet.json: bead ${flags.bead} not found | fix: create it with issue_create, or kg change new --bead <ref>`); return EXIT.NEGATIVE; }
    // Epic knowle-mpwa6d9 BR-4, BR-5: no packet without a current agent review of the Epic; an urgent packet is never refused for it
    const epicNow = epicText(active.set.roles[active.set.set.bead], bead.title, bead.description);
    if (!urgent && !currentEpicRecord(project.kgDir, active.set.roles[active.set.set.bead], bead.title, bead.description)) throw new UsageError(missingRecordLine('epic', epicNow, REVIEW_FIX.epic(bead.ref)));
    const modeFiles = effectiveModes(active.set, modesSetting).full;
    const scope = typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [];
    try {
      const r = createPacket(project.kgDir, {
        id, mode: 'full', branch, target, bead, set: active.set, modeFiles,
        scope, grounding, short: !!flags.short || !!flags.urgent, urgent,
        reviewMode: flags.review === 'agent' ? 'agent' : undefined, authorModel: flags.review === 'agent' ? String(flags['author-model']).trim() : undefined,
        workDir: project.workDir, hintOptions: newHintOptions(flags),
        architectDocs: architectDocFolders(project.projectDir, (getSetting(settings, 'pr.grounding.architect_docs') as string[]) ?? []),
      });
      out(`created packet ${id} for ${branch} -> ${remote}/${target}, bead ${bead.ref} v${bead.version}`);
      out(`folder: ${r.dir}`);
      for (const f of r.files) out(`  ${f}`);
      // W3 (design 5.2): the packet's scope becomes the root's goal (there is no approval step, KG decision 07a5a90c)
      const goalLines = applyEpicGoal({ kgDir: project.kgDir, sessionId: cliSessionId(), bead, set: active.set, scope, packet: id });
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
      const lines = [...(j.declared === 0 ? [o0Line(true)] : j.faults), ...(boundaries?.faults ?? []).map(f => ({ rule: f.rule, file: f.file, line: f.line, reason: f.reason, fix: f.fix }))];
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
  evidence: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'run') {
      const { flags, rest: argv } = parseFlags(rest, { row: 'string', 'allow-dirty': 'bool', 'old-code': 'bool', packet: 'string' });
      if (argv.length === 0) throw new UsageError('usage: kg change evidence run [--row IDS] [--allow-dirty] [--old-code] -- CMD...');
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      try {
        const r = await captureRun({
          root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [],
          argv, allowDirty: !!flags['allow-dirty'], oldCode: !!flags['old-code'], tailLines: Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20),
          onOutput: (c, s) => (s === 'out' ? process.stdout : process.stderr).write(c),
        });
        err(`kg change evidence: recorded ${r.record.id} (exit ${r.exitCode})`);
        return r.exitCode;
      } catch (e) { if (e instanceof DirtyTreeError || e instanceof CommandRefusedError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'manual') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      if (typeof flags.row !== 'string') throw new UsageError('usage: kg change evidence manual --row IDS');
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      if (!process.stdin.isTTY) throw new UsageError('kg change evidence manual needs a terminal: a person records a manual check');
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const steps = (await rl.question('Steps you followed: ')).trim();
      const observed = (await rl.question('What you saw: ')).trim();
      const held = /^y/i.test((await rl.question('Did it hold? [y/n] ')).trim());
      const defaultBy = git(o.project.workDir, ['config', 'user.name']).stdout.trim();
      const by = (await rl.question(`Your name [${defaultBy}]: `)).trim() || defaultBy;
      rl.close();
      const rec = recordManual({ root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')), rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), steps, observed, held, by });
      out(rec.id);
      return EXIT.OK;
    }
    if (sub === 'sync') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const r = await syncEvidence(o);
      out(r.changed ? `synced ${r.path}${r.prev ? ` (previous text: ${r.prev})` : ''}` : `unchanged ${r.path}`);
      await stepsAfter(flags);
      return EXIT.OK;
    }
    if (sub === 'show') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
      const ids = typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [];
      const problem = ids.length ? rowIdProblem(o, o.model, ids) : null;
      if (problem) throw new UsageError(problem);
      if (!o.model) { out('the packet has no readable evidence items | fix: kg change lint'); return EXIT.NEGATIVE; }
      for (const l of evidenceShowLines(o, packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet).hash, ids)) out(l);
      return EXIT.OK;
    }
    if (sub === 'rerun') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
      const r = await rerunEvidence(o);
      for (const l of r.lines) out(l);
      await stepsAfter(flags);
      return r.exit;
    }
    if (sub === 'attach') {
      const { flags, positional } = parseFlags(rest, { row: 'string', steps: 'string', 'old-code': 'bool', packet: 'string' });
      const usage = 'usage: kg change evidence attach --row IDS --steps "<replay steps>" [--old-code] [--packet ID] <file>';
      if (positional.length !== 1 || typeof flags.row !== 'string' || typeof flags.steps !== 'string') throw new UsageError(usage);
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      try {
        const proofsBefore = fileProofs(loadLedger(o.dir).records);
        const rec = attachFile({
          root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), source: resolve(positional[0]), steps: flags.steps, oldCode: !!flags['old-code'],
          by: cliSessionId(undefined, process.env) ? `session:${cliSessionId(undefined, process.env)}` : git(o.project.workDir, ['config', 'user.name']).stdout.trim() || 'unknown',
        });
        out(`attached:${rec.id} ${rec.file_name} (${rec.file_kind}, ${(rec.file_sha256 ?? '').slice(0, 12)}, ${rec.file_bytes} bytes) for ${rec.rows.join(', ')}`);
        for (const l of hiddenCaptureLines(proofsBefore, fileProofs(loadLedger(o.dir).records))) err(l);
        if (rec.dirty) {
          const paths = dirtyPaths(o.project.workDir);
          err(`kg change evidence: the working tree is dirty (${paths.slice(0, 5).join(', ')}${paths.length > 5 ? `, +${paths.length - 5} more` : ''}), so this file proves no row until it is attached again on a clean tree; capture files outside the work tree (/tmp), or commit or remove these paths first`);
        }
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'detach') {
      const { flags, positional } = parseFlags(rest, { packet: 'string' });
      if (positional.length !== 1) throw new UsageError('usage: kg change evidence detach <record id> [--packet ID]');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const rec = detachFile(o.dir, positional[0]);
        out(`detached ${rec.id} ${rec.file_name} (rows ${rec.rows.join(', ')}); run kg change evidence sync`);
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'retire') {
      const { flags, positional } = parseFlags(rest, { reason: 'string', packet: 'string' });
      if (positional.length !== 1 || typeof flags.reason !== 'string') throw new UsageError('usage: kg change evidence retire <record id> --reason TEXT [--packet ID]');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const t = retireRecord(o.dir, positional[0], flags.reason, cliSessionId(undefined, process.env) ? `session:${cliSessionId(undefined, process.env)}` : git(o.project.workDir, ['config', 'user.name']).stdout.trim() || 'unknown');
        out(`retired ${t.id}: ${t.reason}; run kg change evidence sync`);
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    throw new UsageError('usage: kg change evidence run | manual | rerun | attach | detach | retire | sync | show');
  },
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
  rebind: async (args) => {
    const { flags } = parseFlags(args, { branch: 'string', target: 'string', packet: 'string' });
    if (typeof flags.branch !== 'string') throw new UsageError('usage: kg change rebind --branch B [--target T] [--packet ID]');
    // The author is usually already on the new branch, which has no packet yet: use the project's only packet then.
    const proj = discoverProject(startDir());
    if (proj && typeof flags.packet !== 'string') {
      try { findPacket(proj.kgDir, proj.workDir, {}); }
      catch (e) {
        if (e instanceof PacketLookupError && e.kind === 'none') {
          const all = listPackets(proj.kgDir).filter(x => x.packet);
          if (all.length === 1) flags.packet = all[0].id;
        }
      }
    }
    const o = await open(flags); if (typeof o === 'number') return o;
    // D2: a packet never lives on its own target branch
    if (isTargetBranch(flags.branch, typeof flags.target === 'string' ? flags.target : o.packet.target, String(getSetting(o.settings, 'pr.target_branch')))) throw new UsageError(flags.branch + ' is the target branch | fix: git switch -c <type>/<slug> first, then kg change rebind --branch <that branch>');
    try {
      const r = rebindPacket({
        root: o.project.workDir, kgDir: o.project.kgDir, dir: o.dir, packet: o.packet,
        branch: flags.branch, target: typeof flags.target === 'string' ? flags.target : undefined, remote: String(getSetting(o.settings, 'pr.remote')),
      });
      out(`packet ${r.packet.id} -> ${r.packet.branch} (target ${r.packet.target})${r.matched ? ', diff matches a run captured on the origin branch' : ''}`);
      out('next: kg change evidence sync (the change line names the new branch), then kg change gate');
      return EXIT.OK;
    } catch (e) {
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
  // <bead-commands>
  /** `kg change bead <sub>`: commands that act on the bead a packet follows (Epic knowle-d3z4522). */
  bead: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'refresh') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const sid = cliSessionId();
      const { bead, info } = await readBead(o.project, o.packet.bead.ref, sid);
      for (const l of info) err(l);
      if (!bead) { out(`B1 packet.json: bead ${o.packet.bead.ref} not found | fix: run where the background program holds the bead, or kg sync import`); return EXIT.NEGATIVE; }
      const r = refreshBead({ kgDir: o.project.kgDir, dir: o.dir, packet: o.packet, bead, set: o.set, modeFiles: o.modeFiles, sessionId: sid });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exit;
    }
    if (sub === 'write') {
      const { flags, positional } = parseFlags(rest, { file: 'string', new: 'bool', priority: 'string', session: 'string', version: 'string' });
      const ctx = requireAdopted();
      const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
      if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
      if (positional.length > 1) throw new UsageError(BEAD_WRITE_USAGE);
      const r = await runBeadWrite({
        project: ctx.project, roles: active.set.roles[active.set.set.bead], ref: positional[0], isNew: flags.new === true,
        file: typeof flags.file === 'string' ? flags.file : undefined, priority: typeof flags.priority === 'string' ? flags.priority : undefined,
        version: typeof flags.version === 'string' ? flags.version : undefined,
        sessionId: cliSessionId(typeof flags.session === 'string' ? flags.session : undefined),
      });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exit;
    }
    throw new UsageError(`usage: kg change bead refresh [--packet ID] | ${BEAD_WRITE_USAGE.replace('usage: ', '')}`);
  },
  // </bead-commands>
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
  status: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', json: 'bool', resume: 'bool' });
    const packetId = typeof flags.packet === 'string' ? flags.packet : undefined;
    // In a linked worktree: which settings file is read (JSON output keeps stdout clean, so the line goes to stderr there)
    const here = discoverProject(startDir(), true);
    const sourceLine = here ? settingsSourceLine(here) : null;
    if (sourceLine) (flags.json ? err : out)(sourceLine);
    if (flags.resume) {
      // BR-2: after a restart, list the ticked tasks that no longer hold; nothing is unticked or written
      const o = await openParsed(flags, '');
      if (typeof o === 'number') return o;
      let rd: ReturnType<typeof packetDiffHash> | null = null;
      try { rd = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* W4 staleness is then skipped */ }
      const list = resumeList(o, rd);
      if (flags.json) out(JSON.stringify({ packet: o.packet.id, resume: list }, null, 2));
      else if (!list.length) out(`resume: every ticked task of ${o.packet.id} still holds`);
      else { out(resumeHeader(list.length, o.packet.id)); for (const i of list) out(resumeLine(i)); }
      return EXIT.OK;
    }
    const r = await runLint({ root: startDir(), packetId, complete: true });
    // a branch with no packet yet is the normal first state, not a failure (Epic knowle-8fcunma): same line, exit 0
    if (r.exitCode === 2 && r.lookup === 'none' && !packetId) { for (const l of r.lines) out(l); return EXIT.OK; }
    if (r.exitCode === 2 || r.exitCode === 4) { for (const l of r.lines) out(l); return r.exitCode; }
    const o = await openPacket({ root: startDir(), packetId, check: fullTemplateCheck });
    const { slots, other } = slotStates(o, r.violations);
    if (flags.json) {
      out(JSON.stringify({ packet: o.packet.id, mode: o.packet.mode, branch: o.packet.branch, target: o.packet.target, bead: o.packet.bead, slots, other, info: r.info }, null, 2));
      return r.exitCode;
    }
    out(`Branch ${o.packet.branch} -> packet ${o.packet.id}, bead ${o.packet.bead.ref}`);
    const urgent = urgentLine(o.packet);
    if (urgent) out(urgent);
    const rl = reviewLine(o.packet);
    if (rl) out(rl);
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) out(`  ${s.n} ${s.name.padEnd(width)}${s.state}`);
    if (other) out(`  other: ${other} problems`);
    let sd: ReturnType<typeof packetDiffHash> | null = null;
    try { sd = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* lint reported X0 */ }
    const vl = verdictLine(o, sd, (await readBead(o.project, o.packet.bead.ref)).bead?.contentSha256 ?? null);
    if (vl) out(vl);
    out('Next: kg change lint --complete (lists each problem with its fix).');
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  epic: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'review') return reviewEpic(rest);
    if (sub !== 'check') throw new UsageError('usage: kg change epic check <ref> | --file F  or  kg change epic review <ref> | --file F [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...');
    const { flags, positional } = parseFlags(rest, { file: 'string' });
    const ref = positional[0];
    if (!ref && typeof flags.file !== 'string') throw new UsageError('usage: kg change epic check <ref> | --file F');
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
    }
    const v = checkEpic(set, text, label, project.workDir, { requireTitle: typeof flags.file === 'string', prefix: projectRefPrefix(project.kgDir) });
    for (const x of v) out(formatViolation(x));
    if (v.length) return EXIT.NEGATIVE;
    out(`ok: ${label} passes the Epic roles of ${set.set.name} v${set.set.version}`);
    return EXIT.OK;
  },
  coverage: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'new') return coverageNew(rest);
    if (sub !== 'check' && sub !== 'review') throw new UsageError(COVERAGE_USAGE);
    return coverageCommand(sub, rest);
  },
  output: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'review') throw new UsageError('usage: kg change output review [--file F] [--bead REF | --epic-file F] [--packet ID] [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...');
    return reviewOutput(rest);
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
  todo: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'sync') throw new UsageError('usage: kg change todo sync [--packet ID] [--session ID]');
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
    if (positional.length !== 1) throw new UsageError('usage: kg change tick <T-id> [--undo] [--packet ID] [--session ID]');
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
    const { flags } = parseFlags(args, { packet: 'string', reason: 'string', session: 'string', epic: 'string' });
    if (typeof flags.reason !== 'string' || !flags.reason.trim()) throw new UsageError('usage: kg change abandon [--packet ID | --epic REF] --reason TEXT [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    if (typeof flags.epic === 'string') {
      // the way out with no state/pr/<id>/ on this machine: drops the Epic's open steps only
      if (flags.packet !== undefined) throw new UsageError('--epic and --packet exclude each other');
      const { project } = requireAdopted();
      const known = briefsFromSync(project.kgDir).map(b => b.ref);
      const epicRef = known.includes(flags.epic) ? flags.epic : known.find(r => r.endsWith(`-${flags.epic}`)) ?? flags.epic;
      const refusal = dropRefusal(project.kgDir, epicRef, flags.session);
      if (refusal) { out(refusal); return EXIT.USAGE; }
      const r = await abandonEpic(project, { epic: flags.epic, sessionId: sid, reason: flags.reason.trim() });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exitCode;
    }
    const o = await open(flags); if (typeof o === 'number') return o;
    const refusal = dropRefusal(o.project.kgDir, o.packet.bead.ref, flags.session);
    if (refusal) { out(refusal); return EXIT.USAGE; }
    const r = await abandonPacket(o, { sessionId: sid, reason: flags.reason.trim() });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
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
  list: async (args) => {
    const { flags } = parseFlags(args, { bead: 'string', json: 'bool' });
    const { project, settings } = requireAdopted();
    const a = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    const rows = listRows(project.kgDir, { beadSlot: a.set?.set.bead ?? null, bead: typeof flags.bead === 'string' ? flags.bead : undefined });
    if (flags.json) { out(JSON.stringify({ packets: rows }, null, 2)); return EXIT.OK; }
    if (!rows.length) { out('no packets on this machine'); return EXIT.OK; }
    for (const r of rows) out(formatRow(r));
    return EXIT.OK;
  },
  ...approvalHandlers({ out, err, UsageError, parseFlags, requireAdopted, open, cliSessionId, rootSessionOf }),
  // </pr-commands>
};
/** The layer flag (default --local), the project (null outside one) and the positional words of `kg settings set|unset`. */
function settingsTarget(args: string[]): { layer: WriteLayer; project: ProjectInfo | null; positional: string[] } {
  const { flags, positional } = parseFlags(args, { local: 'bool', shared: 'bool', user: 'bool' });
  const named = WRITE_LAYERS.filter(l => flags[l]);
  if (named.length > 1) throw new UsageError(`pick one layer, not ${named.map(l => `--${l}`).join(' and ')}`);
  return { layer: named[0] ?? 'local', project: discoverProject(startDir()), positional };
}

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
  // </settings-commands>
};

/**
 * The usage line of each subcommand, for `--help` (Epic knowle-gmk6t27, item bf). The text of a subcommand's own usage error
 * where it has one; the others list their flags. A subcommand with its own subcommands prints them all on one line.
 */
const SUBCOMMAND_USAGE: Record<string, Record<string, string>> = {
  change: {
    abandon: 'usage: kg change abandon [--packet ID | --epic REF] --reason TEXT [--session ID]',
    bead: `usage: kg change bead refresh [--packet ID] | ${BEAD_WRITE_USAGE.replace('usage: ', '')}`,
    coverage: COVERAGE_USAGE,
    'diff-hash': 'usage: kg change diff-hash [--base REF] [--head REF]',
    epic: 'usage: kg change epic check <ref> | --file F  or  kg change epic review <ref> | --file F [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...',
    evidence: 'usage: kg change evidence run [--row IDS] [--allow-dirty] [--old-code] [--packet ID] -- CMD... | manual --row IDS [--packet ID] | rerun [--packet ID] | attach --row IDS --steps "<replay steps>" [--old-code] [--packet ID] <file> | detach <record id> [--packet ID] | retire <record id> --reason TEXT [--packet ID] | sync [--packet ID] | show [--row IDS] [--packet ID]',
    export: 'usage: kg change export [--url ADDRESS] [--draft]',
    feedback: 'usage: kg change feedback <file> [--mark KEYS] [--json] [--packet ID]',
    gate: 'usage: kg change gate [--packet ID] [--branch B] [--hook [--no-handoff]] [--json]',
    lint: 'usage: kg change lint [--packet ID] [--complete | --planning] [--json]',
    list: 'usage: kg change list [--bead REF] [--json]',
    modules: 'usage: kg change modules --diff | --paths P... [--json]',
    new: 'usage: kg change new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--grounding used|empty|unavailable] [--short | --urgent] [--review agent --author-model M]',
    output: 'usage: kg change output review [--file F] [--bead REF | --epic-file F] [--packet ID] [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...',
    rebind: 'usage: kg change rebind --branch B [--target T] [--packet ID]',
    review: "usage: kg change review --person [--packet ID]  (records the person's one review of an urgent packet)",
    setup: 'usage: kg change setup [--check]',
    stamp: 'usage: kg change stamp <SLOT> [--producer person] [--model M] [--packet ID]',
    status: 'usage: kg change status [--packet ID] [--json] [--resume]',
    templates: 'usage: kg change templates init [--force] | check [--dir D] | show [<FILE> | --json | --short]',
    tick: 'usage: kg change tick <T-id> [--undo] [--packet ID] [--session ID]',
    todo: 'usage: kg change todo sync [--packet ID] [--session ID]',
    validate: 'usage: kg change validate [--packet ID] [--runner NAME] [--base REF] [--print-prompt FILE]',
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
