# Evidence
## 1. Summary
- PR: feat/approval-defaults
- Commit: d64b530268974edf01740be0d3ff47646cc40124
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] With no approval point set, the effective values are epic `owner`, output `agent`, handover `owner`, release `agent`; a value in the shared file replaces the built-in one in both directions. | EV-1, EV-2, EV-3 | PASS |
| [R-2] With no point set, a code commit is refused with the epic line and no output line; after the Epic is approved, and with current agent reviews of the Epic and the output contract, the commit passes; `kg change gate` prints A1 for handover. | EV-1, EV-2 | PASS |
| [R-3] With output `owner` in the shared file, a code commit is refused with `commit: output needs the owner's approval; none is asked` until the output contract is approved. | EV-2, EV-3 | PASS |
| [R-4] With output `agent` and an output contract text that has no current agent review, a code commit is refused with the review line. | EV-2 | PASS |
| [R-5] `kg init` in a new project writes `owner`, `agent`, `owner`, `agent`; in a project with a `pr` section and no `approvals` it adds none. | EV-1, EV-2 | PASS |
| [R-6] In a project with no point set and an open Epic and an open output question, `kg projects close-asks` closes the output question and leaves the Epic record byte for byte; then the board reader, the `Approvals` line and the Stop reminder name the Epic question and not the output one. | EV-1, EV-2 | PASS |
| [R-7] In a project whose shared file says epic `agent`, the command closes an open Epic question; the record file is still there with `status: "stale"` and the reason. | EV-1, EV-2 | PASS |
| [R-8] A running `kg change wait <id>` ends when its question is closed: the new version prints `stale <id>: the agent decides <point> here`, a wait started by the version before this change prints `stale <id>`, both with exit 1. | EV-1, EV-2, EV-3, EV-5 | PASS |
| [R-9] With handover `agent`, the open hand-over question of an urgent packet stays open byte for byte, and that of a packet that is not urgent is closed. | EV-1, EV-2 | PASS |
| [R-10] Approved and rejected records are the same byte for byte after the command. | EV-2, EV-3 | PASS |
| [R-11] After a question was closed and its point is set to `owner`, the commit is refused with `none is asked`. | EV-2 | PASS |
| [R-12] When one project's settings, one record or one packet cannot be read, or one record cannot be locked or written, the command prints its line, leaves that question open, closes the questions of the other projects and exits 0. | EV-1, EV-2 | PASS |
| [R-13] A real run of `install.sh` closes the open output question of a listed project that sets nothing, leaves its Epic question open, exits 0 and keeps the `Installed from:` lines last. | EV-4, EV-8 | PASS |
| [R-14] The `change ask` row of `docs/cli.md`, section 1 of the spec and `.claude/rules/pr-flow.md` name the new built-in values and say that the install closes questions the agent now decides; `docs/cli.md` has a `projects close-asks` row. | EV-1, EV-2, EV-3 | PASS |
| [R-16] A question with a packet is closed when the working copy on the packet's branch says `agent`, whatever the main folder says; it stays open byte for byte when that working copy says `owner`, also when the main folder says `agent`. | EV-1, EV-2 | PASS |
| [R-17] A question without a packet is closed when every working copy says `agent`; it stays open byte for byte, with a line that names the working copy that says `owner`, when they differ. | EV-1, EV-2 | PASS |
| [R-18] A question whose packet's branch no working copy has checked out stays open, with the line `no working copy has branch <branch>`. | EV-1, EV-2 | PASS |
| [R-19] The packet of each question that names one is read from `state/pr/<packet id>/` of the project's one kg folder, also when its branch is checked out in a linked worktree; when it cannot be read, an epic, output or hand-over question stays open with the line `packet <packet id> cannot be read, left open`. | EV-1, EV-2 | PASS |
| [R-15] The module check passes with the new file owned by M10, and the existing suite passes. | EV-3, EV-6, EV-7 | PASS |
| [EV-1] `npx tsx scripts/approvals-switch-test.ts` run on the test-first commit fails with a failed line for each of R-1, R-2, R-5, R-6, R-7, R-8, R-9, R-12, R-14, R-16, R-17, R-18 and R-19 (red run, `--old-code`) | run:r-4a1227c0 npx tsx scripts/approvals-switch-test.ts, exit 1, old code at 519cc6b | PASS |
| [EV-2] `npx tsx scripts/approvals-switch-test.ts` passes on the new code, all parts | run:r-3b2af80c npx tsx scripts/approvals-switch-test.ts, exit 0 | PASS |
| [EV-3] `bash scripts/run-suite-parallel.sh scripts/approvals-settings-test.ts scripts/approvals-gate-test.ts scripts/approvals-store-test.ts scripts/approvals-hooks-test.ts scripts/approvals-docs-test.ts scripts/arch-map-test.ts` passes | run:r-d0508c37 bash scripts/run-suite-parallel.sh scripts/approvals-settings-test.ts scripts/approvals-gate-test.ts scripts/approvals-store-test.ts scripts/approvals-hooks-test.ts scripts/approvals-docs-test.ts scripts/arch-map-test.ts, exit 0 | PASS |
| [EV-4] `npx tsx scripts/install-test.ts D2` passes; its D2 part holds the open questions of R-13 | run:r-4fb45437 npx tsx scripts/install-test.ts D2, exit 0 | PASS |
| [EV-8] `npx tsx scripts/install-test.ts D2` run on the test-first commit fails on the open output question of R-13 (red run, `--old-code`) | run:r-5926aca4 npx tsx scripts/install-test.ts D2, exit 1, old code at 519cc6b | PASS |
| [EV-5] Capture: `kg change wait` of the base commit running in a scratch project while the new `kg projects close-asks` closes its question; the text and exit code of the old wait (attached, replay steps) | attached:r-06d4ab87 evidence/ebdbc2b3-ev5-capture.txt, exit 0; attached:r-fdd57b8c evidence/f9112175-ev5-capture.txt, exit 0 | PASS |
| [EV-6] Capture: the output of `kg change modules --check` on the final commit (attached, replay steps) | attached:r-28b03784 evidence/2052696a-bd-ev6.txt, exit 0 | PASS |
| [EV-7] Capture: the result of the CI check named suite on the pull request's head, green (attached, replay steps) | attached:r-7e5e8ca9 evidence/31e575b0-bd-ev7.txt, exit 0; attached:r-b0f5536c evidence/48febbe9-bd-ev7.txt, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-5 | evidence/ebdbc2b3-ev5-capture.txt | log | ebdbc2b39c90 | In knowledge-graph/ of the packet worktree, save the replay.sh section of this file as /tmp/bd-ev5/replay.sh and run: bash /tmp/bd-ev5/replay.sh (all fixtures are temp folders with their own HOME) |
| EV-6 | evidence/2052696a-bd-ev6.txt | log | 2052696a25dc | In knowledge-graph/ of the packet worktree at the final commit: npm run arch:graph, then kg change modules --check |
| EV-7 | evidence/31e575b0-bd-ev7.txt | log | 31e575b01507 | gh pr checks 136; gh run view 51708633870 --json status,conclusion,headSha |
| EV-5 | evidence/f9112175-ev5-capture.txt | log | f9112175af92 | In knowledge-graph/ of the packet worktree, save the replay.sh section of this file as /tmp/bd-ev5/replay.sh and run: bash /tmp/bd-ev5/replay.sh (all fixtures are temp folders with their own HOME) |
| EV-7 | evidence/48febbe9-bd-ev7.txt | log | 48febbe924e2 | gh pr checks 136; gh run view 51710631657 --json status,conclusion,headSha |
## 3. Test Result
Diff hash: sha256:71106b80b557408f5070daf561771a91a96741e916068802d746e85a2d22182c (base origin/main 62cf06a5a8026327d1e6b01c13b69938c8600590, head d64b530268974edf01740be0d3ff47646cc40124)
- run:r-4a1227c0 exit 1 at 2026-12-25T01:39:52.130Z (old code at 519cc6b): npx tsx scripts/approvals-switch-test.ts
      ❌ R-1: nothing set: epic and handover are owner, output and release are agent — owner,owner,owner,agent
      ❌ R-1: one point set keeps its value, the others are the built-in ones — owner,owner,agent,agent
      ❌ R-2: with the points unset the commit is refused for epic and not for output — commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn
      ❌ R-2: the Epic approved once and no output question: two later code commits pass — commit: output needs the owner's approval; none is asked | fix: kg change ask output, then start kg change wait <id> in the background and end the turn
      ❌ R-5: a new project gets owner, agent, owner, agent — {"epic":"owner","output":"owner","handover":"owner","release":"agent"}
    📋 E-5, E-16: the function itself
      ❌ R-10: E-5: a question answered before the lock keeps its answer
      ❌ R-17: E-16: a working copy on a disk that is not attached keeps a question without a packet open
      ❌ R-17: E-16 (packet): the packet's branch on a disk that is not attached keeps the question open
    📋 E-6: the user file of this computer
      ❌ R-6: E-6: the user file raises output to owner: the question stays open — usage: kg projects prune | kg projects check
    📋 R-11: a closed question is not an approval
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-QGKwXM/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-QGKwXM/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-aPEX8W/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-aPEX8W/work
      ❌ R-11: after the close and output owner again the commit is refused with none is asked — usage: kg projects prune | kg projects check
    commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn
    commit: output ef90f5e6 waits for the owner | fix: kg change wait ef90f5e6 in the background
    66 passed, 40 failed
- run:r-5926aca4 exit 1 at 2026-12-25T01:41:05.438Z (old code at 519cc6b): npx tsx scripts/install-test.ts D2
    ==> Checking the KG projects on this machine (kg projects check)...
    $TMPDIR/kg-tr5-install-tUMEbL/registered-14: 1 missing: run kg init there
    0 up to date, 1 behind, 0 not found
    ==> Installed from: local folder $TMPDIR/kg-tr5-install-tUMEbL/fixture/knowledge-graph @ 42a4b09 (not a release)
      ok   D2 (R-13): the open Epic question is left byte for byte
      ok   D2: the local form records the folder, its HEAD and dirty=false
      ok   D2 (E-13): ownCommit of the clean local install gives its commit
      ok   D2 (E-13): ownCommit of a local install from a folder with an edited file is unusable, with the dirty reason
      ok   D2: the last line says the install is not a release
      ok   D2: the local copy leaves the package .mcp.json out too
      ok   D2: the local form copies the source folder (no clone) and builds it
      ok   D2: already registered: nothing added
      ok   D2: it says the registration was left as is
      ok   D2: jq on PATH: Homebrew not called
      ok   D2: started outside a KG project: no doctor page
    Results: 46 passed, 1 failed
- run:r-3b2af80c exit 0 at 2026-12-25T02:13:40.500Z: npx tsx scripts/approvals-switch-test.ts
    📋 R-8: a running wait ends when its question is closed
      ✅ R-8: the wait prints the reason and exits 1
      ✅ R-8: E-8: a replaced question ends with replaced by, as before
    📋 E-5, E-16: the function itself
      ✅ R-10: E-5: a question answered before the lock keeps its answer
      ✅ R-17: E-16: a working copy on a disk that is not attached keeps a question without a packet open
      ✅ R-17: E-16 (packet): the packet's branch on a disk that is not attached keeps the question open
    📋 E-6: the user file of this computer
      ✅ R-6: E-6: the user file raises output to owner: the question stays open
    📋 R-11: a closed question is not an approval
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-I71zEA/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-I71zEA/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-OpvAmC/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-g-r11-OpvAmC/work
      ✅ R-11: after the close and output owner again the commit is refused with none is asked
    106 passed, 0 failed
- run:r-d0508c37 exit 0 at 2026-12-25T02:16:44.070Z: bash scripts/run-suite-parallel.sh scripts/approvals-settings-test.ts scripts/approvals-gate-test.ts scripts/approvals-store-test.ts scripts/approvals-hooks-test.ts scripts/approvals-docs-test.ts scripts/arch-map-test.ts
    logs: $TMPDIR//kg-suite.i2TDJo
    PASS scripts/approvals-settings-test.ts 16s -
    PASS scripts/approvals-docs-test.ts 3s -
    PASS scripts/arch-map-test.ts 2s 5/0
    PASS scripts/approvals-store-test.ts 44s -
    PASS scripts/approvals-hooks-test.ts 71s -
    PASS scripts/approvals-gate-test.ts 162s -
    WALL 169s
- run:r-4fb45437 exit 0 at 2026-12-25T02:19:34.913Z: npx tsx scripts/install-test.ts D2
      ok   D2: git runs on the test PATH
      ok   D2: the fake claude already holds a knowledge-graph registration (from D1)
      ok   D2 setup: kg init in the registered project
      ok   D2: the install exits 0
      ok   D2 (R-4): the install prints the behind project after its check line and before the Installed from line
      ok   D2 (R-13): the install closes the open output question, after the check and before the Installed from line
      ok   D2 (R-13): the open Epic question is left byte for byte
      ok   D2: the local form records the folder, its HEAD and dirty=false
      ok   D2 (E-13): ownCommit of the clean local install gives its commit
      ok   D2 (E-13): ownCommit of a local install from a folder with an edited file is unusable, with the dirty reason
      ok   D2: the last line says the install is not a release
      ok   D2: the local copy leaves the package .mcp.json out too
      ok   D2: the local form copies the source folder (no clone) and builds it
      ok   D2: already registered: nothing added
      ok   D2: it says the registration was left as is
      ok   D2: jq on PATH: Homebrew not called
      ok   D2: started outside a KG project: no doctor page
    Results: 47 passed, 0 failed
- attached:r-06d4ab87 exit 0 at 2026-12-25T02:21:07.964Z: evidence/ebdbc2b3-ev5-capture.txt (log, ebdbc2b39c90)
    steps: In knowledge-graph/ of the packet worktree, save the replay.sh section of this file as /tmp/bd-ev5/replay.sh and run: bash /tmp/bd-ev5/replay.sh (all fixtures are temp folders with their own HOME)
- attached:r-6f4b3210 exit 0 at 2026-12-25T02:21:14.813Z: evidence/2052696a-bd-ev6.txt (log, 2052696a25dc)
    steps: In knowledge-graph/ of the packet worktree at the final commit: npm run arch:graph, then kg change modules --check
- attached:r-7e5e8ca9 exit 0 at 2026-12-25T02:35:28.155Z: evidence/31e575b0-bd-ev7.txt (log, 31e575b01507)
    steps: gh pr checks 136; gh run view 51708633870 --json status,conclusion,headSha
- attached:r-fdd57b8c exit 0 at 2026-12-25T02:36:45.262Z: evidence/f9112175-ev5-capture.txt (log, f9112175af92)
    steps: In knowledge-graph/ of the packet worktree, save the replay.sh section of this file as /tmp/bd-ev5/replay.sh and run: bash /tmp/bd-ev5/replay.sh (all fixtures are temp folders with their own HOME)
- attached:r-28b03784 exit 0 at 2026-12-25T02:36:51.582Z: evidence/2052696a-bd-ev6.txt (log, 2052696a25dc)
    steps: In knowledge-graph/ of the packet worktree at the final commit: npm run arch:graph, then kg change modules --check
- attached:r-b0f5536c exit 0 at 2026-12-25T02:53:36.981Z: evidence/48febbe9-bd-ev7.txt (log, 48febbe924e2)
    steps: gh pr checks 136; gh run view 51710631657 --json status,conclusion,headSha
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
- earlier: 5 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
