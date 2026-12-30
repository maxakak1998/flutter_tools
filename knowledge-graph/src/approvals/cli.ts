/**
 * `kg change ask|wait|approve|reject|approved` (board-approvals). The handlers take their helpers from `src/pr/commands/shared.ts`, handed in by `src/pr/cli.ts`
 * (output, flag parsing, packet opening, session ids) so this folder holds no copy of them.
 */
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { createApproval, answerApproval, readApproval, listApprovals, type ApprovalRecord } from './store.js';
import { approvalCheck, approvalLine, approvalWho } from './check.js';
import { epicSubject, packetSubject, recheckSubject, releaseSubject, type Asked } from './subject.js';
import { checkState, historyState, type CheckState } from '../pr/repeat-stop.js';
import { waitForApproval } from './wait.js';
import { answersWith, namesId, replyAnswer } from './words.js';
import { readPersonPrompts } from '../pr/person-prompt.js';
import { readBead } from '../pr/bead.js';
import { activeTemplateSet } from '../pr/templates.js';
import { fullTemplateCheck } from '../pr/lint.js';
import { getSetting, type LoadedSettings } from '../pr/settings.js';
import { APPROVAL_POINTS, type ApprovalPoint, type AskPoint, type RecheckChoice } from '../pr/config.js';
import type { Opened } from '../pr/packet-store.js';
import type { ProjectInfo } from '../project.js';
import { createHash } from 'crypto';

type Flags = Record<string, string | boolean>;
type Handler = (args: string[]) => Promise<number>;

export interface CliDeps {
  out(line?: string): void;
  err(line: string): void;
  UsageError: new (message: string) => Error;
  parseFlags(args: string[], spec: Record<string, 'bool' | 'string'>): { flags: Flags; positional: string[] };
  requireAdopted(): { project: ProjectInfo; settings: LoadedSettings };
  open(flags: Flags): Promise<Opened | number>;
  cliSessionId(): string;
  rootSessionOf(sessionId: string): string;
}

const MAX_REASON = 500;
const MAX_SENTENCE = 300;
const WAY_FLAGS = ['split', 'limit', 'go-on'] as const;
/** The line of an `ask`: the record, and how the person answers it. */
const askedLine = (id: string, point: AskPoint, work: string): string =>
  `asked ${id}: ${point} for ${work} | next: start kg change wait ${id} as a background command, end your message with the line "Approve ${point} ${id}?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve ${id}" / "duyệt ${id}" / "duyet ${id}" at any time; "reject ${id}" rejects`;

const isPoint = (s: string | undefined): s is ApprovalPoint => !!s && (APPROVAL_POINTS as readonly string[]).includes(s);

export function approvalHandlers(d: CliDeps): Record<string, Handler> {
  const usageErr = (m: string): Error => new d.UsageError(m);

  const pointArg = (positional: string[], usage: string): ApprovalPoint => {
    if (!isPoint(positional[0]) || positional.length !== 1) throw usageErr(`${usage} | point is one of ${APPROVAL_POINTS.join(', ')}`);
    return positional[0];
  };

  /** What a point is about right now: from the packet, from `--bead` (epic before a packet exists) or from `--subject` (release). */
  async function asked(point: ApprovalPoint, flags: Flags, sid: string): Promise<Asked | number> {
    const { project, settings } = d.requireAdopted();
    if (point === 'release') {
      if (typeof flags.subject !== 'string' || !flags.subject.trim()) throw usageErr('release needs --subject <channel>:<full commit id> | fix: kg change ask release --subject dev:<sha> --view-file <file>');
      let text: string | undefined;
      if (typeof flags['view-file'] === 'string') {
        const p = resolve(process.cwd(), flags['view-file']);
        if (!existsSync(p)) throw usageErr(`${flags['view-file']} does not exist`);
        text = readFileSync(p, 'utf-8');
      }
      return { work: flags.subject, bead: '', packet: '', subject: releaseSubject(flags.subject, text) };
    }
    if (point === 'epic' && typeof flags.bead === 'string' && typeof flags.packet !== 'string') {
      const active = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
      if (!active.set) { for (const l of active.k1) d.out(l); return 4; }
      const { bead } = await readBead(project, flags.bead, sid);
      if (!bead) { d.out(`B1 bead ${flags.bead}: not found | fix: create it with issue_create`); return 1; }
      return { work: flags.bead, bead: flags.bead, packet: '', subject: epicSubject(active.set.roles[active.set.set.bead], bead.title, bead.description) };
    }
    const o = await d.open(flags);
    if (typeof o === 'number') return o;
    const a = await packetSubject(o, point, sid);
    if (!a) throw usageErr(`${point} of ${o.packet.id} cannot be read now (no ${point === 'epic' ? 'bead' : point === 'output' ? 'output file' : 'diff'}) | fix: kg change lint`);
    return a;
  }

  /** Who answers `point` now; the hand-over of an urgent packet is the owner's whatever the setting says, so its packet is read. */
  async function whoAnswers(settings: LoadedSettings, point: ApprovalPoint, flags: Flags): Promise<'agent' | 'owner' | number> {
    const who = approvalWho(settings, point);
    if (who === 'owner' || point !== 'handover') return who;
    const o = await d.open(flags);
    return typeof o === 'number' ? o : approvalWho(settings, point, !!o.packet.urgent);
  }
  const noStop = (point: ApprovalPoint): number => { d.out(`${point}: the agent decides here; no approval needed`); return 0; };

  /** The way `ask recheck` proposes, from its flags; which ids a split may name is judged against the history. */
  function wayOf(flags: Flags): RecheckChoice {
    const given = WAY_FLAGS.filter(f => flags[f] !== undefined);
    if (given.length !== 1) throw usageErr('ask recheck takes one of --split, --limit or --go-on | fix: kg change ask recheck --split R-1, --limit "<sentence>" or --go-on');
    if (given[0] === 'go-on') return { way: 'go-on' };
    const value = String(flags[given[0]]);
    if (given[0] === 'split') return { way: 'split', ids: [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))] };
    const sentence = value.trim();
    if (!sentence || /[\r\n]/.test(sentence)) throw usageErr('--limit takes one sentence on one line');
    if (sentence.length > MAX_SENTENCE) throw usageErr(`the sentence is ${sentence.length} characters; at most ${MAX_SENTENCE}`);
    return { way: 'limit', sentence };
  }

  /** `ask recheck`: write the pending record and print the question; a way that cannot be asked writes nothing. */
  async function askRecheck(flags: Flags): Promise<number> {
    const choice = wayOf(flags);
    const o = await d.open(flags);
    if (typeof o === 'number') return o;
    const s: CheckState = checkState(o);
    if (!s.changed && !s.fails.size) throw usageErr(`the newest check of ${o.packet.id} failed no requirement and its history is as kg wrote it: there is nothing to ask`);
    if (choice.way === 'split' && (!choice.ids.length || choice.ids.some(id => !s.fails.has(id)))) {
      throw usageErr(`--split may name the requirements the newest check failed: ${s.fails.size ? [...s.fails.keys()].join(', ') : 'there is none'}`);
    }
    const { project } = d.requireAdopted();
    const subject = recheckSubject(o, s, choice);
    const rec = createApproval(project.kgDir, { kind: 'recheck', work: o.packet.id, subject, choice, history_state: historyState(o.dir), bead: o.packet.bead.ref, packet: o.packet.id, askedBy: d.rootSessionOf(d.cliSessionId()) });
    d.out(askedLine(rec.id, 'recheck', o.packet.id));
    d.out(rec.subject.text);
    return 0;
  }

  return {
    ask: async (args) => {
      const { flags, positional } = d.parseFlags(args, { packet: 'string', bead: 'string', subject: 'string', 'view-file': 'string', split: 'string', limit: 'string', 'go-on': 'bool' });
      const usage = 'usage: kg change ask <epic|output|handover|release|recheck> [--packet ID] [--bead REF] [--subject S --view-file F] [--split IDS | --limit SENTENCE | --go-on]';
      if (positional.length === 1 && positional[0] === 'recheck') return askRecheck(flags);
      if (WAY_FLAGS.some(f => flags[f] !== undefined)) throw usageErr(`--split, --limit and --go-on belong to kg change ask recheck | ${usage}`);
      const point = pointArg(positional, usage);
      const { project, settings } = d.requireAdopted();
      const who = await whoAnswers(settings, point, flags);
      if (typeof who === 'number') return who;
      if (who === 'agent') return noStop(point);
      const sid = d.cliSessionId();
      const a = await asked(point, flags, sid);
      if (typeof a === 'number') return a;
      const rec = createApproval(project.kgDir, { kind: point, work: a.work, subject: a.subject, bead: a.bead, packet: a.packet, askedBy: d.rootSessionOf(sid) });
      d.out(askedLine(rec.id, point, a.work));
      return 0;
    },
    wait: async (args) => {
      const { positional } = d.parseFlags(args, {});
      if (positional.length !== 1) throw usageErr('usage: kg change wait <id>');
      const { project } = d.requireAdopted();
      return waitForApproval(project.kgDir, positional[0], l => d.out(l));
    },
    approve: async (args) => answer(args, 'approve'),
    reject: async (args) => answer(args, 'reject'),
    approved: async (args) => {
      const { flags, positional } = d.parseFlags(args, { packet: 'string', subject: 'string' });
      const point = pointArg(positional, 'usage: kg change approved <epic|output|handover|release> [--packet ID | --subject S]');
      const { project, settings } = d.requireAdopted();
      const who = await whoAnswers(settings, point, flags);
      if (typeof who === 'number') return who;
      if (who === 'agent') return noStop(point);
      const a = await asked(point, flags, d.cliSessionId());
      if (typeof a === 'number') return a;
      const line = approvalLine(point, approvalCheck(project.kgDir, point, a.work, a.subject.hash));
      if (line) { d.out(line); return 1; }
      d.out(`${point}: approved`);
      return 0;
    },
  };

  async function answer(args: string[], kind: 'approve' | 'reject'): Promise<number> {
    const { flags, positional } = d.parseFlags(args, kind === 'reject' ? { reason: 'string' } : {});
    if (positional.length !== 1) throw usageErr(kind === 'approve' ? 'usage: kg change approve <id>' : 'usage: kg change reject <id> --reason TEXT');
    const id = positional[0];
    let reason = '';
    if (kind === 'reject') {
      reason = typeof flags.reason === 'string' ? flags.reason.trim() : '';
      if (!reason) throw usageErr('reject needs --reason TEXT (at most 500 characters) | fix: kg change reject <id> --reason "what to change"');
      if (reason.length > MAX_REASON) throw usageErr(`the reason is ${reason.length} characters; at most ${MAX_REASON}`);
    }
    const { project } = d.requireAdopted();
    const rec = readApproval(project.kgDir, id);
    if (!rec) { d.out(`no approval ${id} | fix: kg change ask <point>`); return 1; }
    if (rec.status !== 'pending') { d.out(`already answered: ${rec.status}${rec.via ? ` via ${rec.via}` : ''}`); return 1; }
    const root = d.rootSessionOf(d.cliSessionId());
    const after = Date.parse(rec.asked_at);
    const prompts = (root ? readPersonPrompts(root) : []).filter(p => Date.parse(p.at) > after);
    const line = `Approve ${rec.kind} ${id}?`;
    // a message naming the id counts by its own rule; a first reply to this record's question line counts by the reply rule
    const counted = prompts.filter(p => namesId(p.words, id) || (p.reply === true && p.q?.kind === 'approve' && p.q.words.join(' ') === `${rec.kind} ${id}`));
    const newest = counted.length ? counted[counted.length - 1] : null;
    const settles = !newest ? false : namesId(newest.words, id) ? answersWith(newest.words, id, kind) : replyAnswer(newest.words) === kind;
    if (!newest || !settles) {
      const fix = `fix: show the person the question, end your message with the line "${line}", then run it again after they answer`;
      const last = prompts.length ? prompts[prompts.length - 1] : null;
      if (!last) d.out(`${kind}: the person wrote nothing after the ask of ${id} | ${fix}`);
      else if (last.q?.kind === 'approve' && last.q.words.join(' ') === `${rec.kind} ${id}`) d.out(`${kind}: the person's newest message after the ask answered "${line}" but its words settle nothing | ${fix}`);
      else d.out(`${kind}: the person's newest message after the ask answered a message ending "${last.last ?? '(a message the KG could not read)'}", not "${line}" | ${fix}`);
      return 1;
    }
    const r = answerApproval(project.kgDir, id, { status: kind === 'approve' ? 'approved' : 'rejected', via: 'terminal', reason, words: newest.words, prompt_sha256: newest.sha256 || createHash('sha256').update(newest.words).digest('hex') });
    if (!r.ok) { d.out(r.line); return 1; }
    d.out(kind === 'approve' ? `approved ${id} (terminal)` : `rejected ${id}: ${reason} (terminal)`);
    return 0;
  }
}

export type { ApprovalRecord };
export { listApprovals };
