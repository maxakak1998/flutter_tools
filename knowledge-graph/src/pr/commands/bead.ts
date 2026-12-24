/** The bead a packet follows: `kg change bead`. */
import { activeTemplateSet } from '../templates.js';
import { getSetting } from '../settings.js';
import { refreshBead } from '../packet-store.js';
import { fullTemplateCheck } from '../lint.js';
import { readBead } from '../bead.js';
import { cliSessionId } from '../../session-store.js';
import { runBeadWrite, BEAD_WRITE_USAGE } from '../bead-write.js';
import { EXIT, out, err, UsageError, parseFlags, requireAdopted, open, type Handler } from './shared.js';

export const commands: Record<string, Handler> = {
  /** `kg change bead <sub>`: commands that act on the bead a packet follows (Epic knowle-d3z4522). */
  bead: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'refresh') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const sid = cliSessionId();
      const { bead, info } = await readBead(o.project, o.packet.bead.ref, sid);
      for (const l of info) err(l);
      if (!bead) { out(`B1 packet.json: bead ${o.packet.bead.ref} not found | fix: run where the background program holds the bead, or kg sync import`); return EXIT.NEGATIVE; }
      const r = refreshBead({ kgDir: o.project.kgDir, dir: o.dir, packet: o.packet, bead, set: o.set, modeFiles: o.modeFiles, sessionId: sid });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exit;
    }
    if (sub === 'write') {
      const { flags, positional } = parseFlags(rest, { file: 'string', new: 'bool', priority: 'string', session: 'string', version: 'string' });
      const ctx = requireAdopted();
      const active = activeTemplateSet(ctx.project.projectDir, getSetting(ctx.settings, 'pr.gate.modes'), fullTemplateCheck);
      if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
      if (positional.length > 1) throw new UsageError(BEAD_WRITE_USAGE);
      const r = await runBeadWrite({
        project: ctx.project, roles: active.set.roles[active.set.set.bead], ref: positional[0], isNew: flags.new === true,
        file: typeof flags.file === 'string' ? flags.file : undefined, priority: typeof flags.priority === 'string' ? flags.priority : undefined,
        version: typeof flags.version === 'string' ? flags.version : undefined,
        sessionId: cliSessionId(typeof flags.session === 'string' ? flags.session : undefined),
      });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exit;
    }
    throw new UsageError(`usage: kg change bead refresh [--packet ID] | ${BEAD_WRITE_USAGE.replace('usage: ', '')}`);
  },
};

export const usage: Record<string, string> = {
  bead: `usage: kg change bead refresh [--packet ID] | ${BEAD_WRITE_USAGE.replace('usage: ', '')}`,
};
