/** `kg pr status` (spec 4.1, 4.3): the packet's state slot by slot, folded from lint --complete. */
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import { policyOf } from './config.js';
import type { Opened, PacketJson } from './packet-store.js';
import { currentBranch, findPacket, openPacket, PacketLookupError } from './packet-store.js';
import { runLint, fullTemplateCheck, type Violation } from './lint.js';
import { discoverProject, type ProjectInfo } from '../project.js';
import { loadSettings, getSetting, projectSettingsRoots, flatten, SOURCE_OF, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type TemplateSet } from './templates.js';
import { readPacketTodo, nextReadyStep } from './steps.js';
import { flowRequired, FLOW_MISSING_LINE } from './setup.js';

export interface SlotState { n: number; name: string; state: string; problems: number }

/** U2: where to go next (a local read of the packet's TODO.md): the line of the first task that can start, or null. */
export function nextStepLine(kgDir: string, projectDir: string, packet: Pick<PacketJson, 'id' | 'bead'>): string | null {
  const todo = readPacketTodo(kgDir, projectDir, packet.id);
  const next = todo ? nextReadyStep(todo) : null;
  if (!next) return null;
  const ref = `${packet.bead.ref}/${packet.id}/${next.tid}`;
  return `Next ready step: ${ref} ${next.text} | anchor it: state_set_context {current_issue: "${ref}"} (kg change todo sync first if the step bead is missing)`;
}

export function slotStates(o: Pick<Opened, 'set' | 'modeFiles'>, violations: Violation[]): { slots: SlotState[]; other: number } {
  const bead = o.set.set.bead;
  const used = new Set<Violation>();
  const slots = o.modeFiles.map((name, i) => {
    const lbl = `${name}.md`;
    const mine = violations.filter(v => v.file === lbl || (name === bead && ((v.file === 'packet.json' && /^B[134]$/.test(v.rule)) || v.file.startsWith('bead '))));
    mine.forEach(v => used.add(v));
    const missing = mine.some(v => v.rule === 'P1' || v.rule === 'B1');
    return { n: i + 1, name, state: missing ? 'missing' : mine.length ? `${mine.length} problems` : 'ok', problems: mine.length };
  });
  return { slots, other: violations.filter(v => !used.has(v)).length };
}

/**
 * The one line `kg change status` and `kg doctor` print in a linked worktree whose own settings.json holds other values than
 * the main checkout's, which is the one in force. Null in the main checkout, without a copy, with equal values (spaces and
 * the order of keys do not count), and when the main checkout's file does not parse (the command itself reports that).
 */
export function settingsSourceLine(project: ProjectInfo): string | null {
  if (project.workDir === project.projectDir) return null;
  const copyFile = join(project.workDir, SOURCE_OF.shared);
  if (!existsSync(copyFile)) return null;
  const mainFile = join(project.projectDir, SOURCE_OF.shared);
  const parsed = (f: string): Record<string, unknown> | null => {
    try { const v: unknown = JSON.parse(readFileSync(f, 'utf-8')); return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
  };
  const copy = parsed(copyFile);
  let line = `settings: no shared file in ${join(project.projectDir, '.knowledge-graph')} (defaults used); this worktree's own copy does not count`;
  if (existsSync(mainFile)) {
    const main = parsed(mainFile);
    if (!main || (copy && isDeepStrictEqual(main, copy))) return null;
    line = `settings: from ${mainFile}; this worktree's own copy differs and does not count`;
  }
  const only = copy ? stricterOnlyIn(copy, project) : [];
  return only.length ? `${line}; only the copy says: ${only.join(', ')}` : line;
}

/** `key value` for each key that only ever gets stricter, where the copy holds the strictest value and the value in force does not. */
function stricterOnlyIn(copy: Record<string, unknown>, project: ProjectInfo): string[] {
  let inForce: LoadedSettings;
  try { inForce = loadSettings(projectSettingsRoots(project)); } catch { return []; }
  return [...flatten(copy)].flatMap(([key, value]) => {
    const policy = policyOf(key);
    const strictest = policy === 'owner_only' ? 'owner' : policy === 'stricter_only' ? true : undefined;
    return strictest !== undefined && value === strictest && getSetting(inForce, key) !== strictest ? [`${key} ${JSON.stringify(value)}`] : [];
  }).sort();
}

export const WORK_HEADING = '## Work packet';
/** `kg prime` and `kg doctor` say so when the project has not adopted the PR flow (dogfood item 7): one line, the command that turns it on. */
export const PR_FLOW_OFF_LINE = 'change flow is off here (no pr section in .knowledge-graph/settings.json) | to turn it on: kg init';
export const PRIME_HEADING = '## Work packet (needed before a ready MR/PR)';

/** Spec 4.3a: the rule, from the modes and the set's bead name (no slot name in code, PR5). */
export function ruleLine(set: TemplateSet, modes: Record<string, string[]>): string {
  const bead = set.set.bead;
  const parts = Object.entries(modes).map(([m, files]) => (files.includes(bead)
    ? `${m}: ${files.map(f => (f === bead ? `${f} (the KG bead)` : f)).join(', ')}`
    : `${m}: a bead and ${files.join(', ')}`));
  return `Rule: ${parts.join('; ')}.`;
}

/** AC-5 (Epic knowle-0579qjm): the one line an urgent packet adds to `kg pr status` and `kg prime`; null for any other packet. */
export function urgentLine(packet: Pick<PacketJson, 'urgent' | 'review'>): string | null {
  if (!packet.urgent) return null;
  return packet.review ? `urgent: one review before merge, recorded ${packet.review.at} (kg change gate checks it still covers the change)` : 'urgent: one review before merge, not yet recorded';
}

/** AC-6 (Epic knowle-mpwa6d9): the one line of an autonomy packet in `kg pr status`, `kg prime` and `kg pr export`; null for any other packet. */
export function reviewLine(packet: Pick<PacketJson, 'review_mode'>): string | null {
  return packet.review_mode === 'agent' ? 'Review: agent (extra checks: validation is required, rules V4 and V5)' : null;
}

export interface PrimeBlock { lines: string[]; beadRef: string | null; packetId?: string }

/** The `kg prime` block (spec 4.3a): no daemon, silent unless the shared settings have a pr section. */
export async function primeBlock(root: string, o: { userFile?: string; env?: NodeJS.ProcessEnv; skipNextStep?: boolean; project?: ProjectInfo } = {}): Promise<PrimeBlock> {
  const project = o.project ?? discoverProject(root); // `project`: the session's KG with the edit folder as workDir (a worktree that holds no project folder of its own)
  if (!project) return { lines: [], beadRef: null };
  let settings: LoadedSettings;
  try { settings = loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env }); }
  catch { return { lines: [], beadRef: null }; }
  const required = flowRequired(project.projectDir); // U5a [H1]: the new prime lines only where kg-work is recorded
  if (!settings.adopted) return required ? { lines: [WORK_HEADING, FLOW_MISSING_LINE], beadRef: null } : { lines: [PR_FLOW_OFF_LINE], beadRef: null };
  const lines = [required ? WORK_HEADING : PRIME_HEADING];
  if (settings.findings.some(f => f.fatal)) { lines.push('settings refused | fix: kg change setup --check'); return { lines, beadRef: null }; }
  const dir = project.projectDir;
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(dir, modesSetting, fullTemplateCheck);
  if (!active.set) { lines.push(...active.k1.slice(0, 1)); return { lines, beadRef: null }; }
  lines.push(ruleLine(active.set, effectiveModes(active.set, modesSetting)));
  const branch = currentBranch(project.workDir);
  const onTarget = !branch || branch === String(getSetting(settings, 'pr.target_branch'));
  if (onTarget && required) { lines.push('no packet: open one before writing code (a branch, a bead, kg change new)'); return { lines, beadRef: null }; }
  if (onTarget) return { lines, beadRef: null };
  let packet;
  try { packet = findPacket(project.kgDir, project.workDir, { branch }).packet; }
  catch (e) {
    lines.push(e instanceof PacketLookupError && e.kind === 'none' ? (required ? 'no packet: open one before writing code (a branch, a bead, kg change new)' : `Branch ${branch} has no packet. Start with the kg-work skill.`) : `packet: ${(e as Error).message}`);
    return { lines, beadRef: null };
  }
  lines.push(`Branch ${branch} -> packet ${packet.id}, bead ${packet.bead.ref}`);
  const urgent = urgentLine(packet);
  if (urgent) lines.push(urgent);
  const rl = reviewLine(packet);
  if (rl) lines.push(rl);
  // the anchored step's own line replaces this one
  const step = o.skipNextStep ? null : nextStepLine(project.kgDir, dir, packet);
  if (step) lines.push(step);
  // the diff is the edit folder's: lint where the branch is checked out when that folder holds the project (a worktree tracks it)
  const lintRoot = project.workDir !== dir && discoverProject(project.workDir, true) ? project.workDir : dir;
  const lint = await runLint({ root: lintRoot, branch, complete: true, sessionId: '', userFile: o.userFile, env: o.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) lines.push(...lint.lines.slice(0, 1));
  else {
    const opened = await openPacket({ root: lintRoot, branch, sessionId: '', userFile: o.userFile, env: o.env, check: fullTemplateCheck });
    const { slots } = slotStates(opened, lint.violations);
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) lines.push(`  ${s.n} ${s.name.padEnd(width)}${s.state}`);
  }
  lines.push('Next: kg change gate (lists each problem with its fix). Skill: kg-work.');
  return { lines, beadRef: packet.bead.ref, packetId: packet.id };
}
