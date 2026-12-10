/** `kg pr status` (spec 4.1, 4.3): the packet's state slot by slot, folded from lint --complete. */
import type { Opened } from './packet-store.js';
import { currentBranch, findPacket, openPacket, PacketLookupError } from './packet-store.js';
import { runLint, fullTemplateCheck, type Violation } from './lint.js';
import { discoverProject } from '../project.js';
import { loadSettings, getSetting, type LoadedSettings } from './settings.js';
import { activeTemplateSet, effectiveModes, type TemplateSet } from './templates.js';
import { readBead, approvalLabel } from './bead.js';
import { readPacketTodo, nextReadyStep } from './steps.js';
import { listSessions, type SessionRecord } from '../session-store.js';

export interface SlotState { n: number; name: string; state: string; problems: number }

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

export const PRIME_HEADING = '## PR packet (needed before a ready MR/PR)';

/** Spec 4.3a: the rule, from the modes and the set's bead name (no slot name in code, PR5). */
export function ruleLine(set: TemplateSet, modes: Record<string, string[]>): string {
  const bead = set.set.bead;
  const parts = Object.entries(modes).map(([m, files]) => (files.includes(bead)
    ? `${m}: ${files.map(f => (f === bead ? `${f} (an approved KG bead)` : f)).join(', ')}`
    : `${m}: a bead and ${files.join(', ')}`));
  return `Rule: ${parts.join('; ')}.`;
}

export interface PrimeBlock { lines: string[]; beadRef: string | null }

/** The `kg prime` block (spec 4.3a): no daemon, silent unless the shared settings have a pr section. */
export async function primeBlock(root: string, o: { userFile?: string; env?: NodeJS.ProcessEnv; skipNextStep?: boolean } = {}): Promise<PrimeBlock> {
  const project = discoverProject(root);
  if (!project) return { lines: [], beadRef: null };
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, userFile: o.userFile, env: o.env }); }
  catch { return { lines: [], beadRef: null }; }
  if (!settings.adopted) return { lines: [], beadRef: null };
  const lines = [PRIME_HEADING];
  if (settings.findings.some(f => f.fatal)) { lines.push('settings refused | fix: kg pr setup --check'); return { lines, beadRef: null }; }
  const dir = project.projectDir;
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(dir, modesSetting, fullTemplateCheck);
  if (!active.set) { lines.push(...active.k1.slice(0, 1)); return { lines, beadRef: null }; }
  lines.push(ruleLine(active.set, effectiveModes(active.set, modesSetting)));
  const branch = currentBranch(dir);
  if (!branch || branch === String(getSetting(settings, 'pr.target_branch'))) return { lines, beadRef: null };
  let packet;
  try { packet = findPacket(project.kgDir, dir, { branch }).packet; }
  catch (e) {
    lines.push(e instanceof PacketLookupError && e.kind === 'none' ? `Branch ${branch} has no packet. Start with the kg-pr-flow skill.` : `packet: ${(e as Error).message}`);
    return { lines, beadRef: null };
  }
  lines.push(`Branch ${branch} -> packet ${packet.id}, bead ${packet.bead.ref}`);
  // U2: where to go next (a local read of the packet's TODO.md); the anchored step's own line replaces it.
  const todo = o.skipNextStep || packet.mode !== 'full' ? null : readPacketTodo(project.kgDir, dir, packet.id);
  const next = todo ? nextReadyStep(todo) : null;
  if (next) { const ref = `${packet.bead.ref}/${packet.id}/${next.tid}`; lines.push(`Next ready step: ${ref} ${next.text} | anchor it: state_set_context {current_issue: "${ref}"} (kg pr todo sync first if the step bead is missing)`); }
  const lint = await runLint({ root: dir, branch, complete: true, sessionId: '', userFile: o.userFile, env: o.env });
  if (lint.exitCode === 2 || lint.exitCode === 4) lines.push(...lint.lines.slice(0, 1));
  else {
    const opened = await openPacket({ root: dir, branch, sessionId: '', userFile: o.userFile, env: o.env, check: fullTemplateCheck });
    const { slots } = slotStates(opened, lint.violations);
    const bead = packet.mode === 'full' ? (await readBead(project, packet.bead.ref, '')).bead : null;
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) {
      const state = s.name === opened.set.set.bead && bead ? `${s.state}, ${approvalLabel(bead)}` : s.state;
      lines.push(`  ${s.n} ${s.name.padEnd(width)}${state}`);
    }
  }
  lines.push('Next: kg pr gate (lists each problem with its fix). Skill: kg-pr-flow.');
  return { lines, beadRef: packet.bead.ref };
}

/** Spec 4.1: the line a person copies; the session is this project's newest in the session dictionary. */
export function approveLine(ref: string, projectDir: string, sessions: SessionRecord[] = listSessions()): string {
  const s = sessions.find(r => r.project_dir === projectDir);
  return `To approve, at a terminal: kg pr approve ${ref} --session ${s?.id ?? '<session id>'}`;
}
