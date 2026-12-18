/**
 * `kg change bead write <ref>|--new --file F [--priority p0..p3]` (Epic knowle-qhvtilb): an Epic file goes whole into its bead
 * through the daemon's own issue_create / issue_update, so nothing is spilled into OUTPUT and no raw daemon call is needed.
 * Returns lines; src/pr/cli.ts prints them. Exit codes: 0 written; 1 the daemon refused or could not be reached; 2 a file or
 * option fault (nothing written, the daemon not called).
 */
import { readFileSync } from 'fs';
import type { ProjectInfo } from '../project.js';
import { loadConfig } from '../config.js';
import { ensureDaemon } from '../daemon-manager.js';
import { ISSUE_DESCRIPTION_MAX, descriptionCapLine } from '../issue-cap.js';
import { splitEpicTitle } from './agent-review.js';
import type { RolesFile } from './templates.js';

export const BEAD_WRITE_USAGE = 'usage: kg change bead write <ref> --file F --version N | kg change bead write --new --file F [--priority p0|p1|p2|p3] [--session ID] (the file starts with its title line, as the Epic template says; a write to an existing bead names the version its text is based on with --version N)';
const PRIORITIES = ['p0', 'p1', 'p2', 'p3'];

export interface BeadWriteOptions {
  project: ProjectInfo;
  roles: RolesFile | undefined;
  ref?: string;
  isNew: boolean;
  file?: string;
  priority?: string;
  /** The text of --version: the version of the bead the file's text is based on (an existing bead only). */
  version?: string;
  sessionId: string;
}
export interface BeadWriteResult { lines: string[]; info: string[]; exit: 0 | 1 | 2 }

const fault = (line: string): BeadWriteResult => ({ lines: [line], info: [], exit: 2 });

/** The title line the active Epic roles ask for, with `{name}` shown as `<title>` (a bead holds an Epic). */
const titleForm = (roles: RolesFile | undefined): string => (roles?.title?.line ?? '# {name}').replace('{name}', '<title>');

class DaemonRefusal extends Error {}

export async function runBeadWrite(o: BeadWriteOptions): Promise<BeadWriteResult> {
  if (o.isNew === (o.ref !== undefined)) return fault(`${o.isNew ? '--new takes no ref' : 'name a bead ref or --new'} | ${BEAD_WRITE_USAGE}`);
  if (!o.file) return fault(`--file F is required | ${BEAD_WRITE_USAGE}`);
  if (!o.sessionId) return fault(`no session id: the daemon needs one | fix: run inside Claude Code (CLAUDE_CODE_SESSION_ID), or pass --session <id> (kg session list)`);
  if (o.priority !== undefined && !o.isNew) return fault(`--priority goes with --new only | ${BEAD_WRITE_USAGE}`);
  if (o.priority !== undefined && !PRIORITIES.includes(o.priority)) return fault(`--priority must be p0, p1, p2 or p3, not "${o.priority}" | ${BEAD_WRITE_USAGE}`);

  let expected: number | undefined;
  if (o.version !== undefined) {
    if (o.isNew) return fault(`--version goes with a bead ref, not --new | ${BEAD_WRITE_USAGE}`);
    if (!/^[1-9]\d*$/.test(o.version)) return fault(`--version must be a whole number of 1 or more, not "${o.version}" | ${BEAD_WRITE_USAGE}`);
    expected = Number(o.version);
  }

  let text: string;
  try {
    // fatal: invalid UTF-8 is refused, not replaced by U+FFFD; a leading byte-order mark is dropped before the title line is looked for
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(o.file)).replace(/^﻿/, '');
  } catch (e) {
    const cause = e instanceof TypeError ? 'not valid UTF-8' : ((e as NodeJS.ErrnoException).code ?? (e as Error).message);
    return fault(`cannot read ${o.file}: ${cause} | fix: pass a readable UTF-8 text file`);
  }
  if (!text.trim()) return fault(`${o.file} is empty | fix: write the Epic into it first`);

  const { title, body } = splitEpicTitle(text, o.roles);
  if (o.isNew && !title) return fault(`${o.file} has no title line (expected "${titleForm(o.roles)}") | fix: start the file with its title line, as the Epic template says`);
  if (!body) return fault(`${o.file} has a title line but no body | fix: write the Epic body below the title`);
  if (body.length > ISSUE_DESCRIPTION_MAX) return fault(descriptionCapLine(body.length));

  let url: string;
  try { url = await ensureDaemon(o.project, loadConfig()); }
  catch (e) { return { lines: [`the KG daemon could not be reached: ${(e as Error).message.split('\n')[0]} | fix: kg doctor`], info: [], exit: 1 }; }

  const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
    const res = await fetch(`${url}/rpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params: { ...params, client_session_id: o.sessionId }, id: 1 }),
      signal: AbortSignal.timeout(60_000),
    });
    const reply = await res.json() as { result?: T; error?: { message?: string } };
    if (reply.error) throw new DaemonRefusal(reply.error.message ?? `${method} failed`);
    return reply.result as T;
  };
  const n = body.length.toLocaleString('en-US');
  try {
    if (o.isNew) {
      const r = await rpc<{ issue_ref: string }>('issue_create', { title, description: body, source: `file:${o.file}`, ...(o.priority ? { priority: o.priority } : {}) });
      return { lines: [`bead ${r.issue_ref} created, v1, description ${n} characters`], info: [], exit: 0 };
    }
    const shown = await rpc<{ issue: { title: string; version: number } }>('issue_show', { issue_ref: o.ref });
    if (expected === undefined) {
      return fault(`--version N is required for an existing bead: bead ${o.ref} is v${shown.issue.version}; name the version your text is based on (issue_show, or the "vN -> vM" line of your last write) | fix: kg change bead write ${o.ref} --file ${o.file} --version <the version you read>`);
    }
    // R-7: a file whose first line is this bead's bare title would be stored as body text and the daemon would refuse it as a repeated title
    if (!title) {
      const lines = text.split(/\r?\n/);
      const first = lines.findIndex(l => l.trim() !== '');
      if (first !== -1 && lines[first].trim() === shown.issue.title && (lines[first + 1] === undefined || lines[first + 1].trim() === '')) {
        const form = titleForm(o.roles).replace('<title>', shown.issue.title);
        return fault(`${o.file} starts with the bead's title "${shown.issue.title}" as a plain line | fix: write that line as "${form}" (the title line the Epic template asks for), or remove it`);
      }
    }
    const r = await rpc<{ version: number }>('issue_update', { issue_ref: o.ref, ...(title ? { title } : {}), description: body, expected_version: expected });
    return {
      lines: [`bead ${o.ref} v${shown.issue.version} -> v${r.version}, description ${n} characters`],
      info: title ? [] : [`info: the file has no title line; the bead keeps its title "${shown.issue.title}" (expected "${titleForm(o.roles)}")`],
      exit: 0,
    };
  } catch (e) {
    if (e instanceof DaemonRefusal) {
      const conflict = /^Version conflict for \S+: expected (\d+), current (\d+)\./.exec(e.message);
      if (conflict) return { lines: [`bead ${o.ref} is v${conflict[2]}, your text is based on v${conflict[1]} | fix: read it (issue_show), merge the changes into your file, then write with --version ${conflict[2]}`], info: [], exit: 1 };
      return { lines: [e.message], info: [], exit: 1 };
    }
    return { lines: [`the KG daemon could not be reached: ${(e as Error).message} | fix: kg doctor`], info: [], exit: 1 };
  }
}
