/** Where packets stand: `kg change status` and `list`. */
import { discoverProject } from '../../project.js';
import { activeTemplateSet } from '../templates.js';
import { getSetting } from '../settings.js';
import { packetDiffHash } from '../diff-hash.js';
import { runLint, fullTemplateCheck } from '../lint.js';
import { slotStates, urgentLine, reviewLine, settingsSourceLine, nextStepLine } from '../status.js';
import { resumeList, resumeLine, resumeHeader } from '../resume.js';
import { currentBranch, openPacket } from '../packet-store.js';
import { readBead } from '../bead.js';
import { verdictLine } from '../validate.js';
import { repeatStop } from '../repeat-stop.js';
import { validatorNextLine, rulesV } from '../validation-rules.js';
import { earlyStatusLine, openedPlanHash, readEarlyHeader } from '../early-read.js';
import { listRows, formatRow } from '../pr-list.js';
import { EXIT, out, err, startDir, parseFlags, requireAdopted, openParsed, type Handler } from './shared.js';

export const commands: Record<string, Handler> = {
  status: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', json: 'bool', resume: 'bool' });
    const packetId = typeof flags.packet === 'string' ? flags.packet : undefined;
    // In a linked worktree: which settings file is read (JSON output keeps stdout clean, so the line goes to stderr there)
    const here = discoverProject(startDir(), true);
    const sourceLine = here ? settingsSourceLine(here) : null;
    if (sourceLine) (flags.json ? err : out)(sourceLine);
    if (flags.resume) {
      // BR-2: after a restart, list the ticked tasks that no longer hold; nothing is unticked or written
      const o = await openParsed(flags, '');
      if (typeof o === 'number') return o;
      let rd: ReturnType<typeof packetDiffHash> | null = null;
      try { rd = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* W4 staleness is then skipped */ }
      const list = resumeList(o, rd);
      if (flags.json) out(JSON.stringify({ packet: o.packet.id, resume: list }, null, 2));
      else if (!list.length) out(`resume: every ticked task of ${o.packet.id} still holds`);
      else { out(resumeHeader(list.length, o.packet.id)); for (const i of list) out(resumeLine(i)); }
      return EXIT.OK;
    }
    const r = await runLint({ root: startDir(), packetId, complete: true });
    // a branch with no packet yet is the normal first state, not a failure (Epic knowle-8fcunma): same line, exit 0
    if (r.exitCode === 2 || r.exitCode === 4) {
      for (const l of r.info) err(l);
      for (const l of r.lines) out(l);
      return r.lookup === 'none' && !packetId ? EXIT.OK : r.exitCode;
    }
    const o = await openPacket({ root: startDir(), packetId, check: fullTemplateCheck, parse: true });
    const { slots, other } = slotStates(o, r.violations);
    if (flags.json) {
      out(JSON.stringify({ packet: o.packet.id, mode: o.packet.mode, branch: o.packet.branch, target: o.packet.target, bead: o.packet.bead, slots, other, info: r.info }, null, 2));
      return r.exitCode;
    }
    out(`Branch ${o.packet.branch} -> packet ${o.packet.id}, bead ${o.packet.bead.ref}`);
    const urgent = urgentLine(o.packet);
    if (urgent) out(urgent);
    const rl = reviewLine(o.packet);
    if (rl) out(rl);
    const width = Math.max(...slots.map(s => s.name.length)) + 2;
    for (const s of slots) out(`  ${s.n} ${s.name.padEnd(width)}${s.state}`);
    if (other) out(`  other: ${other} problems`);
    let sd: ReturnType<typeof packetDiffHash> | null = null;
    try { sd = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet); } catch { /* lint reported X0 */ }
    const beadSha = (await readBead(o.project, o.packet.bead.ref)).bead?.contentSha256 ?? null;
    const vl = verdictLine(o, sd, beadSha);
    if (vl) out(vl);
    // only while the full check is ahead for a change that is still on its branch; from a folder on another branch the packet's
    // branch is read, not that folder's HEAD
    let own = sd;
    if (currentBranch(o.project.workDir) !== o.packet.branch) {
      try { own = packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet, `refs/heads/${o.packet.branch}`); } catch { own = null; }
    }
    if (own && !own.empty && !own.merged && ['V1', 'V2'].includes(rulesV(o, own, beadSha)[0]?.rule ?? '')) out(earlyStatusLine(readEarlyHeader(o.dir), own, openedPlanHash(o, beadSha)));
    for (const l of await repeatStop(o)) out(l);
    const next = validatorNextLine(o, sd, beadSha);
    if (next) out(next);
    const step = nextStepLine(o.project.kgDir, o.project.projectDir, o.packet);
    if (step) out(step);
    out('Next: kg change lint --complete (lists each problem with its fix).');
    for (const l of r.info) err(l);
    return r.exitCode;
  },
  list: async (args) => {
    const { flags } = parseFlags(args, { bead: 'string', json: 'bool' });
    const { project, settings } = requireAdopted();
    const a = activeTemplateSet(project.projectDir, getSetting(settings, 'pr.gate.modes'), fullTemplateCheck);
    const rows = listRows(project.kgDir, { beadSlot: a.set?.set.bead ?? null, bead: typeof flags.bead === 'string' ? flags.bead : undefined });
    if (flags.json) { out(JSON.stringify({ packets: rows }, null, 2)); return EXIT.OK; }
    if (!rows.length) { out('no packets on this machine'); return EXIT.OK; }
    for (const r of rows) out(formatRow(r));
    return EXIT.OK;
  },
};

export const usage: Record<string, string> = {
  list: 'usage: kg change list [--bead REF] [--json]',
  status: 'usage: kg change status [--packet ID] [--json] [--resume]',
};
