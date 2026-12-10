# Team readiness sub-project 2 (sync that keeps both sides) Implementation Plan: index

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two clones editing one project's knowledge lose nothing and are never blocked by a change only one side made: the importer takes the file's side unless this database changed the same chunk since it last synced it (judged by content, never by time), and then it stops and asks; lifecycle travels like any field; `attachment_refs`, `blocked_by` and `bead_links` merge by their own rules; a file vanishing under a local change asks instead of deleting; every mutating call imports pulled files first; the exporter never writes over conflict markers, never writes a file whose content did not change, and never rewrites an edge file it did not add; a missing manifest means "never imported"; an older kg refuses to write into a newer project and nobody's kg drops a field it does not know.

**Architecture:** One per-database base map (`<dbPath>.synced.json`, `src/sync/sync-base.ts`) holds, per `sync_id`, a 16-hex hash of the chunk's *projection* (the sync file minus `updated_at`, `version` and the merge fields) as of the last import or export, plus the bead's `blocked_by` list. The import compares three hashes (database, file, base) and picks one of four outcomes: in sync, local-only change, remote-only change, conflict (`decide`). One write helper (`exportChunkToFile`) serves the exporter, `exportAll`, the import's re-export and `kg sync resolve`: it refuses a marker file (R4), skips a write whose content equals the file (R5) and honours a format guard (R9). One edge routine (`syncEdgeFiles`) writes only missing edge files and removes one only when an endpoint's chunk file is gone (R6). A small status file (`sync/.status.json`, `src/sync/status.ts`) records `git_conflict` and `export_refused`; sub-project 3 fills its other fields. `kg_format` in the committed `config.json` and `KG_FORMAT` in `src/version.ts` (`src/sync/kg-format.ts`) guard version skew; unknown sync fields live in a new chunk column `sync_extra`.

**Tech Stack:** Node.js >= 18, TypeScript (NodeNext ESM, `.js` import suffixes), KuzuDB (SurrealDB kept compiling), git, tests as `scripts/*-test.ts` run with `npx tsx` against source (temp KuzuDB, fake embedder, real `git` in temp folders), one daemon test against `dist/` with `scripts/fake-ollama.ts`.

**Source of truth:** `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"): 2.3, 3, 5.1, 5.2 (R0-R7, R9's sync part), 6 (only the status-file shape and R4's `git_conflict`), 8.2 (T-0..T-7, T-10..T-13), 9 item 2, 10 (O4, O14-O17), 11. Round-1 rulings `2026-12-09-kg-team-readiness-review-round1.md` (TR-1..TR-9; they win over the spec text). The previous step: `docs/superpowers/plans/2026-12-09-team-readiness-tr1.md` (built: `discoverProject` walks up, commit `1029bdc`).

**Not in this plan:** sub-project 3 (R8 embedding deferral, `export_failed` re-queue, the hook's status lines, `kg sync status` lines, T-8, T-9), 4 (artifacts installer, `ARTIFACTS_HASH`), 5, 6.

---

## The three parts

| Part | File | Tasks | What it delivers alone |
|---|---|---|---|
| a | `2026-12-09-team-readiness-tr2-a.md` | A1-A5 | The `sync_extra` column and a public `dbPath` (A1); status file, `kg_format`, `KG_FORMAT`, the tracked-manifest line (A2); CLI and hook changes (A5); the auto-exporter under R3/R4/R5/R6/R9 (A3); the daemon wiring: R2, R7, the format raise, `kg sync resolve` (A4). Holds the "Rules for every task" of all three parts. |
| b | `2026-12-09-team-readiness-tr2-b.md` | B1-B4 | Format helpers, `SyncConflict`, `mergeBlockedBy` (B1); the base map and the projection (B2); the write helper and stable edge files (B3); the import under R0-R3, R7, delete conflicts and `resolveConflict` (B4). |
| c | `2026-12-09-team-readiness-tr2-c.md` | C1-C3 | Architecture docs and decision (C1); the two-machine fixture and `scripts/team-sync-test.ts` T-0..T-7, T-10..T-13 (C2); docs sync and the final run (C3). |

**Prerequisite:** HEAD `5a4da13` (TR1 built in `1029bdc`; PR flow 2-6, links L1/L2, W1/W3 built). Working tree: only `.claude/` and `.knowledge-graph/` noise is uncommitted.

## Parallel lanes and builders

Tasks in one lane run in order; the "Depends on" line of each task is binding across lanes. Lanes coordinate ONLY through marker files `/tmp/kg-tr2/<TASK>.done` (part a, rule 8). Every file has one owner (table below); `CLAUDE.md` and `docs/**` take `/tmp/kg-docs.lock`; `npm run build` takes `/tmp/kg-build.lock`.

| Lane | Tasks, in order | Builder | Waits for |
|---|---|---|---|
| store | A1 -> A2 -> A5 -> A3 -> A4 | b1 | A5: `B1.done`; A3: `B3.done`; A4: `A3.done`, `B4.done` |
| engine | B1 -> B2 -> B3 -> B4 | b2 | B2: `A1.done`; B3: `A2.done`, `B2.done` |
| proof | C1 -> C2 -> C3 | b3 | C2 step 4 (run green): `A3.done`, `B4.done`; C3: `A4.done`, `A5.done`, `C2.done` |

Critical path: A1 -> B2 -> B3 -> (A3 beside B4) -> A4 -> C3. C2 writes its fixture and all its cases first (they fail), then waits.

Every builder is spawned with `model: "sonnet"`, `effort: "medium"`, and its brief says: "Before writing code load the skill `andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`)."

### Who owns which file

| File | Owner (tasks) |
|---|---|
| `src/types.ts`, `src/storage/interface.ts`, `src/storage/kuzu.ts`, `src/storage/surreal.ts` | A1 |
| `src/sync/status.ts` (new), `src/sync/kg-format.ts` (new), `src/version.ts`, `src/project.ts` | A2 |
| `scripts/sync-base-test.ts` (new) | A1 (Part A), A2 (Part B), A5 (Part E), A3 (Part C) |
| `src/cli.ts`, `scripts/setup-hooks.sh` | A5 |
| `src/sync/auto-export.ts` | A3 |
| `src/daemon.ts`, `scripts/sync-daemon-test.ts` (new) | A4 |
| `src/sync/format.ts`, `src/sync/merge.ts`, `src/sync/index.ts`, `src/sync/import.ts`, `src/sync/sync-base.ts` (new), `src/sync/export.ts` | B1-B4 (lane engine) |
| `scripts/sync-rules-test.ts` (new) | B1 (Part A), B2 (Part B), B3 (Part C), B4 (Part D) |
| `docs/architect/**` | C1 |
| `scripts/fixtures/team-sync.ts` (new), `scripts/team-sync-test.ts` (new) | C2 |
| `CLAUDE.md`, `docs/*.md` | C3 |
| Existing tests (`sync-gate`, `sync-dataloss`, `links-sync`, `issue-approval`, `step-beads`, `links-related`, `links-anchor`) | nobody edits them; they must stay green unchanged. If one fails, the task that broke it fixes its own source, not the test. |

After `A4.done` and `B4.done` exist, lane proof (C2, C3) owns every file of this plan, so a bug the two-machine test finds is fixed there (surgically, with a test first).

## Task list and done checks

| Task | What | Done when (exact check) |
|---|---|---|
| A1 | `sync_extra` column (Kuzu, Surreal, types, interface), `IStorage.dbPath` public | `npx tsx scripts/sync-base-test.ts A` prints `0 failed`; `npx tsc --noEmit -p .` exit 0 |
| A2 | `status.ts`, `kg-format.ts`, `KG_FORMAT = 1`, `initProject` writes `kg_format`, ignore line for `.status.json`, `manifestTrackedLine` | `npx tsx scripts/sync-base-test.ts B` `0 failed`; tsc exit 0 |
| A5 | `kg init` refusal, doctor's tracked-manifest line, `kg sync import`/`resolve` output, `kg reset-db` drops the base map, hook jq line | `npx tsx scripts/sync-base-test.ts E` `0 failed`; tsc exit 0 |
| A3 | auto-exporter: guard first, conflict skip, marker refusal keeps pending, base after `beforeWrite`, `syncEdgeFiles`, `pendingChunkIds` | `npx tsx scripts/sync-base-test.ts C` `0 failed`; `sync-dataloss-test.ts`, `sync-gate-test.ts` exit 0 |
| A4 | daemon: `MUTATING_METHODS` (R2), `importPulled` everywhere (R7), `raiseProjectFormat` at start, `writeGuard`, `sync_resolve` -> `resolveConflict`, `sync_export` guard | `npx tsx scripts/sync-daemon-test.ts` `0 failed` (after a locked build); `daemon-integration-test.ts` exit 0 |
| B1 | deep `stableStringify`, `KNOWN_SYNC_FIELDS`, `canonicalSyncFile`, extras, `SyncConflict`, `mergeBlockedBy`, `readConflictIds`, loose `formatConflictReport` | `npx tsx scripts/sync-rules-test.ts A` `0 failed`; tsc exit 0 |
| B2 | `sync-base.ts`: projection hashes, `chunkFromSyncFile`, `decide`, `diffFields`, `SyncBase`, `loadSyncBase` (seed) | `sync-rules-test.ts B` `0 failed`; tsc exit 0 |
| B3 | `exportChunk` writes extras; `exportChunkToFile` R4/R5/R9 + base; `syncEdgeFiles` R6; `exportAll` uses both | `sync-rules-test.ts C` `0 failed`; tsc exit 0 |
| B4 | `importAll` R0-R3 + merge fields + delete conflicts + status; `readManifestOrEmpty`, `importIfNewer` R7, `importPulled`, `importAllFlushed` protect, `resolveConflict`; old lifecycle conflict removed | `sync-rules-test.ts D` `0 failed`; the seven existing sync tests exit 0 |
| C1 | M06 `owns` (3 new files), responsibilities, decision `D002` | `node ~/.claude/skills/architect-docs/scripts/archdocs.mjs check` last line has 0 errors |
| C2 | `scripts/fixtures/team-sync.ts`, `scripts/team-sync-test.ts` T-0..T-7, T-10..T-13 | `npx tsx scripts/team-sync-test.ts` prints `0 failed`, exit 0 |
| C3 | sync-docs skill; final targeted run | the C3 checklist in part c all ticked; lead runs `bash /tmp/kg-suite.sh /tmp/kg-tr2-suite.log` |

## Final verification (the lead)

1. `bash /tmp/kg-suite.sh /tmp/kg-tr2-suite.log`; every line `exit=0` (regression-test needs Ollama with bge-m3, as always).
2. Edge churn: after `bash install.sh` and one `knowledge_link` in this repository (not upcoz-mobile), `git status --porcelain .knowledge-graph/sync/edges` lists only the one file that link added (T-7 proves the same in the test). The check on upcoz-mobile's next KG commit (spec 9 item 2) is the owner's; agents only read it.
3. `git diff --stat` shows only files in the owner table plus the plan's docs.

## Decisions (agent, automated mode)

Each is recorded in the KG by the lead after this plan is read (`decision_record`, domain `kg-roadmap`).

1. **Decision (agent, automated mode): the base map lives beside the database, `<dbPath>.synced.json` (`.knowledge-graph/data/knowledge.synced.json`), not `sync/.synced.json`.** Why: it describes one database (O14 calls it per machine; it is per database). Five existing tests run two databases against one sync folder (`links-sync`, `step-beads`, `issue-approval`, `links-related`, `links-anchor`); a shared map would make machine A's export look like machine B's base and stop B importing A's later edits. `data/` is already ignored in every project (no `.gitignore` change for existing projects, and the file cannot be committed by accident and land on a teammate), and `kg reset-db` removes it with the database. Needs `IStorage.dbPath` public (A1).
2. **Decision (agent, automated mode): the projection also leaves out `version`.** The spec leaves out only `updated_at` and the merge fields. `issue_update` and `issue_relate` raise `version` on every call (`src/tools/issue.ts:396`, `:655`), so with `version` inside, two machines that each changed only merge fields (T-11) would always conflict. When the projections agree, the merged chunk takes the larger `version`; a remote-only change takes the file's.
3. **Decision (agent, automated mode): the import is three-way on both sides.** Spec R3 says "locally changed AND the file differs from the database" is a conflict. That also fires when the file is simply this machine's own last export and the database holds a newer local edit not flushed yet (any other pulled file starts the import): a false conflict, and today's code silently reverts that edit. `decide(db, file, base)`: equal -> in sync; file equals base -> local-only change, keep it (the pending export writes it); database equals base -> take the file; else conflict.
4. **Decision (agent, automated mode): `protectSyncIds` shields only chunks without a base entry.** A pending chunk that has a base and whose file vanished is judged by the delete rule like any other; otherwise its pending export would silently re-create a file a teammate deleted.
5. **Decision (agent, automated mode): a chunk exported and unchanged since, whose file vanishes, is deleted (spec's own rule); T-10's new chunk N is built as "changed after its export".** By content alone `git stash -u` of an exported file cannot be told from a teammate's `git rm`. Spec T-10 expects N kept although N's file was written by its flush, which the spec's base rule (rewritten on every export) contradicts. The loss is bounded: `git stash pop` brings the file back and the next import re-creates the chunk; only local learning fields of that chunk are lost. Written into spec 11.1 by C3.
6. **Decision (agent, automated mode): sub-project 2 creates the status file with its full shape but fills only `git_conflict` and `export_refused`**, because T-3 and T-12 (in this sub-project's done list) read them. The file exists only while it reports something (deleted when clear, like `.conflicts.json`), so a project whose `.gitignore` lacks the new line shows it only during a real problem. `kg init` adds the ignore line; the hook and `kg sync status` lines stay sub-project 3's.
7. **Decision (agent, automated mode): `KG_FORMAT = 1`; a config without `kg_format` reads as 0.** The daemon raises the project to its own format at start (one line in `config.json`, carried by the next KG commit); `initProject` writes `kg_format` so new projects need no raise. Builds older than this one cannot refuse anything (they do not read the field): stated, not fixable.
8. **Decision (agent, automated mode): `stableStringify` sorts keys at every depth.** Today it passes the top-level key list as the replacer, which also filters nested objects: an unknown field holding an object (R9's `x_future`) would be written as `{}`. For today's flat files the bytes are identical (tested).
9. **Decision (agent, automated mode): R2's mutating set includes the four methods added since the spec**: `issue_approve`, `issue_steps_sync`, `issue_relate`, `attachment_gc`.
10. **Decision (agent, automated mode): where the manifest is still tracked, a teammate whose `git pull` is refused runs `git checkout -- .knowledge-graph/sync/manifest.json` and pulls again.** Git refuses a pull that deletes a file the clone has modified, so spec T-0(b)'s "pulls without a conflict" holds only with that step; doctor's line prints both the owner's step and this one.
11. **Decision (agent, automated mode): `resolveConflict` lives in `src/sync/import.ts` and accepts a unique `sync_id` prefix** (the hook prints 8 characters; today's `sync_resolve` looks the chunk up by the exact id only). The daemon's `sync_resolve` calls it.
12. **Decision (agent, automated mode): conflict entries keep the file name `.conflicts.json` and the result field `blocked_chunks`**, with the new shape `{sync_id, kind, summary, fields, local_updated, remote_updated, detected_at}`; while the delete pass is skipped (an unparseable file), earlier `kind: "delete"` entries whose chunk still exists and whose file is still absent are carried over.
13. **Decision (agent, automated mode): equality for R5 is on the canonical form** (`canonicalSyncFile`: every known field with the storage's default, `content_hash` recomputed, unknown fields kept) minus `updated_at`, so a file written by an older exporter (no `bead_links`, `source: null`) is not rewritten just to add defaults.

## Spec claims the code contradicts (checked at `5a4da13`)

1. Spec 2.3 lists "the three import paths" and "`attachment_refs` the one set-union"; the code has moved on: `bead_links` merges latest-wins on every update path and the import re-exports a merged list (`import.ts:206-208`, `:326-336`), and `issue_approval` travels as a plain field. The plan builds on that code.
2. Spec R2's list misses four mutating methods built since (decision 9).
3. Spec R3's conflict test is two-way (decision 3) and spec T-10's N contradicts its own base rule (decision 5).
4. Spec O14 puts the map in `sync/`; five existing tests share one sync folder between two databases (decision 1).
5. `stableStringify` (`format.ts:130-132`) drops nested keys (decision 8); the spec assumes unknown fields survive "byte-equal".
6. The daemon already rewrites a fixture's `config.json` at start when it has no `version` (v1->v2 migration, `migrate.ts:95-104`); the format raise adds the same kind of write for configs at `version: 2` without `kg_format` (risk 2).
7. `sync_resolve` cannot take the 8-character id the hook prints for the database lookup (`daemon.ts:1207`, exact `findChunkBySyncId`), although `removeConflict` accepts a prefix (decision 11).

## Risks

1. **Canonical defaults must match what storage stores.** Kuzu stores `source: null` as `''` and `layer: null` as `'core-knowledge'` (`kuzu.ts:332`, `:336`). If `canonicalSyncFile` and storage disagree, a chunk is "changed" on every import (no conflict, but an update and a re-export each time). Part B of `sync-rules-test.ts` round-trips a minimal hand-written file, an old-format file, a bead and a step bead through import and asserts `fileHash(file) === chunkHash(db)`. SurrealDB is not run by any test (as today).
2. **Fixtures that start a daemon get `kg_format` added to their `config.json`.** A4 runs the whole PR-flow and goal tests; a fixture that then reports a dirty tree gets `kg_format: 1` in its fixture config (the rule is not changed).
3. **R2 costs a stat of every sync file per mutating call** (~1,900 files in upcoz-mobile, a few ms). Not measured here.
4. **The base map is seeded once on the first start after the upgrade** from the database: files pulled but not imported before the upgrade are taken as remote changes (today's "the file wins", once), as the spec intends.
5. **The two-machine test runs real git** (`init --bare`, `clone`, `pull --no-rebase`); git's exact refusal text varies by version, so T-0(b) asserts the procedure's result, not the message.
6. **`kg-format` reads `config.json` at every flush** (one small file read) so a pulled raise is seen mid-session.

## Constraints every builder follows (repeated in part a's rules)

- Unpiped `kg query "<topic>"` from REPO before each edit cycle (the consult gate); say in one line what it returned.
- Tests never start a real `claude` or `ccs`, never touch `~/.knowledge-graph` or the upcoz-mobile KG: temp folders, `KG_SESSIONS_DIR` and `HOME` pointed at temp folders where a CLI or daemon runs, the fake embedder (or `scripts/fake-ollama.ts` for a daemon).
- macOS has no `timeout`; waits are `until ...; do sleep 30; done` loops in the foreground.
- Build only under `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock`.
- No `git push`, no commit, no `bash install.sh`: the lead commits and deploys.
- Docs are updated through the `sync-docs` skill, as the last task (C3).
- Full suite (the lead only): `bash /tmp/kg-suite.sh <log>`.

## Self-review (2026-12-10)

Checked against spec 2.3, 5.1 (every row in scope), 5.2 R0-R7 and R9's sync part, 6 (status shape), 8.2 T-0..T-7 and T-10..T-13, 9 item 2, rulings TR-1..TR-8, and the code at `5a4da13`: `src/sync/{format,export,import,merge,auto-export,self-writes,sync-gate,migrate,index}.ts`, `src/daemon.ts` (startup import, `autoImportIfStale`, `dispatchRpc`, every `queue*` call, `sync_export`/`sync_import`/`sync_resolve`), `src/storage/kuzu.ts` (`createSchema`, `createChunk`, `updateChunk`, `rowToChunk`), `src/storage/surreal.ts`, `src/project.ts` (`initProject`, `ensureGitignoreEntries`), `src/cli.ts` (`runInit`, `runDoctor`, `runSyncImport` output, `runSyncResolve`, `runResetDb`), `scripts/setup-hooks.sh` (conflict hook), and the tests `sync-gate`, `sync-dataloss`, `links-sync`, `issue-approval`, `step-beads`, `links-related`, `links-anchor`, `scripts/fixtures/pr-daemon.ts`. Every in-scope rule maps to a task: R0/R1/R3 -> B2, B4; R2 -> A4; R4/R5 -> B3, A3; R6 -> B3, A3; R7 -> B4, A4, A2 (doctor line), A5; R9 (sync part) -> A1, A2, B1, B3, A3, A4, A5. Every in-scope test maps to C2. Placeholders scanned: none. Names cross-checked between parts: `canonicalSyncFile`, `KNOWN_SYNC_FIELDS`, `extrasOf`, `extrasJson`, `parseExtras`, `sameFileIgnoringUpdatedAt`, `SyncConflict`, `mergeBlockedBy`, `readConflictIds`, `chunkHash`, `fileHash`, `chunkFromSyncFile`, `decide`, `diffFields`, `SyncBase`, `loadSyncBase`, `syncBasePath`, `exportChunkToFile`, `WriteOutcome`, `syncEdgeFiles`, `readStatus`, `refreshStatus`, `writeStatus`, `manifestTrackedLine`, `readProjectFormat`, `raiseProjectFormat`, `formatRefusal`, `writeGuardFor`, `initFormatRefusal`, `KG_FORMAT`, `readManifestOrEmpty`, `importPulled`, `resolveConflict`, `pendingChunkIds`, `MUTATING_METHODS`.
