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
import { homedir } from 'os';
import { CHECKER_ROLES, OLD_NAMES, PR_DEFAULTS, roleKey } from './config.js';
import { git } from './diff-hash.js';
import { launcherReport } from './runner.js';
import { loadSettings, getSetting, SOURCE_OF, type LoadedSettings } from './settings.js';
import { activeTemplateSet, loadTemplateSet, shippedTemplatesDir, PROJECT_TEMPLATES_REL, type TemplateSet } from './templates.js';
import { fullTemplateCheck } from './lint.js';

export interface SetupResult {
  settingsPath: string; wroteSection: boolean; removedDisabled: boolean;
  /** Lines to print after the pr-section line: renames, fills and notes (Epic knowle-8n6fcpe, BR-12, BR-16). */
  messages: string[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function readObj(path: string): Obj | null {
  if (!existsSync(path)) return null;
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf-8'));
  if (!isObj(parsed)) throw new Error(`${path} is not a JSON object`);
  return parsed;
}

/** The value at a dotted path below `root`, and whether it is there. */
function getAt(root: Obj, path: string[]): { has: boolean; value?: unknown } {
  let cur: unknown = root;
  for (const p of path) { if (!isObj(cur) || !(p in cur)) return { has: false }; cur = cur[p]; }
  return { has: true, value: cur };
}
function setAt(root: Obj, path: string[], value: unknown): void {
  let cur = root;
  for (const p of path.slice(0, -1)) { if (!isObj(cur[p])) cur[p] = {}; cur = cur[p] as Obj; }
  cur[path[path.length - 1]] = value;
}
/** Remove the leaf, then the objects it leaves empty, `runners` and the section itself excepted. */
function removeAt(root: Obj, path: string[]): void {
  const chain: Obj[] = [root];
  for (const p of path.slice(0, -1)) chain.push(chain[chain.length - 1][p] as Obj);
  delete chain[chain.length - 1][path[path.length - 1]];
  for (let i = chain.length - 1; i >= 1; i--) {
    if (Object.keys(chain[i]).length === 0 && path[i - 1] !== 'runners') delete chain[i - 1][path[i - 1]]; else break;
  }
}
const sub = (key: string): string[] => key.split('.').slice(1); // a `pr.` key, below the pr section

/** The old names of a `pr` object read as the new ones, in place (the same rule as the reader: the new key wins); a retired key is removed. */
function renameOldChecker(pr: Obj): { renamed: boolean; retired: string[] } {
  let renamed = false;
  const retired: string[] = [];
  for (const [old, news] of Object.entries(OLD_NAMES)) {
    const at = getAt(pr, sub(old));
    if (!at.has) continue;
    for (const nk of news) if (!getAt(pr, sub(nk)).has) setAt(pr, sub(nk), at.value);
    removeAt(pr, sub(old));
    if (news.length) renamed = true; else retired.push(old);
  }
  return { renamed, retired };
}

const removedLine = (key: string, file: string): string => `removed ${key} (no longer used) from .knowledge-graph/${file}`;

/** Every `pr.<role>.<field>` of the three blocks with its built-in value. */
function checkerFields(): Array<{ key: string; path: string[]; value: unknown }> {
  const out: Array<{ key: string; path: string[]; value: unknown }> = [];
  for (const role of CHECKER_ROLES) for (const [field, value] of Object.entries(PR_DEFAULTS[role])) out.push({ key: roleKey(role, field), path: [role, field], value });
  return out;
}

/** The checker fields the user file sets, under a new or an old name (only read, never written). */
function userSetFields(userFile: string): Set<string> {
  const set = new Set<string>();
  try {
    const u = readObj(userFile);
    if (!u || !isObj(u.pr)) return set;
    for (const f of checkerFields()) if (getAt(u.pr, f.path).has) set.add(f.key);
    for (const [old, news] of Object.entries(OLD_NAMES)) if (getAt(u.pr, sub(old)).has) for (const nk of news) set.add(nk);
  } catch { /* an unreadable user file masks nothing we can name */ }
  return set;
}

export function setupSettings(projectRoot: string, o: { userFile?: string } = {}): SetupResult {
  const settingsPath = join(projectRoot, '.knowledge-graph', 'settings.json');
  const localPath = join(projectRoot, '.knowledge-graph', 'settings.local.json');
  const obj: Obj = readObj(settingsPath) ?? {}; // a shared file that does not parse throws here, before anything is written
  let wroteSection = false;
  let removedDisabled = false;
  let renamed = false;
  let retired: string[] = [];
  const filled: string[] = [];
  let changed = false;
  if (!isObj(obj.pr)) {
    obj.pr = JSON.parse(JSON.stringify(PR_DEFAULTS));
    wroteSection = true;
    changed = true;
    for (const f of checkerFields()) filled.push(f.key);
  } else {
    const pr = obj.pr as Obj;
    if (pr.enabled === false) {
      // a disabled section counts as missing (settings.adopted): repair it instead of leaving a dead end
      delete pr.enabled;
      removedDisabled = true;
      changed = true;
    }
    const old = renameOldChecker(pr);
    ({ renamed, retired } = old);
    if (renamed || retired.length) changed = true;
    for (const f of checkerFields()) {
      if (getAt(pr, f.path).has) continue;
      setAt(pr, f.path, f.value);
      filled.push(f.key);
      changed = true;
    }
  }
  if (changed) writeFileSync(settingsPath, `${JSON.stringify(obj, null, 2)}\n`);
  const messages: string[] = retired.map(k => `${removedLine(k, 'settings.json')}; commit it`);
  if (!wroteSection && renamed) messages.push('renamed the old checker settings in .knowledge-graph/settings.json; commit it');
  else if (!wroteSection && filled.length) messages.push('filled the missing checker settings in .knowledge-graph/settings.json; commit it');
  // the local file: only the old names are renamed or removed; a file that does not parse is left as it is
  try {
    const local = readObj(localPath);
    if (local && isObj(local.pr)) {
      const old = renameOldChecker(local.pr);
      if (old.renamed || old.retired.length) {
        writeFileSync(localPath, `${JSON.stringify(local, null, 2)}\n`);
        messages.push(...old.retired.map(k => removedLine(k, 'settings.local.json')));
        if (old.renamed) messages.push('renamed the old checker settings in .knowledge-graph/settings.local.json');
      }
    }
  } catch { /* left untouched */ }
  if (filled.length) {
    const masked = userSetFields(o.userFile ?? join(homedir(), '.knowledge-graph', 'knowledge.json'));
    for (const key of filled) {
      if (masked.has(key)) messages.push(`note: ${SOURCE_OF.user} sets ${key}, which the shared file now sets too, so it is no longer used | fix: move it to .knowledge-graph/settings.local.json`);
    }
  }
  ensureGitignoreEntries(projectRoot);
  return { settingsPath, wroteSection, removedDisabled, messages };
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

/**
 * The line a project without the change-flow section prints. In a worktree whose branch was made before the section existed,
 * the main folder may hold it already: then `kg init` is not the way out, merging or rebasing the target is.
 */
export function flowMissingLine(project: { projectDir: string }, branch: string | null, deps: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const plain = 'change flow missing: run kg init';
  try {
    const main = loadSettings({ projectRoot: project.projectDir, sharedRoot: project.projectDir, userFile: deps.userFile, env: deps.env });
    if (!main.adopted) return plain;
    return `change flow missing on ${branch ?? 'this branch'}: the branch was made before .knowledge-graph/settings.json held the change-flow section | fix: merge or rebase ${String(getSetting(main, 'pr.target_branch'))} into it`;
  } catch { return plain; }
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

/** A project's own copy keeps its checker texts when the shipped ones gain a rule: name each difference (information only). */
function checkerTextLines(own: TemplateSet): CheckLine[] {
  const shipped = loadTemplateSet(shippedTemplatesDir(), 'shipped').set;
  if (!shipped) return [];
  return ([['review', 'review'], ['validate', 'validation']] as const).flatMap(([step, what]): CheckLine[] => {
    const name = own.set.step_prompts[step];
    if (own.texts[name] === shipped.texts[shipped.set.step_prompts[step]]) return [];
    return [{ status: 'info', text: `${PROJECT_TEMPLATES_REL}/${name}.md differs from the shipped text, so this project may miss newer ${what} rules | fix: kg change templates init --force (replaces every file of the copy, keeps the old copy aside), put your own edits back, commit` }];
  });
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
      if (a.source === 'project') lines.push(...checkerTextLines(a.set));
      for (const l of a.info.filter(x => x.startsWith('info: pr.gate.modes'))) lines.push({ status: 'info', text: l });
    } else for (const l of a.k1) lines.push({ status: 'fail', text: l });
  }
  return lines;
}
