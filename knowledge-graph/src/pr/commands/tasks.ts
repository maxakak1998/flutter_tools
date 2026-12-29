/** The task list: `kg change todo` and `tick`. */
import { fullTemplateCheck } from '../lint.js';
import { openPacket, OpenError } from '../packet-store.js';
import { cliSessionId } from '../../session-store.js';
import { syncSteps, tickTask } from '../steps.js';
import { EXIT, out, err, startDir, UsageError, parseFlags, openParsed, type Handler } from './shared.js';

export const commands: Record<string, Handler> = {
  todo: async (args) => {
    const [sub, ...rest] = args;
    if (sub !== 'sync') throw new UsageError('usage: kg change todo sync [--packet ID] [--session ID]');
    const { flags } = parseFlags(rest, { packet: 'string', session: 'string' });
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    const o = await openParsed(flags, sid); if (typeof o === 'number') return o;
    const r = await syncSteps(o, sid);
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.synced ? EXIT.OK : EXIT.USAGE;
  },
  tick: async (args) => {
    const { flags, positional } = parseFlags(args, { packet: 'string', session: 'string', undo: 'bool' });
    if (positional.length !== 1) throw new UsageError('usage: kg change tick <T-id> [--undo] [--packet ID] [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    try {
      const r = await tickTask(
        () => openPacket({ check: fullTemplateCheck, root: startDir(), packetId: typeof flags.packet === 'string' ? flags.packet : undefined, parse: true, sessionId: sid }),
        { tid: positional[0], undo: flags.undo === true, sessionId: sid },
      );
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exitCode;
    } catch (e) {
      if (e instanceof OpenError) { for (const l of e.notes) err(l); for (const l of e.lines) out(l); return e.exitCode; }
      throw e;
    }
  },
};

export const usage: Record<string, string> = {
  tick: 'usage: kg change tick <T-id> [--undo] [--packet ID] [--session ID]',
  todo: 'usage: kg change todo sync [--packet ID] [--session ID]',
};
