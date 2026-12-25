# Evidence
## 1. Summary
- PR: feat/evidence-doubt
- Commit: 837d076754b628e8317ec70639901fd4edc36e89
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] Each refusal listed above returns its message, classifies as `validation`, and leaves the chunk row and its sync file byte-identical; the missing-kind message holds all three kinds. | EV-2, EV-3 | PASS |
| [R-2] One refute with `reality`, and one with `owner`, on chunks at confidence 0.95 with five confirms: lifecycle `refuted`, confidence 0.05, not returned by `knowledge_query` (vector and keyword-only) nor as a governing rule, absent from `recent_decisions`, `issue_orphans`, the `issue_create` back-scan (no edge made) and the close confirm list; still in `knowledge_list` and `issue_show` with its lifecycle. | EV-2, EV-3, EV-6, EV-12 | PASS |
| [R-3] One refute with `reasoning`: lifecycle, confidence, counts, `last_validated_at` and the query score stay equal; the result is `doubted` with a `next_step` naming the owner; a second doubt replaces the first; the stored reason is at most 200 characters. | EV-2, EV-3 | PASS |
| [R-4] Size bound: for reasons of 0, 60, 200 and 5,000 characters, with line breaks, `\|` and Vietnamese letters, `doubtLine` returns one line of at most 80 characters; it returns undefined for a chunk with no verdicts, a refuted chunk, a doubt about an earlier text, and a doubt with a later confirm. | EV-1, EV-3, EV-6 | PASS |
| [R-5] For a doubted chunk every place listed above shows exactly one doubt line; for the same data with no doubt the JSON has no `doubt` key and the hook and terminal texts are byte-identical to the old code's. | EV-3, EV-6, EV-7, EV-12, EV-13 | PASS |
| [R-6] A confirm with any allowed kind or none clears the line; evolve to a different content clears it; evolve with the same content and a new summary keeps it. | EV-2, EV-3 | PASS |
| [R-7] A confirm with `reality` or `owner` on a refuted chunk with 0, 3 and 10 earlier confirms returns it to `hypothesis`, confidence at least 0.3, and to search in one call, with no old doubt line; a confirm without a kind gives the old code's numbers. | EV-2, EV-3 | PASS |
| [R-8] `issue_related {chunk_id}` returns every kept verdict with kind, action, by, at, text and `about`; an owner's confirm followed by a doubt shows both. | EV-3, EV-6 | PASS |
| [R-9] `mergeVerdicts` is commutative, associative and idempotent over generated lists; an owner's confirm (or refute) in either input survives unless the other input holds an owner's confirm (or refute) that wins by the stated order; a present-text element beats a later earlier-text one. | EV-1, EV-3, EV-5 | PASS |
| [R-10] Two databases on one sync folder, each order of import: confirm against doubt (both time orders), `reality` refute against `reality` confirm (hidden on both, both texts kept), evolve against doubt or plain confirm of the old text (new text, no line), a cleared doubt against an old copy (stays cleared): both end with equal `verdicts`, lifecycle and file, and no conflict entry. Refute against evolve, and refute against a third confirm that validates, give one conflict entry each, and after keep-local and accept-remote both sides' verdicts are kept by the merge rule. | EV-4, EV-5, EV-9, EV-10 | PASS |
| [R-11] Evolving a refuted chunk to a different text makes it `active` at 0.5 and searchable; storing a near-duplicate of a refuted chunk through `knowledge_store` and `life_store` returns the hint and creates nothing; promoting a refuted chunk with confidence 0.8 is refused. | EV-2, EV-3 | PASS |
| [R-12] A database written by an older build with `verdicts` in `sync_extra`: after `adoptKnownExtras` the column holds them, the next validate exports them with the new one, and a file changed remotely since is taken with no conflict; a second run changes nothing. `KG_FORMAT` is higher than on the merge base (the present check E2 of `scripts/team-onboarding-test.ts` compares the two, because this change also alters the shipped skills), and with a write guard of one format lower than this build's an export of a chunk with verdicts is refused and its file stays byte-identical. Existing sync files without the field are not rewritten by an import. | EV-4, EV-5, EV-9, EV-17 | PASS |
| [R-13] Both storage backends round-trip `verdicts` through create, both update paths (with and without a new embedding), get, list and vector search; a Kuzu database made before this change opens and reads an empty list. | EV-1, EV-3, EV-11 | PASS |
| [R-14] The two skills, the rule row and the condensed text say what BR-13 asks; every refute example in the shipped skills carries `evidence_kind`; the row is at most 160 characters and the rule at most 3,000; the artifact checks pass. | EV-3, EV-8, EV-14, EV-15, EV-17 | PASS |
| [R-15] CI `kg-ci / suite` is green for the pushed head. | EV-16 | PASS |
| [R-16] The dashboard's validate trigger: a refute with a kind stores an element with by `dashboard` and its sync file holds it; a refute with no kind answers with the refusal and writes nothing. | EV-2, EV-3 | PASS |
| [EV-1] `npx tsx scripts/evidence-doubt-test.ts A C` passes on the new code: the model and the storage round trip | run:r-7a3eda87 npx tsx scripts/evidence-doubt-test.ts A C, exit 0 | PASS |
| [EV-2] `npx tsx scripts/evidence-doubt-test.ts B` passes on the new code: the handler, evolve, store, promote and the dashboard trigger | run:r-eec2e858 npx tsx scripts/evidence-doubt-test.ts B, exit 0 | PASS |
| [EV-3] `npx tsx scripts/evidence-doubt-test.ts` fails on the old code, recorded with `kg change evidence run --old-code` on a commit with the test and no `src/` change; the log holds a failed check that names each listed requirement, not an import crash. Cases that pass on the old code by design are printed as `guard`: the unchanged numbers of a confirm without a kind and the unchanged texts without a doubt | run:r-264ae011 npx tsx scripts/evidence-doubt-test.ts, exit 1, old code at 950dbc0 | PASS |
| [EV-4] `npx tsx scripts/evidence-doubt-sync-test.ts` fails on the old code, recorded in the same way with a failed check for each listed requirement; its one `guard` case is that old sync files are not rewritten | run:r-b41a4bb2 npx tsx scripts/evidence-doubt-sync-test.ts, exit 1, old code at 9aa1195 | PASS |
| [EV-5] `npx tsx scripts/evidence-doubt-sync-test.ts` passes on the new code | run:r-1bd950ea npx tsx scripts/evidence-doubt-sync-test.ts, exit 0 | PASS |
| [EV-6] `npx tsx scripts/evidence-doubt-test.ts D` passes on the new code: the tool results and the lists that drop refuted notes | run:r-d85c9fb0 npx tsx scripts/evidence-doubt-test.ts D, exit 0 | PASS |
| [EV-7] `npx tsx scripts/evidence-doubt-test.ts F` passes on the new code: the hook and terminal texts | run:r-09a92a9a npx tsx scripts/evidence-doubt-test.ts F, exit 0 | PASS |
| [EV-8] `npx tsx scripts/evidence-doubt-test.ts E` passes on the new code: the skills, the rule row and the condensed text | run:r-3c6ab6ca npx tsx scripts/evidence-doubt-test.ts E, exit 0 | PASS |
| [EV-9] `npx tsx scripts/sync-rules-test.ts` passes on the new code | run:r-d93902b2 npx tsx scripts/sync-rules-test.ts, exit 0 | PASS |
| [EV-10] `npx tsx scripts/team-sync-test.ts` passes on the new code | run:r-5ed0ff2e npx tsx scripts/team-sync-test.ts, exit 0 | PASS |
| [EV-11] `npx tsx scripts/surreal-storage-test.ts` passes on the new code | run:r-fcfb1f10 npx tsx scripts/surreal-storage-test.ts, exit 0 | PASS |
| [EV-12] `npx tsx scripts/consult-push-test.ts` passes on the new code | run:r-38fc1a86 npx tsx scripts/consult-push-test.ts, exit 0 | PASS |
| [EV-13] `npx tsx scripts/hook-size-test.ts` passes on the new code with its budgets unchanged | run:r-58ac37d6 npx tsx scripts/hook-size-test.ts, exit 0 | PASS |
| [EV-14] `npx tsx scripts/protocol-test.ts` passes on the new code | run:r-9fdd1191 npx tsx scripts/protocol-test.ts, exit 0 | PASS |
| [EV-15] `npx tsx scripts/repo-artifacts-test.ts` passes on the new code | run:r-8beaa65c npx tsx scripts/repo-artifacts-test.ts, exit 0 | PASS |
| [EV-17] `npx tsx scripts/team-onboarding-test.ts` passes on the new code | run:r-abfe11bd npx tsx scripts/team-onboarding-test.ts, exit 0 | PASS |
| [EV-16] A captured run of gh run view (with --exit-status and --json headSha,conclusion) for the pushed head | run:r-b12fa468 gh run view 51614216377 --exit-status --json headSha,conclusion, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
## 3. Test Result
Diff hash: sha256:871f3a7ea9582073377085098f1cfa9a410d814698e7d72caa8a8aef9f587212 (base origin/main e06ae371d787940e5feb4f3fa70edfcebc795265, head 837d076754b628e8317ec70639901fd4edc36e89)
- run:r-264ae011 exit 1 at 2026-12-24T07:41:47.647Z (old code at 950dbc0): npx tsx scripts/evidence-doubt-test.ts
      ❌ R-4: doubtLine is one line of at most 80 characters for any reason — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-test.ts
      ❌ R-4: doubtLine is undefined without a present doubt — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-test.ts
      ❌ R-9: mergeVerdicts is commutative, associative, idempotent and keeps the right answer — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-test.ts
      ❌ E-2: a malformed element is dropped — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-test.ts
      ❌ R-1: refute without a kind (E-3: an old client) is refused as validation with its message — : accepted
      ✅ R-5: guard: session start without a doubt is byte-identical to the old code's
      ✅ R-5: guard: the close confirm list has no doubt line
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-f-a4W70S/work/.knowledge-graph/data/knowledge
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] Daemon spawned on port 64240
      ❌ R-5: edit hook shows the doubt line once per doubted note (3) — "    decision d1000000: The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\n    rule f1000000: A retry limit of five applies\n  e1000000 fact: Odds come from the provider (0.80)"
      ❌ R-5: kg issue show shows the doubt line once per doubted note (2) — "d1000000 decision The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\nf1000000 rule A retry limit of five applies"
      ❌ R-5: kg query shows the doubt line once per doubted note (3) — "  N  [ed] (decision) The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in every region we ship\n         Text of d1000000-0000-4000-8000-000000000000\n  N  [ed] (fact) Odds come from the provider\n         Text of e1000000-0000-4000-8000-000000000000\n  N  [ed] (rule) A retry limit of five applies\n         Text of f1000000-0000-4000-8000-000000000000"
      ❌ R-5: prompt hook shows the doubt line once per doubted note (1) — "Hits: d1000000 The withdrawal needs three steps because the gateway rejects a single step flow above five hundred …"
      ❌ R-5: session start shows the doubt line once per doubted note (1) — "Decisions: [ed] The withdrawal needs three steps because the gateway rejects a single step flow above five hundred dollars in ever…"
      ❌ R-5: the confirm list of a bead close shows it once — Closed kg-b1. Confirm each linked rule that held in this work (skip any that did not):
    knowledge_validate {id: "f1000000-0000-4000-8000-000000000000", action: "confirm", evidence: "held in kg-b1"} -- A retry limit of five applies
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-f2-ySBe4N/work/.knowledge-graph/data/knowledge
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] Daemon spawned on port 64262
      ❌ R-2: the close confirm list leaves the refuted rule out — Closed kg-b1. Confirm each linked rule that held in this work (skip any that did not):
    knowledge_validate {id: "good", action: "confirm", evidence: "held in kg-b1"} -- A rule that holds
    knowledge_validate {id: "bad", action: "confirm", evidence: "held in kg-b1"} -- A rule that was refuted
    📊 Results: 21 passed, 82 failed
- run:r-b41a4bb2 exit 1 at 2026-12-24T07:45:52.044Z (old code at 9aa1195): npx tsx scripts/evidence-doubt-sync-test.ts
      ❌ R-10 confirm then doubt: both end with equal verdicts, lifecycle and file and no conflict entry — [null,null,"active","active"]
      ❌ P-1 R-10 confirm then doubt (A ships first) — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-sync-test.ts
      ❌ R-10 confirm then doubt: both end with equal verdicts, lifecycle and file and no conflict entry — [null,null,"active","active"]
      ❌ P-1 R-10 confirm then doubt (B ships first) — threw: Cannot find module '<home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/src/verdicts.js' imported from <home>/flutter_tools/.claude/worktrees/kg-evidence-doubt/knowledge-graph/scripts/evidence-doubt-sync-test.ts
      ❌ R-10 doubt then confirm: both end with equal verdicts, lifecycle and file and no conflict entry — [null,null,"active","active"]
      ✅ R-12: guard: an import does not rewrite a sync file without the field
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage closed
    📋 E-2 a hand-edited file
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-sync-QuZsXD/A/.knowledge-graph/data/knowledge
    [knowledge-graph] AutoExporter: exported 1 chunks, removed 0 files
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-sync-QuZsXD/B/.knowledge-graph/data/knowledge
    [knowledge-graph] importAll: no manifest found, treating as initial import
    [knowledge-graph] importAll: found 1 sync chunk files
    [knowledge-graph] importAll: created new chunk x (sync_id: x)
    [knowledge-graph] importAll: 1 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 1 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
    [knowledge-graph] importAll: found 1 sync chunk files
    [knowledge-graph] importAll: metadata update for chunk cc57b6a2-582a-4c30-b77d-49f61f560221 (sync_id: x)
    [knowledge-graph] importAll: 0 new, 1 updated, 0 deleted, 0 blocked, 0 edges, 0 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ❌ E-2: the malformed elements are dropped on import, no throw, no conflict — []
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage closed
    📊 Results: 1 passed, 39 failed
- run:r-7a3eda87 exit 0 at 2026-12-24T15:03:51.602Z: npx tsx scripts/evidence-doubt-test.ts A C
      ✅ R-13: kuzu after an update without an embedding: get, list and both vector searches read the list
      ✅ R-13: kuzu after an update with a new embedding: get, list and both vector searches read the list
      ✅ R-13: kuzu after a new embedding that does not name it: get, list and both vector searches read the list
      ✅ R-13: kuzu a chunk without verdicts reads an empty list
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] SurrealStorage initialized at $TMPDIR/kg-doubt-c-surreal-DpSlVy/db/knowledge
      ✅ R-13: surreal after create: get, list and both vector searches read the list
      ✅ R-13: surreal after an update without an embedding: get, list and both vector searches read the list
      ✅ R-13: surreal after an update with a new embedding: get, list and both vector searches read the list
      ✅ R-13: surreal after a new embedding that does not name it: get, list and both vector searches read the list
      ✅ R-13: surreal a chunk without verdicts reads an empty list
    [knowledge-graph] SurrealStorage closed
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-c-old-G3UGST/db/knowledge
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-c-old-G3UGST/db/knowledge
      ✅ R-13: the old database reads an empty list
      ✅ R-13: and takes a write
    [knowledge-graph] KuzuStorage closed
    📊 Results: 34 passed, 0 failed
- run:r-eec2e858 exit 0 at 2026-12-24T15:03:57.836Z: npx tsx scripts/evidence-doubt-test.ts B
      ✅ R-11: a different content makes it active at 0.5 and searchable
      ✅ R-11: a refuted chunk at 0.8 is not promoted
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-b3-KIxGjb/db/knowledge
    [knowledge-graph] Semantic duplicate detected (similarity: 1.0000 ), returning existing chunk: dup
      ✅ R-11: knowledge_store says it was refuted and that knowledge_evolve brings it back
    [knowledge-graph] Operational duplicate detected (similarity: 1.0000 ), returning existing chunk: dupop
      ✅ R-11: life_store says the same
      ✅ R-11: guard: nothing is created
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] Daemon spawned on port 64776
      ✅ R-16: guard: the note has a sync file
      ✅ R-16: a refute without a kind answers with the refusal and writes nothing
      ✅ R-1: the tool call is refused too and the sync file stays byte-identical
      ✅ R-16: a refute with a kind stores by `dashboard` and the sync file holds it
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-dash-xkeG0d/work/.knowledge-graph/data/knowledge
      ✅ E-4: a learning keeps its verdict here, by the session, and writes no sync file
    [knowledge-graph] KuzuStorage closed
    📊 Results: 49 passed, 0 failed
- run:r-1bd950ea exit 0 at 2026-12-24T15:04:06.386Z: npx tsx scripts/evidence-doubt-sync-test.ts
    [knowledge-graph] importAll: 0 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 0 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ✅ R-12: guard: an import does not rewrite a sync file without the field
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage closed
    📋 E-2 a hand-edited file
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-sync-wWBCnm/A/.knowledge-graph/data/knowledge
    [knowledge-graph] AutoExporter: exported 1 chunks, removed 0 files
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-sync-wWBCnm/B/.knowledge-graph/data/knowledge
    [knowledge-graph] importAll: no manifest found, treating as initial import
    [knowledge-graph] importAll: found 1 sync chunk files
    [knowledge-graph] importAll: created new chunk x (sync_id: x)
    [knowledge-graph] importAll: 1 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 1 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
    [knowledge-graph] importAll: found 1 sync chunk files
    [knowledge-graph] importAll: 0 new, 1 updated, 0 deleted, 0 blocked, 0 edges, 0 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ✅ E-2: the malformed elements are dropped on import, no throw, no conflict
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage closed
    📊 Results: 56 passed, 0 failed
- run:r-d85c9fb0 exit 0 at 2026-12-24T15:07:37.075Z: npx tsx scripts/evidence-doubt-test.ts D
      ✅ E-6: guard: neither is returned
      ✅ E-6: the doubt is stored on it
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-d3-lnsWDw/db/knowledge
    [knowledge-graph] state_checkpoint: folded 0 context, 0 open tasks, 10 decisions
    [knowledge-graph] Validated chunk no: action=refute, kind=reality, confidence=0.050, lifecycle=refuted
    [knowledge-graph] state_checkpoint: folded 0 context, 0 open tasks, 10 decisions
    [knowledge-graph] state_resume: project p -> 0 context, 0 open tasks, 0 plans, 10 decisions, 0 orphaned
      ✅ R-2: recent_decisions drops it and still returns the newest ones up to the limit
      ✅ R-2: state_resume drops it too
      ✅ R-2: issue_orphans drops it
    [knowledge-graph] Validated chunk nearno: action=refute, kind=owner, confidence=0.050, lifecycle=refuted
    [knowledge-graph] Stored chunk: d6ed3252-d514-42ce-96c7-a143ae2e7635 with 0 auto-links
    [knowledge-graph] Created issue: knowle-vcrnf7x (chunk d6ed3252-d514-42ce-96c7-a143ae2e7635)
      ✅ R-2: the back-scan of issue_create names neither the auto-band nor the border refuted chunk
      ✅ R-2: and makes no edge to it
      ✅ R-2: knowledge_list still shows it with its lifecycle
    [knowledge-graph] KuzuStorage closed
    📊 Results: 28 passed, 0 failed
- run:r-09a92a9a exit 0 at 2026-12-24T15:07:40.469Z: npx tsx scripts/evidence-doubt-test.ts F
      ✅ R-5: guard: kg issue show without a doubt is byte-identical to the old code's
      ✅ R-5: guard: kg query without a doubt is byte-identical to the old code's
      ✅ R-5: guard: prompt hook without a doubt is byte-identical to the old code's
      ✅ R-5: guard: session start without a doubt is byte-identical to the old code's
      ✅ R-5: guard: the close confirm list has no doubt line
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-f-0oNTFZ/work/.knowledge-graph/data/knowledge
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] Daemon spawned on port 65247
      ✅ R-5: edit hook shows the doubt line once per doubted note (3)
      ✅ R-5: kg issue show shows the doubt line once per doubted note (2)
      ✅ R-5: kg query shows the doubt line once per doubted note (3)
      ✅ R-5: prompt hook shows the doubt line once per doubted note (1)
      ✅ R-5: session start shows the doubt line once per doubted note (1)
      ✅ R-5: the confirm list of a bead close shows it once
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-doubt-f2-IkvVoG/work/.knowledge-graph/data/knowledge
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] Daemon spawned on port 65271
      ✅ R-2: the close confirm list leaves the refuted rule out
    📊 Results: 13 passed, 0 failed
- run:r-3c6ab6ca exit 0 at 2026-12-24T15:07:55.908Z: npx tsx scripts/evidence-doubt-test.ts E
    📋 E: the words
      ✅ R-14: the lifecycle skill is written around the three kinds
      ✅ R-14: the exploring skill says evidence first
      ✅ R-14: the refute example in skills/kg-exploring/SKILL.md carries evidence_kind
      ✅ R-14: the refute example in skills/kg-lifecycle/SKILL.md carries evidence_kind
      ✅ R-14: the refute example in skills/kg-lifecycle/SKILL.md carries evidence_kind
      ✅ R-14: the rule row is at most 120 characters and the rule at most 3,000
      ✅ R-14: the condensed text of kg setup says the kinds and the doubt
    📊 Results: 7 passed, 0 failed
- run:r-d93902b2 exit 0 at 2026-12-24T15:07:58.206Z: npx tsx scripts/sync-rules-test.ts
      ✅ resolveConflict refuses the prefix "sync-v" (finding 5)
    [knowledge-graph] removeConflict: removed .conflicts.json (last conflict resolved)
      ✅ an 8-character prefix still resolves
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-rules-d3-Lk11YH/data/knowledge
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-rules-d3-Lk11YH/other/knowledge
    [knowledge-graph] exportAll: exported 2 chunks, 0 edges to $TMPDIR/kg-rules-d3-Lk11YH/sync
    [knowledge-graph] KuzuStorage closed
      ✅ readManifestOrEmpty: missing -> last_import_at ""
    [knowledge-graph] importAll: no manifest found, treating as initial import
    [knowledge-graph] importAll: found 2 sync chunk files
    [knowledge-graph] importAll: created new chunk sync-m1 (sync_id: sync-m1)
    [knowledge-graph] importAll: created new chunk sync-m2 (sync_id: sync-m2)
    [knowledge-graph] importAll: 2 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 2 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ✅ R7: a fresh clone without a manifest imports everything and writes one
      ✅ importPulled: nothing new -> null, no import
    [knowledge-graph] KuzuStorage closed
    📊 Results: 84 passed, 0 failed
- run:r-5ed0ff2e exit 0 at 2026-12-24T15:08:03.252Z: npx tsx scripts/team-sync-test.ts
    [knowledge-graph] AutoExporter: exported 2 chunks, removed 0 files
    [knowledge-graph] KuzuStorage initialized at $TMPDIR/kg-team-T-14-ELiFdA/B/.knowledge-graph/data/knowledge
    [knowledge-graph] importAll: no manifest found, treating as initial import
    [knowledge-graph] importAll: found 2 sync chunk files
    [knowledge-graph] importAll: created new chunk x (sync_id: x)
    [knowledge-graph] importAll: created new chunk y (sync_id: y)
    [knowledge-graph] importAll: 2 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 2 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ✅ T-14: setup, the edit never reached the file
    [knowledge-graph] importAll: found 2 sync chunk files
    [knowledge-graph] importAll: 0 new, 0 updated, 0 deleted, 0 blocked, 0 edges, 0 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
    [knowledge-graph] importAll: found 2 sync chunk files
    [knowledge-graph] importAll: metadata update for chunk faac18ad-6f41-4850-acde-c0792bb22c95 (sync_id: x)
    [knowledge-graph] importAll: 0 new, 1 updated, 0 deleted, 0 blocked, 0 edges, 0 relinked, 0 attachments (+0 removed, 0 bytes GC'd), 0 deferred
      ✅ T-14: the next import re-exports the lost local edit
      ✅ T-14: B's file is untouched
    [knowledge-graph] KuzuStorage closed
    [knowledge-graph] KuzuStorage closed
    📊 Results: 74 passed, 0 failed
- run:r-fcfb1f10 exit 0 at 2026-12-24T15:10:04.661Z: npx tsx scripts/surreal-storage-test.ts
      ✅ createRelation writes edges, with and without properties
      ✅ getAllEdges lists the four edges
      ✅ getRelatedChunks: depth 1 is the direct links, depth 2 adds the two-hop chunk (E-6)
      ✅ getGoverningNeighbors returns the CONSTRAINS neighbour
      ✅ getSupersessionEdges returns newer, older and older tags
      ✅ deleteAutoRelations removes only the auto edge
    Stats and delete
      ✅ getStats counts chunks, edges and groups
      ✅ deleteChunk removes the chunk and its links from every table (E-7)
    SessionState
      ✅ session state create, get, update, list, delete
    Attachment
      ✅ attachment create, get, list, count refs, delete
    Reopen
    [knowledge-graph] SurrealStorage closed
    [knowledge-graph] SurrealStorage initialized at $TMPDIR/kg-surreal-storage-0Cf52Y/db
      ✅ close and open again: the open returns within 30 s and the chunk reads back (R-18)
    [knowledge-graph] SurrealStorage closed
    25 passed, 0 failed
- run:r-38fc1a86 exit 0 at 2026-12-24T15:10:07.846Z: npx tsx scripts/consult-push-test.ts
      ✅ L3: only the Bash failure registration of kg-tool-failure.sh goes, the MCP one stays
      ✅ L1: the kept line says --overwrite deletes an edited gate script
      ✅ L1: kg init --overwrite deletes it
      ✅ kg setup-hooks --local runs
      ✅ H1: --local leaves no gate registration and keeps the MCP failure one
      ✅ H1: --local deletes the unedited gate scripts
      ✅ L6: --local raises kg_format like kg init
      ✅ H1: and drops their installed.json entries
      ✅ H1: a person's own hook stays
      ✅ a hand-run setup-hooks.sh runs
      ✅ H1: the generator removes the gate registrations itself (any matcher, any form), keeps the MCP failure one
      ✅ L7: an event whose only entries were gate ones is deleted, not left as an empty array
      ✅ L7: kg-tool-failure.sh is matched on a word boundary (a person's my-kg-tool-failure.sh stays)
      ✅ kg setup-hooks --local runs on a project with no installed.json
      ✅ MED-1: unedited gate scripts are deleted by their shipped content version, with no installed.json
      ✅ MED-1: an edited gate script is kept, with the kept line
      ✅ MED-1: --local does not create installed.json
      ✅ L6: --local on a newer kg_format exits 1 and writes nothing (no hook scripts, settings untouched)
    📊 Results: 144 passed, 0 failed
- run:r-58ac37d6 exit 0 at 2026-12-24T15:13:30.107Z: npx tsx scripts/hook-size-test.ts
      ✅ Prompt task notification, goal not due (cut) 0/0  bytes ok, shape ok, content ok
      ✅ Prompt real question, goal not due (cut) 256/400  bytes ok, shape ok, content ok
      ✅ Prompt with a person rule, goal not due 133/600  bytes ok, shape ok, content ok
      ✅ Edit, first edit of a file (cut) 765/1100  bytes ok, shape ok, content ok
      ✅ Edit, same file again (cut) 312/400  bytes ok, shape ok, content ok
      ✅ Shell, one changed file with one bead 124/250  bytes ok, shape ok, content ok
      ✅ Shell, read-only command on a dirty tree 0/0  bytes ok, shape ok, content ok
      ✅ Shell, five changed files 371/1500  bytes ok, shape ok, content ok
      ✅ Anchor with no goal 306/400  bytes ok, shape ok, content ok
      ✅ Anchor drift, umbrella goal 99/250  bytes ok, shape ok, content ok
      ✅ Close of a named bead 92/250  bytes ok, shape ok, content ok
      ✅ Goal set by a subagent (not changed) 98/150  bytes ok, shape ok, content ok
      ✅ E-25: at most 5 task lines under "N open"
      ✅ E-25: 3 plan titles, no path, no version
      ✅ E-25: 3 decisions, each at most 120 characters
      ✅ BR-8: one Knowledge line with counts and the unlinked captures
      ✅ E-41: at most 2 hit lines, each an 8-character id and a summary of at most 100 characters
      ✅ the start text holds no old header and no plan path
    all passed
- run:r-9fdd1191 exit 0 at 2026-12-24T15:14:21.667Z: npx tsx scripts/protocol-test.ts
      ok   L: skills/kg-storing/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-storing/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-exploring/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-exploring/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-lifecycle/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-lifecycle/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-life-knowledge/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-life-knowledge/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-session-state/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-session-state/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-beads/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-beads/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-troubleshooting/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-troubleshooting/SKILL.md: previous does not hold the current version
      ok   L: skills/kg-work/SKILL.md lists its earlier versions (decision 7)
      ok   L: skills/kg-work/SKILL.md: previous does not hold the current version
      ok   L: artifactsHash computes over the shipped set
    Results: 159 passed, 0 failed
- run:r-8beaa65c exit 0 at 2026-12-24T15:14:27.875Z: npx tsx scripts/repo-artifacts-test.ts
    📋 Part A: the package folder
      ✅ every shipped target of the package folder is ok
    📋 Part B: the check names a modified skill and a deleted hook
      ✅ the untouched copy of the .claude folder is ok
      ✅ exactly two lines
      ✅ the lines name the deleted hook (missing) and the edited skill (modified) with the fix text
      ✅ the package folder itself was not touched
    5 passed, 0 failed
- run:r-abfe11bd exit 0 at 2026-12-24T15:15:07.491Z: npx tsx scripts/team-onboarding-test.ts
      ok   B: no "command not found": SubagentStop||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-nudge-subagent-learning.sh
      ok   B: exit 0: SubagentStop||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-session-end-cleanup.sh
      ok   B: no "command not found": SubagentStop||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-session-end-cleanup.sh
      ok   B: exit 0: UserPromptSubmit||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-sync-conflict-check.sh
      ok   B: no "command not found": UserPromptSubmit||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-sync-conflict-check.sh
      ok   B: exit 0: UserPromptSubmit||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh context
      ok   B: no "command not found": UserPromptSubmit||"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh context
      ok   B: kg-collect-plan-findings.sh without kg exits 0 and says so
      ok   B: kg-collect-plan-findings.sh with kg on PATH still blocks (exit 2)
      ok   B: kg-run.sh prime prints the install line
    [Part E2] ARTIFACTS_HASH (R9: one format, one artifact set)
      ok   E2: the shipped artifacts hash equals ARTIFACTS_HASH (after changing an artifact: raise KG_FORMAT, set ARTIFACTS_HASH)
      ok   E2: ARTIFACTS_HASH changed since the branch point, so KG_FORMAT must be raised
      ok   E2: a repo with one commit and no origin/main is skipped with a note
      ok   E2: a committed hash change without a KG_FORMAT raise fails
      ok   E2: a hash change with a KG_FORMAT raise passes
    Results: 181 passed, 0 failed
- run:r-b12fa468 exit 0 at 2026-12-24T15:39:57.797Z: gh run view 51614216377 --exit-status --json headSha,conclusion
    {"conclusion":"success","headSha":"837d076754b628e8317ec70639901fd4edc36e89"}
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
## 4. Reproduce Failure
None.
## 5. Notes
None.
