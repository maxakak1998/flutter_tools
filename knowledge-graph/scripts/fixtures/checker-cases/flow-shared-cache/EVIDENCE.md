# Evidence
## 1. Summary
- PR: fix/flow-faults
- Commit: f616614ab9f0571940a43af54e93edef21c607a2
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] A code commit from the main copy into a linked worktree that is on a branch (`git -C`, `cd ... &&`) gives the same exit code and lines as the same commit from inside that worktree: passed when the worktree says "agent" and the main copy "owner", refused with the epic and output approval lines when the values are swapped. | EV-1, EV-2, EV-11 | PASS |
| [R-13] `git push`, `gh pr ready` and `gh pr merge` with no number, run from the main copy into a linked worktree that is on a branch, also give the exit code and lines of the same command from inside that worktree. | EV-1, EV-2 | PASS |
| [R-14] For a command that names a change by number or a branch, only the switch that turns the check on and the remote's name come from the working copy of the command's folder; everything else comes from the branch's working copy. | EV-2 | PASS |
| [R-2] The personal settings of the project raise a point to "owner" and do not lower it, from both session folders. | EV-2 | PASS |
| [R-3] A commit into a worktree that holds no kg project is judged by the session's project, with the answer the old code gives. | EV-2 | PASS |
| [R-15] A command from the main copy into a linked worktree with no branch checked out gives the answer the old code gives. | EV-2, EV-9 | PASS |
| [R-4] `gh pr ready <n>` from the main copy is decided by the hand-over setting of the working copy that holds the change's branch, in both directions. | EV-2 | PASS |
| [R-5] A command into another repository, and any command from a folder with no kg project, gets the answer the old code gives. | EV-2, EV-9 | PASS |
| [R-6] The parts of one line in two working copies see each other, and the line is refused when one part is refused; a block that one branch causes still reaches a newer build. | EV-1, EV-2, EV-12, EV-9 | PASS |
| [R-7] For each folder option of Part B the script is looked up in that folder's `package.json` at the head: found gives no X4 line, a missing script or (for `npm`, `pnpm`) a missing file gives an X4 violation that names the file. | EV-3, EV-4, EV-11 | PASS |
| [R-8] Each "not checked" case of Part B gives the info line and no violation; a command that is not of this form gives no line. | EV-3, EV-4 | PASS |
| [R-9] A reader that opened a chunk, edge, attachment or conflict file, or the manifest (written by the export, by the import and by the self-write ledger, each one tested), before kg saved it reads the complete old text; a new reader gets the complete new text. | EV-5, EV-6, EV-10, EV-11 | PASS |
| [R-10] After a save, also after one that failed, no `.write-*.tmp` file is left; git ignores such a file once `ensureGitignoreEntries` has run; the import gate still takes kg's own saves for its own. | EV-6, EV-9 | PASS |
| [R-11] `kg doctor` prints the new line of Part D, and no delete command, for a leftover data folder that another working copy of the repository reaches; without such a copy the delete line is as before; the exit code stays and nothing is deleted. | EV-7, EV-8, EV-9, EV-11 | PASS |
| [R-12] The docs say it: `.claude/rules/pr-flow.md` (settings per action, X4 folder options), `.claude/rules/sync.md` and `.claude/rules/artifacts-install.md` (whole files, the ignore line, the doctor line where the others are described), `docs/cli.md` (row `doctor`), `docs/testing.md`, `docs/key-files.md`, and the file list of module M06. | EV-6, EV-9 | PASS |
| [EV-1] `npx tsx scripts/pr-hook-cross-project-test.ts` on the test-first commit fails for R-1, R-13, E-1, E-7, E-19 and E-20 (red run, `--old-code`) | run:r-c03a21db npx tsx scripts/pr-hook-cross-project-test.ts, exit 1, old code at a51225d | PASS |
| [EV-2] `npx tsx scripts/pr-hook-cross-project-test.ts` passes on the new code; the checks of R-3, R-4, R-5 and R-15 also pass on the old code | run:r-89a8655d npx tsx scripts/pr-hook-cross-project-test.ts, exit 0 | PASS |
| [EV-3] `npx tsx scripts/pr-lint-proof-test.ts` on the test-first commit fails for R-7, R-8, E-10 and E-12 (red run, `--old-code`) | run:r-905542ba npx tsx scripts/pr-lint-proof-test.ts, exit 1, old code at a51225d | PASS |
| [EV-4] `npx tsx scripts/pr-lint-proof-test.ts` passes on the new code; it holds one case per option form and per "not checked" case | run:r-6ba0ba09 npx tsx scripts/pr-lint-proof-test.ts, exit 0 | PASS |
| [EV-12] `npx tsx scripts/pr-newer-build-test.ts` passes with the new case of E-22 | run:r-16042f17 npx tsx scripts/pr-newer-build-test.ts, exit 0 | PASS |
| [EV-5] `npx tsx scripts/sync-whole-write-test.ts` on the test-first commit fails for each file kind of R-9 (red run, `--old-code`) | run:r-179b9529 npx tsx scripts/sync-whole-write-test.ts, exit 1, old code at a51225d | PASS |
| [EV-6] `npx tsx scripts/sync-whole-write-test.ts` passes on the new code; it also reads the doc lines of R-12 | run:r-ce845076 npx tsx scripts/sync-whole-write-test.ts, exit 0 | PASS |
| [EV-7] `npx tsx scripts/doctor-worktree-link-test.ts` on the test-first commit fails for E-15, E-16, E-17 and E-18 (red run, `--old-code`, after `npm run build`) | run:r-a5b26e05 npx tsx scripts/doctor-worktree-link-test.ts, exit 1, old code at a51225d | PASS |
| [EV-8] `npx tsx scripts/doctor-worktree-link-test.ts` passes on the new code, the older cases unchanged | run:r-c6498895 npx tsx scripts/doctor-worktree-link-test.ts, exit 0 | PASS |
| [EV-9] `bash scripts/run-suite-parallel.sh scripts/pr-hook-test.ts scripts/pr-hook-parse-test.ts scripts/pr-handover-cycle-test.ts scripts/pr-gate-hook-holes-test.ts scripts/sync-gate-test.ts scripts/sync-self-write-race-test.ts scripts/init-gitignore-test.ts scripts/newcomer-cli-test.ts scripts/close-gate-test.ts scripts/arch-map-test.ts` ends with exit code 0: no test file failed twice | run:r-1fa77b67 bash scripts/run-suite-parallel.sh scripts/pr-hook-test.ts scripts/pr-hook-parse-test.ts scripts/pr-handover-cycle-test.ts scripts/pr-gate-hook-holes-test.ts scripts/sync-gate-test.ts scripts/sync-self-write-race-test.ts scripts/init-gitignore-test.ts scripts/newcomer-cli-test.ts scripts/close-gate-test.ts scripts/arch-map-test.ts, exit 0 | PASS |
| [EV-10] Capture: one program saves a chunk in a loop while a second one reads it for six seconds, on the old and on the new code; the new code shows no cut read (attached, replay steps with the script text) | attached:r-cbb46f39 evidence/e0318bc9-flow-faults-EV-10-torn-read.txt, exit 0 | PASS |
| [EV-11] Capture: the result of the CI check named suite on the pull request's head, green (attached, replay steps) | attached:r-ad5c6b4c evidence/806e6ae7-flow-faults-EV-11-ci-suite.txt, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-10 | evidence/e0318bc9-flow-faults-EV-10-torn-read.txt | log | e0318bc98418 | Run: npx tsx ~/.claude/handoffs/knowledge-graph/night-20261224/flow-faults-torn-read.mts <dir holding src/>. First dir: git archive e1899b3 src plus a link to node_modules; second: the branch worktree knowledge-graph folder. Script text is at the end of the file. |
| EV-11 | evidence/806e6ae7-flow-faults-EV-11-ci-suite.txt | log | 806e6ae7cf01 | gh run view 51716830974 --exit-status (check: kg-ci / suite on the head of PR 138) |
## 3. Test Result
Diff hash: sha256:e3bf9c650ec4b7ed8d31364f06fd7d54745f31a425d0e17173efe34840dee119 (base origin/main 62cf06a5a8026327d1e6b01c13b69938c8600590, head f616614ab9f0571940a43af54e93edef21c607a2)
- run:r-c03a21db exit 1 at 2026-12-25T02:29:33.728Z (old code at a51225d): npx tsx scripts/pr-hook-cross-project-test.ts
      ❌ R-1 / AC-1: main says owner, worktree agent: git -C from main answers as inside — 2|commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn / commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn want 0|
      ❌ R-1 / AC-1: cd <worktree> && git commit from main answers as inside — 2|commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn / commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn want 0|
      ❌ E-2: a subfolder of the worktree gets the worktree's answer — 2|commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn / commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn want 0|
      ❌ E-1: from another linked worktree the target worktree's settings decide — 2|commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn / commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn want 0|
      ❌ R-1 / AC-2: main says agent, worktree owner: git -C from main answers as inside — 0| want 2|commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn / commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn
      ✅ R-4 / AC-11: main agent, the branch's worktree owner: the worktree's hand-over setting decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc12-zB2ncw/work
      ✅ R-4 / AC-11: main owner, the branch's worktree agent: the worktree's hand-over setting decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-GohgAP/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-GohgAP/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-5qXTaB/work
      ✅ E-21 / R-14: the main copy's switch decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-ZuWbAK/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-ZuWbAK/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-dhnjni/work
      ✅ E-25 / R-14: the never-pushed line names the main copy's remote
    📋 R-5: a session in a folder with no kg project
      ✅ R-5 / AC-12: not checked
    📋 R-8: the docs name the rule
      ✅ EV-5: pr-flow.md holds the head line text
      ✅ EV-5: pr-flow.md names both out-of-scope cases
    47 passed, 17 failed
- run:r-905542ba exit 1 at 2026-12-25T02:31:58.032Z (old code at a51225d): npx tsx scripts/pr-lint-proof-test.ts
      ❌ R-7 / E-10: npm --prefix sub run build: sub/package.json has no script "build" — {"v":[],"info":[]}
      ❌ R-7 / E-10: npm test --prefix noscript: noscript/package.json has no script "test" — {"v":[],"info":[]}
      ❌ R-7 / E-10: npm test --prefix bare: no bare/package.json at the head — {"v":[],"info":[]}
      ❌ R-7 / E-10: pnpm -C bare test: no bare/package.json at the head — {"v":[],"info":[]}
      ❌ R-8: npm test -w app: the "not checked" line, no violation — {"v":[],"info":[]}
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
      ❌ R-8: pnpm test --dir sub: the "not checked" line, no violation — {"v":[],"info":[]}
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
      ❌ R-8: yarn test --cwd sub: the "not checked" line, no violation — {"v":[],"info":[]}
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
      ❌ R-8: npm test --prefix /tmp: the "not checked" line, no violation — {"v":[],"info":[]}
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
      ❌ R-8: npm test --prefix link: the "not checked" line, no violation — {"v":[],"info":[]}
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-9UMnrC/work
      ❌ R-8: yarn --cwd bare test: the "not checked" line, no violation — {"v":[],"info":[]}
      ❌ E-11: proj/sub/package.json is read
      ❌ E-11: the top sub/ does not count
      ❌ E-11: a folder missing under the project is not looked up at the top
    📊 Results: 177 passed, 20 failed
- run:r-179b9529 exit 1 at 2026-12-25T02:36:02.768Z (old code at a51225d): npx tsx scripts/sync-whole-write-test.ts
      ❌ R-9: a chunk: the open reader gets the old text, a new one the new text — held="{\n  \"attachment_refs\": [],\n  \"bead_links\": [],\n  \"blocked_by" fresh="{\n  \"attachment_refs\": [],\n  \"bead_links\": [],\n  \"blocked_by"
      ❌ R-9: an edge: the open reader gets the old text, a new one the new text — held="{\n  \"created_at\": \"2026-12-25T02:36:04.404Z\",\n  \"from_sync_i" fresh="{\n  \"created_at\": \"2026-12-25T02:36:04.404Z\",\n  \"from_sync_i"
      ❌ R-9: an attachment: the open reader gets the old text, a new one the new text — held="{\n  \"filename\": \"x.png\",\n  \"mime\": \"image/png\",\n  \"sha256\": " fresh="{\n  \"filename\": \"x.png\",\n  \"mime\": \"image/png\",\n  \"sha256\": "
      ❌ R-9: the manifest, written by the export: the open reader gets the old text, a new one the new text — held="{\n  \"format_version\": 1,\n  \"last_export_at\": \"2026-12-25T02:" fresh="{\n  \"format_version\": 1,\n  \"last_export_at\": \"2026-12-25T02:"
      ❌ R-9: the manifest, written by the self-write ledger: the open reader gets the old text, a new one the new text — held="{\n  \"format_version\": 1,\n  \"last_export_at\": \"new\",\n  \"last_" fresh="{\n  \"format_version\": 1,\n  \"last_export_at\": \"new\",\n  \"last_"
    📋 E-13: a save that fails
      ✅ E-13: the error reaches the caller and no .write-*.tmp is left
    📋 E-14: two programs save the same file
      ❌ E-14: the second files have different names and the file at the end parses — 1 1  
    📋 R-10: git ignores a second file a crash left
      ❌ R-10 / AC-8: ignored after ensureGitignoreEntries
      ❌ R-10: this repository ignores it too
    📋 R-12: the docs
      ❌ R-12: pr-flow.md: settings per action and the X4 folder options
      ❌ R-12: sync.md and artifacts-install.md: whole files and the ignore line
      ❌ R-12: artifacts-install.md and the doctor row of docs/cli.md: the new doctor line
      ❌ R-12: testing.md and key-files.md
      ❌ R-12: module M06 lists the new file
    [knowledge-graph] KuzuStorage closed
    3 passed, 16 failed
- run:r-a5b26e05 exit 1 at 2026-12-25T02:36:07.593Z (old code at a51225d): npx tsx scripts/doctor-worktree-link-test.ts
      ❌ E-15: the new line names C, no delete command — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e15/wt-b/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-jUujFr/e15/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)","  ! Worktree database: linked database folder in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e15/wt-c/.knowledge-graph/data leads to $TMPDIR/kg-doctor-link-jUujFr/e15/wt-b/.knowledge-graph/data (2 MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)"] [knowledge-graph] Discovered project "a" at $TMPDIR/kg-doctor-link-jUujFr/e15/wt-a
      ❌ E-16: the new line, no delete command — ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e16/wt-b/.knowledge-graph/data (4 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-jUujFr/e16/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)","  ! Worktree database: linked database folder in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e16/wt-c/.knowledge-graph/data leads to $TMPDIR/kg-doctor-link-jUujFr/e16/wt-b/.knowledge-graph/data/inner (2 MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)"]
      ❌ E-17: the new line for B, the linked line for C, no delete command — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e17/wt-b/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-jUujFr/e17/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)","  ! Worktree database: linked database folder in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e17/wt-c/.knowledge-graph/data leads to $TMPDIR/kg-doctor-link-jUujFr/e17/wt-b/.knowledge-graph/data (2 MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)"] [knowledge-graph] Discovered project "e17" at $TMPDIR/kg-doctor-link-jUujFr/e17/main
    📋 flow-faults E-18: the main copy's own data folder is a link to B's
      ❌ E-18: the new line names the main copy — got ["  ! Worktree database: leftover database in a worktree: $TMPDIR/kg-doctor-link-jUujFr/e18/wt-b/.knowledge-graph/data (2 MB) | fix: rm -rf '$TMPDIR/kg-doctor-link-jUujFr/e18/wt-b/.knowledge-graph/data' (the project uses the main checkout's database; kg deletes nothing)"] [knowledge-graph] Discovered project "a" at $TMPDIR/kg-doctor-link-jUujFr/e18/wt-a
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
    📊 Results: 31 passed, 4 failed
- run:r-89a8655d exit 0 at 2026-12-25T03:07:04.294Z: npx tsx scripts/pr-hook-cross-project-test.ts
      ✅ R-4 / AC-11: main agent, the branch's worktree owner: the worktree's hand-over setting decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc12-WUubRY/work
      ✅ R-4 / AC-11: main owner, the branch's worktree agent: the worktree's hand-over setting decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-HmWsj3/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-HmWsj3/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc13-nDaVdl/work
      ✅ E-21 / R-14: the main copy's switch decides
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-wFPVlQ/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-wFPVlQ/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-wc14-ZtgbFI/work
      ✅ E-25 / R-14: the never-pushed line names the main copy's remote
    📋 R-5: a session in a folder with no kg project
      ✅ R-5 / AC-12: not checked
    📋 R-8: the docs name the rule
      ✅ EV-5: pr-flow.md holds the head line text
      ✅ EV-5: pr-flow.md names both out-of-scope cases
    66 passed, 0 failed
- run:r-6ba0ba09 exit 0 at 2026-12-25T03:09:12.246Z: npx tsx scripts/pr-lint-proof-test.ts
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
      ✅ R-8: pnpm test --dir sub: the "not checked" line, no violation
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
      ✅ R-8: yarn test --cwd sub: the "not checked" line, no violation
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
      ✅ R-8: npm test --prefix /tmp: the "not checked" line, no violation
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
      ✅ R-8: npm test --prefix link: the "not checked" line, no violation
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sfGYp1/work
      ✅ R-8: yarn --cwd bare test: the "not checked" line, no violation
      ✅ E-11: proj/sub/package.json is read
      ✅ E-11: the top sub/ does not count
      ✅ E-11: a folder missing under the project is not looked up at the top
    📊 Results: 197 passed, 0 failed
- run:r-ce845076 exit 0 at 2026-12-25T03:12:09.992Z: npx tsx scripts/sync-whole-write-test.ts
    📋 E-13: a save that fails
      ✅ E-13: the error reaches the caller and no .write-*.tmp is left
    📋 E-14: two programs save the same file
      ✅ E-14: the second files have different names and the file at the end parses
    📋 R-10: git ignores a second file a crash left
      ✅ R-10 / AC-8: ignored after ensureGitignoreEntries
      ✅ R-10: this repository ignores it too
    📋 R-12: the docs
      ✅ R-12: pr-flow.md: settings per action and the X4 folder options
      ✅ R-12: sync.md and artifacts-install.md: whole files and the ignore line
      ✅ R-12: artifacts-install.md and the doctor row of docs/cli.md: the new doctor line
      ✅ R-12: testing.md and key-files.md
      ✅ R-12: module M06 lists the new file
    [knowledge-graph] KuzuStorage closed
    19 passed, 0 failed
- run:r-c6498895 exit 0 at 2026-12-25T03:12:12.343Z: npx tsx scripts/doctor-worktree-link-test.ts
    📋 flow-faults E-17: the main copy holds the project
      ✅ E-17: the new line for B, the linked line for C, no delete command
    📋 flow-faults E-18: the main copy's own data folder is a link to B's
      ✅ E-18: the new line names the main copy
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
    📊 Results: 35 passed, 0 failed
- run:r-16042f17 exit 0 at 2026-12-25T03:13:23.382Z: npx tsx scripts/pr-newer-build-test.ts
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-pts2dX/work
      ✅ E-10 exit3: today's refusal plus one "gave no answer" text
      ✅ E-10 exit3: no newer-build record
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-0z6HvW/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-0z6HvW/work
      ✅ E-10 block: today's refusal plus one "gave no answer" text
      ✅ E-10 block: no newer-build record
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-0M3NTw/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-0M3NTw/work
      ✅ E-10 sleep: today's refusal plus one "gave no answer" text
      ✅ E-10 sleep: no newer-build record
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-3Yia8W/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-3Yia8W/work
      ✅ E-10 signal: today's refusal plus one "gave no answer" text
      ✅ E-10 signal: no newer-build record
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-26JyyV/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-newer-build-26JyyV/work
      ✅ E-10: the installed lint passes and a qualifying candidate exists: the close goes ahead, no child run, nothing recorded
    99 passed, 0 failed
- run:r-1fa77b67 exit 0 at 2026-12-25T03:15:30.858Z: bash scripts/run-suite-parallel.sh scripts/pr-hook-test.ts scripts/pr-hook-parse-test.ts scripts/pr-handover-cycle-test.ts scripts/pr-gate-hook-holes-test.ts scripts/sync-gate-test.ts scripts/sync-self-write-race-test.ts scripts/init-gitignore-test.ts scripts/newcomer-cli-test.ts scripts/close-gate-test.ts scripts/arch-map-test.ts
    logs: $TMPDIR//kg-suite.Baayrs
    PASS scripts/pr-hook-parse-test.ts 58s -
    PASS scripts/sync-gate-test.ts 2s 20/0
    PASS scripts/sync-self-write-race-test.ts 1s 17/0
    PASS scripts/init-gitignore-test.ts 2s 16/0
    PASS scripts/newcomer-cli-test.ts 20s 27/0
    PASS scripts/pr-handover-cycle-test.ts 133s -
    PASS scripts/arch-map-test.ts 2s 5/0
    PASS scripts/pr-gate-hook-holes-test.ts 161s -
    PASS scripts/close-gate-test.ts 129s -
    PASS scripts/pr-hook-test.ts 547s 405/0
    WALL 550s
- attached:r-cbb46f39 exit 0 at 2026-12-25T03:25:10.053Z: evidence/e0318bc9-flow-faults-EV-10-torn-read.txt (log, e0318bc98418)
    steps: Run: npx tsx ~/.claude/handoffs/knowledge-graph/night-20261224/flow-faults-torn-read.mts <dir holding src/>. First dir: git archive e1899b3 src plus a link to node_modules; second: the branch worktree knowledge-graph folder. Script text is at the end of the file.
- attached:r-ad5c6b4c exit 0 at 2026-12-25T03:41:38.880Z: evidence/806e6ae7-flow-faults-EV-11-ci-suite.txt (log, 806e6ae7cf01)
    steps: gh run view 51716830974 --exit-status (check: kg-ci / suite on the head of PR 138)
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
- earlier: 3 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
