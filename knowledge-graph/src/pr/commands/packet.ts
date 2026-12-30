/** Open, move or drop a packet: `kg change new`, `rebind`, `abandon`. */
import { discoverProject } from '../../project.js';
import { activeTemplateSet, effectiveModes } from '../templates.js';
import { getSetting } from '../settings.js';
import { createPacket, currentBranch, findPacket, isTargetBranch, PacketLookupError, listPackets, rebindPacket } from '../packet-store.js';
import { shq } from '../pr-body.js';
import { epicText } from '../render.js';
import { readBead } from '../bead.js';
import { packetHold, requirementPrefix } from '../repeat-stop.js';
import { applyEpicGoal } from '../epic-goal.js';
import { cliSessionId } from '../../session-store.js';
import { latestUrgent, readPersonPrompts } from '../person-prompt.js';
import { consentFor, consentRefusal } from '../consent.js';
import { briefsFromSync } from '../../links/bead-links.js';
import { architectDocFolders } from '../modules.js';
import { abandonPacket, abandonEpic } from '../steps.js';
import { currentEpicRecord, missingRecordLine, REVIEW_FIX } from '../agent-review.js';
import { EXIT, out, err, startDir, UsageError, parseFlags, requireAdopted, open, rootSessionOf, type Handler } from './shared.js';

/** The options of a refused `kg change new`, re-rendered in a fixed order for the hint's command (a value is quoted only when it needs it). */
function newHintOptions(flags: Record<string, string | boolean>): string {
  const q = (v: string): string => (/^[A-Za-z0-9._/,:@=-]+$/.test(v) ? v : shq(v));
  let out = '';
  for (const k of ['bead', 'branch', 'target', 'scope', 'grounding'] as const) if (typeof flags[k] === 'string') out += ` --${k} ${q(flags[k] as string)}`;
  if (flags.short) out += ' --short';
  if (flags.urgent) out += ' --urgent';
  if (typeof flags.review === 'string') out += ` --review ${q(flags.review)}`;
  if (typeof flags['author-model'] === 'string') out += ` --author-model ${q(flags['author-model'])}`;
  return out;
}

/**
 * BR-2: the person's consent to drop `ref`, read from the person records of the caller's root. null = consented; else the one
 * refusal line. The session comes from the environment when it is set (an agent inside a session cannot point the check at
 * another root), else from `--session` (BR-9, choice 9).
 */
function dropRefusal(kgDir: string, ref: string, sessionFlag: unknown): string | null {
  const sid = (process.env.CLAUDE_CODE_SESSION_ID ?? '').trim() || (typeof sessionFlag === 'string' ? sessionFlag.trim() : '');
  if (!sid) return `abandon: dropping ${ref} needs the person's consent, but no session id, so no words of the person can be read | fix: run it inside the Claude Code session where the person asked`;
  const c = consentFor(readPersonPrompts(rootSessionOf(sid)), ref, briefsFromSync(kgDir).map(b => b.ref), new Date());
  if (c.kind === 'drop') return null;
  return consentRefusal('drop', ref, c);
}

export const commands: Record<string, Handler> = {
  new: async (args) => {
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', grounding: 'string', short: 'bool', urgent: 'bool', review: 'string', 'author-model': 'string' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg change new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--grounding used|empty|unavailable] [--short | --urgent] [--review agent --author-model M]');
    // Epic knowle-mpwa6d9 BR-6: autonomy mode; the author's model is needed so rule V4 can compare it with the validator's
    if (flags.review !== undefined && flags.review !== 'agent') throw new UsageError('--review takes agent (it adds the checks V1 to V5; pr.approvals decides the stops)');
    if (flags['author-model'] !== undefined && flags.review !== 'agent') throw new UsageError('--author-model needs --review agent');
    if (flags.review === 'agent' && (typeof flags['author-model'] !== 'string' || !flags['author-model'].trim())) throw new UsageError('--review agent needs --author-model M, the model that writes the code (rule V4 compares it with the validator\'s) | fix: kg change new <slug> --bead REF --review agent --author-model sonnet');
    if (flags.review === 'agent' && flags.urgent) throw new UsageError('an urgent packet takes the person\'s one review before merge, not the agent\'s');
    const grounding = typeof flags.grounding === 'string' ? flags.grounding : 'used';
    if (grounding !== 'used' && grounding !== 'empty' && grounding !== 'unavailable') throw new UsageError('--grounding takes used, empty or unavailable (spec 11.1)');
    const { project, settings } = requireAdopted();
    const modesSetting = getSetting(settings, 'pr.gate.modes');
    const active = activeTemplateSet(project.projectDir, modesSetting);
    if (!active.set) { for (const l of active.k1) out(l); return EXIT.TOOL; }
    if ((flags.short || flags.urgent) && !active.set.shortTexts) throw new UsageError(`--short needs short_dir in the active template set (${active.dir})`);
    const branch = typeof flags.branch === 'string' ? flags.branch : currentBranch(project.workDir);
    if (!branch) throw new UsageError('HEAD is detached; pass --branch B');
    const target = typeof flags.target === 'string' ? flags.target : String(getSetting(settings, 'pr.target_branch'));
    const remote = String(getSetting(settings, 'pr.remote'));
    // D2: a packet never lives on its own target branch
    if (isTargetBranch(branch, target, String(getSetting(settings, 'pr.target_branch')))) throw new UsageError(branch + ' is the target branch | fix: git switch -c <type>/<slug> first, then kg change new');
    // Epic knowle-0579qjm: only the person's own prompt, seen by the hook, makes a packet urgent (BR-1)
    let urgent;
    if (flags.urgent) {
      if (!branch.startsWith('hotfix/')) throw new UsageError(`an urgent packet lives on a hotfix/<slug> branch, this is ${branch} | fix: git worktree add -b hotfix/<slug> <repo>/.claude/worktrees/<slug> ${target}`);
      const root = rootSessionOf(cliSessionId());
      const rec = root ? latestUrgent(root) : null;
      if (!rec) throw new UsageError('no declaration of urgent by the person in the last 30 minutes for this session | fix: the person writes "urgent" (or /kg-work urgent) with the task; an agent cannot declare it');
      urgent = { words: rec.words, at: rec.at, sha256: rec.sha256 };
    }
    const { bead, info } = await readBead(project, flags.bead);
    for (const l of info) err(l);
    if (!bead) { out(`B1 packet.json: bead ${flags.bead} not found | fix: create it with issue_create, or kg change new --bead <ref>`); return EXIT.NEGATIVE; }
    // Epic knowle-mpwa6d9 BR-4, BR-5: no packet without a current agent review of the Epic; an urgent packet is never refused for it
    const epicNow = epicText(active.set.roles[active.set.set.bead], bead.title, bead.description);
    if (!urgent && !currentEpicRecord(project.kgDir, active.set.roles[active.set.set.bead], bead.title, bead.description)) throw new UsageError(missingRecordLine('epic', epicNow, REVIEW_FIX.epic(bead.ref)));
    const modeFiles = effectiveModes(active.set, modesSetting).full;
    const scope = typeof flags.scope === 'string' ? flags.scope.split(',').map(s => s.trim()).filter(Boolean) : [];
    // Epic knowle-6ce0k8n BR-9: a second packet of the bead is no way around a held one
    const prefix = requirementPrefix(active.set);
    for (const e of listPackets(project.kgDir)) {
      if (!e.packet || e.id === id || e.packet.bead.ref !== bead.ref) continue;
      let held: string | null;
      // a packet whose packet.json cannot be read was passed over above; a history that cannot be read holds, as nothing says it is free
      try { held = packetHold(project.kgDir, e.dir, e.packet, prefix); }
      catch (x) { held = `packet ${e.id} of bead ${bead.ref} is held: its history cannot be read (${(x as Error).message.split('\n')[0]}) | fix: restore verdicts.jsonl in ${e.dir}, then kg change new again`; }
      if (held) throw new UsageError(held);
    }
    try {
      const r = createPacket(project.kgDir, {
        id, mode: 'full', branch, target, bead, set: active.set, modeFiles,
        scope, grounding, short: !!flags.short || !!flags.urgent, urgent,
        reviewMode: flags.review === 'agent' ? 'agent' : undefined, authorModel: flags.review === 'agent' ? String(flags['author-model']).trim() : undefined,
        workDir: project.workDir, hintOptions: newHintOptions(flags),
        architectDocs: architectDocFolders(project.projectDir, (getSetting(settings, 'pr.grounding.architect_docs') as string[]) ?? []),
      });
      out(`created packet ${id} for ${branch} -> ${remote}/${target}, bead ${bead.ref} v${bead.version}`);
      out(`folder: ${r.dir}`);
      for (const f of r.files) out(`  ${f}`);
      // W3 (design 5.2): the packet's scope becomes the root's goal (there is no approval step, KG decision 07a5a90c)
      const goalLines = applyEpicGoal({ kgDir: project.kgDir, sessionId: cliSessionId(), bead, set: active.set, scope, packet: id });
      for (const l of goalLines) (l.startsWith('info:') ? err : out)(l);
      return EXIT.OK;
    } catch (e) {
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
  rebind: async (args) => {
    const { flags } = parseFlags(args, { branch: 'string', target: 'string', packet: 'string' });
    if (typeof flags.branch !== 'string') throw new UsageError('usage: kg change rebind --branch B [--target T] [--packet ID]');
    // The author is usually already on the new branch, which has no packet yet: use the project's only packet then.
    const proj = discoverProject(startDir());
    if (proj && typeof flags.packet !== 'string') {
      try { findPacket(proj.kgDir, proj.workDir, {}); }
      catch (e) {
        if (e instanceof PacketLookupError && e.kind === 'none') {
          const all = listPackets(proj.kgDir).filter(x => x.packet);
          if (all.length === 1) flags.packet = all[0].id;
        }
      }
    }
    const o = await open(flags); if (typeof o === 'number') return o;
    // D2: a packet never lives on its own target branch
    if (isTargetBranch(flags.branch, typeof flags.target === 'string' ? flags.target : o.packet.target, String(getSetting(o.settings, 'pr.target_branch')))) throw new UsageError(flags.branch + ' is the target branch | fix: git switch -c <type>/<slug> first, then kg change rebind --branch <that branch>');
    try {
      const r = rebindPacket({
        root: o.project.workDir, kgDir: o.project.kgDir, dir: o.dir, packet: o.packet,
        branch: flags.branch, target: typeof flags.target === 'string' ? flags.target : undefined, remote: String(getSetting(o.settings, 'pr.remote')),
      });
      out(`packet ${r.packet.id} -> ${r.packet.branch} (target ${r.packet.target})${r.matched ? ', diff matches a run captured on the origin branch' : ''}`);
      out('next: kg change evidence sync (the change line names the new branch), then kg change gate');
      return EXIT.OK;
    } catch (e) {
      if (e instanceof PacketLookupError) throw new UsageError(e.message);
      throw e;
    }
  },
  abandon: async (args) => {
    const { flags } = parseFlags(args, { packet: 'string', reason: 'string', session: 'string', epic: 'string' });
    if (typeof flags.reason !== 'string' || !flags.reason.trim()) throw new UsageError('usage: kg change abandon [--packet ID | --epic REF] --reason TEXT [--session ID]');
    const sid = cliSessionId(typeof flags.session === 'string' ? flags.session : undefined);
    if (typeof flags.epic === 'string') {
      // the way out with no state/pr/<id>/ on this machine: drops the Epic's open steps only
      if (flags.packet !== undefined) throw new UsageError('--epic and --packet exclude each other');
      const { project } = requireAdopted();
      const known = briefsFromSync(project.kgDir).map(b => b.ref);
      const epicRef = known.includes(flags.epic) ? flags.epic : known.find(r => r.endsWith(`-${flags.epic}`)) ?? flags.epic;
      const refusal = dropRefusal(project.kgDir, epicRef, flags.session);
      if (refusal) { out(refusal); return EXIT.USAGE; }
      const r = await abandonEpic(project, { epic: flags.epic, sessionId: sid, reason: flags.reason.trim() });
      for (const l of r.lines) out(l);
      for (const l of r.info) err(l);
      return r.exitCode;
    }
    const o = await open(flags); if (typeof o === 'number') return o;
    const refusal = dropRefusal(o.project.kgDir, o.packet.bead.ref, flags.session);
    if (refusal) { out(refusal); return EXIT.USAGE; }
    const r = await abandonPacket(o, { sessionId: sid, reason: flags.reason.trim() });
    for (const l of r.lines) out(l);
    for (const l of r.info) err(l);
    return r.exitCode;
  },
};

export const usage: Record<string, string> = {
  abandon: 'usage: kg change abandon [--packet ID | --epic REF] --reason TEXT [--session ID]',
  new: 'usage: kg change new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--grounding used|empty|unavailable] [--short | --urgent] [--review agent --author-model M]',
  rebind: 'usage: kg change rebind --branch B [--target T] [--packet ID]',
};
