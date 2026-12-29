/**
 * The helpers two or more command files of `kg change` / `kg settings` use (spec 4.1). With src/pr/cli.ts and the files of this
 * folder, the only code under src/pr that writes to stdout / stderr; every other module returns data. Exit codes (spec 4.1): 0 ok,
 * 1 negative result, 2 usage / config / not adopted, 3 needs-review, 4 a template or a tool failed.
 */
import { discoverProject, type ProjectInfo } from '../../project.js';
import { loadSettings, projectSettingsRoots, SettingsError, type LoadedSettings } from '../settings.js';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { fullTemplateCheck } from '../lint.js';
import { openPacket, OpenError, type Opened } from '../packet-store.js';
import { cliSessionId, resolveRoot } from '../../session-store.js';
import { sideSyncSteps } from '../steps.js';

/** The root of a session through the dictionary; the id itself when the dictionary cannot say. */
export function rootSessionOf(sessionId: string): string {
  if (!sessionId) return '';
  try { return resolveRoot(sessionId); } catch { return sessionId; }
}

export const EXIT ={ OK: 0, NEGATIVE: 1, USAGE: 2, NEEDS_REVIEW: 3, TOOL: 4 } as const;

export function out(line = ''): void { process.stdout.write(`${line}\n`); }

/** The F lines this process has printed: a command that reads the settings twice says each finding once. */
const said = new Set<string>();

export function err(line: string): void {
  if (/^F\d /.test(line)) { if (said.has(line)) return; said.add(line); }
  process.stderr.write(`${line}\n`);
}

/**
 * The folder project discovery starts from for a command typed in a shell: the current folder (dogfood item 46). Claude Code sets
 * CLAUDE_PROJECT_DIR for hook processes only, at the session's start folder; a shell that exports or inherits it would bind
 * `kg pr new` in a worktree to the main checkout's branch. The hook entry (`gate --hook`) uses its input `cwd` (see hookStartDir).
 */
export function startDir(): string {
  return process.cwd();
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

/** openPacket for the cwd; prints notes; OpenError -> its lines and exit code. */
export async function open(flags: Record<string, string | boolean>): Promise<Opened | number> {
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.notes) err(l); for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}

/** openPacket with the parsed model (the step beads need the tasks). */
export async function openParsed(flags: Record<string, string | boolean>, sessionId: string): Promise<Opened | number> {
  try {
    const o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId });
    for (const n of o.notes) err(n);
    return o;
  } catch (e) {
    if (e instanceof OpenError) { for (const l of e.notes) err(l); for (const l of e.lines) out(l); return e.exitCode; }
    throw e;
  }
}

/** After lint and evidence sync (decision 6c0e065f): project the tasks into step beads; stderr only, the exit code is the command's. */
export async function stepsAfter(flags: Record<string, string | boolean>): Promise<void> {
  const sid = cliSessionId();
  let o: Opened;
  try { o = await openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId: sid }); }
  catch { return; /* the command itself already said why the packet cannot be read */ }
  const r = await sideSyncSteps(o, sid);
  for (const l of [...r.lines, ...r.info]) err(l);
}

export function readTextFile(file: string): string {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) throw new UsageError(`${file} does not exist`);
  return readFileSync(path, 'utf-8');
}

/**
 * Epic knowle-t9aqmft BR-6: every `--answer P<n>=<text>` and, since the review rulings, every `--rule P<n>=<decision id>` (both repeatable,
 * so taken out before the flag parser, which keeps the last value of a flag).
 */
export function takeAnswers(args: string[]): { rest: string[]; answers: Record<string, string>; rulings: Record<string, string> } {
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

export type Handler = (args: string[]) => Promise<number>;
