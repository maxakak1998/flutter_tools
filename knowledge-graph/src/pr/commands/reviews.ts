/** Ask for a review of a planning text: `kg change epic` and `output`. */
import { existsSync, readFileSync } from 'fs';
import { join, resolve, basename } from 'path';
import { fileDeclaring, activeTemplateSet } from '../templates.js';
import { getSetting } from '../settings.js';
import { findPacket } from '../packet-store.js';
import { fullTemplateCheck, checkEpic, projectRefPrefix, formatViolation } from '../lint.js';
import { epicText } from '../render.js';
import { readBead } from '../bead.js';
import { cliSessionId } from '../../session-store.js';
import { decisionsFromDaemon, decisionsFromSync } from '../coverage.js';
import { runReview, type ReviewKind } from '../agent-review.js';
import { EXIT, out, err, UsageError, parseFlags, type ProjectContext, requireAdopted, open, readTextFile, takeAnswers, type Handler } from './shared.js';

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

export const commands: Record<string, Handler> = {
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
  output: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'review') throw new UsageError('usage: kg change output review [--file F] [--bead REF | --epic-file F] [--packet ID] [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...');
    return reviewOutput(rest);
  },
};

export const usage: Record<string, string> = {
  epic: 'usage: kg change epic check <ref> | --file F  or  kg change epic review <ref> | --file F [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...',
  output: 'usage: kg change output review [--file F] [--bead REF | --epic-file F] [--packet ID] [--runner NAME] [--answer P<n>=TEXT]... [--rule P<n>=<decision id>]...',
};
