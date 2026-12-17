/**
 * Epic knowle-jlzmnf7: the one judgement of a commit's `Refs:` trailer, used by lint rule B5 (at hand-over) and by the
 * `kg goal post-shell` hook (right after `git commit`), so the two can never name different faults for one message.
 *
 * Git credits a trailer only from the LAST paragraph of the message. `refsCase` decides from git's own parsed value
 * (`%(trailers:key=Refs,valueonly)`) and, when git credits nothing for the bead, names why from the message text:
 *   missing   (a) no Refs line names the bead
 *   not-last  (b) a Refs line names it, but another paragraph follows the one that holds it
 *   shares    (c) it is in the last paragraph and git still does not read it: it shares the paragraph with text
 *                 (text-above / text-below) or it is the whole message (subject)
 * Every fix line is editor-free: an amend, or the rebase form with GIT_SEQUENCE_EDITOR for an older commit.
 */
import { git, diffRange } from './diff-hash.js';
import { findPacket } from './packet-store.js';
import { analyzeCommand } from './hook-commands.js';
import { resolveFolder } from './gate-target.js';
import { commitIsKgDataOnly } from './lint.js';
import { loadSettings, getSetting, projectSettingsRoots } from './settings.js';
import type { ProjectInfo } from '../project.js';

export type RefsCase =
  | { kind: 'ok' }
  | { kind: 'missing' }
  | { kind: 'not-last' }
  | { kind: 'shares'; sub: 'text-above' | 'text-below' | 'subject' };

/** `git log` format for B5 and the hook: short hash, git's parsed Refs value, the whole message. */
export const LOG_FORMAT = '%h%x1f%(trailers:key=Refs,valueonly,separator=%x20)%x1f%B%x1e';
export function parseLog(stdout: string): Array<{ sha: string; refs: string; body: string }> {
  const out: Array<{ sha: string; refs: string; body: string }> = [];
  for (const rec of stdout.split('\x1e')) {
    const [sha, refs = '', body = ''] = rec.trim().split('\x1f');
    if (sha) out.push({ sha, refs, body });
  }
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when git's trailer value names the bead or one of its steps (`<ref>/...`). */
export function trailerNames(value: string, ref: string): boolean {
  return value.split(/[\s,]+/).map(w => w.replace(/[.,;:!?]+$/, '')).some(w => w === ref || w.startsWith(`${ref}/`));
}

export function refsCase(body: string, refsTrailer: string, ref: string): RefsCase {
  if (trailerNames(refsTrailer, ref)) return { kind: 'ok' };
  const lineRe = new RegExp(`^[ \\t]*Refs:.*\\b${escapeRe(ref)}(?![\\w-])`, 'i');
  const paragraphs: string[][] = [[]];
  for (const line of body.replace(/\r/g, '').trimEnd().split('\n')) {
    if (line.trim() === '') { if (paragraphs[paragraphs.length - 1].length) paragraphs.push([]); } else paragraphs[paragraphs.length - 1].push(line);
  }
  if (!paragraphs[paragraphs.length - 1].length) paragraphs.pop();
  let at = -1;
  paragraphs.forEach((p, i) => { if (p.some(l => lineRe.test(l))) at = i; });
  if (at < 0) return { kind: 'missing' };
  if (at < paragraphs.length - 1) return { kind: 'not-last' };
  const lines = paragraphs[at];
  if (at === 0 && lines.length === 1) return { kind: 'shares', sub: 'subject' };
  const j = lines.map((l, i) => (lineRe.test(l) ? i : -1)).filter(i => i >= 0).pop() as number;
  return { kind: 'shares', sub: j > 0 ? 'text-above' : 'text-below' };
}

/** The commands that rewrite `sha`: for the newest commit `amend`; for an older one the editor-free rebase around it. */
function commandsFor(sha: string, head: boolean, amend: string): string {
  if (head) return amend;
  return `GIT_SEQUENCE_EDITOR="sed -i.bak 's/^pick ${sha}/edit ${sha}/'" git rebase -i --rebase-merges ${sha}^ && ${amend} && git rebase --continue`;
}

/** Reason and fix for a case that is not ok. `it` names the Refs line in the text ("it" in the hook, "the Refs: line" in B5). */
export function describeCase(k: Exclude<RefsCase, { kind: 'ok' }>, o: { ref: string; sha: string; head: boolean; coAuthored: boolean; it: string }): { reason: string; fix: string } {
  const { it } = o;
  const f = (words: string) => `${words} (${commandsFor(o.sha, o.head, 'git commit --amend -F <file>')})`;
  if (k.kind === 'missing') return { reason: `no Refs: trailer names ${o.ref}`, fix: commandsFor(o.sha, o.head, `git commit --amend --no-edit --trailer "Refs: ${o.ref}"`) };
  if (k.kind === 'not-last') {
    return { reason: `the Refs: line is not in the last paragraph`, fix: f(o.coAuthored
      ? `move ${it} directly above Co-Authored-By:, no blank line between`
      : `move ${it} to the end of the message as its own last paragraph`) };
  }
  if (k.sub === 'subject') return { reason: 'the Refs: line is the subject', fix: f(`add a subject line, then a blank line, above ${it}`) };
  if (k.sub === 'text-below') return { reason: 'the Refs: line shares its paragraph with text', fix: f(`move the text below ${it} above ${it}, then a blank line before ${it}`) };
  return { reason: 'the Refs: line shares its paragraph with text', fix: f(`put a blank line before ${it}`) };
}

const MAX_LINES = 3;

/**
 * The Check lines for the unpushed change commits of the folder a shell command committed in (empty when nothing is
 * wrong or anything cannot be judged: a hook never breaks the command). See OUTPUT.md of packet trailer-check.
 */
export function localTrailerChecks(o: { project: ProjectInfo; command: string; cwd: string }): string[] {
  try {
    const limit = process.env.KG_PUSH_NO_DEADLINE === '1' ? undefined : 5000;
    const root = o.project.workDir;
    const dirs = new Set<string>();
    const lines: string[] = [];
    for (const act of analyzeCommand(o.command).actions) {
      if (act.kind !== 'commit') continue;
      const folder = resolveFolder(root, o.cwd, act.dir);
      if (folder.kind !== 'ok' || !folder.branch || dirs.has(folder.dir)) continue;
      dirs.add(folder.dir);
      const { packet } = findPacket(o.project.kgDir, root, { branch: folder.branch });
      const settings = loadSettings({ ...projectSettingsRoots(o.project) });
      if (getSetting(settings, 'pr.gate.require_bead_ref') === false) continue;
      const ref = packet.bead.ref;
      if (!ref) continue;
      const base = diffRange(folder.dir, String(getSetting(settings, 'pr.remote')), packet.target).base;
      const log = git(folder.dir, ['log', '--no-merges', `--format=${LOG_FORMAT}`, `${base}..HEAD`, '--not', '--remotes'], limit);
      if (log.status !== 0) continue;
      const head = git(folder.dir, ['rev-parse', 'HEAD'], limit);
      if (head.status !== 0) continue;
      for (const c of parseLog(log.stdout)) {
        const k = refsCase(c.body, c.refs, ref);
        if (k.kind === 'ok' || commitIsKgDataOnly(root, c.sha)) continue;
        const d = describeCase(k, { ref, sha: c.sha, head: head.stdout.trim().startsWith(c.sha), coAuthored: /^Co-Authored-By:/mi.test(c.body), it: 'it' });
        lines.push(`commit ${c.sha}: ${d.reason} | fix: ${d.fix}`);
      }
    }
    return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `and ${lines.length - MAX_LINES} more: kg change lint`] : lines;
  } catch { return []; }
}
