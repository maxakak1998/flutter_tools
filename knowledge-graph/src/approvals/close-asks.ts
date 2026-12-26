/**
 * `kg projects close-asks`: close the open approval questions whose point the agent now decides, in every project of the
 * project list (install.sh runs it). The settings of the project's main checkout decide; anything that cannot be told
 * leaves the question open.
 */
import { readdirSync } from 'fs';
import { join } from 'path';
import { discoverProject, listProjects, type ProjectInfo } from '../project.js';
import { classifyFolder, defaultMounts } from '../project-missing.js';
import { packetsDir, readPacket } from '../pr/packet-store.js';
import { loadSettings, projectSettingsRoots } from '../pr/settings.js';
import { approvalWho } from './check.js';
import { approvalsDir, closeApproval, readApproval, type ApprovalRecord } from './store.js';

export interface CloseAsksOptions { projects?: string[]; mounts?: string[]; userFile?: string; env?: NodeJS.ProcessEnv }

const firstLine = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0];

/** Who answers `r` in `project`, by the settings of its main checkout: the reason it is left open, or whether the agent decides. */
function judge(project: ProjectInfo, r: ApprovalRecord, o: CloseAsksOptions): { why: string } | { close: boolean } {
  let urgent = false;
  if (r.packet) {
    try {
      const p = readPacket(join(packetsDir(project.kgDir), r.packet));
      if (typeof p.branch !== 'string' || !p.branch) throw new Error('no branch');
      urgent = !!p.urgent;
    } catch { return { why: `packet ${r.packet} cannot be read` }; }
  }
  try {
    const settings = loadSettings({ ...projectSettingsRoots(project), userFile: o.userFile, env: o.env });
    const fatal = settings.findings.find(f => f.fatal);
    if (fatal) return { why: `settings of ${project.projectDir} cannot be read: ${fatal.message}` };
    return { close: approvalWho(settings, r.kind, urgent) !== 'owner' };
  } catch (e) { return { why: `settings of ${project.projectDir} cannot be read: ${firstLine(e)}` }; }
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
        const j = judge(project, r, o);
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
