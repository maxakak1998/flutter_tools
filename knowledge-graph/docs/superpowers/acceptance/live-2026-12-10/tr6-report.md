# TR6 live part: two clones, real claude sessions

Fixture: kept /tmp/kg-tr6 (A, B, bare remote). HOME stayed the real one for claude (login intact); per machine only KG_HOME, KG_SESSIONS_DIR and TMPDIR were set to /tmp/kg-tr6/home-{A,B}/... and tmp-{A,B}. Script: evidence/run.sh. `kg` was /usr/local/bin/kg (same source build).
Each `claude -p` session starts its own KG daemon and shuts it down on exit.

| # | Check | Result | Proof | Evidence |
|---|---|---|---|---|
| 1 | rule loaded + skill loads, A and B | PASS | A and B both: `# Knowledge Graph protocol (kg protocol v1)` from .claude/rules/knowledge-graph.md; Skill kg-storing loaded, body line `# Storing Domain Knowledge` | evidence/c1-A.jsonl, c1-B.jsonl |
| 2 | consult gate in a real session (A) | PASS | Edit before query: `PreToolUse:Edit hook error: [...kg-require-consult-before-edit.sh]: BLOCKED: Knowledge Graph not consulted before editing.`; after unpiped `kg query 'betslip odds' 2>&1 \| head -3`: `The file ... has been updated successfully.` (file now `world`) | evidence/c2-A.jsonl |
| 3 | KG-held conflict, resolve, converge | PASS (second attempt) | see below | evidence/c3-*.jsonl, c3-git.txt, c3-hook*-direct-B.txt, c3-converge.txt, final-chunk.json |
| 4 | cleanup | PASS | `kg stop` both, no process with kg-tr6 left, /tmp/kg-tr6 deleted | - |

## Check 3 detail
Round 1: both sessions called knowledge_evolve on the same rule (sync_id 07aca092; DB ids differ per machine: fe42a8a7 on A, 6ddbba5f on B). A pushed, B pulled: git text conflict. B took A's side. Result: NO KG-held conflict; B's DB equals its base (its own edit had been exported), so the file wins silently and B's DB became `[LIVE-A edit]` (c3-verify-B). This is by design but means a pure git resolution never produces `.conflicts.json`.
Round 2 (to force a KG-held conflict): A evolve R2-A + push; B evolve R2-B + commit + pull = markers; then a B session evolved again (R2-B2) while markers were in the file. Exporter did not write over the markers: `.status.json` had `export_failed` "not written before the daemon stopped" + `git_conflict`.
- Real session in B quoted the hook context: `SYNC CONFLICTS DETECTED — RESOLVE BEFORE PROCEEDING ... GIT MERGE CONFLICTS ...` and `KG sync problem: 1 chunk(s) not exported ...` (c3-hookline-B.jsonl).
- Took A's side in git, next session import produced `.conflicts.json`: `{"sync_id":"07aca092-...","kind":"edit","fields":["content"],...}`. Hook then printed `KG SYNC CONFLICTS (1 chunk(s) held back from sync import) ... Resolve: kg sync resolve 07aca092 keep-local OR ... accept-remote` (c3-hook2-direct-B.txt, run directly from the clone's hook script, not in a model context).
- `kg sync resolve 07aca092 keep-local` in a real session: `Resolved 07aca092-... (edit): keep-local`; `.conflicts.json` gone.
- A later KG write flushed the export; B pushed, A pulled; pull twice on each side: "Already up to date" (c3-converge.txt). Final: same HEAD 1b800b13 in A and B, chunk file md5 cbe05934... identical, 1069 chunk files each, status `Problems: none`, no .status.json/.conflicts.json; both DBs: version 4, content ends `[R2-B2]` (c3-cmp-A/B.jsonl).

## Surprising / findings
1. `kg sync status` omitted the KG-held conflict: while `.conflicts.json` existed it listed only "Not exported" (c3-status2-B.jsonl); only the prompt hook showed the conflict and resolve command.
2. A KG-held conflict needs B's DB to hold an edit not in its base. Plain "both edit, A pushes, B pulls, resolve text" converges silently (round 1).
3. Stale "Not exported ... 0 attempt(s)" entry stayed after keep-local until a later KG write (~35 s), then cleared.
4. After keep-local the file was only re-exported on the next write; B must commit/push it afterwards.
5. `claude -p` ends its daemon on exit, so every session pays a startup import check (fast with a warm DB).
6. Round 1 hook line was only checked by direct script run in round 2, not a model context for the KG-held variant.

## Addendum: edge count 392 (A) vs 399 (B) after convergence
(the numbers are the DB edge counts in the session briefing; sync folders hold 383 edge files on both sides)
Replayed round 2 on a rebuilt fixture (486-chunk / 334-edge subset of upcoz-mobile sync data, two clones + bare remote, evolve/commit/pull/resolve keep-local/pull x2 via daemon RPC with daemon restarts between steps). Evidence: /tmp/kg-live/tr6-edges/evidence/ (base-*.tsv, final-*.tsv, diff-AB.txt, classes.txt, arch-db-*.tsv, topk.txt, replay.log, scripts).
- Baseline after first import: A = B = 359 DB edges = 334 manual (= edge files) + 25 auto RELATES_TO (identical on both).
- After replay: chunks 491 = 491 (identical files, HEAD), manual edges 339 = 339 identical (334 + 5 SUPERSEDES to archives, all synced), auto RELATES_TO: A 28, B 25. DB edges A 367, B 364. Diff: 3 edges, all `auto`, `RELATES_TO`, archive chunk -> live chunk 07aca092, present on A only. Same class as the original 392/399 (not re-verified for that exact 7; the original fixture is deleted).
Classes of the diff: auto RELATES_TO archive->live = 3; manual edges whose file did not travel = 0; SUPERSEDES = 0; edges to deleted chunks = 0.
Cause:
1. Auto edges are never synced: src/sync/export.ts:88 skips `auto_created`; src/sync/import.ts:312 skips them on import. Each DB rebuilds them with `linker.relinkChunk` (import.ts:353-362, linker.ts:187-198).
2. `autoLink` skips archived TARGETS (linker.ts:44) but not archived SOURCES, so an archive chunk that is IMPORTED from a file gets relinked and links to the live chunk (similarity 0.98-0.99 >= 0.82); the machine that MINTED the archive in `evolve` (evolve.ts:162-186) never auto-links it.
3. `knowledge_evolve` on the live chunk calls `relinkChunk` (evolve.ts:250) -> `deleteAutoRelations` wipes the live chunk's auto edges in both directions (linker.ts:196) and `autoLink` will not re-add archive neighbours. So whether the archive->live auto edge survives depends on order: A imported B's three archives in one import at 13:21:16, after all evolves, so the 3 edges survived; B imported A's two archives at 13:19:13 and 13:20:01, then evolved the live chunk (13:19:45, 13:20:06) and its relink deleted them (topk.txt shows the live chunk is within the 6-nearest window, so it is not a top-K effect).
Verdict: by design as far as "derived edges are not synced and may differ"; but the difference is an accident of history, not of content: archives (hidden from search) get a derived edge on the importing machine only, and it vanishes whenever the live chunk is next evolved. Minor inconsistency (cosmetic, `RELATES_TO` auto, no effect on synced data). Possible fix (not made): skip archived sources in autoLink (linker.ts:44 area) or in the import relink list (import.ts:259/285). 
Side finding (from my first, failed replay): an evolve that throws after the archive step (evolve.ts:162-194 runs before the re-embed at :200) leaves a DB-only archive chunk + SUPERSEDES edge that is never exported (queueEvolveExports only runs on success), so it appears as a machine-specific extra chunk and edge. Triggered by a malformed direct RPC (MCP zod rejects it), so low risk; the extras in run 1 (evidence-run1/) were this, not the sync bug above.
