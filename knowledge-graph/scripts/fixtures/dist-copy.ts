/**
 * A scratch copy of a repository's built `dist` for a test that starts the board from it and then replaces or deletes its page
 * (scripts/board-server-test.ts). Used by scripts/board-server-test.ts and scripts/dist-copy-test.ts.
 */
import { cpSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'fs';
import { join } from 'path';

export function copyDist(repo: string): { dir: string; cli: string; page: string } {
  const dir = realpathSync(mkdtempSync(join('/tmp', 'kg-bd-')));
  // dereference: a `dist` that is a link to another build is copied as that build's files, so the test never writes through the link
  cpSync(join(repo, 'dist'), join(dir, 'dist'), { recursive: true, dereference: true });
  writeFileSync(join(dir, 'package.json'), readFileSync(join(repo, 'package.json')));
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'));
  return { dir, cli: join(dir, 'dist', 'cli.js'), page: join(dir, 'dist', 'board', 'board.html') };
}
