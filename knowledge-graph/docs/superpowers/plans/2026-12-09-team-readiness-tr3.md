# Team readiness sub-project 3 (sync problems are visible) Implementation Plan: index

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nothing sync fails to do stays silent or gets lost: a chunk whose export fails stays queued and protected and is listed in `sync/.status.json`; a pulled chunk whose embedding fails is deferred (not imported, not deleted, not exported over) and retried at most once per 30 s while the rest of the import goes on (R8); an import that throws is recorded; and every one of those shows up in the next prompt's hook output and in `kg sync status`.

**Architecture:** `src/sync/status.ts` (built in TR2 with the full shape, two fields filled) gets the other three fields' writers (`refreshStatus` patch keys `exportFailed`, `importDeferred`, `importFailed`), `deferredIds` and the `kg sync status` lines (`formatStatusLines`). The auto-exporter keeps a failure map (sync_id -> error, since, attempts): a thrown write re-queues the chunk instead of dropping it; at shutdown what is still queued goes to the status file, and the next daemon re-queues it (`requeueFailed`). The importer wraps every embedding call of a run (`embedOrDefer`): after the first failure the rest of the run defers without calling Ollama; the deferred `sync_id`s go to the status file and to `ImportResult.deferred`; `retryDeferred` re-reads only those files (plus the edge files) and is throttled by one shared `DeferredRetry` class (daemon and test fixture). The exporter and `exportAll` hold deferred chunks like conflicted ones. The prompt hook adds "KG sync problem: ..." lines read from the status file (no daemon call); `kg sync status` prints the same facts.

**Tech Stack:** Node.js >= 18, TypeScript (NodeNext ESM, `.js` import suffixes), KuzuDB, bash + jq (the hook), git; tests as `scripts/*-test.ts` run with `npx tsx` against source (temp KuzuDB, fake embedder, real `git` in temp folders), one daemon test against `dist/` with `scripts/fake-ollama.ts`.

**Source of truth:** `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"): 2.3 (the export/embedding rows), 5.1 (rows "An export failed", "Embedding fails during an import"), 5.2 R8, 6, 8.2 T-8 and T-9, 9 item 3, 10 (O6, O18), 11. Round-1 rulings `2026-12-09-kg-team-readiness-review-round1.md` (TR-7: status shown in two places only, R8 a per-chunk catch that keeps the cooldown; TR-8: state the cost while Ollama is down). The previous step: `docs/superpowers/plans/2026-12-09-team-readiness-tr2.md` (built in `3bc65f2`; its decisions 1-13 stand, decision 6 left the hook and `kg sync status` lines to this plan). TR2 review rulings: KG decision `8848d4cf` (`kg query "TR2 review rulings"`).

**Not in this plan:** sub-projects 4 (artifacts installer, `ARTIFACTS_HASH`), 5, 6; failed chunk-file removals (decision 8); `/health` fields (TR-7: two places only).

---

## The two parts

| Part | File | Tasks | What it delivers alone |
|---|---|---|---|
| a | `2026-12-09-team-readiness-tr3-a.md` | V1, V2, V4, V5 | Status helpers and atomic write (V1); the exporter's failure map, re-queue, shutdown record and the deferred hold, also in `exportAll` (V2); the hook's "KG sync problem" lines, `kg sync status` lines, `kg sync import`'s deferred line (V4); the daemon wiring and its end-to-end test of a forced export failure (V5). Holds the "Rules for every task" of both parts. |
| b | `2026-12-09-team-readiness-tr3-b.md` | V3, V6, V7 | R8 in the importer: `embedOrDefer`, the per-file step, `retryDeferred`, `DeferredRetry`, `import_failed` (V3); the fixture's additive changes and T-8, T-9 (V6); docs sync, spec amendment and the final targeted run (V7). |

**Prerequisite:** HEAD `3bc65f2` (TR2 built). Working tree: only `.claude/`, `.knowledge-graph/` and `../.gitignore` noise is uncommitted.

## Parallel lanes and builders

Tasks in one lane run in order; the "Waits for" column is binding. Lanes coordinate ONLY through marker files `/tmp/kg-tr3/<TASK>.done` (`mkdir -p /tmp/kg-tr3` first; a task touches its marker as its last step, after its done check passed). A wait is a foreground loop with no `exit` inside: `until [ -f /tmp/kg-tr3/V2.done ] && [ -f /tmp/kg-tr3/V3.done ]; do sleep 30; done` (repeat the Bash call when it times out). Every file has one owner (table below).

| Lane | Tasks, in order | Builder | Waits for |
|---|---|---|---|
| export | V1 -> V2 -> V4 -> V5 | b1 (sonnet, effort medium) | V5: `V3.done` |
| import | V3 -> V6 -> V7 | b2 (sonnet, effort medium) | V3 step 4 (implementation): `V1.done`; V6 step 3 (run): `V2.done`, `V4.done` (T-8 asserts the hook and CLI lines); V7: `V4.done`, `V5.done`, `V6.done` |

Critical path: V1 -> V3 -> V5 / V6 -> V7 (V6 also needs V4). V3 writes its test file first (it fails until V1 and V3 land), so b2 starts at once.

Every builder is spawned with `model: "sonnet"`, `effort: "medium"`, and its brief says: "Before writing code load the skill `andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`)."

### Who owns which file

| File | Owner (tasks) |
|---|---|
| `src/sync/status.ts` | V1 |
| `scripts/sync-visible-test.ts` (new) | V1 (Part A), V2 (Part B), V4 (Part D) |
| `src/sync/auto-export.ts`, `src/sync/export.ts` | V2 |
| `src/cli.ts`, `scripts/setup-hooks.sh` | V4 |
| `src/daemon.ts`, `scripts/sync-visible-daemon-test.ts` (new) | V5 |
| `src/sync/format.ts`, `src/sync/import.ts`, `scripts/sync-defer-test.ts` (new) | V3 |
| `scripts/fixtures/team-sync.ts` (additive changes only), `scripts/team-sync-visible-test.ts` (new) | V6 |
| `CLAUDE.md`, `docs/*.md`, `docs/architect/**`, the spec's section 6 amendment | V7 |
| Every pre-TR3 test (`team-sync`, `sync-base`, `sync-rules`, `sync-daemon`, `sync-dataloss`, `sync-gate`, `links-sync`, `issue-approval`, `step-beads`, `links-related`, `links-anchor`, ...) | nobody edits them; they must stay green unchanged. If one fails, the task that broke it fixes its own source, not the test. |

After `V5.done` and `V3.done` exist, lane import (V6, V7) owns every file of this plan, so a bug T-8 or T-9 finds is fixed there (surgically, test first).

## Task list and done checks

| Task | What | Done when (exact check) |
|---|---|---|
| V1 | `refreshStatus` keys `exportFailed`, `importDeferred`, `importFailed`; `deferredIds`; `formatStatusLines`; atomic `writeStatus` | `npx tsx scripts/sync-visible-test.ts A` prints `0 failed`; `npx tsc --noEmit -p .` exit 0 |
| V2 | exporter failure map, re-queue on a thrown write, `requeueFailed`, `persistPending`, `drainAndFlush` records the queue, deferred chunks held (exporter and `exportAll`) | `npx tsx scripts/sync-visible-test.ts B` `0 failed`; tsc exit 0; `npx tsx scripts/sync-base-test.ts`, `sync-dataloss-test.ts`, `sync-gate-test.ts` exit 0 |
| V4 | hook "KG sync problem" lines; `kg sync status` Problems block; `kg sync import` deferred line | `npx tsx scripts/sync-visible-test.ts D` `0 failed`; tsc exit 0; `npx tsx scripts/sync-base-test.ts E` exit 0 |
| V5 | daemon: `DeferredRetry` wired into startup, auto-import, `beforeWrite`, `sync_import`; `requeueFailed` at start | locked build; `npx tsx scripts/sync-visible-daemon-test.ts` `0 failed`; `npx tsx scripts/sync-daemon-test.ts` and `daemon-integration-test.ts` exit 0 |
| V3 | R8: `embedOrDefer`, `importOneFile`, `importEdgeFiles`, `relinkChunks`, `reexportMerged`, `retryDeferred`, `DeferredRetry`, `ImportResult.deferred`, `import_failed` | `npx tsx scripts/sync-defer-test.ts` `0 failed`; tsc exit 0; `npx tsx scripts/sync-rules-test.ts`, `team-sync-test.ts`, `sync-dataloss-test.ts`, `sync-gate-test.ts`, `links-sync-test.ts`, `issue-approval-test.ts`, `step-beads-test.ts`, `links-related-test.ts`, `links-anchor-test.ts` exit 0 |
| V6 | fixture: per-machine `embedder`, `clock`, the retry in `write`/`sync`, `importNow`; `scripts/team-sync-visible-test.ts` T-8, T-9 | `npx tsx scripts/team-sync-visible-test.ts` `0 failed`; `npx tsx scripts/team-sync-test.ts` exit 0 (file unchanged) |
| V7 | sync-docs skill; spec 6 amendment; archdocs; final targeted run | the V7 checklist in part b all ticked; the lead runs `bash /tmp/kg-suite.sh /tmp/kg-tr3-suite.log` |

## Final verification (the lead)

1. `bash /tmp/kg-suite.sh /tmp/kg-tr3-suite.log`; every line `exit=0` (regression-test needs Ollama with bge-m3, as always), `archdocs:` line with 0 errors.
2. The done criterion of spec 9 item 3, by hand in a scratch project after `bash install.sh` and `kg setup-hooks` there (never upcoz-mobile): `chmod 555 .knowledge-graph/sync/chunks`, one `knowledge_store`, then the next prompt shows `KG sync problem: 1 chunk(s) not exported` and `kg sync status` shows `Not exported: 1 chunk(s)`; `chmod 755`, one more write, both are gone. (V5's daemon test proves the same with the generated hook and the CLI.)
3. `git diff --stat` shows only files in the owner table plus the plan's docs.

## Decisions (agent, automated mode)

Each is recorded in the KG by the lead after this plan is read (`decision_record`, domain `kg-roadmap`).

1. Decision (agent, automated mode): T-8 and T-9 go into a new file `scripts/team-sync-visible-test.ts`, not into `team-sync-test.ts` (whose header announces them), because pre-TR3 tests are not edited. The shared fixture `scripts/fixtures/team-sync.ts` takes additive changes only (per-machine `embedder` defaulting to today's zero embedder, a test `clock`, the deferred retry inside `write`/`sync`, `importNow`); `team-sync-test.ts` green and unchanged proves they change nothing for T-0..T-14.
2. Decision (agent, automated mode): the 30 s throttle is one class, `DeferredRetry` in `src/sync/import.ts`, used by the daemon and the fixture with an injected clock. An import that deferred something counts as an attempt (the next retry waits a full 30 s); the time is taken again after a retry finishes, so a slow failing retry cannot run back to back. A previous run's deferrals are retried at the first check after start.
3. Decision (agent, automated mode): a chunk whose write throws is re-queued without a timer (a permanent EACCES would otherwise spin every 250 ms); it is retried by the next flush: the next KG write, an import's flush, `kg sync import`, or `requeueFailed` at the next start.
4. Decision (agent, automated mode): at shutdown `persistPending` records every still-queued chunk except those held by `.conflicts.json` or `import_deferred`; those are never lost (`kg sync resolve` or the retry writes them), and listing them would keep a false "not exported" line up until they are resolved.
5. Decision (agent, automated mode): spec R0's seeding exception ("except chunks re-queued from the status file") is not built. Seeding runs only when `<dbPath>.synced.json` is missing, which since TR2 means a database never run with TR2's daemon or a map deleted by hand; the cost is one more condition threaded through every `loadSyncBase` caller for a case that needs both a missing map and a failed export at once. Stated as risk 4.
6. Decision (agent, automated mode): `import_failed` is filled too (the message of an import or retry that throws; cleared by the next one that finishes) and shown by the hook and `kg sync status`, although spec 6's hook list names only three fields: it is in the shape TR2 built, and today an import that throws is visible nowhere but `logs/daemon.log`.
7. Decision (agent, automated mode): the hook does not repeat `git_conflict` (it already greps `<<<<<<<` in `sync/chunks` and `sync/edges` and shows those files as blocking); `kg sync status` lists it.
8. Decision (agent, automated mode): a chunk-file removal that throws stays as today (logged, dropped). Spec 6 names chunk exports only; re-queuing a removal would also need the import to skip a file whose removal is pending, or it re-creates the chunk. Stated as risk 5.
9. Decision (agent, automated mode): the R8 `reason` is always `ollama_failed` (spec 6's shape); the embedder's message goes to the log once per run.
10. Decision (agent, automated mode): `retryDeferred` imports every edge file (the import's own edge step, idempotent: existing edges are skipped), not only the edges of retried chunks: an edge file names its endpoints only inside it, so finding them means reading every edge file anyway.
11. Decision (agent, automated mode): `resolveConflict`'s `accept-remote` does not defer: an embedding failure there still throws, because it is a person's command and must fail loudly.
12. Decision (agent, automated mode): `writeStatus` writes a temp file and renames it, because `kg sync status` and the hook read the file without the daemon's mutex.
13. Decision (agent, automated mode): the end-to-end proof of "a forced export failure shows up in the next prompt's hook output and in `kg sync status`" is a new daemon test (`scripts/sync-visible-daemon-test.ts`) that also proves the shutdown record and the re-queue at the next start; `sync-daemon-test.ts` stays untouched.

## Spec claims the code contradicts (checked at `3bc65f2`)

1. Spec R8 and 2.5: "one ~1.75 s embedding attempt per 30 s". True only when Ollama refuses the connection: each of the embedder's 3 attempts has a 60 s timeout (`EMBED_TIMEOUT_MS`, `src/engine/embedder.ts:12`, added after the spec's measurement), so a hung Ollama holds the RPC mutex up to ~3 min per retry. Decision 2 keeps retries from running back to back; the cost itself is risk 1.
2. Spec 6: "passes its pending sync_ids to every import as `protectSyncIds`, so a failing export can never be reverted or deleted". TR2 decision 4 narrowed `protectSyncIds` to chunks without a base entry. The claim still holds through the three-way `decide`: an already-synced chunk changed here has database != base and file == base, so the import keeps it ('local') and re-exports it (TR2 ruling 8848d4cf). So TR3 needs no protection change, only the re-queue (V2) that keeps a never-synced chunk in `pendingChunkIds`.
3. Spec R8: "its `sync_id` counts as present, so it is never deleted". Already true at HEAD: `present` is filled from file names (`import.ts:66-69`, `:258`), so a deferred chunk whose file exists is never a delete candidate. No code needed.
4. Spec 8.2 T-8: "B's `sync/chunks` made read-only ..., an import runs". With the folder read-only a `git pull` that brings a chunk file fails, so the import in T-8 is the forced one (`importAllFlushed`, what `kg sync import` runs), not a pull.
5. Spec 2.3 "A failed export of one chunk is logged and the chunk is dropped from the queue": still true at HEAD for a thrown write (`auto-export.ts:203-205`); TR2 only kept marker refusals queued (`:202`).
6. Spec 6 "rewritten in full after each flush and each import": TR2's `refreshStatus` merges a patch into the file; TR3 keeps that (each writer replaces only the fields it owns), so the exporter never wipes the importer's `import_deferred` and the other way round.

## Risks

1. **A hung (not refusing) Ollama**: a deferred retry holds the RPC mutex up to ~3 min (3 x 60 s) at most once per 30 s plus the retry's own length. A hung Ollama already stalls every embedding write today; what is new is that a read arriving behind the retry waits too. A probe-first retry (one `/api/tags` call with a short timeout) is the follow-up if it bites.
2. **The importer refactor** (the per-file body, the edge step and the relink/re-export steps become helpers shared with `retryDeferred`): guarded by the eleven sync and link tests in V3's done check, which must pass unchanged.
3. **chmod-based tests** cannot force a failure when run as root; they print a skip line and pass then (the owner's machine is not root).
4. **A missing base map plus a failed export of a never-synced chunk** (decision 5): seeding gives that chunk a base entry, and the next import whose delete pass runs deletes it from the database (its file was never written). Needs a deleted `<dbPath>.synced.json` and a failed export at once.
5. **A failed removal** (decision 8) leaves the file; the next import re-creates the chunk from it. Unchanged from today.
6. **Deploy**: the hook text changes reach a project only after `kg setup-hooks` there (the lead's deploy step after `bash install.sh`); upcoz-mobile's hooks are its owner's to refresh.
7. **Error messages in the status file** carry local paths (`EACCES: permission denied, open '/Users/.../chunks/x.json'`); the file is per machine and gitignored (spec 6: ids, file names, messages only).

## Constraints every builder follows (repeated in part a's rules)

- Unpiped `kg query "<topic>"` from the repository root before each edit cycle (the consult gate); say in one line what it returned.
- Tests never start a real `claude` or `ccs`, never touch `~/.knowledge-graph` or the upcoz-mobile KG: temp folders, `KG_SESSIONS_DIR` and `HOME` pointed at temp folders where a CLI or daemon runs, the fake embedder (or `scripts/fake-ollama.ts` for a daemon).
- macOS has no `timeout`; waits are `until ...; do sleep 30; done` loops in the foreground, with no `exit` inside.
- Build only under `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock`.
- No `git push`, no commit, no `bash install.sh`: the lead commits and deploys.
- Pre-TR3 tests are not edited.
- Docs are updated through the `sync-docs` skill, as the last task (V7), under `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... `rmdir /tmp/kg-docs.lock`.
- Full suite (the lead only): `bash /tmp/kg-suite.sh <log>`.

## Self-review (2026-12-10)

Checked against spec 2.3 (export and embedding rows), 2.5, 5.1 (the two rows in scope), 5.2 R8, 6, 8.2 T-8 and T-9, 9 item 3, 10 O6 and O18, 11, rulings TR-7 and TR-8, the TR2 plan's decisions 1-13, and the code at `3bc65f2`: `src/sync/{status,auto-export,import,export,sync-base,format,merge}.ts`, `src/daemon.ts` (startup import, `beforeWrite`, `autoImportIfStale`, `MUTATING_METHODS`, `sync_import`, shutdown), `src/cli.ts` (`runSyncStatus`, `runSyncImport`), `scripts/setup-hooks.sh` (`kg-sync-conflict-check.sh`), `src/engine/embedder.ts` (`embedFetch`), the tests `sync-base` (Part E's hook recipe), `sync-daemon`, `team-sync` and `scripts/fixtures/{team-sync,pr-daemon}.ts`. Every in-scope rule maps to a task: export_failed re-queue and shutdown record -> V2, V5; R8 deferral, retry, hold -> V3, V2, V5; hook lines -> V4; `kg sync status` lines -> V1, V4; T-8, T-9 -> V6; the done criterion's forced failure -> V5's daemon test. Placeholders scanned: none. Names cross-checked between parts: `refreshStatus` keys `exportFailed`/`importDeferred`/`importFailed`, `ExportFailure`, `ImportDeferral`, `deferredIds`, `formatStatusLines`, `requeueFailed`, `persistPending`, `drainAndFlush`, `Deferral`, `embedOrDefer`, `Run`, `newRun`, `importOneFile`, `importEdgeFiles`, `relinkChunks`, `reexportMerged`, `retryDeferred`, `addConflicts`, `DeferredRetry` (`noteImport`, `runIfDue`), `DEFERRED_RETRY_MS`, `ImportResult.deferred`, fixture `embedder`, `clock`, `importNow`.
