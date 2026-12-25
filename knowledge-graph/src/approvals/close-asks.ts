/**
 * `kg projects close-asks`: close the open approval questions whose point the agent now decides, in every project of the
 * project list (install.sh runs it). A question with a packet is judged by the settings of the working copy that has the
 * packet's branch checked out, one without a packet by every working copy; anything that cannot be told leaves it open.
 */
import { existsSync, readdirSync, realpathSync } from 'fs';
import { join, resolve } from 'path';
import { discoverProject, listProjects, type ProjectInfo } from '../project.js';
import { classifyFolder, defaultMounts } from '../project-missing.js';
import { git } from '../pr/diff-hash.js';
import { packetsDir, readPacket } from '../pr/packet-store.js';
import { loadSettings, projectSettingsRoots } from '../pr/settings.js';
import { approvalWho } from './check.js';
import { approvalsDir, closeApproval, readApproval, type ApprovalRecord } from './store.js';

export interface CloseAsksOptions { projects?: string[]; mounts?: string[]; userFile?: string; env?: NodeJS.ProcessEnv }

/** A working copy that git lists: `project` is null when its settings are unknown, and `unknown` then says why. */
interface Copy { dir: string; branch: string; project: ProjectInfo | null; unknown?: string }

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0];

/** The working copies of `project`: those git lists that hold this project, plus those whose settings are unknown (disk not attached, or a kg project file that cannot be read). */
function workingCopies(project: ProjectInfo, mounts: string[]): Copy[] {
  const list = git(project.projectDir, ['worktree', 'list', '--porcelain']);
  if (list.status !== 0) throw new Error(list.stderr.trim() || 'git worktree list failed');
  const prefix = git(project.projectDir, ['rev-parse', '--show-prefix']).stdout.trim();
  const own = realpathSync(project.projectDir);
  // In a submodule or with --separate-git-dir, git lists the main working copy by its git folder, not by its checkout.
  const [gitDir, commonDir] = git(project.projectDir, ['rev-parse', '--git-dir', '--git-common-dir']).stdout.trim().split('\n')
    .map(p => realpathSync(resolve(project.projectDir, p)));
  const copies: Copy[] = [];
  for (const block of list.stdout.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (!path) continue;
    const listedByGitFolder = gitDir === commonDir && existsSync(path) && realpathSync(path) === commonDir;
    const dir = listedByGitFolder ? project.projectDir : join(path, prefix);
    const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? '';
    const kind = classifyFolder(dir, mounts);
    if (kind === 'disk_not_attached') { copies.push({ dir, branch, project: null, unknown: `the disk of ${dir} is not attached` }); continue; }
    const found = kind === 'present' ? discoverProject(dir, true) : null;
    if (found && realpathSync(found.projectDir) === own) copies.push({ dir, branch, project: found });
    // its own config.json is there and no project is found: the file does not parse, so the copy's settings cannot be told
    else if (!found && kind === 'present' && existsSync(join(dir, '.knowledge-graph', 'config.json'))) copies.push({ dir, branch, project: null, unknown: `the kg project file of ${dir} cannot be read` });
  }
  return copies;
}

/** Who answers `r` here: the reason it is left open, or whether every deciding working copy says `agent`. */
function judge(project: ProjectInfo, r: ApprovalRecord, mounts: string[], o: CloseAsksOptions): { why: string } | { close: boolean } {
  let packet: { branch: string; urgent: boolean } | null = null;
  if (r.packet) {
    try {
      const p = readPacket(join(packetsDir(project.kgDir), r.packet));
      if (typeof p.branch !== 'string' || !p.branch) throw new Error('no branch');
      packet = { branch: p.branch, urgent: !!p.urgent };
    } catch { return { why: `packet ${r.packet} cannot be read` }; }
  }
  let copies: Copy[];
  try { copies = workingCopies(project, mounts); }
  catch (e) { return { why: `the working copies cannot be listed: ${firstLine(e)}` }; }
  if (packet) {
    copies = copies.filter(c => c.branch === packet.branch);
    if (!copies.length) return { why: `no working copy has branch ${packet.branch}` };
  }
  const unknown = copies.find(c => !c.project);
  if (unknown) return { why: unknown.unknown! };
  const owners: string[] = [];
  for (const c of copies) {
    try {
      const settings = loadSettings({ ...projectSettingsRoots(c.project!), userFile: o.userFile, env: o.env });
      const fatal = settings.findings.find(f => f.fatal);
      if (fatal) return { why: `settings of ${c.dir} cannot be read: ${fatal.message}` };
      if (approvalWho(settings, r.kind, packet?.urgent) === 'owner') owners.push(c.dir);
    } catch (e) { return { why: `settings of ${c.dir} cannot be read: ${firstLine(e)}` }; }
  }
  if (!owners.length) return { close: copies.length > 0 };
  // owner in each deciding working copy: it simply waits for the owner, no line
  return owners.length === copies.length ? { close: false } : { why: `${owners[0]} says owner` };
}

/** The lines the command prints, ending with `<n> closed`. */
export function closeAsks(o: CloseAsksOptions = {}): string[] {
  const mounts = o.mounts ?? defaultMounts();
  const lines: string[] = [];
  let closed = 0;
  for (const folder of o.projects ?? listProjects().map(p => p.path)) {
    try {
      if (classifyFolder(folder, mounts) !== 'present') continue;
      const project = discoverProject(folder, true);
      const kgDir = project?.kgDir ?? join(folder, '.knowledge-graph');
      let names: string[] = [];
      try { names = readdirSync(approvalsDir(kgDir)); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      for (const file of names) {
        const id = /^([0-9a-f]{8})\.json$/.exec(file)?.[1];
        if (!id) continue;
        const r = readApproval(kgDir, id);
        if (!r) { lines.push(`${folder}: ${file}: cannot be read, left open`); continue; }
        if (r.status !== 'pending') continue;
        const left = (why: string): void => { lines.push(`${folder}: ${r.kind} ${id}: ${why}, left open`); };
        if (!project) { left(`settings of ${folder} cannot be read: no KG project is found there`); continue; }
        const j = judge(project, r, mounts, o);
        if ('why' in j) { left(j.why); continue; }
        if (!j.close) continue;
        const reason = `the agent decides ${r.kind} here`;
        try {
          if (!closeApproval(kgDir, id, reason)) continue;
          closed++;
          lines.push(`closed ${r.kind} ${id} in ${folder}: ${reason}`);
        } catch (e) { lines.push(`${folder}: ${r.kind} ${id}: cannot be closed, left open: ${firstLine(e)}`); }
      }
    } catch (e) { lines.push(`${folder}: cannot be read, left open: ${firstLine(e)}`); }
  }
  lines.push(`${closed} closed`);
  return lines;
}
