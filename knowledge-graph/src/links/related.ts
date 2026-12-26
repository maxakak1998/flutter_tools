/**
 * Related beads (links spec 4, 7): the code kind (this part, links 4.1) and the assembled lookup
 * (computeRelated, task B4). Git is read here, in the calling process (the CLI or the MCP client),
 * never in the daemon. Prints nothing.
 */
import type { VerdictView } from '../verdicts.js';
import { dirname, join, posix } from 'path';
import { globMatch } from '../pr/modules.js';
import { storedLinksFor, type BeadBrief, type BeadRelation } from './bead-links.js';
import { findPacket } from '../pr/packet-store.js';
import { epicOfStep } from '../tools/step-ref.js';
import { loadSettings, getSetting } from '../pr/settings.js';
import type { LinksSettings } from './config.js';
import type { KnowledgeHint } from './knowledge.js';
import { textCode, type TextLink } from './text-kind.js';
import {
  blameLines, branchFiles, runGit, branchHunks, commitHunks, commitNamesRef, commitSizes, commitsNaming, filesOfCommits,
  gitState, ignoreRevsFile, mergeBase, namesToken, pathLog, readCommits, revList, ticketKeys, type CommitInfo, type Hunk,
} from './git-history.js';

export interface CodeInput {
  /** The project root (the git work tree). */
  root: string;
  /** `.knowledge-graph/cache/commit-sizes.json` of the project. */
  cacheFile: string;
  settings: LinksSettings;
  beads: BeadBrief[];
  /** The subject bead, or null for --path / --commit. */
  subjectRef: string | null;
  /** Refs whose commits make the footprint (the subject; a commit naming one of its steps names it, commitNamesRef). */
  footprintRefs: string[];
  /** Ticket keys of the subject (route 2). */
  footprintKeys: string[];
  /** Route 3: the merge base when the subject is the branch's bead. */
  branchBase: string | null;
  /** --path: files or folders. */
  paths: string[];
  /** --commit: one commit as the footprint. */
  commit: string | null;
  /** One time budget for the whole code kind, in ms (default DEFAULT_BUDGET_MS). */
  budgetMs?: number;
  /** Footprint files followed in the history pass, and hunks blamed (defaults MAX_FILES, MAX_HUNKS). */
  maxFiles?: number;
  maxHunks?: number;
}

export const DEFAULT_BUDGET_MS = 30_000;
export const MAX_FILES = 200;
export const MAX_HUNKS = 300;

export interface CommitEvidence {
  commit: string; date: string; subject: string;
  why?: string;
  /** The bead this commit names (on a bead's evidence). */
  names?: string;
  /** Blamed lines this commit wrote (blame), or its file-history score (history). */
  lines?: number;
  score?: number;
  /** A text lookup: the translation key or the text whose change this commit made. */
  matched?: string;
  /** Footprint files this commit touched, each with the number of commits that touched it. */
  files?: Array<{ file: string; df: number }>;
}

export interface CodeLink { ref: string; basis: 'blame' | 'history'; score: number; evidence: CommitEvidence[] }
export interface CommitWithoutBead extends CommitEvidence { basis: 'blame' | 'history' | 'text'; score: number }

export interface CodeResult {
  links: CodeLink[];
  commits_without_bead: CommitWithoutBead[];
  moved_by: Array<{ file: string; commit: string }>;
  missing: string[];
  footprint_commits: number;
}

/** A file-history candidate is shown at or above both floors (links 4.1 "Floors"). */
export function passFloors(score: number, best: number, s: Pick<LinksSettings, 'code_min_score' | 'code_relative_floor'>): boolean {
  return score >= s.code_min_score && score >= s.code_relative_floor * best;
}

/** The first sentence after `Why:` in a commit message (links 7.3), or null. */
export function whyOf(body: string): string | null {
  const m = /^Why:\s*(.+)$/m.exec(body);
  if (!m) return null;
  const first = m[1].trim().split(/(?<=[.!?])\s/)[0];
  return first.length > 160 ? `${first.slice(0, 157)}...` : first;
}

/** A glob with "/" matches the path; one without matches the file name at any depth. */
export function isIgnored(path: string, globs: string[]): boolean {
  return globs.some(g => (g.includes('/') ? globMatch(g, path) : globMatch(g, posix.basename(path))));
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
const rankOf = (basis: 'blame' | 'history' | 'text', score: number): number => (basis === 'blame' ? 1e9 : 0) + score;

/** Links 4.1: blame of removed or changed lines first, then rarity-weighted file history. Stores nothing. */
export function codeKind(i: CodeInput): CodeResult {
  const res: CodeResult = { links: [], commits_without_bead: [], moved_by: [], missing: [], footprint_commits: 0 };
  const st = gitState(i.root);
  res.missing.push(...st.missing);
  if (!st.ok) return res;
  const s = i.settings;
  const deadline = Date.now() + (i.budgetMs ?? DEFAULT_BUDGET_MS);
  const over = (): boolean => Date.now() >= deadline;
  const partial = new Set<string>();
  const sizeStatus = { ok: true };
  const sizes = commitSizes(i.root, i.cacheFile, sizeStatus);
  if (!sizeStatus.ok) res.missing.push('code: history: commit sizes unavailable (sweeps and rarity weights not applied)');
  const N = Math.max(sizes.size, 1);
  const isSweep = (sha: string): boolean => (sizes.get(sha) ?? 0) > s.sweep_files;

  // Footprint commits: routes 1 and 2, or the one --commit.
  let own: string[];
  if (i.commit) {
    // A short or symbolic name is resolved first: every later comparison is by the full sha.
    const full = runGit(i.root, ['rev-parse', '--verify', '-q', `${i.commit}^{commit}`]);
    if (!full.ok || !full.stdout.trim()) { res.missing.push(`code: commit ${i.commit} not found`); return res; }
    own = [full.stdout.trim()];
  } else own = commitsNaming(i.root, i.footprintRefs, i.footprintKeys, s.refs_only_since).commits.map(c => c.sha);
  res.footprint_commits = own.length;
  const ownSet = new Set(own);
  // A footprint commit that touched more than sweep_files files says nothing about its bead's files.
  const sweptOwn = own.filter(isSweep);
  if (sweptOwn.length) res.missing.push(`code: ${sweptOwn.length} footprint commit(s) skipped (more than ${s.sweep_files} files each)`);
  const usable = own.filter(c => !isSweep(c));
  const branchShas = i.branchBase ? revList(i.root, `${i.branchBase}..HEAD`) : new Set<string>();

  // Footprint files: the commits', the branch diff's (route 3), the given paths; ignore_paths left out.
  const files = new Set<string>();
  for (const fs of filesOfCommits(i.root, usable).values()) for (const f of fs) files.add(f);
  if (i.branchBase) for (const f of branchFiles(i.root, i.branchBase)) files.add(f);
  for (const p of i.paths) files.add(p.replace(/\/+$/, ''));
  let kept = [...files].filter(f => !isIgnored(f, s.ignore_paths));
  const maxFiles = i.maxFiles ?? MAX_FILES;
  if (kept.length > maxFiles) { kept = kept.slice(0, maxFiles); partial.add('file cap'); }

  // 1. Blame of the lines the footprint removed or changed.
  const ignoreRevs = ignoreRevsFile(i.root);
  const blame = new Map<string, number>();
  const maxHunks = i.maxHunks ?? MAX_HUNKS;
  let hunksDone = 0;
  const blameErrors = new Set<string>();
  const addBlame = (rev: string, hunks: Hunk[]): void => {
    for (const h of hunks) {
      if (isIgnored(h.path, s.ignore_paths)) continue;
      if (over()) { partial.add('time budget'); return; }
      if (hunksDone >= maxHunks) { partial.add('hunk cap'); return; }
      hunksDone++;
      const errs: string[] = [];
      for (const [sha, n] of blameLines(i.root, rev, h, ignoreRevs, errs)) blame.set(sha, (blame.get(sha) ?? 0) + n);
      for (const e of errs) blameErrors.add(e);
    }
  };
  for (const sha of usable) {
    if (branchShas.has(sha)) continue; // the branch diff below covers it
    const hs = commitHunks(i.root, sha);
    if (hs) addBlame(`${sha}^`, hs);
  }
  if (i.branchBase) addBlame(i.branchBase, branchHunks(i.root, i.branchBase));
  for (const sha of [...blame.keys()]) if (ownSet.has(sha) || branchShas.has(sha) || isSweep(sha)) blame.delete(sha);

  // 2. Rarity-weighted file history: weight(f) = ln(N / df(f)); score = sum of weights / sqrt(files changed).
  const hist = new Map<string, Array<{ file: string; df: number }>>();
  const raw = new Map<string, number>();
  for (const f of kept) {
    if (over()) { partial.add('time budget'); break; }
    const h = pathLog(i.root, f);
    if (!h.shas.length) continue;
    for (const m of h.movedBy) res.moved_by.push({ file: f, commit: m });
    const movers = new Set(h.movedBy);
    const w = Math.log(N / h.shas.length);
    for (const sha of h.shas) {
      if (ownSet.has(sha) || branchShas.has(sha) || isSweep(sha) || movers.has(sha)) continue;
      hist.set(sha, [...(hist.get(sha) ?? []), { file: f, df: h.shas.length }]);
      raw.set(sha, (raw.get(sha) ?? 0) + w);
    }
  }
  for (const e of blameErrors) res.missing.push(`code: blame failed (${e})`);
  for (const p of ['time budget', 'file cap', 'hunk cap']) if (partial.has(p)) res.missing.push(`code: partial (${p})`);
  const score = new Map<string, number>();
  for (const [sha, v] of raw) score.set(sha, v / Math.sqrt(Math.max(sizes.get(sha) ?? hist.get(sha)!.length, 1)));
  const best = Math.max(0, ...score.values());
  for (const [sha, v] of [...score]) if (!passFloors(v, best, s)) { score.delete(sha); hist.delete(sha); }

  // 3. From commits to beads (routes 1 and 2 read the other way); the subject's own refs never.
  const cand = [...new Set([...blame.keys(), ...hist.keys()])];
  const info = readCommits(i.root, cand);
  const keysOf = new Map(i.beads.map(b => [b.ref, ticketKeys(b.title, b.source, s.ticket_pattern)]));
  // A step bead counts for its Epic (decision 6c0e065f); the subject and its footprint never.
  const beadsOf = (c: CommitInfo): string[] => [...new Set(i.beads
    .filter(b => commitNamesRef(c, b.ref, s.refs_only_since) || (keysOf.get(b.ref) ?? []).some(k => namesToken(c.body, k)))
    .map(b => epicOfStep(b.ref) ?? b.ref))]
    .filter(r => !i.footprintRefs.includes(r) && r !== i.subjectRef);
  const evRank = new Map<string, number>(); // short sha -> rank, to order a bead's evidence
  const byBead = new Map<string, CodeLink>();
  const without: CommitWithoutBead[] = [];
  for (const sha of cand) {
    const c = info.get(sha);
    if (!c) continue;
    const lines = blame.get(sha);
    const basis: 'blame' | 'history' = lines ? 'blame' : 'history';
    const value = lines ?? round1(score.get(sha) ?? 0);
    const why = whyOf(c.body);
    const fileList = hist.get(sha);
    const ev: CommitEvidence = {
      commit: sha.slice(0, 9), date: c.date, subject: c.subject,
      ...(why ? { why } : {}), ...(lines ? { lines } : { score: value }), ...(fileList ? { files: fileList } : {}),
    };
    evRank.set(ev.commit, rankOf(basis, value));
    const refs = beadsOf(c);
    if (!refs.length) { without.push({ ...ev, basis, score: value }); continue; }
    for (const ref of refs) {
      const cur = byBead.get(ref) ?? { ref, basis, score: value, evidence: [] };
      cur.evidence.push({ ...ev, names: ref });
      if (rankOf(basis, value) > rankOf(cur.basis, cur.score)) { cur.basis = basis; cur.score = value; }
      byBead.set(ref, cur);
    }
  }
  for (const l of byBead.values()) l.evidence.sort((a, b) => (evRank.get(b.commit) ?? 0) - (evRank.get(a.commit) ?? 0));
  res.links = [...byBead.values()].sort((a, b) => rankOf(b.basis, b.score) - rankOf(a.basis, a.score));
  // Full list, ranked; computeRelated shows the first 5 (the acceptance of links 11 reads all of them).
  res.commits_without_bead = without.sort((a, b) => rankOf(b.basis, b.score) - rankOf(a.basis, a.score));
  return res;
}

// ============================================================
// The assembled lookup (links 4, 7, 8): stored, code and meaning kinds of one subject
// ============================================================

export type LinkKind = 'confirmed' | 'edge' | 'code' | 'knowledge' | 'meaning';

export interface MeaningHint { ref: string; title: string; status: string; kind: 'meaning'; score: number; evidence: Array<{ summary: string }> }

/** What the daemon method issue_related answers (or the sync folder, without a daemon). */
export interface TextChunk { id: string; category: string; summary: string; similarity: number; beads: string[] }

export interface RelatedBase { beads: BeadBrief[]; meaning: MeaningHint[]; chunks?: TextChunk[]; knowledge?: KnowledgeHint[]; /** issue_show: beads joined to the subject by a graph edge. */ edges?: Array<{ ref: string; relation: string }>; chunk_subject?: { id: string; category: string; summary: string; evidence?: VerdictView[] }; current_issue: string | null; missing: string[] }

export interface RelatedLink {
  ref: string; title: string; status: string; kind: LinkKind;
  score?: number; basis?: 'blame' | 'history' | 'text';
  relation?: BeadRelation; by?: string; at?: string; note?: string; proposed?: boolean;
  /** Knowledge kind of a chunk subject: the bead this one came through. */
  via?: string;
  evidence: Array<CommitEvidence | { summary: string }>;
}

export interface RelatedResult {
  subject: { issue_ref?: string; title?: string; status?: string; paths?: string[]; commit?: string; text?: string; chunk?: { id: string; category: string; summary: string } };
  /** Text subject: chunks by search with the beads they are linked to. */
  chunks?: TextChunk[];
  links: RelatedLink[];
  commits_without_bead: CommitWithoutBead[];
  moved_by: Array<{ file: string; commit: string }>;
  hidden_rejected: number;
  /** Only with `all`: the pairs a person rejected, with the reason (links 8). */
  rejected?: RelatedLink[];
  missing: string[];
}

export interface RelatedInput {
  /** Exactly one subject. */
  subject: { issue_ref?: string; paths?: string[]; commit?: string; chunk_id?: string; text?: string };
  base: RelatedBase;
  /** The project root and its `.knowledge-graph/`. */
  root: string;
  kgDir: string;
  settings: LinksSettings;
  kinds?: LinkKind[];
  /** Beads shown (default 5). */
  limit?: number;
  all?: boolean;
  userFile?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Links 4.1 route 3: the merge base when `ref` is the branch's bead: the bead of the current branch's
 * packet, else the session's current_issue. null otherwise.
 */
export function branchBaseFor(root: string, kgDir: string, ref: string, currentIssue: string | null, o: { userFile?: string; env?: NodeJS.ProcessEnv } = {}): string | null {
  let bead: string | null = null;
  let target: string | null = null;
  try { const p = findPacket(kgDir, root, {}); bead = p.packet.bead.ref; target = p.packet.target; } catch { /* no packet on this branch */ }
  if (!bead) bead = currentIssue;
  if (bead !== ref) return null;
  let remote = 'origin';
  try {
    const s = loadSettings({ projectRoot: dirname(kgDir), userFile: o.userFile, env: o.env }); // kgDir lies in the main checkout, `root` may be a worktree
    remote = String(getSetting(s, 'pr.remote') ?? 'origin');
    target ??= String(getSetting(s, 'pr.target_branch') ?? 'main');
  } catch { target ??= 'main'; }
  return mergeBase(root, remote, target);
}

export function computeRelated(i: RelatedInput): RelatedResult {
  const kinds = new Set<LinkKind>(i.subject.chunk_id ? ['knowledge'] : i.kinds ?? (i.subject.text !== undefined ? ['code', 'meaning'] : ['confirmed', 'code', 'knowledge', 'meaning']));
  const limit = i.limit ?? 5;
  const beads = i.base.beads;
  const byRef = new Map(beads.map(b => [b.ref, b]));
  const ref = i.subject.issue_ref ?? null;
  const self = ref ? byRef.get(ref) : undefined;
  if (ref && !self) throw new Error(`Issue not found: ${ref}`);
  const missing = [...i.base.missing];
  if (i.subject.text !== undefined && !i.subject.text.trim()) throw new Error('text is empty');
  if (!beads.length) missing.push('no beads yet');
  const brief = (r: string): BeadBrief => byRef.get(r) ?? { ref: r, title: '', status: 'unknown', source: '', bead_links: [] };

  const views = ref ? storedLinksFor(ref, beads) : [];
  const personRejected = views.filter(v => v.relation === 'rejected' && !v.proposed);
  const hidden = new Set(personRejected.map(v => v.other));
  const keep = (r: string): boolean => r !== ref && !hidden.has(r);

  const confirmed: RelatedLink[] = !kinds.has('confirmed') ? [] : views
    .filter(v => keep(v.other))
    .sort((a, b) => Number(a.proposed) - Number(b.proposed))
    .map(v => ({ ref: v.other, title: brief(v.other).title, status: brief(v.other).status, kind: 'confirmed', relation: v.relation, by: v.by, at: v.at, note: v.note, proposed: v.proposed, evidence: [] }));

  let textLinks: TextLink[] = [];
  let code: CodeResult = { links: [], commits_without_bead: [], moved_by: [], missing: [], footprint_commits: 0 };
  if (kinds.has('code') && i.subject.text !== undefined) {
    const t = textCode({ root: i.root, cacheFile: join(i.kgDir, 'cache', 'commit-sizes.json'), text: i.subject.text.trim(), settings: i.settings, beads });
    missing.push(...t.missing);
    code = { links: [], commits_without_bead: t.commits_without_bead, moved_by: [], missing: [], footprint_commits: 0 };
    textLinks = t.links;
  } else if (kinds.has('code')) {
    const branchBase = ref ? branchBaseFor(i.root, i.kgDir, ref, i.base.current_issue, { userFile: i.userFile, env: i.env }) : null;
    code = codeKind({
      root: i.root, cacheFile: join(i.kgDir, 'cache', 'commit-sizes.json'), settings: i.settings, beads,
      subjectRef: ref, footprintRefs: ref ? [ref] : [], footprintKeys: self ? ticketKeys(self.title, self.source, i.settings.ticket_pattern) : [],
      branchBase, paths: i.subject.paths ?? [], commit: i.subject.commit ?? null,
    });
    missing.push(...code.missing);
    const noGit = code.missing.some(m => m === 'code: not a git repository' || m === 'code: git timed out');
    if (ref && !noGit && code.footprint_commits === 0 && !branchBase) missing.push(`code: no commit names ${ref} yet; add Refs: ${ref} to its commits`);
  }
  const codeLinks: RelatedLink[] = [...code.links, ...textLinks].filter(l => keep(l.ref))
    .map(l => ({ ref: l.ref, title: brief(l.ref).title, status: brief(l.ref).status, kind: 'code', score: l.score, basis: l.basis, evidence: l.evidence }));
  const edges: RelatedLink[] = !kinds.has('edge') ? [] : (i.base.edges ?? []).filter(e => keep(e.ref))
    .map(e => ({ ref: e.ref, title: brief(e.ref).title, status: brief(e.ref).status, kind: 'edge' as const, evidence: [{ summary: e.relation }] }));
  const knowledge: RelatedLink[] = !kinds.has('knowledge') ? [] : (i.base.knowledge ?? []).filter(k => keep(k.ref)).map(k => ({ ...k }));
  const meaning: RelatedLink[] = !kinds.has('meaning') ? [] : i.base.meaning.filter(m => keep(m.ref)).map(m => ({ ...m }));

  // Grouped by bead: a bead's place is its best kind (confirmed, then code, knowledge, meaning); at most `limit` beads.
  const every = [...confirmed, ...edges, ...codeLinks, ...knowledge, ...meaning];
  const order: string[] = [];
  for (const l of every) if (!order.includes(l.ref)) order.push(l.ref);
  const links = order.slice(0, limit).flatMap(r => every.filter(l => l.ref === r));

  return {
    subject: { ...(({ chunk_id: _c, ...rest }) => rest)(i.subject), ...(i.base.chunk_subject ? { chunk: i.base.chunk_subject } : {}), ...(self ? { title: self.title, status: self.status } : {}) },
    links,
    commits_without_bead: code.commits_without_bead.slice(0, 5),
    moved_by: code.moved_by,
    ...(i.subject.text !== undefined && i.base.chunks ? { chunks: i.base.chunks } : {}),
    hidden_rejected: personRejected.length,
    ...(i.all ? { rejected: personRejected.map(v => ({ ref: v.other, title: brief(v.other).title, status: brief(v.other).status, kind: 'confirmed' as const, relation: v.relation, by: v.by, at: v.at, note: v.note, proposed: false, evidence: [] })) } : {}),
    missing,
  };
}

// ============================================================
// A bead's files (workflow-tools 6.2, W2): the files of the commits naming it (route 1)
// ============================================================

/** Files of the commits whose Refs: trailer (or, before refs_only_since, message) names `ref`; ignore_paths left out. */
export function beadFiles(root: string, ref: string, s: LinksSettings, timeoutMs?: number): { files: Array<{ path: string; commits: number }>; missing: string[] } {
  const deadline = timeoutMs ? Date.now() + timeoutMs : 0;
  const st = gitState(root, deadline);
  if (!st.ok) return { files: [], missing: st.missing };
  const named = commitsNaming(root, [ref], [], s.refs_only_since, deadline);
  if (!named.ok) return { files: [], missing: [named.timedOut ? 'code: git timed out' : 'code: git log failed'] };
  const shas = named.commits.map(c => c.sha);
  const byCommit = filesOfCommits(root, shas, deadline);
  if (shas.length && byCommit.size === 0) return { files: [], missing: [deadline && Date.now() >= deadline ? 'code: git timed out' : 'code: git log failed'] };
  const counts = new Map<string, number>();
  for (const fs of byCommit.values()) for (const f of fs) if (!isIgnored(f, s.ignore_paths)) counts.set(f, (counts.get(f) ?? 0) + 1);
  const files = [...counts].map(([path, commits]) => ({ path, commits }))
    .sort((a, b) => b.commits - a.commits || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, missing: st.missing };
}
