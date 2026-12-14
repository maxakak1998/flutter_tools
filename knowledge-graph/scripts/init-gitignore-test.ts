#!/usr/bin/env npx tsx

/**
 * Init .gitignore test — `kg init` must ignore the per-machine runtime files
 * whenever the project sits inside a git work tree, not only when `.git` is in
 * the project folder itself.
 *
 * Regression: a project in a SUBFOLDER of a repo (or of a submodule, where
 * `.git` is a file) got no .gitignore entries, so daemon.port, daemon.pid,
 * cache/, logs/ and state/ were left trackable.
 *
 * Pure — temp folders and the `git` binary only. No daemon, no Ollama, and it
 * never touches the global registry (it calls ensureGitignoreEntries, not
 * initProject). Runs against SOURCE via tsx.
 */

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { spawnSync } from 'child_process';
import { ensureGitignoreEntries } from '../src/project.js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) {
    console.error(`  ✅ ${name}`);
    passed++;
  } else {
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kg-init-gitignore-')));
const read = (dir: string): string =>
  existsSync(join(dir, '.gitignore')) ? readFileSync(join(dir, '.gitignore'), 'utf-8') : '';

try {
  // A. `.git` folder in the project folder itself (the case that always worked).
  const a = join(root, 'a');
  mkdirSync(join(a, '.git'), { recursive: true });
  ensureGitignoreEntries(a);
  assert(read(a).includes('.knowledge-graph/daemon.*'), 'A: project at the repo root gets the entries');

  // B. Project in a subfolder of a real repo: the entries land in the project's
  //    own .gitignore and git really ignores the runtime files.
  const repo = join(root, 'repo');
  const b = join(repo, 'tools', 'proj');
  mkdirSync(b, { recursive: true });
  spawnSync('git', ['init', '-q', repo]);
  ensureGitignoreEntries(b);
  assert(read(b).includes('.knowledge-graph/daemon.*'), 'B: project in a subfolder of a repo gets the entries');
  const ignored = (rel: string): boolean =>
    spawnSync('git', ['-C', repo, 'check-ignore', '-q', join('tools', 'proj', rel)]).status === 0;
  assert(ignored('.knowledge-graph/daemon.port'), 'B: git ignores daemon.port');
  assert(ignored('.knowledge-graph/state/goals/x.json'), 'B: git ignores state/');
  assert(!ignored('.knowledge-graph/config.json'), 'B: config.json stays tracked');
  assert(!ignored('.knowledge-graph/sync/chunks/x.json'), 'B: sync/chunks stays tracked');
  assert(ignored('.knowledge-graph/packets/x/packet.json'), 'B: packets/ (packets are local only, knowle-xnzgw4r) is ignored');
  assert(read(b).split('.knowledge-graph/packets/').length === 2, 'B: the packets line is written once');

  // C. `.git` is a FILE in a parent (submodule or linked worktree).
  const sub = join(root, 'submodule');
  const c = join(sub, 'proj');
  mkdirSync(c, { recursive: true });
  writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/submodule\n');
  ensureGitignoreEntries(c);
  assert(read(c).includes('.knowledge-graph/daemon.*'), 'C: project under a submodule (.git file) gets the entries');

  // D. Existing content is kept, and a second call adds nothing.
  const d = join(root, 'd');
  mkdirSync(join(d, '.git'), { recursive: true });
  writeFileSync(join(d, '.gitignore'), 'node_modules/\n.knowledge-graph/data/\n');
  ensureGitignoreEntries(d);
  const once = read(d);
  ensureGitignoreEntries(d);
  assert(once.startsWith('node_modules/\n'), 'D: existing lines are kept');
  assert(once.split('.knowledge-graph/data/').length === 2, 'D: an entry already present is not repeated');
  assert(read(d) === once, 'D: a second call changes nothing');
  assert(once.split('.knowledge-graph/packets/').length === 2, 'D (E-3): the packets line is there once after two calls');

  // E. the PR flow's local settings file is ignored; the shared one stays tracked.
  assert(read(b).includes('.knowledge-graph/settings.local.json'), 'E: settings.local.json is in the entries');
  assert(ignored('.knowledge-graph/settings.local.json'), 'E: git ignores settings.local.json');
  assert(!ignored('.knowledge-graph/settings.json'), 'E: settings.json stays tracked');
} finally {
  rmSync(root, { recursive: true, force: true });
}

console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
