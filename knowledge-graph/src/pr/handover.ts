/**
 * A hand-over folder as `kg pr export` wrote it (spec 7.8, 9.5): the Markdown files and `ci/`.
 * This part is pure: it reads the Epic file back into the bead it shows (spec 9.5 step 3) and the
 * footer's scope and carries (B3, B4). openHandover builds the Opened the linter and the gate read, from
 * the folder and the checkout alone: no daemon, no state/, no sync folder needed, the checkout's shared
 * settings only. Prints nothing.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { sha256Hex, diffHash, shortHash, type DiffHash } from './diff-hash.js';
import { readBeadFromSync, type BeadApproval, type BeadRead } from './bead.js';
import { CI_DIR, PACKET_FILE, HANDOVER_FIX, OpenError, loadPacketModel, type HandoverParts, type Opened, type PacketJson } from './packet-store.js';
import { activeTemplateSet, effectiveModes, rolesHash, fileDeclaring, type RolesFile } from './templates.js';
import { loadSettings, getSetting, SettingsError, type LoadedSettings } from './settings.js';
import { fullTemplateCheck, lintOpened, formatViolation, type LintRun, type Violation } from './lint.js';
import { parseFile } from './roles-parse.js';
import { sectionOf } from './evidence.js';
import { discoverProject } from '../project.js';

/** The footer keys renderEpicFile (export.ts) writes; this tool's own keys, not template text. */
const KEY = { bead: 'Bead: ', source: 'Source: ', approved: 'Approved: ', version: 'Version: ', delivers: 'This change delivers: ' };
const APPROVED = /^(.+) on (\S+) \(content ([0-9a-f]{64})\)$/;
const CARRIES = /^([A-Z]+-\d+(?:\.\d+)?(?:, [A-Z]+-\d+(?:\.\d+)?)*): (\S+) \((depends_on|follows|related)\)$/;

export interface Carries { ids: string[]; ref: string; relation: string }
export interface EpicFileRead { bead: BeadRead | null; scope: string[]; carries: Carries[]; problem: string }

/**
 * Spec 9.5 step 3: line 1 minus the fixed text of `title.line` is the title; the footer starts at the last
 * line that is exactly `---`; the description is lines 3.. before it, trimmed; the content is the title,
 * two LFs and the description (or the title alone), the form issue_create stores.
 */
export function parseEpicFile(text: string, roles: RolesFile): EpicFileRead {
  const none = (problem: string): EpicFileRead => ({ bead: null, scope: [], carries: [], problem });
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const at = lines.lastIndexOf('---');
  if (at < 2) return none('has no footer (no line --- after the title)');
  const [pre, post = ''] = (roles.title?.line ?? '{name}').split('{name}');
  const first = lines[0];
  if (!first.startsWith(pre) || !first.endsWith(post) || first.length <= pre.length + post.length) return none('line 1 is not the title line of the template');
  const title = first.slice(pre.length, first.length - post.length);
  const description = lines.slice(2, at).join('\n').trim();
  const content = description ? `${title}\n\n${description}` : title;
  const footer = lines.slice(at + 1).filter(l => l.length > 0);
  const value = (k: string): string | null => { const l = footer.find(x => x.startsWith(k)); return l === undefined ? null : l.slice(k.length); };
  const ref = value(KEY.bead);
  if (!ref) return none(`footer has no ${KEY.bead.trim()} line`);
  const m = APPROVED.exec(value(KEY.approved) ?? '');
  const approval: BeadApproval | null = m ? { by: m[1], at: m[2], content_sha256: m[3] } : null;
  const scope = (value(KEY.delivers) ?? '').split(', ').filter(Boolean);
  const carries: Carries[] = [];
  for (const l of footer) { const c = CARRIES.exec(l); if (c) carries.push({ ids: c[1].split(', '), ref: c[2], relation: c[3] }); }
  const bead: BeadRead = {
    ref, title, description, content, version: Number(value(KEY.version) ?? 0), contentSha256: sha256Hex(content),
    source: value(KEY.source) ?? '', approval, via: 'handover',
  };
  return { bead, scope, carries, problem: '' };
}

/** B3 / B4 read the footer: null when its scope and carries equal the packet's, else the reason. */
export function footerMismatch(r: Pick<EpicFileRead, 'scope' | 'carries'>, packet: Pick<PacketJson, 'scope' | 'related'>): string | null {
  const want = {
    scope: packet.scope,
    carries: packet.scope.length ? packet.related.filter(x => x.carries.length).map(x => ({ ids: x.carries, ref: x.ref, relation: x.relation })) : [],
  };
  return JSON.stringify(want) === JSON.stringify({ scope: r.scope, carries: r.carries }) ? null : 'footer scope or carries differ from ci/packet.json';
}

/** Hotfix mode (spec 9.5 step 3): the `Bead:` line of the evidence file's test result section, or null. */
export function beadLine(testResult: string[]): string | null {
  const l = testResult.find(x => x.startsWith(KEY.bead));
  return l ? l.slice(KEY.bead.length).trim() || null : null;
}

export interface HandoverOptions { root: string; dir: string; base?: string; head?: string }

/** The first symlink at `path` or below it (a committed link could point a CI job at a file outside the change), or null. */
function firstSymlink(path: string): string | null {
  let st;
  try { st = lstatSync(path); } catch { return null; }
  if (st.isSymbolicLink()) return path;
  if (!st.isDirectory()) return null;
  for (const n of readdirSync(path)) { const hit = firstSymlink(join(path, n)); if (hit) return hit; }
  return null;
}

/** Spec 9.5 steps 1 and 3: the Opened of a hand-over folder; the checkout gives the project, its shared settings and its template set. */
export async function openHandover(ho: HandoverOptions): Promise<Opened> {
  const project = discoverProject(ho.root);
  if (!project) throw new OpenError('no project', 2, ['no .knowledge-graph/ up to the git top level | fix: run the command in a checkout of the project']);
  let settings: LoadedSettings;
  try { settings = loadSettings({ projectRoot: project.projectDir, sharedOnly: true }); }
  catch (e) { if (e instanceof SettingsError) throw new OpenError(e.message, 2, [e.message]); throw e; }
  const fatal = settings.findings.filter(f => f.fatal);
  if (fatal.length) throw new OpenError('settings refused', 2, fatal.map(f => f.message));
  if (!settings.adopted) throw new OpenError('not adopted', 2, ['this project has not adopted the PR flow (no pr section in .knowledge-graph/settings.json) | fix: kg pr setup']);
  const modesSetting = getSetting(settings, 'pr.gate.modes');
  const active = activeTemplateSet(project.projectDir, modesSetting, fullTemplateCheck);
  if (!active.set) throw new OpenError('template set unusable', 4, active.k1);
  const set = active.set;
  const dir = resolve(ho.dir);
  const link = firstSymlink(dir);
  if (link) throw new OpenError('symlink', 2, [`packet: ${link} is a symlink; a hand-over folder holds plain files only | fix: ${HANDOVER_FIX}`]);
  const pj = join(dir, CI_DIR, PACKET_FILE);
  if (!existsSync(pj)) throw new OpenError(`no hand-over in ${ho.dir} (no ${CI_DIR}/${PACKET_FILE}) | fix: ${HANDOVER_FIX}`, 1, [], 'none');
  let packet: PacketJson;
  try { packet = JSON.parse(readFileSync(pj, 'utf-8')) as PacketJson; }
  catch (e) { throw new OpenError('unreadable', 2, [`packet: ${CI_DIR}/${PACKET_FILE} does not parse: ${(e as Error).message}`], 'unreadable'); }
  const now = rolesHash(set, packet.template?.files ?? []);
  if (now !== packet.template?.roles_hash) {
    throw new OpenError('K2', 4, [`K2 ${CI_DIR}/${PACKET_FILE}: written with roles ${shortHash(packet.template?.roles_hash ?? '')}, the checkout's set is ${shortHash(now)} | fix: edit the files to the active templates, then ${HANDOVER_FIX}`]);
  }
  const modes = effectiveModes(set, modesSetting);
  const handover: HandoverParts = { violations: [], beadProblem: '', ledgerDir: join(dir, CI_DIR), verdictPath: join(dir, CI_DIR, 'verdict.json') };
  const info: string[] = [];
  const names = `${CI_DIR}/${PACKET_FILE} names ${packet.bead.ref}`;
  let bead: BeadRead | null = null;
  if (packet.mode === 'full') {
    const name = set.set.bead;
    const path = join(dir, `${name}.md`);
    const read = existsSync(path) ? parseEpicFile(readFileSync(path, 'utf-8'), set.roles[name]) : null;
    if (!read) handover.beadProblem = 'is not in the hand-over';
    else if (!read.bead) handover.beadProblem = read.problem;
    else if (read.bead.ref !== packet.bead.ref) handover.beadProblem = `footer names bead ${read.bead.ref}, ${names}`;
    else {
      bead = read.bead;
      const why = footerMismatch(read, packet);
      if (why) handover.violations.push({ rule: 'B3', file: `${name}.md`, reason: why, fix: HANDOVER_FIX });
      // spec 9.5 step 3.4: the bead's sync file, when the checkout has it, must hold the same approval
      const synced = readBeadFromSync(project.kgDir, bead.ref);
      if (synced?.approval && synced.approval.content_sha256 !== bead.approval?.content_sha256) {
        handover.violations.push({ rule: 'B2', file: `bead ${bead.ref}`, reason: `the approval in ${name}.md (content ${shortHash(bead.approval?.content_sha256 ?? '') || 'none'}) differs from the bead's sync file (content ${shortHash(synced.approval.content_sha256)})`, fix: HANDOVER_FIX });
      } else if (synced && !synced.approval) {
        info.push(`info: B2 bead ${bead.ref}: its sync file in this checkout holds no approval yet; the approval in ${name}.md is judged alone`);
      }
    }
  } else {
    const ev = fileDeclaring(set, 'evidence_table');
    const path = ev ? join(dir, `${ev}.md`) : '';
    const text = path && existsSync(path) ? readFileSync(path, 'utf-8') : '';
    const tr = ev && text ? sectionOf(parseFile(ev, text, set.roles[ev]), 'test_result') : undefined;
    const ref = tr ? beadLine(tr.body.map(b => b.text)) : null;
    if (!text) handover.beadProblem = 'is not in the hand-over';
    else if (!ref) handover.beadProblem = 'has no Bead: line in its test result section';
    else if (ref !== packet.bead.ref) handover.beadProblem = `names bead ${ref}, ${names}`;
    else bead = { ref, title: packet.title, description: '', content: packet.title, version: packet.bead.version, contentSha256: packet.bead.content_sha256, source: '', approval: null, via: 'handover' };
  }
  const o: Opened = { project, settings, set, modes, modeFiles: modes[packet.mode] ?? [], dir, packet, model: null, notes: settings.findings.map(f => f.message), handover };
  o.model = await loadPacketModel(o, '', { bead, info });
  return o;
}

export interface DirLintRun extends LintRun { opened: Opened | null; diff: DiffHash | null }

/** `kg pr lint --packet-dir` (spec 4.1, 9.5 step 2-3): the lint rules on a hand-over folder against base..head of this checkout. */
export async function runLintDir(ho: HandoverOptions & { complete: boolean }): Promise<DirLintRun> {
  let o: Opened;
  try { o = await openHandover(ho); }
  catch (e) {
    if (!(e instanceof OpenError)) throw e;
    if (e.lookup === 'none') {
      const [reason, fix] = e.message.split(' | fix: ');
      const v: Violation = { rule: 'S0', file: 'packet', reason, fix };
      return { exitCode: 1, violations: [v], info: [], lines: [formatViolation(v)], opened: null, diff: null };
    }
    return { exitCode: e.exitCode, violations: [], info: [], lines: e.lines, opened: null, diff: null };
  }
  let diff: DiffHash | null = null;
  let hashError = '';
  try { diff = diffHash(o.project.projectDir, String(getSetting(o.settings, 'pr.remote')), o.packet.target, { base: ho.base, head: ho.head }); }
  catch (e) { hashError = (e as Error).message.split('\n')[0]; }
  const info = [...o.notes];
  if (hashError && !ho.complete) info.push(`info: no diff hash (${hashError}); X0 and E2 skipped`);
  const r = lintOpened(o, ho.complete, diff);
  if (hashError && ho.complete) r.violations.unshift({ rule: 'X0', file: 'change', reason: `cannot compute the diff hash: ${hashError}` });
  return { exitCode: r.violations.length ? 1 : 0, violations: r.violations, info: [...info, ...r.info], lines: r.violations.map(formatViolation), opened: o, diff };
}
