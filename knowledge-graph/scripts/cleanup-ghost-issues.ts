#!/usr/bin/env npx tsx

/**
 * One-off cleanup of "ghost issues" (spec 8.7): the archive chunks the old knowledge_evolve wrote
 * for an issue (category `issue`, empty issue_ref, tag `archived`, summary `[ARCHIVED vN] ...`).
 *
 *   npx tsx scripts/cleanup-ghost-issues.ts [--project <dir>] [--dry-run]   (default: dry run, writes nothing)
 *   npx tsx scripts/cleanup-ghost-issues.ts [--project <dir>] --apply        deletes the ghosts
 *
 * Needs `npm run build` (starts or adopts the project's daemon from dist/) and a daemon that
 * returns issue_ref/sync_id from knowledge_list (deploy with install.sh first).
 * Deletes go through the daemon's knowledge_delete RPC: only that path also removes the sync file.
 * Category-`issue` chunks with an empty ref that are NOT archives (real findings stored with the
 * wrong category) are listed as SKIPPED and never deleted.
 */

import { ensureDaemon } from '../dist/daemon-manager.js';
import { discoverProject } from '../dist/project.js';
import { loadConfig } from '../dist/config.js';
import { rpcCall } from '../dist/client.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
if (apply && args.includes('--dry-run')) { console.error('Pick one of --dry-run / --apply'); process.exit(2); }
const pi = args.indexOf('--project');
const projectDir = pi >= 0 ? args[pi + 1] : process.cwd();

interface Row { id: string; sync_id?: string; issue_ref?: string; summary: string; tags: string[] }

async function main(): Promise<void> {
  const project = discoverProject(projectDir);
  if (!project) { console.error(`No .knowledge-graph/ in ${projectDir}`); process.exit(1); }
  const url = await ensureDaemon(project, loadConfig());
  const rpc = (m: string, p: Record<string, unknown>) => rpcCall(url, m, { client_session_id: 'cleanup-ghost-issues', ...p }) as Promise<any>;

  const list = (await rpc('knowledge_list', { filters: { category: 'issue' }, limit: 10000 })).chunks as Row[];
  if (list.length && list.some(c => c.issue_ref === undefined || c.sync_id === undefined)) {
    console.error('The daemon does not return issue_ref/sync_id from knowledge_list: deploy this build (install.sh) first.');
    process.exit(1);
  }
  const noRef = list.filter(c => !c.issue_ref);
  const ghosts = noRef.filter(c => c.tags.includes('archived') && c.summary.startsWith('[ARCHIVED v'));
  const skipped = noRef.filter(c => !ghosts.includes(c));

  for (const g of ghosts) {
    console.log(`${apply ? 'DELETE' : 'GHOST'} ${g.id} sync/chunks/${g.sync_id}.json ${g.summary.slice(0, 100)}`);
  }
  for (const s of skipped) {
    console.log(`SKIPPED (not an archive, kept) ${s.id} sync/chunks/${s.sync_id}.json ${s.summary.slice(0, 100)}`);
  }
  console.log(`total: ${ghosts.length} ghost(s), ${skipped.length} skipped${apply ? '' : ' (dry run, nothing written)'}`);
  if (!apply) return;

  let deleted = 0;
  for (const g of ghosts) {
    await rpc('knowledge_delete', { id: g.id, reason: 'ghost issue: archive chunk left by knowledge_evolve on an issue (spec 8.7)' });
    deleted++;
  }
  console.log(`deleted: ${deleted}`);
}

main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
