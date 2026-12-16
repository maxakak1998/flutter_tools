/**
 * `kg pr setup` (spec 4.2), step 1 only in sub-project 2: write the shared `pr`
 * section when the shared file has none, and add `.knowledge-graph/settings.local.json`
 * to `.gitignore` through ensureGitignoreEntries. No local file is created.
 * Sub-project 3: --check (kg pr remove was cut in U5a; the skill copy went in U6: kg init installs kg-work).
 */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ensureGitignoreEntries } from '../project.js';
import { readInstalled } from '../artifacts.js';
import { PR_DEFAULTS } from './config.js';
import { git } from './diff-hash.js';
import { launcherReport } from './runner.js';
import { loadSettings, getSetting, SOURCE_OF, type LoadedSettings } from './settings.js';
import { activeTemplateSet } from './templates.js';
import { fullTemplateCheck } from './lint.js';

export interface SetupResult { settingsPath: string; wroteSection: boolean; removedDisabled: boolean }

export function setupSettings(projectRoot: string): SetupResult {
  const settingsPath = join(projectRoot, '.knowledge-graph', 'settings.json');
  let obj: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    const parsed: unknown = JSON.parse(readFileSync(settingsPath, 'utf-8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${settingsPath} is not a JSON object`);
    obj = parsed as Record<string, unknown>;
  }
  let wroteSection = false;
  let removedDisabled = false;
  if (!(typeof obj.pr === 'object' && obj.pr !== null)) {
    obj.pr = JSON.parse(JSON.stringify(PR_DEFAULTS));
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    wroteSection = true;
  } else if ((obj.pr as Record<string, unknown>).enabled === false) {
    // a disabled section counts as missing (settings.adopted): repair it instead of leaving a dead end
    delete (obj.pr as Record<string, unknown>).enabled;
    writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
    removedDisabled = true;
  }
  ensureGitignoreEntries(projectRoot);
  return { settingsPath, wroteSection, removedDisabled };
}

export const BLOCK_BEGIN = '<!-- kg-pr-flow:begin -->';
export const BLOCK_END = '<!-- kg-pr-flow:end -->';
/** The instruction files codex (AGENTS.md) and gemini (GEMINI.md) read from the project root (spec 4.3c). */
export const INSTRUCTION_FILES = ['AGENTS.md', 'GEMINI.md'];

/** The PR-flow rule for an agent with no kg hook (spec 4.3c). ASCII, no Claude Code skill: those agents have none of ours. */
export function instructionBlock(): string {
  return [
    BLOCK_BEGIN,
    '## KG change flow (written by `kg change setup`; text between the markers is overwritten)',
    'Every change goes through a work packet: the files of the project template set (`kg change status` lists them slot by slot), one of them an approved KG bead.',
    'This agent has no kg hook, so run the checks yourself:',
    '- Start with `kg change status`. No packet on your branch: `kg change new <slug> --bead <ref>`.',
    '- While you work: `kg change lint`; prove each task with `kg change evidence run --row <ids> -- <command>`, then `kg change tick T-x`.',
    '- Before you hand over, `kg change lint --complete` and `kg change gate` must both exit 0.',
    '- Every commit for the bead ends with the trailer `Refs: <bead ref>`.',
    '- Packet files stay on this machine; never commit or push them.',
    BLOCK_END,
  ].join('\n');
}

type BlockState = { kind: 'missing' } | { kind: 'none' } | { kind: 'broken' } | { kind: 'found'; start: number; end: number };

function findBlock(path: string): BlockState & { text?: string } {
  if (!existsSync(path)) return { kind: 'missing' };
  const text = readFileSync(path, 'utf-8');
  const a = text.indexOf(BLOCK_BEGIN);
  if (a < 0) return { kind: 'none', text };
  const b = text.indexOf(BLOCK_END, a);
  if (b < 0) return { kind: 'broken', text };
  return { kind: 'found', start: a, end: b + BLOCK_END.length, text };
}

export interface InstructionResult { file: string; action: 'created' | 'replaced' | 'appended' | 'unchanged' }

/**
 * Write the block into AGENTS.md and GEMINI.md (BR-6): a missing file is created, a file with the markers gets only the
 * text between them replaced, a file without them gets the block appended after a blank line. Nothing outside the
 * markers is touched, and a current block writes nothing. A begin marker with no end marker throws before any file is written.
 */
export function setupInstructionFiles(projectRoot: string): InstructionResult[] {
  const block = instructionBlock();
  const states = INSTRUCTION_FILES.map(f => ({ f, path: join(projectRoot, f), st: findBlock(join(projectRoot, f)) }));
  for (const x of states) if (x.st.kind === 'broken') throw new Error(`${x.f} has ${BLOCK_BEGIN} but no ${BLOCK_END} | fix: add the end marker, or delete the begin marker line, then run kg change setup again`);
  return states.map(({ f, path, st }): InstructionResult => {
    if (st.kind === 'missing') { writeFileSync(path, `${block}\n`); return { file: f, action: 'created' }; }
    const text = st.text ?? '';
    if (st.kind === 'found') {
      if (text.slice(st.start, st.end) === block) return { file: f, action: 'unchanged' };
      writeFileSync(path, `${text.slice(0, st.start)}${block}${text.slice(st.end)}`);
      return { file: f, action: 'replaced' };
    }
    const lead = text.length === 0 ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    writeFileSync(path, `${text}${lead}${block}\n`);
    return { file: f, action: 'appended' };
  });
}

/** `kg pr setup --check`: one line per instruction file. */
export function instructionCheck(projectRoot: string): CheckLine[] {
  const block = instructionBlock();
  return INSTRUCTION_FILES.map((f): CheckLine => {
    const st = findBlock(join(projectRoot, f));
    if (st.kind === 'missing') return { status: 'fail', text: `${f} is missing | fix: kg change setup` };
    if (st.kind === 'none') return { status: 'fail', text: `${f} has no change-flow block | fix: kg change setup` };
    if (st.kind === 'broken') return { status: 'fail', text: `${f} has the begin marker but no end marker | fix: add ${BLOCK_END}, then kg change setup` };
    return (st.text ?? '').slice(st.start, st.end) === block
      ? { status: 'ok', text: `${f} holds the current change-flow block` }
      : { status: 'fail', text: `${f}: the change-flow block was edited, or is from an older kg | fix: kg change setup (rewrites the text between the markers)` };
  });
}

/** The work skill whose install marks a project as one that runs the new kg init (U5a [H1]). */
export const WORK_SKILL_TARGET = '.claude/skills/kg-work/SKILL.md';

/**
 * Flow required: installed.json records the kg-work skill, i.e. a kg init of the work-loop kg ran here.
 * Everything new that blocks is conditioned on this, so a project that never ran that kg init changes nothing.
 */
export function flowRequired(projectDir: string): boolean {
  return WORK_SKILL_TARGET in readInstalled(projectDir);
}

export const GATE_HOOK_REL = '.claude/hooks/kg-pr-gate.sh';
const LOCAL_SETTINGS_REL = '.knowledge-graph/settings.local.json';

export interface CheckLine { status: 'ok' | 'fail' | 'info'; text: string }

/** One printed line: `ok: ...`, `FAIL: ...` (the canonical key, upper-cased) or `info: ...`. */
export function formatCheckLine(l: CheckLine): string {
  return `${l.status === 'fail' ? l.status.toUpperCase() : l.status}: ${l.text}`;
}

function hookCheck(projectRoot: string): CheckLine {
  if (!existsSync(join(projectRoot, GATE_HOOK_REL))) return { status: 'fail', text: `${GATE_HOOK_REL} is missing | fix: kg setup-hooks` };
  const registered = ['settings.local.json', 'settings.json'].some(f => {
    try {
      const s = JSON.parse(readFileSync(join(projectRoot, '.claude', f), 'utf-8')) as { hooks?: { PreToolUse?: { matcher?: string; hooks?: { command?: string }[] }[] } };
      return (s.hooks?.PreToolUse ?? []).some(e => e.matcher === 'Bash' && (e.hooks ?? []).some(h => String(h.command ?? '').includes(GATE_HOOK_REL)));
    } catch { return false; }
  });
  return registered
    ? { status: 'ok', text: `${GATE_HOOK_REL} is installed and registered` }
    : { status: 'fail', text: `${GATE_HOOK_REL} is not registered for Bash in .claude/settings.local.json | fix: kg setup-hooks` };
}

/** `kg pr setup --check` (spec 4.2): verify without writing. */
export function setupCheck(projectRoot: string, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): CheckLine[] {
  const lines: CheckLine[] = [];
  let settings: LoadedSettings | null = null;
  try { settings = loadSettings({ projectRoot, userFile: o.userFile, env: o.env }); }
  catch (e) { lines.push({ status: 'fail', text: `settings: ${(e as Error).message}` }); }
  if (settings) {
    for (const f of settings.findings) lines.push({ status: f.fatal ? 'fail' : 'info', text: f.message });
    // knowle-xnzgw4r: packets stay local, so the hand-over folder setting is gone; a value left in a file is only reported
    const left = getSetting(settings, 'pr.handover.dir');
    if (left !== undefined) lines.push({ status: 'info', text: `pr.handover.dir is no longer used: packets stay on this machine | fix: remove it from ${SOURCE_OF[settings.layerOf['pr.handover.dir'] ?? 'shared']}` });
    if (!settings.findings.some(f => f.fatal)) lines.push({ status: 'ok', text: 'settings parse; F1, F3 and F4 pass' });
    lines.push(settings.adopted
      ? { status: 'ok', text: 'the pr section is in .knowledge-graph/settings.json' }
      : { status: 'fail', text: 'no pr section in .knowledge-graph/settings.json | fix: kg init' });
  }
  // Spec 4.2, 5.2: each launcher on PATH, each step's runner resolved (a personal value is listed by F2 above).
  if (settings) for (const l of launcherReport(settings, { env: o.env, cwd: projectRoot, adopted: settings.adopted })) {
    lines.push({ status: l.ok ? 'ok' : 'fail', text: `${l.name}: ${l.detail}` });
  }
  lines.push(hookCheck(projectRoot));
  lines.push(...instructionCheck(projectRoot));
  lines.push(git(projectRoot, ['check-ignore', '-q', LOCAL_SETTINGS_REL]).status === 0
    ? { status: 'ok', text: `${LOCAL_SETTINGS_REL} is ignored by git` }
    : { status: 'fail', text: `${LOCAL_SETTINGS_REL} is not ignored by git | fix: kg change setup` });
  if (settings) {
    const a = activeTemplateSet(projectRoot, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    if (a.set) {
      lines.push({ status: 'ok', text: `template set ${a.set.set.name} v${a.set.set.version} (${a.source}) is valid and tracked` });
      for (const l of a.info.filter(x => x.startsWith('info: pr.gate.modes'))) lines.push({ status: 'info', text: l });
    } else for (const l of a.k1) lines.push({ status: 'fail', text: l });
  }
  return lines;
}
