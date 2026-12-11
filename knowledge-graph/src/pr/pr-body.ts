/**
 * The PR/MR body (U6b) and the one host command `kg pr export` prints. The body is rendered from the set's body file
 * (set.json `pr_body`: its text holds the slots, its roles hold the embed formats and the text limit), into the
 * packet's WORKING folder (`state/pr/<id>/`, gitignored), never into the tracked mirror. Evidence files are referenced
 * relatively (`./evidence/<file>`): images and videos by their embed format (GitHub rewrites them when the file is
 * attached; GitLab does not, so a known GitLab host gets the link format), text inline in a collapsed block (truncated past
 * the limit, the sha256 of the full file shown). No template text lives here: every word comes from the set.
 * The KG never calls the host (D12): it only prints the command, and it only warns about secrets, it never edits a file.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { git } from './diff-hash.js';
import { fileDeclaring } from './templates.js';
import { parseFile, type ParsedFile } from './roles-parse.js';
import { EVIDENCE_SECRET_LIKE, fileLabel, fileProofs, isSafeEvidenceName, isTextFile, loadLedger, sectionOf, type RunRecord } from './evidence.js';
import type { Opened } from './packet-store.js';
import type { EmbedsDecl } from './templates.js';

/** One distinct evidence file of the ledger with every proof row it serves. */
export interface BodyFile { rec: RunRecord; rows: string[]; abs: string; rel: string }

const fill = (fmt: string, vars: Record<string, string>): string => fmt.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m));

/** The distinct files (by sha256, latest record) with their rows, in ledger order; a record with an unsafe name is skipped (M2). */
export function bodyFiles(o: Pick<Opened, 'dir'>, records: RunRecord[]): BodyFile[] {
  const bySha = new Map<string, BodyFile>();
  for (const p of fileProofs(records)) {
    if (!isSafeEvidenceName(p.rec.file_name)) continue;
    const sha = p.rec.file_sha256 ?? '';
    const cur = bySha.get(sha);
    if (cur) { if (!cur.rows.includes(p.row)) cur.rows.push(p.row); cur.rec = p.rec; }
    else bySha.set(sha, { rec: p.rec, rows: [p.row], abs: join(o.dir, p.rec.file_name), rel: p.rec.file_name });
  }
  return [...bySha.values()];
}

/** True when the body shows the file's text itself (so it needs no upload). */
export const isInlined = (f: BodyFile): boolean => isTextFile(f.rec.file_name ?? '') && existsSync(f.abs);
const isMedia = (f: BodyFile): boolean => f.rec.file_kind === 'image' || f.rec.file_kind === 'video';

function tableText(pf: ParsedFile, role: string): string {
  const t = pf.tables.find(x => x.role === role);
  return t ? pf.lines.slice(t.headerLine - 1, t.endLine).join('\n') : '';
}

function embedOf(f: BodyFile, embeds: EmbedsDecl, limit: number, host: HostKind, info: string[]): string {
  const rec = f.rec;
  const name = rec.file_name ?? '';
  const vars: Record<string, string> = {
    row: f.rows.join(', '), label: fileLabel(name), path: `./${name}`, kind: rec.file_kind ?? '',
    sha256: rec.file_sha256 ?? '', steps: rec.steps ?? '', note: '', fence: '```', content: '',
  };
  if (isMedia(f) && host !== 'glab') return fill(rec.file_kind === 'image' ? embeds.image : embeds.video, vars);
  if (isInlined(f)) {
    const full = readFileSync(f.abs, 'utf-8');
    const cut = full.length > limit;
    vars.content = (cut ? full.slice(0, limit) : full).replace(/\n$/, '');
    vars.note = cut ? `, first ${limit} of ${full.length} characters` : '';
    const longest = Math.max(2, ...(vars.content.match(/`+/g) ?? []).map(s => s.length));
    vars.fence = '`'.repeat(longest + 1);
    return fill(embeds.text, vars);
  }
  if (isTextFile(name)) info.push(`info: ${name} is not on this machine; the body links it instead of showing it`);
  return fill(embeds.link, vars);
}

export interface RenderedBody { path: string; files: BodyFile[]; info: string[] }

/**
 * Write the body into the working folder as `<pr_body>.md`. null when the set has no body file (an older project
 * template set): `kg pr export` then skips the body and the host command. Reads the evidence file from disk, so
 * call it after `syncEvidence`. `host` picks the media format (GitLab does not rewrite relative references).
 */
export function writePrBody(o: Opened, host: HostKind = 'both'): RenderedBody | null {
  const name = o.set.set.pr_body;
  if (!name || !o.set.roles[name] || o.set.texts[name] === undefined) return null;
  const roles = o.set.roles[name];
  const info: string[] = [];
  const evName = fileDeclaring(o.set, 'evidence_table');
  const evPath = evName ? join(o.dir, `${evName}.md`) : '';
  const pf = evName && existsSync(evPath) ? parseFile(evName, readFileSync(evPath, 'utf-8'), o.set.roles[evName]) : null;
  const tr = pf ? sectionOf(pf, 'test_result') : undefined;
  const testResult = (tr?.body ?? []).map(b => b.text);
  while (testResult.length && !testResult[testResult.length - 1].trim()) testResult.pop();
  const files = bodyFiles(o, loadLedger(o.dir).records);
  const limit = typeof roles.text_limit === 'number' && roles.text_limit > 0 ? roles.text_limit : 4000;
  const values: Record<string, string> = {
    bead: `${o.model?.bead?.title ?? o.packet.title} (${o.packet.bead.ref})`,
    table: pf ? tableText(pf, 'evidence_table') : '',
    files_table: pf ? tableText(pf, 'evidence_files') : '',
    files: roles.embeds ? files.map(f => embedOf(f, roles.embeds as EmbedsDecl, limit, host, info)).join('\n\n') : '',
    test_result: testResult.join('\n'),
  };
  // one pass over the template text: a value that holds a slot token (a log naming one) is never substituted again
  const byToken = new Map(Object.entries(roles.slots ?? {}).map(([slot, token]) => [token, values[slot] ?? '']));
  const text = o.set.texts[name].replace(/\{\{[^{}]*\}\}/g, m => (byToken.has(m) ? byToken.get(m) as string : m));
  const path = join(o.dir, `${name}.md`);
  writeFileSync(path, `${text.trimEnd()}\n`); // the embedded text is never touched: a collapse of blank lines would change a log
  return { path, files, info };
}

/** One warning per file whose text (or replay steps) looks like it holds a secret. Nothing is changed (H2). */
export function secretWarnings(files: BodyFile[], maxBytes = 20 * 1048576): string[] {
  const out: string[] = [];
  for (const f of files) {
    const where: string[] = [];
    if (EVIDENCE_SECRET_LIKE.some(re => re.test(f.rec.steps ?? ''))) where.push('its replay steps');
    if (isTextFile(f.rec.file_name ?? '') && existsSync(f.abs)) {
      let text = '';
      try { text = readFileSync(f.abs, 'utf-8').slice(0, maxBytes); } catch { /* unreadable: not scanned */ }
      if (EVIDENCE_SECRET_LIKE.some(re => re.test(text))) where.push('its content');
    }
    if (where.length) out.push(`warning: ${f.rel} looks like it holds a secret in ${where.join(' and ')}; it is ${isInlined(f) ? 'shown in the body' : 'uploaded'} as it is: remove the secret, capture again, attach again`);
  }
  return out;
}

// ---------- the one host command ----------

export type HostKind = 'gh' | 'glab' | 'both';

/** The host name of a git remote URL (`git@h:o/r`, `https://u@h/o/r`, `ssh://git@h:22/o/r`), or ''. */
export function hostOf(remoteUrl: string): string {
  const m = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/]+@)?([^/:]+)/i.exec(remoteUrl.trim());
  return m ? m[1].toLowerCase() : '';
}

/** github.com, a host with "github" in its name (Enterprise) or a configured one -> gh; a gitlab host or a configured one -> glab; else both forms. */
export function detectHost(remoteUrl: string, hosts: { github: string[]; gitlab: string[] }): HostKind {
  const h = hostOf(remoteUrl);
  if (h && hosts.github.map(x => x.toLowerCase()).includes(h)) return 'gh';
  if (h && hosts.gitlab.map(x => x.toLowerCase()).includes(h)) return 'glab';
  if (h.includes('github')) return 'gh';
  if (h.includes('gitlab')) return 'glab';
  return 'both';
}

const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

export const MAX_ATTACH_FILES = 50;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export interface HostCommandInput {
  remoteUrl: string; hosts: { github: string[]; gitlab: string[] };
  title: string; draft: boolean; bodyPath: string; files: BodyFile[];
}

/** Printed lines (`next: ...`, absolute paths) and the warnings about count, size, secrets-free links and media. */
export function hostCommand(i: HostCommandInput): { lines: string[]; warnings: string[] } {
  const files = i.files.filter(f => isSafeEvidenceName(f.rec.file_name));
  const kind = detectHost(i.remoteUrl, i.hosts);
  const media = files.filter(isMedia);
  const glabFiles = files.filter(f => !isInlined(f)); // an inlined text file is in the body already
  const warnings: string[] = [];
  const attached = kind === 'gh' ? media : kind === 'glab' ? glabFiles : [...new Set([...media, ...glabFiles])];
  if (attached.length > MAX_ATTACH_FILES) warnings.push(`warning: ${attached.length} files to attach, more than ${MAX_ATTACH_FILES}; a host may refuse that many attachments`);
  for (const f of attached) {
    let bytes = f.rec.file_bytes ?? 0;
    try { bytes = statSync(f.abs).size; } catch { /* the record's size */ }
    const mb = (bytes / 1048576).toFixed(1);
    if (f.rec.file_kind === 'image' && bytes > MAX_IMAGE_BYTES) warnings.push(`warning: ${f.rel} is ${mb} MB, over the 10 MB a host accepts for an image`);
    if (f.rec.file_kind === 'video' && bytes > MAX_VIDEO_BYTES) warnings.push(`warning: ${f.rel} is ${mb} MB, over the 100 MB a host accepts for a video`);
  }
  if (kind !== 'glab') {
    const dead = files.filter(f => !isMedia(f) && !isInlined(f));
    if (dead.length) warnings.push(`warning: GitHub gets no upload for ${dead.map(f => f.rel).join(', ')}; the body links ${dead.length === 1 ? 'it' : 'them'} by a relative path that will not open: attach by hand`);
  }
  if (kind === 'both' && media.length) warnings.push('warning: the body embeds media the GitHub way; on GitLab they stay broken until pr.hosts.gitlab names the host and export is run again (media are then linked)');
  const attach = (list: typeof files): string => list.map(f => ` --attach ${shq(f.abs)}`).join('');
  const draft = i.draft ? ' --draft' : '';
  const gh = `gh pr create${draft} --title ${shq(i.title)} --body-file ${shq(i.bodyPath)}${attach(media)}`;
  const glab = `glab mr create${draft} --title ${shq(i.title)} --description-file ${shq(i.bodyPath)}${attach(glabFiles)}`;
  const lines = kind === 'gh' ? [`next: ${gh}`] : kind === 'glab' ? [`next: ${glab}`] : [`next (GitHub): ${gh}`, `next (GitLab): ${glab}`];
  return { lines, warnings };
}

/** The URL of the pr remote, or '' (no such remote). */
export function remoteUrlOf(root: string, remote: string): string {
  const r = git(root, ['remote', 'get-url', remote]);
  return r.status === 0 ? r.stdout.trim() : '';
}
