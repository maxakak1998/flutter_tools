# Evidence
## 1. Summary
- PR: fix/doctor-linked-worktree
- Commit: 3df9e06b4853c440a89741e453d19255fc2bf388
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] A worktree whose data folder has the same real path as the checked project's data folder gets no line, in both directions of the link. | EV-1, EV-2, EV-4 | PASS |
| [R-2] A worktree with its own unused data folder and no link between gets exactly one leftover line with the real path, the size and the delete command; deleting the path the line names leaves the main checkout's data folder and its file in place. | EV-1, EV-3, EV-4 | PASS |
| [R-3] A worktree that reaches another folder through a link gets exactly one linked line that names both paths and the size and holds no `rm`. | EV-1, EV-2, EV-4 | PASS |
| [R-4] A worktree in which kg uses another project, or whose `config.json` cannot be read, gets no line; this is asked before R-2 and R-3. | EV-1, EV-2, EV-4 | PASS |
| [R-5] With no project, the health check prints the no-project line above, and a worktree set up as it says uses the main checkout's project and its shared settings. | EV-1, EV-2, EV-4 | PASS |
| [R-6] The health check deletes nothing, and its exit code is the same with and without these lines. | EV-1, EV-3, EV-4 | PASS |
| [R-7] `docs/cli.md` (row `doctor`) describes the order, both lines and the no-project text; `.claude/rules/artifacts-install.md` (project discovery) names the supported way for a kg folder kept out of git; `docs/testing.md` and `docs/key-files.md` name the new test. | EV-1, EV-4 | PASS |
| [EV-1] `npx tsx scripts/doctor-worktree-link-test.ts` passes on the new code; it covers each edge case, the exit code, that no file is deleted, the supported way of R-5 in a project whose kg folder is kept out of git, and reads the four doc files of R-7 | run:r-78bffcae npx tsx scripts/doctor-worktree-link-test.ts, exit 0 | PASS |
| [EV-2] `npx tsx scripts/doctor-worktree-link-test.ts` run on the test-first commit fails on E-1, E-2, E-4, E-6 and the no-project line (red run, `--old-code`) | run:r-bdf6b12f npx tsx scripts/doctor-worktree-link-test.ts, exit 1, old code at b640c24 | PASS |
| [EV-3] `npx tsx scripts/newcomer-cli-test.ts` passes: the older checks of the leftover line are unchanged | run:r-683df960 npx tsx scripts/newcomer-cli-test.ts, exit 0 | PASS |
| [EV-4] Capture of the CI suite result of the pull request, green on the final commit (attached file) | attached:r-70bbc46f evidence/f3670e6c-bd-ci-result2.txt, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-4 | evidence/f3670e6c-bd-ci-result2.txt | log | f3670e6ca5b7 | gh run view 51702241582 --json conclusion,headSha; gh run view 51702241582 --log |
## 3. Test Result
Diff hash: sha256:09708fa992d9dab206eac4f7568bad5b7aa8d5a3d98b80b05cab165b098c7f08 (base origin/main d52846c5d279a046a9d01371ad13106146381fd7, head 3df9e06b4853c440a89741e453d19255fc2bf388)
- run:r-bdf6b12f exit 1 at 2026-12-25T01:06:51.078Z (old code at b640c24): npx tsx scripts/doctor-worktree-link-test.ts
      ❌ E-1: no line — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e1/wt/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e1/wt/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "e1" at $TMPDIR/kg-doctor-link-80E4Bo/e1/main
      ❌ E-9: from inside the E-1 worktree, no line — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e1/wt/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e1/wt/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] 
      ❌ E-2: no line — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e2/wt/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e2/wt/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "e2" at $TMPDIR/kg-doctor-link-80E4Bo/e2/main
      ❌ E-3: no line — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e3/wt/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e3/wt/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "e3" at $TMPDIR/kg-doctor-link-80E4Bo/e3/main
      ❌ E-4: the linked line, no rm — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e4/wt/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e4/wt/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "e4" at $TMPDIR/kg-doctor-link-80E4Bo/e4/main
      ❌ E-11: no line about the second worktree — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e11/wt-b/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e11/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "a" at $TMPDIR/kg-doctor-link-80E4Bo/e11/wt-a
    📋 E-12: another project whose data folder is a link
      ❌ E-12: no line — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-80E4Bo/e12/wt-b/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-80E4Bo/e12/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "a" at $TMPDIR/kg-doctor-link-80E4Bo/e12/wt-a
    📋 R-5: the no-project line and the supported way
      ❌ the no-project line —   ! Artifacts: no project here — run kg init in the project root
      ✅ a new worktree has no kg folder
      ✅ doctor in the worktree uses the main checkout database
      ✅ the shared setting is read from the copy
      ✅ git lists nothing and the folder holds only the two copies
    📋 R-7: the docs
      ❌ docs/cli.md doctor row: both lines and the no-project text
      ❌ artifacts-install.md names the supported way
      ❌ testing.md and key-files.md name this test
    📊 Results: 13 passed, 17 failed
- run:r-78bffcae exit 0 at 2026-12-25T01:30:18.507Z: npx tsx scripts/doctor-worktree-link-test.ts
    📋 E-12: another project whose data folder is a link
      ✅ E-12: no line
    📋 the main checkout is not a worktree: its database gets no line
      ✅ the main checkout has data and no config.json, the project is in a worktree: no line
    📋 R-5: the no-project line and the supported way
      ✅ the no-project line
      ✅ a new worktree has no kg folder
      ✅ doctor in the worktree uses the main checkout database
      ✅ the shared setting is read from the copy
      ✅ git lists nothing and the folder holds only the two copies
    📋 R-7: the docs
      ✅ docs/cli.md doctor row: both lines and the no-project text
      ✅ artifacts-install.md names the supported way
      ✅ testing.md and key-files.md name this test
    📊 Results: 31 passed, 0 failed
- run:r-683df960 exit 0 at 2026-12-25T01:30:51.664Z: npx tsx scripts/newcomer-cli-test.ts
      ✅ kg sync resolve none keep-local in a folder with no project: exit 1, no-project line
      ✅ kg list in a folder with no project: exit 1, no-project line
    📋 E-9: a failed start says why and exits 1
      ✅ kg list: "Failed to start daemon:" with the daemon's exit as the cause (not a timeout), exit 1
    📋 E-5: kg change status on a branch with no packet
      ✅ exit 0 and the "has no packet ... kg change new" line
      ✅ a project without a pr section still exits 2
    📋 E-6 / E-10: kg doctor warns about a leftover worktree database
      ✅ before the leftover: no such line
      ✅ exactly one warn line with the folder, 2 MB and the rm -rf command
      ✅ doctor deleted nothing
      ✅ the exit code equals the run without the leftover
      ✅ E-10: run from inside the worktree prints the same line
      ✅ worktree folder deleted: no line and no crash
      ✅ the main checkout's own data folder never warns
    📊 Results: 27 passed, 0 failed
- attached:r-70bbc46f exit 0 at 2026-12-25T01:46:29.130Z: evidence/f3670e6c-bd-ci-result2.txt (log, ecf5c5008e08)
    steps: gh run view 51702241582 --json conclusion,headSha; gh run view 51702241582 --log
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
- earlier: 5 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
