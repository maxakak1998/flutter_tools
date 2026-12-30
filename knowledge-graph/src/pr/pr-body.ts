/**
 * The PR/MR body (U6b) and the one host command `kg pr export` prints. The body is rendered from the set's body file
 * (set.json `pr_body`: its text holds the slots, its roles hold the embed formats and the text limit), into the
 * packet's WORKING folder (`state/pr/<id>/`, gitignored), never into the tracked mirror. Evidence files are referenced
 * relatively (`./evidence/<file>`): images and videos by their embed format (GitHub rewrites them when the file is
 * attached; GitLab does not, so a known GitLab host gets the link format), text inline in a collapsed block (truncated past
 * the limit, the sha256 of the full file shown). No template text lives here: every word comes from the set.
 * The KG never calls the host (D12): it only prints the command, and it only warns about secrets, it never edits a file.
 */
import { getSetting } from './settings.js';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { git, sha256Hex } from './diff-hash.js';
import { fileDeclaring } from './templates.js';
import { parseFile, splitRow, type ParsedFile } from './roles-parse.js';
import { tableRow } from './render.js';
import { DIFF_LINE, looksLikeSecret, fileLabel, renderTestResultBody, notesWithBypass, BYPASS_PREFIX, fileProofs, isSafeEvidenceName, isTextFile, loadLedger, sectionOf, type RunRecord } from './evidence.js';
import type { Opened } from './packet-store.js';
import { impactBlock } from './module-impact.js';
import type { EmbedsDecl } from './templates.js';
import { keptUrl, type UploadRecord } from './uploads.js';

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

/**
 * Share `budget` characters among outputs of the given sizes, shortest first: an output under its share is kept whole and frees
 * room for the others; the ones left share the rest, differing by at most one character. The result is in the order of `sizes`.
 */
export function waterFill(sizes: number[], budget: number): number[] {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a] - sizes[b]);
  const out = sizes.map(() => 0);
  let left = Math.max(0, budget);
  for (let k = 0; k < order.length; k++) {
    const n = order.length - k;
    const share = Math.floor(left / n);
    if (sizes[order[k]] <= share) { out[order[k]] = sizes[order[k]]; left -= sizes[order[k]]; continue; }
    const extra = left - share * n;
    for (let j = 0; j < n; j++) out[order[k + j]] = share + (j < extra ? 1 : 0);
    break;
  }
  return out;
}

/** The line a part cut to fit the host limit ends with. */
const cutNotice = (shown: number, full: number): string => `[cut to fit the host limit: ${shown} of ${full} characters shown]`;

function embedOf(f: BodyFile, embeds: EmbedsDecl, limit: number, host: HostKind, info: string[], kept: UploadRecord[] | undefined, textLimit: number, cuts: string[]): string {
  const rec = f.rec;
  const name = rec.file_name ?? '';
  const vars: Record<string, string> = {
    row: f.rows.join(', '), label: fileLabel(name), path: (host === 'glab' && keptUrl(kept, f)) || `./${name}`, kind: rec.file_kind ?? '',
    sha256: rec.file_sha256 ?? '', steps: rec.steps ?? '', note: '', fence: '```', content: '',
  };
  if (isMedia(f) && host !== 'glab') return fill(rec.file_kind === 'image' ? embeds.image : embeds.video, vars);
  if (isInlined(f)) {
    const full = readFileSync(f.abs, 'utf-8');
    const cut = full.length > limit;
    const hostCut = cut && limit < Math.min(full.length, textLimit); // cut below the text limit: the host-limit fill did it, so at a line end
    let body = cut ? full.slice(0, limit) : full;
    if (hostCut) { const at = full.slice(0, limit + 1).lastIndexOf('\n'); body = at >= 0 ? full.slice(0, at) : ''; }
    const shown = hostCut ? body.length : limit;
    vars.content = body.replace(/\n$/, '');
    vars.note = cut ? `, first ${shown} of ${full.length} characters` : '';
    if (hostCut) {
      vars.content += `${vars.content ? '\n' : ''}${cutNotice(shown, full.length)}`;
      cuts.push(`${fileLabel(name)} (${shown} of ${full.length})`);
    }
    const longest = Math.max(2, ...(vars.content.match(/`+/g) ?? []).map(s => s.length));
    vars.fence = '`'.repeat(longest + 1);
    return fill(embeds.text, vars);
  }
  if (isTextFile(name)) info.push(`info: ${name} is not on this machine; the body links it instead of showing it`);
  return fill(embeds.link, vars);
}

// ---------- machine paths ----------

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A cleaner for text that leaves the developer's machine: the repository's top folder becomes `<repo>`, then the home folder `~`, then the
 * temporary folder (as given and as resolved) `$TMPDIR`, in that order, each only where a whole path starts: not inside a longer path, and not
 * when a name only begins like the folder (`<home>2/x` stays).
 */
export function pathCleaner(root: string): (text: string) => string {
  const real = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const steps: [string[], string][] = [
    [top.status === 0 ? [top.stdout.trim(), real(top.stdout.trim())] : [], '<repo>'],
    [[homedir()], '~'],
    [[tmpdir(), real(tmpdir())], '$TMPDIR'],
  ];
  const compiled = steps.map(([folders, word]) => {
    const list = [...new Set(folders.map(f => f.replace(/\/+$/, '')).filter(f => f.length > 1))].sort((a, b) => b.length - a.length);
    return { word, re: list.length ? new RegExp(`(?<![\\w./~$-])(?:${list.map(escapeRe).join('|')})(?![\\w-]|\\.\\w)`, 'g') : null };
  });
  return text => compiled.reduce((t, c) => (c.re ? t.replace(c.re, () => c.word) : t), text);
}

// ---------- the copies of the packet files ----------

export interface BodyCopy { name: string; label: string; path: string; text: string }

/** `[ID] ` plus the first `max` characters of the text, cut at a word and ended by ` …` when cut. */
export function cutRequirement(cell: string, max = 60): string {
  const m = /^(\[[^\]]+\]\s*)([\s\S]*)$/.exec(cell);
  if (!m || m[2].length <= max) return cell;
  const head = m[2].slice(0, max);
  const at = head.lastIndexOf(' ');
  return `${m[1]}${(at > 0 ? head.slice(0, at) : head).trimEnd()} …`;
}

/** The evidence file as the body shows it: only the records made at the current diff hash in the test result, requirement cells cut. */
function evidenceCopy(o: Opened, name: string, text: string): string {
  const roles = o.set.roles[name];
  const pf = parseFile(name, text, roles);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const edits: { start: number; end: number; lines: string[] }[] = [];
  const tr = sectionOf(pf, 'test_result');
  const hash = tr ? DIFF_LINE.exec(tr.body[0]?.text ?? '')?.[1] : undefined;
  if (tr && hash) {
    const ledger = loadLedger(o.dir);
    edits.push({ start: tr.headingLine + 1, end: tr.headingLine + tr.body.length, lines: [tr.body[0].text, ...renderTestResultBody({ hash, targetRef: '', base: '', head: '', records: ledger.records, retired: ledger.retired }).slice(1)] });
  }
  // the skips of packet.json are listed in the notes, as sync writes them (item 30); with none, the notes stay as written
  const notes = sectionOf(pf, 'notes');
  if (notes && (o.packet.gate_bypass.length > 0 || notes.body.some(b => b.text.startsWith(BYPASS_PREFIX)))) {
    edits.push({ start: notes.headingLine + 1, end: notes.headingLine + notes.body.length, lines: notesWithBypass(notes.body.map(b => b.text), o.packet) });
  }
  const table = (roles.sections ?? []).find(s => s.role === 'evidence_table')?.table;
  const col = table ? table.columns.findIndex(c => c.role === 'requirement') : -1;
  const pt = pf.tables.find(t => t.role === 'evidence_table');
  if (pt && col >= 0) for (const r of pt.rows) edits.push({ start: r.line, end: r.line, lines: [tableRow(r.cells.map((c, i) => (i === col ? cutRequirement(c) : c)))] });
  for (const e of edits.sort((a, b) => b.start - a.start)) lines.splice(e.start - 1, e.end - e.start + 1, ...e.lines);
  return lines.join('\n');
}

/**
 * Write the copies of the packet files the body carries into `body/` of the packet's working folder, every one cleaned of machine paths:
 * the bead's file from `epic` (as the validation prompt reads it), the evidence file cut (evidenceCopy), the others as they are on disk.
 * A file that is not there is left out.
 */
export function writeBodyCopies(o: Opened, epic: string | null, clean: (t: string) => string): BodyCopy[] {
  const dir = join(o.dir, 'body');
  const labels = (o.set.roles[o.set.set.pr_body ?? '']?.packet_labels ?? {}) as Record<string, string>;
  const evName = fileDeclaring(o.set, 'evidence_table');
  const copies: BodyCopy[] = [];
  for (const name of o.set.set.files) {
    const disk = join(o.dir, `${name}.md`);
    let text: string | null = null;
    if (name === o.set.set.bead) text = epic;
    else if (existsSync(disk)) { const raw = readFileSync(disk, 'utf-8'); text = name === evName ? evidenceCopy(o, name, raw) : raw; }
    if (text === null) continue;
    mkdirSync(dir, { recursive: true });
    const cleaned = clean(text);
    const path = join(dir, `${name}.md`);
    writeFileSync(path, cleaned);
    copies.push({ name, label: (labels[name] ?? name).replace('{ref}', () => o.packet.bead.ref), path, text: cleaned });
  }
  return copies;
}

/** The account file's text without its title line, or ''. */
function accountBody(o: Opened): string {
  const name = o.set.set.account;
  const path = name ? join(o.dir, `${name}.md`) : '';
  if (!name || !existsSync(path)) return '';
  const lines = readFileSync(path, 'utf-8').replace(/\r\n/g, '\n').trimStart().split('\n'); // a blank line above the title is no title
  if (o.set.roles[name]?.title) lines.shift();
  return lines.join('\n').trim();
}

/** The account as it stands (`accountBody`: line ends and blank lines at its ends do not count); undefined when the set has none. */
export function accountHash(o: Opened): string | undefined {
  return o.set.set.account ? sha256Hex(accountBody(o)) : undefined;
}

/** The account differs from the one the last export wrote into the description; false when that export recorded none (never exported, an older kg, a set without an account). */
export function accountChanged(o: Opened): boolean {
  const written = o.packet.handed_over?.account_hash;
  const now = accountHash(o);
  return written !== undefined && now !== undefined && written !== now;
}

/** The Test Result of an evidence copy without the indented output lines under its `- run:` lines, and how many runs lost lines; one notice line follows the last `- run:` line. */
export function dropRunOutput(o: Opened, name: string, text: string): { text: string; runs: number } {
  const tr = sectionOf(parseFile(name, text, o.set.roles[name]), 'test_result');
  if (!tr) return { text, runs: 0 };
  const kept: string[] = [];
  let runs = 0; let inRun = false; let lastRun = -1; let droppedHere = false;
  for (const b of tr.body) {
    if (b.text.startsWith('- run:')) { inRun = true; droppedHere = false; lastRun = kept.length; kept.push(b.text); continue; }
    if (inRun && b.text.startsWith('    ')) { if (!droppedHere) { droppedHere = true; runs++; } continue; }
    inRun = false; kept.push(b.text);
  }
  if (!runs) return { text, runs: 0 };
  kept.splice(lastRun + 1, 0, `    (output lines of ${runs} runs cut to fit the host limit)`);
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.splice(tr.headingLine, tr.body.length, ...kept); // headingLine is 1-based: the body starts at index headingLine
  return { text: lines.join('\n'), runs };
}

/** The text up to the last line end at or before `share` characters, then the notice line; `text` is measured without its last line end. */
export function cutAtLine(text: string, share: number): { text: string; shown: number } {
  const whole = text.replace(/\n$/, '');
  const at = whole.slice(0, share + 1).lastIndexOf('\n');
  const shown = at >= 0 ? whole.slice(0, at) : '';
  return { text: `${shown}${shown ? '\n' : ''}${cutNotice(shown.length, whole.length)}`, shown: shown.length };
}

const fenceFor = (content: string): string => '`'.repeat(Math.max(2, ...(content.match(/`+/g) ?? []).map(x => x.length)) + 1);

export interface RenderedBody {
  path: string; files: BodyFile[]; info: string[];
  /** The paths of the copies a host attaches (GitLab) or shows in blocks (GitHub). */
  copies: string[];
  /** The body's length, the host limit that applies to it (GitHub or unknown host only; undefined = none) and its largest part. */
  chars: number; limit?: number; largest: { label: string; chars: number };
  /** One entry per part cut to fit the host limit (the Test Result output lines, a copy, a log); empty when nothing was cut. */
  cuts: string[];
  /** True when pr.body_footer is a text that was written into the body. */
  footer: boolean;
}

/**
 * Write the body into the working folder as `<pr_body>.md`. null when the set has no body file (an older project
 * template set): `kg pr export` then skips the body and the host command. Reads the evidence file from disk, so
 * call it after `syncEvidence`. `host` picks the media format (GitLab does not rewrite relative references).
 */
export function writePrBody(o: Opened, host: HostKind = 'both', epic: string | null = null): RenderedBody | null {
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
  const clean = pathCleaner(o.project.workDir);
  const parts: { label: string; chars: number }[] = [];
  // the author's closing line: part of the measured text, so the cuts below leave room for it
  const rawFooter = getSetting(o.settings, 'pr.body_footer');
  const footer = typeof rawFooter === 'string' ? rawFooter.trimEnd() : '';
  const footerInfo = rawFooter !== undefined && typeof rawFooter !== 'string'
    ? `info: pr.body_footer is not a text; no footer written | fix: kg settings set pr.body_footer '"<text>"'` : '';
  const impact = impactBlock(o); // gate 3: the module verdict table, '' when the switch is off or the record holds no row
  const accountToken = roles.slots?.account;
  const inAccount = !!accountToken && o.set.texts[name].includes(accountToken);
  const copies = writeBodyCopies(o, epic, clean);
  const caps = new Map<BodyFile, number>(); // each inlined output's own cut; the default is `limit`
  const capOf = (f: BodyFile): number => caps.get(f) ?? limit;
  const copyCaps = new Map<string, number>(); // a packet copy's cut under the host limit; no entry = whole
  const cuts: string[] = [];
  // the cut section's name comes from the set's heading (`## 3. Test Result`), never from a word kept here
  const trTitle = ((evName ? o.set.roles[evName]?.sections ?? [] : []).find(x => x.role === 'test_result')?.heading ?? '').replace(/^#+\s*(?:\d+\.\s*)?/, '');
  let dropRuns = false; // step 1 of the host-limit cut: the Test Result of the proof file copy loses its run output lines
  const noRuns = new Map<string, { text: string; runs: number }>();
  const copyText = (c: BodyCopy): string => {
    if (!dropRuns || c.name !== evName) return c.text;
    if (!noRuns.has(c.name)) noRuns.set(c.name, dropRunOutput(o, c.name, c.text));
    return noRuns.get(c.name)!.text;
  };
  /** The whole text with the current cuts; every call starts the parts and the info lines again. */
  const build = (): string => {
    parts.length = 0; info.length = 0; cuts.length = 0;
    const packetFiles = (): string => {
      const fmt = host === 'glab' ? roles.packet_line : roles.packet_block;
      return fmt ? copies.map(c => {
        const shown = copyText(c);
        if (host !== 'glab' && dropRuns && shown !== c.text) cuts.push(`${trTitle} run output of ${noRuns.get(c.name)?.runs ?? 0} runs`);
        const cap = copyCaps.get(c.name);
        const whole = shown.replace(/\n$/, '').length;
        let content = shown.replace(/\n$/, '');
        if (host !== 'glab' && cap !== undefined && cap < whole) { const x = cutAtLine(shown, cap); content = x.text; cuts.push(`${c.name}.md (${x.shown} of ${whole})`); }
        const text = host === 'glab' ? fill(fmt, { label: c.label, file: `${c.name}.md` }) : fill(fmt, { label: c.label, fence: fenceFor(c.text), content });
        parts.push({ label: c.label, chars: text.length });
        return text;
      }).join('\n\n') : '';
    };
    const values: Record<string, string> = {
      account: [accountBody(o), inAccount ? impact : ''].filter(Boolean).join('\n\n'),
      packet_files: packetFiles(),
      bead: `${o.model?.bead?.title ?? o.packet.title} (${o.packet.bead.ref})`,
      table: pf ? tableText(pf, 'evidence_table') : '',
      files_table: pf ? tableText(pf, 'evidence_files') : '',
      files: roles.embeds ? files.map(f => { const t = embedOf(f, roles.embeds as EmbedsDecl, capOf(f), host, info, o.packet.uploads, limit, cuts); parts.push({ label: fileLabel(f.rec.file_name ?? ''), chars: t.length }); return t; }).join('\n\n') : '',
      test_result: testResult.join('\n'),
    };
    // one pass over the template text: a value that holds a slot token (a log naming one) is never substituted again
    const byToken = new Map(Object.entries(roles.slots ?? {}).map(([slot, token]) => [token, values[slot] ?? '']));
    const replaced = o.set.texts[name].replace(/\{\{[^{}]*\}\}/g, m => (byToken.has(m) ? byToken.get(m) as string : m));
    const text = !inAccount && impact ? `${replaced.trimEnd()}\n\n${impact}` : replaced; // a body text with no account slot gets the block after its text
    parts.push({ label: 'account', chars: values.account.length });
    if (footerInfo) info.push(footerInfo);
    if (footer.trim()) { parts.push({ label: 'footer', chars: footer.length }); return `${clean(text).trimEnd()}\n\n${footer}\n`; }
    return `${clean(text).trimEnd()}\n`; // the embedded text keeps its blank lines (a collapse would change a log); only machine paths are cleaned
  };
  const hostLimit = host !== 'glab' && typeof roles.github_limit === 'number' ? roles.github_limit : undefined;
  let body = build();
  if (hostLimit !== undefined && body.length > hostLimit) {
    // step 1: the run output lines of the Test Result are the largest single part and the run lines still say what ran and its exit
    if (roles.packet_block && evName && copies.some(c => c.name === evName) && dropRunOutput(o, evName, copies.find(c => c.name === evName)!.text).runs > 0) { dropRuns = true; body = build(); }
  }
  if (hostLimit !== undefined && body.length > hostLimit && (roles.embeds || roles.packet_block)) {
    // step 2, F15: the cut per output is only an upper bound; the outputs and the packet copies share what the rest of the text leaves under the host limit
    const shownLogs = roles.embeds ? files.filter(f => isInlined(f) && !(isMedia(f) && host !== 'glab')) : [];
    const shownCopies = roles.packet_block ? copies.filter(c => copyText(c).replace(/\n$/, '').length > 0) : [];
    const sizes = [...shownLogs.map(f => Math.min(readFileSync(f.abs, 'utf-8').length, limit)), ...shownCopies.map(c => copyText(c).replace(/\n$/, '').length)];
    let budget = hostLimit - (body.length - sizes.reduce((a, b) => a + b, 0));
    for (let k = 0; k < 12 && sizes.length; k++) {
      const share = waterFill(sizes, budget);
      shownLogs.forEach((f, i) => caps.set(f, share[i]));
      shownCopies.forEach((c, i) => copyCaps.set(c.name, share[shownLogs.length + i]));
      body = build();
      if (body.length <= hostLimit || budget <= 0) break;
      budget -= body.length - hostLimit; // the notes and fences the cuts add are part of the body
    }
  }
  const path = join(o.dir, `${name}.md`);
  writeFileSync(path, body);
  const largest = parts.reduce((a, b) => (b.chars > a.chars ? b : a), { label: '', chars: 0 });
  return { path, files, info, copies: copies.map(c => c.path), chars: body.length, limit: hostLimit, largest, cuts: [...cuts], footer: !!footer.trim() };
}

/** Where a proof file looks like it holds a secret: its replay steps and/or its content (empty when it does not). The one scanner behind the export warning and rule X6. */
export function secretPlaces(f: BodyFile, maxBytes = 20 * 1048576): string[] {
  const where: string[] = [];
  if (looksLikeSecret(f.rec.steps ?? '')) where.push('its replay steps');
  if (isTextFile(f.rec.file_name ?? '') && existsSync(f.abs)) {
    let text = '';
    try { text = readFileSync(f.abs, 'utf-8').slice(0, maxBytes); } catch { /* unreadable: not scanned */ }
    if (looksLikeSecret(text)) where.push('its content');
  }
  return where;
}

/** One warning per file whose text (or replay steps) looks like it holds a secret. Nothing is changed (H2). */
export function secretWarnings(files: BodyFile[], maxBytes = 20 * 1048576): string[] {
  const out: string[] = [];
  for (const f of files) {
    const where = secretPlaces(f, maxBytes);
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

export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

export const MAX_ATTACH_FILES = 50;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export interface HostCommandInput {
  remoteUrl: string; hosts: { github: string[]; gitlab: string[] };
  title: string; draft: boolean; bodyPath: string; files: BodyFile[];
  /** The copies of the packet files (`RenderedBody.copies`): a GitLab command attaches them. */
  copies?: string[];
  /** The address recorded in packet.json once the change is open: the command then replaces that change's body instead of opening one. */
  changeUrl?: string;
}

/** Printed lines (`next: ...`, absolute paths) and the warnings about count, size, secrets-free links and media. */
export function hostCommand(i: HostCommandInput): { lines: string[]; warnings: string[] } {
  const files = i.files.filter(f => isSafeEvidenceName(f.rec.file_name));
  const kind = detectHost(i.remoteUrl, i.hosts);
  if (i.changeUrl) {
    // the change exists: replace its body (GitHub `gh pr edit`, GitLab `glab mr update`); no upload, since --attach would append again on every export
    const iid = /\/merge_requests\/(\d+)/.exec(i.changeUrl)?.[1] ?? i.changeUrl;
    const ghEdit = `gh pr edit ${shq(i.changeUrl)} --body-file ${shq(i.bodyPath)}`;
    const glabUpdate = `glab mr update ${shq(iid)} --description-file ${shq(i.bodyPath)}`;
    return { lines: kind === 'gh' ? [`next: ${ghEdit}`] : kind === 'glab' ? [`next: ${glabUpdate}`] : [`next (GitHub): ${ghEdit}`, `next (GitLab): ${glabUpdate}`], warnings: [] };
  }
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
  const attachCopies = (i.copies ?? []).map(c => ` --attach ${shq(c)}`).join('');
  const draft = i.draft ? ' --draft' : '';
  const gh = `gh pr create${draft} --title ${shq(i.title)} --body-file ${shq(i.bodyPath)}${attach(media)}`;
  // a known GitLab host gets its evidence files by the upload commands (uploads.ts); an unknown host keeps the --attach form
  const glab = `glab mr create${draft} --title ${shq(i.title)} --description-file ${shq(i.bodyPath)}${attachCopies}${kind === 'glab' ? '' : attach(glabFiles)}`;
  const lines = kind === 'gh' ? [`next: ${gh}`] : kind === 'glab' ? [`next: ${glab}`] : [`next (GitHub): ${gh}`, `next (GitLab): ${glab}`];
  return { lines, warnings };
}

/** The URL of the pr remote, or '' (no such remote). */
export function remoteUrlOf(root: string, remote: string): string {
  const r = git(root, ['remote', 'get-url', remote]);
  return r.status === 0 ? r.stdout.trim() : '';
}
