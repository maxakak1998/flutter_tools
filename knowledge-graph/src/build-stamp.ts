/**
 * Which build is newer, and may it judge instead (Epic knowle-btlkh93). `npm run build` ends with `node dist/build-stamp.js`,
 * which writes `dist/build-stamp.json`: the commit the build was made at, whether its inputs were clean, and a hash of
 * `dist/`. A folder's build qualifies as a judge only when the stamp matches the folder (commit, hash), the build was
 * made from committed inputs, and the installed kg's own commit is a strict ancestor of the folder's commit.
 * The installed kg's own commit comes from its install record at a fixed path (never `KG_INSTALL_SOURCE_FILE`).
 * Nothing here throws; a failure is a `why` text.
 */
import { createHash } from 'crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { dirname, join, relative } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { gitBin } from './git-bin.js';
import { readInstallSource } from './install-source.js';

export const STAMP_SCHEMA = 'kg-build-stamp/1';
export const STAMP_FILE = 'build-stamp.json';
/** The paths whose uncommitted or untracked changes make a build unfit to judge. */
const INPUTS = ['src', 'assets', 'package.json', 'package-lock.json', 'tsconfig.json'];
const KG_PACKAGE = 'knowledge-graph-mcp';

export interface BuildStamp { schema: typeof STAMP_SCHEMA; commit: string | null; inputs_clean: boolean; dist_sha256: string }
export type OwnCommit = { ok: true; commit: string } | { ok: false; why: string };
/** `why: null` = the folder is no candidate at all (nothing to say); a text = a candidate that does not qualify. */
export type Qualified = { ok: true; cli: string; commit: string } | { ok: false; why: string | null };

const short = (c: string): string => c.slice(0, 7);

/** The package folder of the running code: dist/build-stamp.js (or src/build-stamp.ts) sits one level below it. */
export function defaultOwnPackageDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..');
}

function git(cwd: string, args: string[]): { status: number; stdout: string } {
  const r = spawnSync(gitBin(), ['-C', cwd, ...args], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

/** sha256 over every file under `dist` except its top-level build-stamp.json, in sorted relative-path order: path, NUL, bytes, NUL. */
export function distSha256(dist: string): string {
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(relative(dist, p).split('\\').join('/'));
    }
  };
  walk(dist);
  const h = createHash('sha256');
  for (const rel of files.filter(f => f !== STAMP_FILE).sort()) {
    h.update(rel); h.update(Buffer.from([0])); h.update(readFileSync(join(dist, rel))); h.update(Buffer.from([0]));
  }
  return h.digest('hex');
}

/** Write `<pkgDir>/dist/build-stamp.json` for the build that is in `dist/` now. */
export function writeStamp(pkgDir: string): BuildStamp {
  const head = git(pkgDir, ['rev-parse', 'HEAD']);
  const commit = head.status === 0 ? head.stdout.trim() || null : null;
  const dirty = git(pkgDir, ['status', '--porcelain', '--untracked-files=all', '--', ...INPUTS]);
  const stamp: BuildStamp = { schema: STAMP_SCHEMA, commit, inputs_clean: commit !== null && dirty.status === 0 && dirty.stdout.trim() === '', dist_sha256: distSha256(join(pkgDir, 'dist')) };
  writeFileSync(join(pkgDir, 'dist', STAMP_FILE), `${JSON.stringify(stamp)}\n`);
  return stamp;
}

/** The stamp in `<pkgDir>/dist`, or null when it is missing or not of this schema. */
export function readStamp(pkgDir: string): BuildStamp | null {
  try {
    const j = JSON.parse(readFileSync(join(pkgDir, 'dist', STAMP_FILE), 'utf-8'));
    if (j?.schema !== STAMP_SCHEMA || typeof j.dist_sha256 !== 'string' || typeof j.inputs_clean !== 'boolean') return null;
    return { schema: STAMP_SCHEMA, commit: typeof j.commit === 'string' && j.commit ? j.commit : null, inputs_clean: j.inputs_clean, dist_sha256: j.dist_sha256 };
  } catch { return null; }
}

/**
 * The commit of the kg that runs this code. From its install record at the fixed path `<pkgDir>/.install-source.json`
 * (the install copy has no .git), else from its own clean stamp. `KG_INSTALL_SOURCE_FILE` is never read: it would let a
 * command pick the commit that decides which build may judge.
 */
export function ownCommit(pkgDir: string): OwnCommit {
  const src = readInstallSource(join(pkgDir, '.install-source.json'));
  if (src) {
    if (src.form === 'local' && src.dirty) return { ok: false, why: 'the installed kg was installed from a folder with uncommitted changes' };
    if (src.commit) return { ok: true, commit: src.commit };
    return { ok: false, why: 'the installed kg does not know its own commit' };
  }
  const stamp = readStamp(pkgDir);
  if (stamp?.commit && stamp.inputs_clean) return { ok: true, commit: stamp.commit };
  return { ok: false, why: 'the installed kg does not know its own commit' };
}

/** May the build in `folder` judge for the installed kg whose commit is `own`? */
export function qualify(folder: string, own: OwnCommit): Qualified {
  try {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf-8'));
    if (pkg?.name !== KG_PACKAGE) return { ok: false, why: null };
  } catch { return { ok: false, why: null }; }
  const cli = join(folder, 'dist', 'cli.js');
  if (!existsSync(cli)) return { ok: false, why: null };
  const no = (why: string): Qualified => ({ ok: false, why });
  const stamp = readStamp(folder);
  if (!stamp) return no('it has no build stamp (run npm run build there)');
  if (!stamp.commit) return no('its stamp has no commit (the build was not made inside git)');
  if (!stamp.inputs_clean) return no('its build had uncommitted or untracked source changes');
  const head = git(folder, ['rev-parse', 'HEAD']);
  const headSha = head.stdout.trim();
  if (head.status !== 0 || !headSha) return no('git cannot read the commit of that checkout');
  if (stamp.commit !== headSha) return no(`its stamp is for ${short(stamp.commit)}, the checkout is at ${short(headSha)}`);
  let fresh: string;
  try { fresh = distSha256(join(folder, 'dist')); } catch { return no('its dist/ cannot be read'); }
  if (fresh !== stamp.dist_sha256) return no('its dist/ changed after the build (the stamp hash does not match)');
  if (!own.ok) return no(own.why);
  if (own.commit === headSha) return no(`the installed kg is at the same commit ${short(headSha)}`);
  if (git(folder, ['cat-file', '-e', `${own.commit}^{commit}`]).status !== 0) return no(`the installed kg's commit ${short(own.commit)} is not in this repository`);
  if (git(folder, ['merge-base', '--is-ancestor', own.commit, headSha]).status !== 0) return no(`the installed kg's commit ${short(own.commit)} is not an ancestor of ${short(headSha)}`);
  return { ok: true, cli, commit: headSha };
}

// `node dist/build-stamp.js`: the last step of `npm run build`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = writeStamp(join(dirname(fileURLToPath(import.meta.url)), '..'));
  process.stdout.write(`build stamp: ${s.commit ? short(s.commit) : 'no commit'}, inputs ${s.inputs_clean ? 'clean' : 'not clean'}\n`);
}
