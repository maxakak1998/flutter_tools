/**
 * Open promises (Epic knowle-n53hs7h): the active decisions whose promised work is not done. Reads
 * `.knowledge-graph/sync/chunks` and `sync/edges` only, so it needs no daemon and no network.
 *
 * A decision is active when it is category decision, not refuted, not archived and not the target of a
 * SUPERSEDES edge. Its work field is the tags `work:<ref>` / `work:none`. It is an open promise when it has no
 * work tag, or when none of its named beads is done. A done bead is closed, has step beads, at least one step
 * was not dropped, every step that was not dropped is closed, and it was not closed without a packet; a closed bead tagged `closed-elsewhere` (work merged in another repository, the address in its close line) is done without step beads.
 */
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

export interface OpenPromise { id: string; date: string; summary: string; reason: string; work: string[] }

interface Row { sync_id: string; category: string; summary: string; tags: string[]; lifecycle: string; created_at: string; issue_ref: string; issue_status: string; content: string }

/**
 * Every `.json` object of a folder. A `.json` file that does not parse or is not a JSON object is left out and, when `broken`
 * is given, named there as `<file name>: <reason>`; other names (a `.DS_Store`) are passed over.
 */
export function readJsonDir(dir: string, broken?: string[]): Array<Record<string, unknown>> {
  if (!existsSync(dir)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const f = JSON.parse(readFileSync(join(dir, name), 'utf-8'));
      if (f && typeof f === 'object' && !Array.isArray(f)) out.push(f);
      else broken?.push(`${name}: ${NOT_AN_OBJECT}`);
    } catch (e) { broken?.push(`${name}: ${(e as Error).message.replace(/\s+/g, ' ')}`); }
  }
  return out;
}
const NOT_AN_OBJECT = 'not a JSON object';

/** The item files of `sync/chunks` that are not read, as `sync/chunks/<file>: <reason>` (paths relative to `.knowledge-graph/`), sorted. */
export function brokenItemFiles(kgDir: string): string[] {
  const broken: string[] = [];
  readJsonDir(join(kgDir, 'sync', 'chunks'), broken);
  return broken.map(b => `sync/chunks/${b}`).sort();
}

const pathOf = (entry: string): string => entry.slice(0, entry.indexOf(': '));

/** The one fix text for a broken item file; `paths` are relative to `.knowledge-graph/`. */
export function BROKEN_FILE_FIX(paths: string[]): string {
  return `restore a good copy from git history (git log -- ${paths.map(p => `.knowledge-graph/${p}`).join(' ')}), or ask the teammate who wrote it to export it again`;
}

/** The warning line for one `brokenItemFiles` entry. */
export function brokenFileWarning(entry: string): string {
  const reason = entry.slice(entry.indexOf(': ') + 2);
  const what = reason === NOT_AN_OBJECT ? `is ${NOT_AN_OBJECT}` : `does not parse (${reason})`;
  return `warning: .knowledge-graph/${pathOf(entry)} ${what}; a decision or bead in it is not read | fix: ${BROKEN_FILE_FIX([pathOf(entry)])}`;
}

/** The note a refused close carries when item files are broken (empty list: ''). */
export function brokenFilesNote(entries: string[]): string {
  if (entries.length === 0) return '';
  const paths = entries.map(pathOf);
  return `the sync folder holds ${paths.length} broken item file(s): ${paths.map(p => `.knowledge-graph/${p}`).join(', ')}; the data the close check missed may be in them | fix: ${BROKEN_FILE_FIX(paths)}`;
}
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The `to_sync_id` of every `supersedes` edge: the items a newer one replaced. */
export function supersededIds(kgDir: string): Set<string> {
  return new Set(readJsonDir(join(kgDir, 'sync', 'edges')).filter(e => str(e.relation).toLowerCase() === 'supersedes').map(e => str(e.to_sync_id)));
}

/** A live item: not refuted, not tagged `archived`, not the target of a `supersedes` edge. Shared by `kg promises` and `kg board`. */
export function isLiveItem(item: { sync_id: string; lifecycle: string; tags: string[] }, superseded: Set<string>): boolean {
  return item.lifecycle !== 'refuted' && !item.tags.includes('archived') && !superseded.has(item.sync_id);
}

/** The state of one bead as a promise sees it: done, or the words for why not. */
function beadState(ref: string, beads: Map<string, Row>, all: Row[], path: string[] = []): { done: boolean; text: string } {
  const b = beads.get(ref);
  if (!b) return { done: false, text: `${ref}: missing (not in the sync folder)` };
  if (b.issue_status !== 'closed') return { done: false, text: `${ref}: ${b.issue_status || 'open'}` };
  if (b.tags.includes('closed-no-packet')) {
    const m = [...b.content.matchAll(/Closed by .+? on \S+ without a packet(?: \(the person asked at [^)]*\))?: (.*)/g)].pop();
    return { done: false, text: `${ref}: closed without a packet${m ? ` (${m[1].trim()})` : ''}` };
  }
  if (b.tags.includes('closed-umbrella')) {
    // Done while every child recorded at its close is done. A ref that shows up again on its own path down the tree is a loop: not done.
    if (path.includes(ref)) return { done: false, text: `${ref}: umbrella loop` };
    for (const c of b.tags.filter(t => t.startsWith('umbrella-of:')).map(t => t.slice('umbrella-of:'.length))) {
      const st = beadState(c, beads, all, [...path, ref]);
      if (!st.done) return { done: false, text: `${ref}: umbrella child ${st.text}` };
    }
    return { done: true, text: `${ref}: done (umbrella)` };
  }
  if (b.tags.includes('closed-elsewhere')) return { done: true, text: `${ref}: done (merged elsewhere)` };
  const steps = all.filter(s => s.issue_ref.startsWith(`${ref}/`) && s.tags.includes('pr-step'));
  if (steps.length === 0) return { done: false, text: `${ref}: closed without steps` };
  const live = steps.filter(s => !s.tags.includes('pr-step-dropped'));
  if (live.length === 0) return { done: false, text: `${ref}: closed with only dropped steps` };
  const open = live.filter(s => s.issue_status !== 'closed');
  if (open.length) return { done: false, text: `${ref}: closed with ${open.length} open step(s)` };
  return { done: true, text: `${ref}: done` };
}

function loadRows(kgDir: string): Row[] {
  return readJsonDir(join(kgDir, 'sync', 'chunks')).map(f => ({
    sync_id: str(f.sync_id), category: str(f.category), summary: str(f.summary), lifecycle: str(f.lifecycle), created_at: str(f.created_at),
    issue_ref: str(f.issue_ref), issue_status: str(f.issue_status), content: str(f.content),
    tags: Array.isArray(f.tags) ? f.tags.map(String) : [],
  }));
}

/** The one done rule of `kg promises`, for one bead of the sync folder: `{done, text}` (text = why not, or `done`). */
export function beadDoneState(kgDir: string, ref: string): { done: boolean; text: string } {
  const rows = loadRows(kgDir);
  return beadState(ref, new Map(rows.filter(r => r.issue_ref).map(r => [r.issue_ref, r])), rows);
}

export function openPromises(kgDir: string): OpenPromise[] {
  const rows = loadRows(kgDir);
  const beads = new Map(rows.filter(r => r.issue_ref).map(r => [r.issue_ref, r]));
  const superseded = supersededIds(kgDir);
  const out: OpenPromise[] = [];
  for (const d of rows) {
    if (d.category !== 'decision' || !isLiveItem(d, superseded)) continue;
    const work = d.tags.filter(t => t.startsWith('work:')).map(t => t.slice(5));
    let reason: string;
    if (work.includes('none')) continue;
    if (work.length === 0) reason = 'no work field';
    else {
      const states = work.map(ref => beadState(ref, beads, rows));
      if (states.some(s => s.done)) continue;
      reason = `work not done: ${states.map(s => s.text).join('; ')}`;
    }
    out.push({ id: d.sync_id, date: d.created_at.slice(0, 10), summary: d.summary, reason, work });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
}

/** One line per promise: id (8 chars), date, summary, then the reason on an indented line. */
export function formatPromises(list: OpenPromise[]): string {
  if (list.length === 0) return 'no open promises\n';
  return list.map(p => `${p.id.slice(0, 8)}  ${p.date}  ${p.summary}\n    ${p.reason}`).join('\n') + '\n';
}
