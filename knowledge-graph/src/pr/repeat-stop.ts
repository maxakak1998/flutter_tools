/**
 * The stop after repeated fails of the code check (Epic knowle-6ce0k8n): what the history of a packet says, whether a table
 * of situations is complete, and the lines that hold the next check. Everything is read from disk at the moment of the call.
 * It writes nothing and prints nothing.
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { listApprovals, type ApprovalRecord } from '../approvals/store.js';
import { readRecord } from './agent-review.js';
import { readBead } from './bead.js';
import { git } from './diff-hash.js';
import { listDeclOf, readPacket, type Opened, type PacketJson } from './packet-store.js';
import { parseFile, splitRow, type Item } from './roles-parse.js';
import { fileDeclaring, type TemplateSet } from './templates.js';

export const HISTORY_FILE = 'verdicts.jsonl';
export const STOP_PREFIX = 'no further code check: ';
const MAX_COMBINATIONS = 100_000;
const NO_TABLE = 'no table of situations';

export interface HistoryMark { bytes: number; sha256: string }
interface Entry { id?: unknown; result?: unknown; reason?: unknown }

const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

/** The mark of the history file as it stands. */
export function historyMark(dir: string): HistoryMark {
  const data = readFileSync(join(dir, HISTORY_FILE));
  return { bytes: data.length, sha256: sha(data) };
}

/**
 * The history as it stands now: the mark of packet.json and the size and sha256 of the file. A check moves the mark, so
 * putting the file back as it was after one does not give the same state again.
 */
export function historyState(dir: string): string {
  const file = existsSync(join(dir, HISTORY_FILE)) ? historyMark(dir) : null;
  return sha(JSON.stringify([readPacket(dir).check_history ?? null, file]));
}

/** A packet with a mark has a changed history when the file is missing or is not what the mark says; with no mark it is whole. */
export function historyChanged(dir: string, mark: HistoryMark | undefined): boolean {
  if (!mark) return false;
  if (!existsSync(join(dir, HISTORY_FILE))) return true;
  const now = historyMark(dir);
  return now.bytes !== mark.bytes || now.sha256 !== mark.sha256;
}

/** The answered checks: the lines that parse and hold at least one requirement result. Every other line is passed over. */
function answeredChecks(history: string): Array<{ line: string; entries: Entry[]; status: unknown }> {
  return history.split('\n').flatMap(line => {
    let rows: unknown;
    let status: unknown;
    try { const parsed = JSON.parse(line); rows = parsed?.requirements; status = parsed?.status; } catch { return []; }
    return Array.isArray(rows) && rows.length ? [{ line, status, entries: rows.filter((r): r is Entry => !!r && typeof r === 'object') }] : [];
  });
}

/** The hash an answer of the person is given for. */
export function answeredHash(history: string): string {
  return `sha256:${sha(answeredChecks(history).map(c => c.line).join('\n'))}`;
}

const failedIds = (entries: Entry[], prefix: string): Set<string> => {
  const own = new RegExp(`^${prefix}-\\d+(\\.\\d+)?$`); // a set may number by phase, such as R-1.2
  return new Set(entries.filter(e => e.result === 'fail' && typeof e.id === 'string' && own.test(e.id)).map(e => e.id as string));
};

const numberOf = (id: string): number => Number(id.slice(id.lastIndexOf('-') + 1));

/** The failing requirements (the newest answered check failed them), each with the number of checks that failed it. */
export function failCounts(history: string, prefix: string): Map<string, number> {
  const fails = answeredChecks(history).map(c => failedIds(c.entries, prefix));
  const newest = [...(fails.at(-1) ?? [])].sort((a, b) => numberOf(a) - numberOf(b));
  return new Map(newest.map(id => [id, fails.filter(f => f.has(id)).length]));
}

export function requirementPrefix(set: TemplateSet): string {
  return listDeclOf(set, 'requirements')?.id_prefix ?? 'R';
}

/** What the history and the contract of an opened packet say now. */
export interface CheckState {
  history: string;
  historyPath: string;
  changed: boolean;
  answered: number;
  failedChecks: number;
  fails: Map<string, number>;
  /** The reason the newest check gave for each failing requirement. */
  reasons: Map<string, string>;
  contractName: string;
  contract: string;
  /** The readable requirements of the contract by id. */
  requirements: Map<string, Item>;
}

const contractName = (o: Opened): string => fileDeclaring(o.set, 'requirements') as string;
const readText = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf-8') : '');

function itemsOf(o: Opened, role: string): Item[] {
  const name = fileDeclaring(o.set, role);
  if (!name) return [];
  return parseFile(name, readText(join(o.dir, `${name}.md`)), o.set.roles[name]).items.filter(i => i.role === role);
}

export function checkState(o: Opened): CheckState {
  const prefix = requirementPrefix(o.set);
  const historyPath = join(o.dir, HISTORY_FILE);
  const history = readText(historyPath);
  const checks = answeredChecks(history);
  const fails = failCounts(history, prefix);
  const newest = checks.at(-1)?.entries ?? [];
  const reasons = new Map([...fails.keys()].map(id => [id, String(newest.find(e => e.id === id && e.result === 'fail')?.reason ?? '')]));
  const name = contractName(o);
  return {
    history, historyPath, fails, reasons,
    changed: historyChanged(o.dir, readPacket(o.dir).check_history),
    answered: checks.length,
    // a check fails by a requirement, or as kg reported it (a HIGH issue, the model's own FAIL)
    failedChecks: checks.filter(c => c.status === 'fail' || failedIds(c.entries, prefix).size > 0).length,
    contractName: `${name}.md`,
    contract: readText(join(o.dir, `${name}.md`)),
    requirements: new Map(itemsOf(o, 'requirements').map(i => [i.id, i])),
  };
}

const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The sections `### Situations of <id>` outside code blocks, each with its table rows and `Test:` paths. */
function situationSections(text: string, id: string): Array<{ rows: string[]; tests: string[] }> {
  const found: Array<{ rows: string[]; tests: string[] }> = [];
  let open: { rows: string[]; tests: string[] } | null = null;
  let fence = '';
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const mark = FENCE_LINE.exec(line);
    if (fence) {
      if (mark && mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      continue;
    }
    if (mark) { fence = mark[1]; continue; }
    if (/^ {0,3}#{1,6}(\s|$)/.test(line)) {
      open = line.trim() === `### Situations of ${id}` ? { rows: [], tests: [] } : null;
      if (open) found.push(open);
    } else if (open && /^ {0,3}\|/.test(line)) open.rows.push(line);
    else if (open && /^ {0,3}Test:/.test(line)) open.tests.push(line.trim().slice('Test:'.length).trim());
  }
  return found;
}

function committedFile(root: string, path: string): boolean {
  if (!path) return false;
  const type = (dir: string, spec: string): string => { const r = git(dir, ['cat-file', '-t', spec]); return r.status === 0 ? r.stdout.trim() : ''; };
  const here = type(root, `HEAD:./${path}`);
  if (here) return here === 'blob';
  const top = git(root, ['rev-parse', '--show-toplevel']);
  return top.status === 0 && type(top.stdout.trim(), `HEAD:${path}`) === 'blob';
}

const namesPath = (text: string, path: string): boolean =>
  new RegExp(`(?<![\\w-])(?<![\\w-]/)${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w/-]|\\.\\w)`).test(text);

/** The first fault of the table of situations of requirement `id`, in the order of the contract (t1 to t10); null when it is complete. */
export function tableFault(o: Opened, id: string): string | null {
  const file = `${contractName(o)}.md`;
  const contract = readText(join(o.dir, file));
  const sections = situationSections(contract, id);
  if (!sections.length) return `${NO_TABLE} in ${file}`;
  if (sections.length > 1) return `two tables of situations in ${file}`;
  const { rows, tests } = sections[0];
  const header = rows.length ? splitRow(rows[0]) : [];
  if (header.length < 2) return 'the header has no situation column';
  const columns: Array<{ name: string; values: string[] }> = [];
  for (const cell of header.slice(0, -1)) {
    const at = cell.indexOf(':');
    const name = at < 0 ? '' : cell.slice(0, at).trim();
    if (!name) return `the header has a column with no name ("${cell}")`;
    const values = cell.slice(at + 1).split(',').map(v => v.trim());
    if (values.some(v => !v)) return `the header has an empty value in column ${name}`;
    if (values.length < 2) return `the header has fewer than two values in column ${name}`;
    if (new Set(values).size < values.length) return `the header has a value twice in column ${name}`;
    if (values.includes('any')) return `the header lists the value "any" in column ${name}`;
    if (columns.some(c => c.name === name)) return `the header has the column ${name} twice`;
    columns.push({ name, values });
  }
  let body = rows.slice(1);
  if (body.length && splitRow(body[0]).every(c => /^:?-+:?$/.test(c))) body = body.slice(1);
  const parsed: Array<{ cells: number[][]; result: string; wide: boolean }> = [];
  for (const [n, line] of body.entries()) {
    const cells = splitRow(line);
    if (cells.length !== header.length) return `row ${n + 1} has ${cells.length} cells, the header has ${header.length}`;
    const picked: number[][] = [];
    let wide = false;
    for (const [i, c] of columns.entries()) {
      const words = cells[i] === 'any' ? c.values : [...new Set(cells[i].split(',').map(v => v.trim()))];
      const wrong = words.find(w => !c.values.includes(w));
      if (wrong !== undefined) return `row ${n + 1} has "${wrong}", which column ${c.name} does not list`;
      if (cells[i] === 'any' || words.length > 1) wide = true;
      picked.push(words.map(w => c.values.indexOf(w)));
    }
    const result = cells[cells.length - 1];
    if (!result) return `row ${n + 1} has an empty result`;
    parsed.push({ cells: picked, result, wide });
  }
  const total = columns.reduce((n, c) => n * c.values.length, 1);
  if (total > MAX_COMBINATIONS) return `more than ${MAX_COMBINATIONS} combinations (${total})`;
  // the first column varies slowest; a count stops at 2, which is enough to tell "none", "one" and "several"
  const strides = columns.map((_, i) => columns.slice(i + 1).reduce((n, c) => n * c.values.length, 1));
  const rowsAt = new Uint8Array(total);
  for (const row of parsed) {
    const walk = (column: number, index: number): void => {
      if (column === columns.length) { if (rowsAt[index] < 2) rowsAt[index]++; return; }
      for (const v of row.cells[column]) walk(column + 1, index + v * strides[column]);
    };
    walk(0, 0);
  }
  const named = (index: number): string => columns.map((c, i) => `${c.name} = ${c.values[Math.floor(index / strides[i]) % c.values.length]}`).join(', ');
  if (rowsAt.indexOf(0) >= 0) return `no row for ${named(rowsAt.indexOf(0))}`;
  if (rowsAt.indexOf(2) >= 0) return `two rows for ${named(rowsAt.indexOf(2))}`;
  if (new Set(parsed.map(r => r.result)).size === 1 && parsed.some(r => r.wide)) return 'every row has the same result: write each combination in a row of its own, without "any"';
  if (tests.length !== 1) return tests.length ? 'two "Test:" lines or more' : 'no "Test:" line';
  const [test] = tests;
  if (!committedFile(o.project.workDir, test)) return `the test "${test}" is not a file of the commit HEAD`;
  if (!itemsOf(o, 'evidence_required').some(ev => ev.refs.includes(id) && namesPath(ev.text, test))) return `no proof row of ${id} names ${test}`;
  const review = readRecord(o.project.kgDir, 'output', contract);
  if (!review || review.status !== 'pass' || review.converged !== true) return `no review of the present ${file} passed with no open finding`;
  return null;
}

/**
 * The newest question of the kind `recheck` of a packet that no later one replaced, when it was asked for these answered
 * lines and, where the history is not whole, for exactly this state of it.
 */
function answerFor(kgDir: string, dir: string, packetId: string, history: string, changed: boolean): ApprovalRecord | null {
  const newest = listApprovals(kgDir).filter(r => r.kind === 'recheck' && r.work === packetId && !r.replaced_by).at(-1);
  return newest && newest.subject.hash === answeredHash(history) && (!changed || newest.history_state === historyState(dir)) ? newest : null;
}

const oneSpace = (t: string): string => t.replace(/\s+/g, ' ').trim();
const checksOf = (id: string, n: number): string => `${id} failed ${n} check${n === 1 ? '' : 's'}`;

async function personLine(o: Opened, s: CheckState, sessionId: string | undefined): Promise<string | null> {
  const stuck = [...s.fails].filter(([id, n]) => n >= 3 && s.requirements.has(id));
  const gone = [...s.fails.keys()].filter(id => !s.requirements.has(id));
  if (!s.changed && !stuck.length && !gone.length) return null;
  const goneCause = (id: string): string => `${id} is gone from ${s.contractName} (put it back, or ask for a split)`;
  const causes = [...stuck.map(([id, n]) => checksOf(id, n)), ...gone.map(goneCause), ...(s.changed ? [`${HISTORY_FILE} was changed (restore it)`] : [])].join(', ');
  const split = s.fails.size ? '--split <ids>, ' : '';
  const first = (of: string): string => `${STOP_PREFIX}${of} | the person decides | fix: kg change ask recheck ${split}--limit "<sentence>" or --go-on`;
  const answer = answerFor(o.project.kgDir, o.dir, o.packet.id, s.history, s.changed);
  const choice = answer?.choice;
  if (!answer || !choice) return first(causes);
  if (answer.status === 'pending') return `${STOP_PREFIX}${causes} | recheck ${answer.id} waits for the person | fix: kg change wait ${answer.id} in the background`;
  if (answer.status === 'rejected') return `${STOP_PREFIX}${causes} | recheck ${answer.id} rejected: ${oneSpace(answer.reason)} | fix: do what it says, then kg change ask recheck again`;
  if (answer.status !== 'approved') return first(causes);
  const accepted = `${STOP_PREFIX}${causes} | recheck ${answer.id} is accepted | fix: `;
  if (choice.way === 'split') {
    const still = choice.ids.filter(id => s.requirements.has(id));
    if (still.length) return `${accepted}take ${still.join(', ')} out of ${s.contractName}`;
    const unnamed = gone.filter(id => !choice.ids.includes(id));
    return unnamed.length ? first(unnamed.map(goneCause).join(', ')) : null;
  }
  if (gone.length) return first(gone.map(goneCause).join(', '));
  if (choice.way === 'go-on') return null;
  const { bead } = await readBead(o.project, o.packet.bead.ref, sessionId);
  const sentence = oneSpace(choice.sentence);
  const written = !!bead && [s.contract, `${bead.title}\n${bead.description}`].every(text => oneSpace(text).includes(sentence));
  return written ? null : `${accepted}write this into the Epic and ${s.contractName}, word for word: "${choice.sentence}"`;
}

/** The line that names each requirement without a complete table, followed by the form where one has no table at all. */
function tableLines(o: Opened, s: CheckState): string[] {
  const held = [...s.fails].filter(([id, n]) => n >= 2 && s.requirements.has(id))
    .map(([id, n]) => ({ id, n, fault: tableFault(o, id) }))
    .filter((h): h is { id: string; n: number; fault: string } => h.fault !== null);
  if (!held.length) return [];
  const line = `${STOP_PREFIX}${held.map(h => `${checksOf(h.id, h.n)}: ${h.fault}`).join('; ')} | fix: complete each table in ${s.contractName}, then kg change output review, then repair the code for each situation | reasons of all checks: ${s.historyPath}`;
  const bare = held.find(h => h.fault.startsWith(NO_TABLE));
  return [line, ...(bare ? [`### Situations of ${bare.id}`, 'Test: <path of the test>', '| <what it depends on>: <value>, <value> | <result> |', '| --- | --- |'] : [])];
}

/** The lines that hold the next code check of this packet; empty when nothing is held. */
export async function repeatStop(o: Opened, sessionId?: string): Promise<string[]> {
  const s = checkState(o);
  const person = await personLine(o, s, sessionId);
  return [...(person ? [person] : []), ...tableLines(o, s)];
}

/**
 * Why `kg change new` opens no second packet beside this one (BR-9): a requirement failed its newest check and has failed
 * twice or more, or the history was changed, and the person accepted no split for these checks. null when it is free.
 */
export function packetHold(kgDir: string, dir: string, packet: PacketJson, prefix: string): string | null {
  const history = readText(join(dir, HISTORY_FILE));
  const fails = failCounts(history, prefix);
  const twice = [...fails].filter(([, n]) => n >= 2);
  const changed = historyChanged(dir, packet.check_history);
  if (!twice.length && !changed) return null;
  const answer = answerFor(kgDir, dir, packet.id, history, changed);
  if (answer?.status === 'approved' && answer.choice?.way === 'split') return null;
  const why = [...twice.map(([id, n]) => checksOf(id, n)), ...(changed ? [`${HISTORY_FILE} was changed`] : [])].join(', ');
  const way = fails.size ? `go on in packet ${packet.id}, or ask for a split: kg change ask recheck --split ${[...fails.keys()].join(',')} --packet ${packet.id}` : `go on in packet ${packet.id}`;
  return `packet ${packet.id} of bead ${packet.bead.ref} is held (${why}), and a second packet would start the count again | fix: ${way}`;
}
