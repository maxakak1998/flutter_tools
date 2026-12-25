/**
 * `kg projects prune` (Epic knowle-1x57bbe): drop the project-list entries whose folder is gone. Early command: no project,
 * no daemon, any folder; HOME decides the list. Prints one `dropped <folder>` line per entry, then `dropped <n>`, or
 * `nothing to drop`. An entry on a disk that is not attached stays. Exit 1 when the list cannot be read or written
 * (the file is left as it was), 2 for a wrong argument.
 *
 * `kg projects check` (dogfood 10, item 54): read-only. For every project in the list it prints one line when the project
 * has older, missing or edited KG files (or a higher format number than this kg), then one summary line. No lock, no write,
 * no daemon: the list is read the forgiving way (a missing or unreadable list is an empty one), so the exit is 0 unless the
 * argument is wrong (2).
 */
import { join } from 'path';
import { artifactsDir, inspectProject, shippedTargets } from './artifacts.js';
import { listProjects, pruneMissingProjects } from './project.js';
import { classifyFolder } from './project-missing.js';
import { readProjectFormat } from './sync/kg-format.js';
import { KG_FORMAT } from './version.js';

const USAGE = 'usage: kg projects prune | kg projects check | kg projects close-asks';

/** The lines `kg projects check` prints, in list order, ending with the summary. */
export function checkProjects(): string[] {
  const projects = listProjects();
  const shipped = projects.length > 0 ? shippedTargets(artifactsDir()) : [];
  const lines: string[] = [];
  let upToDate = 0; let behind = 0; let newer = 0; let notFound = 0;
  for (const p of projects) {
    if (classifyFolder(p.path) !== 'present') { notFound++; continue; }
    const format = readProjectFormat(join(p.path, '.knowledge-graph', 'config.json'));
    if (format > KG_FORMAT) { newer++; lines.push(`${p.path}: newer than this kg (format ${format}): not compared`); continue; }
    const states = inspectProject(p.path, artifactsDir(), shipped).targets.map((t) => t.state);
    const n = (state: string): number => states.filter((x) => x === state).length;
    const [older, missing, edited] = [n('stale'), n('missing'), n('modified')];
    if (older + missing + edited === 0) { upToDate++; continue; }
    behind++;
    const counts = [older ? `${older} older` : '', missing ? `${missing} missing` : ''].filter(Boolean);
    const hint = 'kg init --overwrite there replaces your edits';
    if (counts.length === 0) lines.push(`${p.path}: ${edited} edited: ${hint}`);
    else lines.push(`${p.path}: ${[...counts, ...(edited ? [`${edited} edited`] : [])].join(', ')}: run kg init there${edited ? `; ${hint}` : ''}`);
  }
  lines.push(`${upToDate} up to date, ${behind} behind${newer ? `, ${newer} newer` : ''}, ${notFound} not found`);
  return lines;
}

export function runProjectsCli(argv: string[]): number {
  const args = argv.slice(1);
  if (args.length === 1 && args[0] === 'check') {
    try { for (const l of checkProjects()) console.log(l); return 0; }
    catch (e) { console.error(`kg projects check: ${e instanceof Error ? e.message : String(e)}`); return 1; }
  }
  if (args.length !== 1 || args[0] !== 'prune') { console.error(USAGE); return 2; }
  try {
    const dropped = pruneMissingProjects(classifyFolder);
    if (dropped.length === 0) { console.log('nothing to drop'); return 0; }
    for (const folder of dropped) console.log(`dropped ${folder}`);
    console.log(`dropped ${dropped.length}`);
    return 0;
  } catch (e) {
    console.error(`kg projects prune: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
