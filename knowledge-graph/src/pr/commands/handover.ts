/** Hand the work over and take the answer in: `kg change export`, `review`, `stamp`, `feedback`. */
import { resolve } from 'path';
import { cliSessionId } from '../../session-store.js';
import { recordReview, ReviewRefusal } from '../review.js';
import { runExport } from '../export.js';
import { stampSlot, StampError } from '../stamp.js';
import { runFeedback } from '../feedback.js';
import { homedir } from 'os';
import { EXIT, out, err, startDir, UsageError, parseFlags, open, rootSessionOf, type Handler } from './shared.js';

export const commands: Record<string, Handler> = {
  stamp: async (args) => {
    const { flags, positional } = parseFlags(args, { producer: 'string', model: 'string', packet: 'string' });
    const slot = positional[0];
    if (!slot) throw new UsageError('usage: kg change stamp <SLOT> [--producer person] [--model M]');
    if (flags.producer !== undefined && flags.producer !== 'person') throw new UsageError('--producer takes only "person" (a runner records itself)');
    const o = await open(flags); if (typeof o === 'number') return o;
    try {
      const e = await stampSlot(o, slot, { person: flags.producer === 'person', model: typeof flags.model === 'string' ? flags.model : undefined, sessionId: process.env.CLAUDE_CODE_SESSION_ID ?? '', home: homedir() });
      out(`stamped ${slot}: producer ${e.producer}, model ${e.model} (${e.model_source})`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof StampError) throw new UsageError(e2.message); throw e2; }
  },
  review: async (args) => {
    const { flags } = parseFlags(args, { person: 'bool', packet: 'string' });
    if (!flags.person) throw new UsageError('usage: kg change review --person [--packet ID]  (records the person\'s one review of an urgent packet)');
    const o = await open(flags); if (typeof o === 'number') return o;
    const sid = cliSessionId();
    try {
      const r = await recordReview(o, rootSessionOf(sid), sid);
      out(`review recorded for ${o.packet.id}: "${r.words.slice(0, 80)}" at ${r.at}`);
      return EXIT.OK;
    } catch (e2) { if (e2 instanceof ReviewRefusal) throw new UsageError(e2.message); throw e2; }
  },
  export: async (args) => {
    const { flags } = parseFlags(args, { url: 'string', draft: 'bool', uploads: 'string' });
    const r = await runExport({
      root: startDir(), draft: !!flags.draft,
      uploads: typeof flags.uploads === 'string' ? flags.uploads : undefined,
      url: typeof flags.url === 'string' ? flags.url : undefined,
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  feedback: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', mark: 'string', json: 'bool' });
    const file = positional[0];
    if (!file) throw new UsageError('usage: kg change feedback <file> [--mark KEYS] [--json] [--packet ID]');
    const r = await runFeedback({
      root: startDir(), file: resolve(process.cwd(), file),
      packetId: typeof flags.packet === 'string' ? flags.packet : undefined,
      mark: typeof flags.mark === 'string' ? flags.mark.split(',').map(s => s.trim()).filter(Boolean) : [],
      json: !!flags.json, sessionId: cliSessionId(),
    });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
};

export const usage: Record<string, string> = {
  export: 'usage: kg change export [--url ADDRESS] [--draft]',
  feedback: 'usage: kg change feedback <file> [--mark KEYS] [--json] [--packet ID]',
  review: "usage: kg change review --person [--packet ID]  (records the person's one review of an urgent packet)",
  stamp: 'usage: kg change stamp <SLOT> [--producer person] [--model M] [--packet ID]',
};
