/**
 * The proof-command rule: a recorded run may name only files committed in the repository (and bare programs found on
 * PATH), never a machine path. One check, two modes:
 *  - `lint`: judges only what is the same on every machine: the command's text and the head tree (symbolic links are
 *    read from the tree with `git ls-tree` / `git cat-file`, never from the disk).
 *  - `record`: also looks at the working tree: a file reference must be committed at HEAD, and its real path on disk
 *    must stay inside the repository.
 * Terms (Epic knowle-j6eo0y7): path word, machine path, file reference.
 */
import { lstatSync, realpathSync } from 'fs';
import { join, posix, sep } from 'path';
import { git } from './diff-hash.js';

export interface ProofProblem { piece: string; reason: string; fix: string }
export interface ProofCheck { mode: 'lint' | 'record'; root: string; head: string; words: string[] }

export const PROOF_FIX = 'commit the script and run it by its path relative to the project, or make it a Makefile target or package script';

interface Candidate { piece: string; index: number; kind: 'plain' | 'value' | 'inline' }

const INLINE_SPLIT = /[\s;|&()<>'"]+/;
const OPTION_VALUE = /^(?:--?[A-Za-z][\w.-]*=|[A-Za-z_][A-Za-z0-9_]*=)(.*)$/s;
const SHORT_OPTION_VALUE = /^-[A-Za-z](.+)$/s;

/** The path words of one word that holds no whitespace: itself, or the value of an option or assignment. */
function pathWordsOf(w: string, index: number, inline: boolean): Candidate[] {
  if (w.includes('://')) return [];
  const m = OPTION_VALUE.exec(w) ?? SHORT_OPTION_VALUE.exec(w);
  if (m) return m[1].includes('/') && !m[1].includes('://') ? [{ piece: m[1], index, kind: 'value' }] : [];
  if (w.includes('/') || w.startsWith('~') || w === '..') return [{ piece: w, index, kind: inline ? 'inline' : 'plain' }];
  return [];
}

function candidates(words: string[]): { cands: Candidate[]; hard: string[] } {
  const cands: Candidate[] = [];
  const hard: string[] = [];
  words.forEach((w, i) => {
    if (!/\s/.test(w)) { cands.push(...pathWordsOf(w, i, false)); return; }
    for (const p of w.split(INLINE_SPLIT).filter(Boolean)) {
      // the folder the code reads from depends on the machine
      if (p.includes('$') || p.includes('`') || p === 'cd' || p === 'pushd') { hard.push(p); continue; }
      cands.push(...pathWordsOf(p, i, true).map(c => ({ ...c, kind: 'inline' as const })));
    }
  });
  return { cands, hard };
}

function topLevel(root: string): { top: string; prefix: string } | null {
  const t = git(root, ['rev-parse', '--show-toplevel']);
  if (t.status !== 0) return null;
  const p = git(root, ['rev-parse', '--show-prefix']);
  let top = t.stdout.trim();
  try { top = realpathSync(top); } catch { /* keep the printed path */ }
  return { top, prefix: p.stdout.trim().replace(/\/$/, '') };
}

/** Follow `rel` (relative to the top-level folder) through the head tree; true when a committed symbolic link leads outside. */
function leadsOutsideAtHead(top: string, head: string, rel: string): boolean {
  let parts = rel.split('/').filter(p => p && p !== '.');
  const cur: string[] = [];
  let hops = 0;
  while (parts.length > 0) {
    const p = parts.shift() as string;
    if (p === '..') { if (cur.length === 0) return true; cur.pop(); continue; }
    const r = git(top, ['ls-tree', head, '--', [...cur, p].join('/')]);
    const m = r.status === 0 ? /^(\d+) \w+ ([0-9a-f]+)\t/.exec(r.stdout.split('\n')[0]) : null;
    if (!m) return false; // not in the tree: nothing more to follow
    if (m[1] === '120000') {
      if (++hops > 20) return true;
      const target = git(top, ['cat-file', 'blob', m[2]]).stdout;
      if (target.startsWith('/') || target.startsWith('~')) return true;
      parts = [...target.split('/').filter(x => x && x !== '.'), ...parts];
    } else cur.push(p);
  }
  return false;
}

const lstatOk = (p: string): boolean => { try { lstatSync(p); return true; } catch { return false; } };

/** Judge a command (its words, as run) and return what stops it from serving as proof; empty when it passes. */
export function checkProofCommand(o: ProofCheck): ProofProblem[] {
  const problems: ProofProblem[] = [];
  const add = (piece: string, reason: string): void => { if (!problems.some(p => p.piece === piece && p.reason === reason)) problems.push({ piece, reason, fix: PROOF_FIX }); };
  const { cands, hard } = candidates(o.words);
  for (const h of hard) add(h, 'machine path');
  if (cands.length === 0) return problems;
  const tl = topLevel(o.root);
  const prefix = tl?.prefix ?? '';
  const firstNonOption = o.words.findIndex((w, i) => i > 0 && !w.startsWith('-'));
  const bareProgram = !!o.words[0] && !o.words[0].includes('/');
  const sha7 = (): string => (tl ? git(tl.top, ['rev-parse', '--short=7', o.head]).stdout.trim() : '') || o.head;
  for (const c of cands) {
    const piece = c.piece;
    if (piece.startsWith('/') || piece.startsWith('~')) { add(piece, 'machine path'); continue; }
    const rel = posix.normalize(posix.join(prefix, piece)).replace(/\/$/, '');
    if (rel === '..' || rel.startsWith('../')) { add(piece, 'machine path'); continue; }
    if (!tl) continue;
    if (leadsOutsideAtHead(tl.top, o.head, rel)) { add(piece, 'leads through a symbolic link'); continue; }
    if (o.mode !== 'record' || rel === '.' || rel === '') continue;
    const disk = join(tl.top, rel);
    const onDisk = lstatOk(disk);
    const inHead = git(tl.top, ['cat-file', '-e', `${o.head}:${rel}`]).status === 0;
    if (!onDisk && !inHead) continue; // names nothing: an argument (a git ref, a pattern, a test id)
    if (!inHead) {
      const ignored = git(tl.top, ['check-ignore', '-q', '--', rel]).status === 0;
      const asCommand = c.kind === 'plain' && (c.index === 0 || (bareProgram && c.index === firstNonOption));
      if (ignored && !asCommand) continue; // an output path the run itself writes
      add(piece, `not committed at HEAD ${sha7()}`);
      continue;
    }
    if (onDisk) {
      let real = disk;
      try { real = realpathSync(disk); } catch { /* dangling */ }
      if (real !== tl.top && !real.startsWith(tl.top + sep)) add(piece, 'leads through a symbolic link');
    }
  }
  return problems;
}

export const formatProofProblems = (ps: ProofProblem[]): string => `${ps.map(p => `${p.piece}: ${p.reason}`).join('; ')} | fix: ${PROOF_FIX}`;
