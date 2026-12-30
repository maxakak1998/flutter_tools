/** Record proof: `kg change evidence`. */
import { resolve } from 'path';
import { getSetting } from '../settings.js';
import { packetDiffHash, git } from '../diff-hash.js';
import { rerunEvidence } from '../rerun.js';
import { createInterface } from 'readline/promises';
import { captureRun, recordManual, syncEvidence, evidenceShowLines, attachFile, detachFile, hiddenCaptureLines, fileProofs, loadLedger, retireRecord, ciNotGreen, isServerQuestion, proofState, dirtyPaths, rowIdProblem, AttachError, DirtyTreeError, CommandRefusedError } from '../evidence.js';
import { type Opened } from '../packet-store.js';
import { cliSessionId } from '../../session-store.js';
import { EXIT, out, err, UsageError, parseFlags, open, openParsed, stepsAfter, type Handler } from './shared.js';

/** `open`, and when `--row` is given the packet parsed and every id checked: a refused id is a UsageError before anything runs or is recorded. */
async function openChecked(flags: Record<string, string | boolean>): Promise<Opened | number> {
  if (typeof flags.row !== 'string') return open(flags);
  const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
  const problem = rowIdProblem(o, o.model, flags.row.split(',').map(s => s.trim()).filter(Boolean));
  if (problem) throw new UsageError(problem);
  return o;
}

export const commands: Record<string, Handler> = {
  evidence: async (args) => {
    const [sub, ...rest] = args;
    if (sub === 'run') {
      const { flags, rest: argv } = parseFlags(rest, { row: 'string', 'allow-dirty': 'bool', 'old-code': 'bool', packet: 'string' });
      if (argv.length === 0) throw new UsageError('usage: kg change evidence run [--row IDS] [--allow-dirty] [--old-code] -- CMD... (one command per run: a proof with two commands takes two runs, or one committed script)');
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      try {
        const r = await captureRun({
          root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [],
          argv, allowDirty: !!flags['allow-dirty'], oldCode: !!flags['old-code'], tailLines: Number(getSetting(o.settings, 'pr.evidence.tail_lines') ?? 20),
          onOutput: (c, s) => (s === 'out' ? process.stdout : process.stderr).write(c),
        });
        err(`kg change evidence: recorded ${r.record.id} (exit ${r.exitCode})`);
        if (ciNotGreen(r.record) || (r.record.old_code && isServerQuestion(r.record))) {
          err(`kg change evidence: ${r.record.id} does not prove its row: ${proofState(r.record, null).reason}`); // the judge's order: a commit mismatch is named before the result
          return r.exitCode || EXIT.NEGATIVE;
        }
        return r.exitCode;
      } catch (e) { if (e instanceof DirtyTreeError || e instanceof CommandRefusedError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'manual') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      if (typeof flags.row !== 'string') throw new UsageError('usage: kg change evidence manual --row IDS');
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      if (!process.stdin.isTTY) throw new UsageError('kg change evidence manual needs a terminal: a person records a manual check');
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const steps = (await rl.question('Steps you followed: ')).trim();
      const observed = (await rl.question('What you saw: ')).trim();
      const held = /^y/i.test((await rl.question('Did it hold? [y/n] ')).trim());
      const defaultBy = git(o.project.workDir, ['config', 'user.name']).stdout.trim();
      const by = (await rl.question(`Your name [${defaultBy}]: `)).trim() || defaultBy;
      rl.close();
      const rec = recordManual({ root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')), rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), steps, observed, held, by });
      out(rec.id);
      return EXIT.OK;
    }
    if (sub === 'sync') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await open(flags); if (typeof o === 'number') return o;
      const r = await syncEvidence(o);
      out(r.changed ? `synced ${r.path}${r.prev ? ` (previous text: ${r.prev})` : ''}` : `unchanged ${r.path}`);
      await stepsAfter(flags);
      return EXIT.OK;
    }
    if (sub === 'show') {
      const { flags } = parseFlags(rest, { row: 'string', packet: 'string' });
      const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
      const ids = typeof flags.row === 'string' ? flags.row.split(',').map(s => s.trim()).filter(Boolean) : [];
      const problem = ids.length ? rowIdProblem(o, o.model, ids) : null;
      if (problem) throw new UsageError(problem);
      if (!o.model) { out('the packet has no readable evidence items | fix: kg change lint'); return EXIT.NEGATIVE; }
      for (const l of evidenceShowLines(o, packetDiffHash(o.project.workDir, String(getSetting(o.settings, 'pr.remote')), o.packet).hash, ids)) out(l);
      return EXIT.OK;
    }
    if (sub === 'rerun') {
      const { flags } = parseFlags(rest, { packet: 'string' });
      const o = await openParsed(flags, ''); if (typeof o === 'number') return o;
      const r = await rerunEvidence(o);
      for (const l of r.lines) out(l);
      await stepsAfter(flags);
      return r.exit;
    }
    if (sub === 'attach') {
      const { flags, positional } = parseFlags(rest, { row: 'string', steps: 'string', 'old-code': 'bool', packet: 'string' });
      const usage = 'usage: kg change evidence attach --row IDS --steps "<replay steps>" [--old-code] [--packet ID] <file>';
      if (positional.length !== 1 || typeof flags.row !== 'string' || typeof flags.steps !== 'string') throw new UsageError(usage);
      const o = await openChecked(flags); if (typeof o === 'number') return o;
      try {
        const proofsBefore = fileProofs(loadLedger(o.dir).records);
        const rec = attachFile({
          root: o.project.workDir, packetDir: o.dir, packet: o.packet, remote: String(getSetting(o.settings, 'pr.remote')),
          rows: flags.row.split(',').map(s => s.trim()).filter(Boolean), source: resolve(positional[0]), steps: flags.steps, oldCode: !!flags['old-code'],
          by: cliSessionId(undefined, process.env) ? `session:${cliSessionId(undefined, process.env)}` : git(o.project.workDir, ['config', 'user.name']).stdout.trim() || 'unknown',
        });
        out(`attached:${rec.id} ${rec.file_name} (${rec.file_kind}, ${(rec.file_sha256 ?? '').slice(0, 12)}, ${rec.file_bytes} bytes) for ${rec.rows.join(', ')}`);
        for (const l of hiddenCaptureLines(proofsBefore, fileProofs(loadLedger(o.dir).records))) err(l);
        if (rec.dirty) {
          const paths = dirtyPaths(o.project.workDir);
          err(`kg change evidence: the working tree is dirty (${paths.slice(0, 5).join(', ')}${paths.length > 5 ? `, +${paths.length - 5} more` : ''}), so this file proves no row until it is attached again on a clean tree; capture files outside the work tree (/tmp), or commit or remove these paths first`);
        }
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'detach') {
      const { flags, positional } = parseFlags(rest, { packet: 'string' });
      if (positional.length !== 1) throw new UsageError('usage: kg change evidence detach <record id> [--packet ID]');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const rec = detachFile(o.dir, positional[0]);
        out(`detached ${rec.id} ${rec.file_name} (rows ${rec.rows.join(', ')}); run kg change evidence sync`);
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    if (sub === 'retire') {
      const { flags, positional } = parseFlags(rest, { reason: 'string', packet: 'string' });
      if (positional.length !== 1 || typeof flags.reason !== 'string') throw new UsageError('usage: kg change evidence retire <record id> --reason TEXT [--packet ID]');
      const o = await open(flags); if (typeof o === 'number') return o;
      try {
        const t = retireRecord(o.dir, positional[0], flags.reason, cliSessionId(undefined, process.env) ? `session:${cliSessionId(undefined, process.env)}` : git(o.project.workDir, ['config', 'user.name']).stdout.trim() || 'unknown');
        out(`retired ${t.id}: ${t.reason}; run kg change evidence sync`);
        return EXIT.OK;
      } catch (e) { if (e instanceof AttachError) throw new UsageError(e.message); throw e; }
    }
    throw new UsageError('usage: kg change evidence run | manual | rerun | attach | detach | retire | sync | show');
  },
};

export const usage: Record<string, string> = {
  evidence: 'usage: kg change evidence run [--row IDS] [--allow-dirty] [--old-code] [--packet ID] -- CMD... (one command per run: a proof with two commands takes two runs, or one committed script) | manual --row IDS [--packet ID] | rerun [--packet ID] | attach --row IDS --steps "<replay steps>" [--old-code] [--packet ID] <file> | detach <record id> [--packet ID] | retire <record id> --reason TEXT [--packet ID] | sync [--packet ID] | show [--row IDS] [--packet ID]',
};
