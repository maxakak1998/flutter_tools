# Evidence
## 1. Summary
- PR: fix/approvals-one-switch
- Commit: a6b469fcfe2688bf171f9df6b10b9c4a806cac0c
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] With epic, output and handover set to `agent` in the shared file, `kg change ask` for each point prints `<point>: the agent decides here; no approval needed`, exits 0 and leaves no file in `.knowledge-graph/state/approvals/`. | EV-1, EV-2 | PASS |
| [R-2] With a point set to `owner`, `kg change ask` writes one pending record, kg board lists it, and the gate refuses until it is approved. | EV-1, EV-5 | PASS |
| [R-3] With the three points unset, a code commit is refused with `commit: epic needs the owner's approval; none is asked \| fix: kg change ask epic, then start kg change wait <id> in the background and end the turn` and the same line for `output`, and `kg change gate` prints an A1 line for `handover`. | EV-2, EV-3 | PASS |
| [R-4] After the Epic and the output contract of R-3 are asked and approved once, two later code commits pass while the texts stay the same. | EV-3 | PASS |
| [R-5] `agent` in the shared file is the effective value; `owner` in the user file is not lowered by it; `agent` in the user file, the local file or `KG_SETTINGS` with the point unset in the shared file leaves `owner` and gives one F2 finding that names the source and the key. | EV-3, EV-5 | PASS |
| [R-6] In an urgent packet with handover `agent`, `kg change ask handover` writes a pending record; `kg change gate` gives U1 with nothing asked, with the record pending and with it rejected, and no U1 once it is approved. With the record rejected and a review saved with `kg change review --person` for the same change, there is no U1. After the change is edited, an approval or a saved review of the earlier version no longer passes: U1 or U2. | EV-1 | PASS |
| [R-7] In an urgent packet with epic and output `owner`, a code commit is not refused for a missing approval. | EV-3 | PASS |
| [R-8] In a packet opened with `--review agent` and epic `owner`, a code commit is refused with the epic line, and the V1 to V5 checks of `scripts/pr-agent-review-test.ts` pass unchanged. | EV-3, EV-6 | PASS |
| [R-9] With release `agent` or unset, `kg change ask release --subject dev:<sha>` and `scripts/release.sh dev --ask` print `release: the agent decides here; no approval needed`, exit 0 and write no record; with release `owner` both write one pending record. | EV-1, EV-2, EV-4 | PASS |
| [R-10] `kg init` in a new project writes `owner`, `owner`, `owner`, `agent` for epic, output, handover, release; in a project that has a `pr` section with no `approvals` it adds none. | EV-2, EV-3 | PASS |
| [R-11] This repository's `.knowledge-graph/settings.json` holds `agent`, `agent`, `agent`, `owner` for epic, output, handover, release. | EV-3 | PASS |
| [R-12] The skill, sections 1 and 3 of the spec, the `change ask` row of `docs/cli.md` and `.claude/rules/pr-flow.md` each say that `owner` means stop and record and `agent` means no stop and no record; none holds ``whatever `pr.approvals` says``, and the skill no longer holds `No exception.`. The skill also says that `--review agent` decides no stop, that the shared setting is changed only on the person's words, and that there is no waiver for one piece of work. | EV-2, EV-7, EV-8 | PASS |
| [R-13] The no-packet reminder does not hold `the person reviews`, and the `Review: agent` line names the extra checks and does not hold `stands in for`. | EV-6 | PASS |
| [R-14] In a packet that is not urgent, whose hand-over record is rejected, `kg change gate` gives no A1, A2 or A3 line once handover is `agent`. | EV-1 | PASS |
| [R-15] The installed copy of the skill equals the shipped file, KG_FORMAT is one above the base's value at merge time, and ARTIFACTS_HASH matches. | EV-7, EV-9, EV-10 | PASS |
| [R-16] The existing suite passes; the existing test files changed are only those the workflow section names, plus files that must set their own approval values because of the new built-in ones, each listed in the task file with its reason. | EV-5, EV-11, EV-12 | PASS |
| [EV-1] `npx tsx scripts/approvals-switch-test.ts A` passes | run:r-a3de0ec2 npx tsx scripts/approvals-switch-test.ts A, exit 0 | PASS |
| [EV-2] `npx tsx scripts/approvals-switch-test.ts` at its first commit, run on the old code, fails with a failed line for each of R-1, R-3, R-9, R-10 and R-12 (red run, old code) | run:r-43adad18 npx tsx scripts/approvals-switch-test.ts, exit 1, old code at 60f6dd5 | PASS |
| [EV-3] `npx tsx scripts/approvals-switch-test.ts B C D` passes | run:r-08a5bea4 npx tsx scripts/approvals-switch-test.ts B C D, exit 0 | PASS |
| [EV-4] `npx tsx scripts/release-test.ts` passes after `npm run build`; it runs `release.sh dev --ask` with release `agent`, unset and `owner` | run:r-5b0198f3 bash scripts/run-suite-parallel.sh scripts/release-test.ts, exit 0 | PASS |
| [EV-5] `npx tsx scripts/approvals-settings-test.ts`, `approvals-gate-test.ts`, `approvals-store-test.ts`, `approvals-chat-test.ts`, `approval-words-test.ts` and `approvals-hooks-test.ts` pass in one run; the chat test holds the kg board row | run:r-bde32398 bash scripts/run-suite-parallel.sh scripts/approvals-settings-test.ts scripts/approvals-gate-test.ts scripts/approvals-store-test.ts scripts/approvals-chat-test.ts scripts/approval-words-test.ts scripts/approvals-hooks-test.ts, exit 0 | PASS |
| [EV-6] `npx tsx scripts/approvals-switch-test.ts E`, `npx tsx scripts/pr-agent-review-test.ts`, `npx tsx scripts/goal-test.ts` and `npx tsx scripts/worktree-hook-test.ts` each pass; part E is one recorded run and the three files are one recorded run of `scripts/run-suite-parallel.sh`, both under this row | run:r-9daf6c1a bash scripts/run-suite-parallel.sh scripts/pr-agent-review-test.ts scripts/goal-test.ts scripts/worktree-hook-test.ts, exit 0; run:r-635590de npx tsx scripts/approvals-switch-test.ts E, exit 0 | PASS |
| [EV-7] `npx tsx scripts/pr-skill-test.ts` and `npx tsx scripts/repo-artifacts-test.ts` pass in one run | run:r-fb868c40 bash scripts/run-suite-parallel.sh scripts/pr-skill-test.ts scripts/repo-artifacts-test.ts, exit 0 | PASS |
| [EV-8] `npx tsx scripts/approvals-switch-test.ts F` and `npx tsx scripts/approvals-docs-test.ts` each pass; both runs are recorded under this row | run:r-3ca15110 npx tsx scripts/approvals-switch-test.ts F, exit 0; run:r-c8603632 npx tsx scripts/approvals-docs-test.ts, exit 0 | PASS |
| [EV-9] `npx tsx scripts/team-onboarding-test.ts E2` passes; `E2` is that test's own part that checks KG_FORMAT and ARTIFACTS_HASH, not the edge case E-2 | run:r-9f970b27 npx tsx scripts/team-onboarding-test.ts E2, exit 0 | PASS |
| [EV-10] Capture: `git diff origin/main...HEAD -- src/version.ts` after the merge-time rebase, showing KG_FORMAT one above the base's value and the new ARTIFACTS_HASH (attached, replay steps) | attached:r-99c29e1b evidence/49273e35-aos-ev10-version.diff, exit 0 | PASS |
| [EV-11] Capture: `git diff --name-status origin/main...HEAD -- scripts/`, showing which existing test files changed and that none was deleted (attached, replay steps) | attached:r-961f31f5 evidence/1b5a097d-aos-ev11-scripts.txt, exit 0 | PASS |
| [EV-12] A captured run of `gh run view <id> --exit-status --json headSha,conclusion` for CI `kg-ci / suite` on the change's head passes | run:r-075fae7a gh run view 51687625226 --exit-status --json headSha,conclusion, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-10 | evidence/49273e35-aos-ev10-version.diff | other | 49273e357281 | git fetch origin; git diff origin/main...HEAD -- src/version.ts |
| EV-11 | evidence/1b5a097d-aos-ev11-scripts.txt | log | 1b5a097d169b | git fetch origin; git diff --name-status origin/main...HEAD -- scripts/ |
## 3. Test Result
Diff hash: sha256:76887d0a6d372b289decb87fd04202a1ba9f5d7c0f7e342adbc08954c2491ae1 (base origin/main fada5715c4fb0de8310e332d99b12f00ef22dddc, head a6b469fcfe2688bf171f9df6b10b9c4a806cac0c)
- run:r-43adad18 exit 1 at 2026-12-24T14:57:29.142Z (old code at 60f6dd5): npx tsx scripts/approvals-switch-test.ts
      ❌ R-1: ask epic with agent prints the agent line, exit 0, writes nothing — 0 asked 6ae2e5a5: epic for knowle-fix0001 | next: start kg change wait 6ae2e5a5 as a background command, end your message with the line "Approve epic 6ae2e5a5?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve 6ae2e5a5" / "duyệt 6ae2e5a5" / "duyet 6ae2e5a5" at any time; "reject 6ae2e5a5" rejects
      ❌ R-1: ask output with agent prints the agent line, exit 0, writes nothing — 0 asked 24f11e32: output for bulk-export | next: start kg change wait 24f11e32 as a background command, end your message with the line "Approve output 24f11e32?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve 24f11e32" / "duyệt 24f11e32" / "duyet 24f11e32" at any time; "reject 24f11e32" rejects
      ❌ R-1: ask handover with agent prints the agent line, exit 0, writes nothing — 0 asked 4a07884c: handover for bulk-export | next: start kg change wait 4a07884c as a background command, end your message with the line "Approve handover 4a07884c?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve 4a07884c" / "duyệt 4a07884c" / "duyet 4a07884c" at any time; "reject 4a07884c" rejects
      ❌ R-9: ask release with agent prints the agent line and writes no record — asked 7eb6db09: release for dev:cccccccccccccccccccccccccccccccccccccccc | next: start kg change wait 7eb6db09 as a background command, end your message with the line "Approve release 7eb6db09?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve 7eb6db09" / "duyệt 7eb6db09" / "duyet 7eb6db09" at any time; "reject 7eb6db09" rejects
      ❌ R-9: ask release with unset prints the agent line and writes no record — asked 053c8efb: release for dev:cccccccccccccccccccccccccccccccccccccccc | next: start kg change wait 053c8efb as a background command, end your message with the line "Approve release 053c8efb?", then end the turn | accepted replies: a first reply to that line holding only yes words (ok, yes, approve, duyệt, duyet), or "approve 053c8efb" / "duyệt 053c8efb" / "duyet 053c8efb" at any time; "reject 053c8efb" rejects
      ❌ R-13: the no-packet reminder does not say the person reviews — No packet on main: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.
      ❌ R-13: the Review: agent line names the extra checks — Review: agent (the agent review stands in for the person's; validation is required, rules V4 and V5)
    📋 F: skill, spec and docs
      ❌ R-12: skill says what owner and agent mean
      ❌ R-12: skill does not say to ask whatever pr.approvals says
      ❌ R-12: spec section 1 says what owner and agent mean
      ✅ R-12: spec section 1 does not say to ask whatever pr.approvals says
      ❌ R-12: spec section 3 says what owner and agent mean
      ❌ R-12: spec section 3 does not say to ask whatever pr.approvals says
      ❌ R-12: docs/cli.md change ask row says what owner and agent mean
      ❌ R-12: docs/cli.md change ask row does not say to ask whatever pr.approvals says
      ❌ R-12: .claude/rules/pr-flow.md says what owner and agent mean
      ✅ R-12: .claude/rules/pr-flow.md does not say to ask whatever pr.approvals says
      ❌ R-12: the skill no longer says "No exception."
      ❌ R-12: the skill says "`--review agent` decides no stop"
      ❌ R-12: the skill says "only on the person's words"
      ❌ R-12: the skill says "no waiver for one piece of work"
    26 passed, 31 failed
- run:r-a3de0ec2 exit 0 at 2026-12-24T23:27:53.959Z: npx tsx scripts/approvals-switch-test.ts A
      ✅ E-3: an unknown point is the usage error, exit 2
      ✅ E-4: an old pending record stays byte for byte when the point is agent
      ✅ E-5: the local file raises a shared agent to owner: ask writes the record
    📋 R-14: a rejected hand-over of a packet that is not urgent, then handover agent
      ✅ R-14: setup: with owner the rejected record gives A3
      ✅ R-14: with handover agent the gate gives no A1, A2 or A3 line
    📋 R-6: urgent packet with handover agent
      ✅ R-6: nothing asked: U1
      ✅ R-6: ask handover writes a pending record although handover is agent
      ✅ R-6: the record pending: U1
      ✅ R-6: the record rejected: U1
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-a-sKalyH/work
      ✅ R-6: rejected record and a saved review of the same change: no U1
      ✅ R-6: the change edited after the saved review: U2
      ✅ R-6: the record approved: no U1
      ✅ R-6: the change edited after the approval: U1
    23 passed, 0 failed
- run:r-08a5bea4 exit 0 at 2026-12-24T23:28:17.787Z: npx tsx scripts/approvals-switch-test.ts B C D
      ✅ R-3: kg change gate gives A1 for handover
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
      ✅ R-4: asked and approved once, two later code commits pass
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
      ✅ R-8: a --review agent packet with epic owner is refused at the commit
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-c-hQiEaF/work
      ✅ R-7: an urgent packet is not refused for a missing epic or output approval
    📋 D: kg init and this repository
      ✅ R-10: a new project gets owner, owner, owner, agent
      ✅ R-10: a project that already has a pr section gets no approval lines
      ✅ E-7: a shared file with no pr section gets the whole section
      ✅ R-11: this repository's file holds agent, agent, agent, owner
    18 passed, 0 failed
- run:r-5b0198f3 exit 0 at 2026-12-24T23:28:29.497Z: bash scripts/run-suite-parallel.sh scripts/release-test.ts
    logs: $TMPDIR//kg-suite.SoA5N7
    PASS scripts/release-test.ts 64s 33/0
    WALL 68s
- run:r-bde32398 exit 0 at 2026-12-24T23:29:37.753Z: bash scripts/run-suite-parallel.sh scripts/approvals-settings-test.ts scripts/approvals-gate-test.ts scripts/approvals-store-test.ts scripts/approvals-chat-test.ts scripts/approval-words-test.ts scripts/approvals-hooks-test.ts
    logs: $TMPDIR//kg-suite.EPjcQk
    PASS scripts/approvals-settings-test.ts 12s -
    PASS scripts/approval-words-test.ts 16s -
    PASS scripts/approvals-chat-test.ts 35s -
    PASS scripts/approvals-store-test.ts 50s -
    PASS scripts/approvals-hooks-test.ts 25s -
    PASS scripts/approvals-gate-test.ts 67s -
    WALL 71s
- run:r-9daf6c1a exit 0 at 2026-12-24T23:30:48.788Z: bash scripts/run-suite-parallel.sh scripts/pr-agent-review-test.ts scripts/goal-test.ts scripts/worktree-hook-test.ts
    logs: $TMPDIR//kg-suite.OZsueh
    PASS scripts/worktree-hook-test.ts 29s 29/0
    PASS scripts/pr-agent-review-test.ts 100s 121/0
    PASS scripts/goal-test.ts 117s -
    WALL 122s
- run:r-635590de exit 0 at 2026-12-24T23:32:50.756Z: npx tsx scripts/approvals-switch-test.ts E
    📋 E: short texts
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-switch-n-MwjG56/work
      ✅ R-13: the no-packet reminder does not say the person reviews
      ✅ R-13: the Review: agent line names the extra checks
    2 passed, 0 failed
- run:r-fb868c40 exit 0 at 2026-12-24T23:32:53.261Z: bash scripts/run-suite-parallel.sh scripts/pr-skill-test.ts scripts/repo-artifacts-test.ts
    logs: $TMPDIR//kg-suite.3L6TCF
    PASS scripts/repo-artifacts-test.ts 8s -
    PASS scripts/pr-skill-test.ts 8s 83/0
    WALL 12s
- run:r-3ca15110 exit 0 at 2026-12-24T23:33:05.918Z: npx tsx scripts/approvals-switch-test.ts F
      ✅ R-12: skill does not say to ask whatever pr.approvals says
      ✅ R-12: skill says "whatever the setting says" only of an urgent packet
      ✅ R-12: spec section 1 says what owner and agent mean
      ✅ R-12: spec section 1 does not say to ask whatever pr.approvals says
      ✅ R-12: spec section 1 says "whatever the setting says" only of an urgent packet
      ✅ R-12: spec section 3 says what owner and agent mean
      ✅ R-12: spec section 3 does not say to ask whatever pr.approvals says
      ✅ R-12: spec section 3 says "whatever the setting says" only of an urgent packet
      ✅ R-12: docs/cli.md change ask row says what owner and agent mean
      ✅ R-12: docs/cli.md change ask row does not say to ask whatever pr.approvals says
      ✅ R-12: docs/cli.md change ask row says "whatever the setting says" only of an urgent packet
      ✅ R-12: .claude/rules/pr-flow.md says what owner and agent mean
      ✅ R-12: .claude/rules/pr-flow.md does not say to ask whatever pr.approvals says
      ✅ R-12: .claude/rules/pr-flow.md says "whatever the setting says" only of an urgent packet
      ✅ R-12: the skill no longer says "No exception."
      ✅ R-12: the skill says "`--review agent` decides no stop"
      ✅ R-12: the skill says "only on the person's words"
      ✅ R-12: the skill says "no waiver for one piece of work"
    19 passed, 0 failed
- run:r-c8603632 exit 0 at 2026-12-24T23:33:06.711Z: npx tsx scripts/approvals-docs-test.ts
      ✅ section 1 no longer says "the agent approves itself"
      ✅ section 3 holds the person-stop rule, amended by knowle-9xbm4fb
      ✅ section 4 holds the plain reply to the question line
    📋 R-12: the docs
      ✅ docs/cli.md holds the question line
      ✅ .claude/rules/pr-flow.md holds the question line
      ✅ docs/testing.md names approvals-chat-test.ts and approvals-docs-test.ts
      ✅ docs/key-files.md names approvals-chat-test.ts and approvals-docs-test.ts
    📋 R-12 (Epic knowle-e7erx1q): the owner words, the ask line, the coverage frame and the proof-cell checks
      ✅ docs/cli.md names `kg change coverage new`
      ✅ docs/cli.md names the accepted replies of ask, duyet included
      ✅ docs/cli.md names the proof-cell faults (machine temp path, <proof>)
      ✅ docs/cli.md says the umbrella close needs a converged review
      ✅ docs/testing.md names approval-words-test.ts and coverage-rows-test.ts
      ✅ docs/key-files.md names approval-words-test.ts and coverage-rows-test.ts
      ✅ the PR flow area rule names coverage new and the proof-cell faults
    15 passed, 0 failed
- run:r-9f970b27 exit 0 at 2026-12-24T23:33:07.493Z: npx tsx scripts/team-onboarding-test.ts E2
    team onboarding test (spec 8.3, TR4)
    [Part E2] ARTIFACTS_HASH (R9: one format, one artifact set)
      ok   E2: the shipped artifacts hash equals ARTIFACTS_HASH (after changing an artifact: raise KG_FORMAT, set ARTIFACTS_HASH)
      ok   E2: ARTIFACTS_HASH changed since the branch point, so KG_FORMAT must be raised
      ok   E2: a repo with one commit and no origin/main is skipped with a note
      ok   E2: a committed hash change without a KG_FORMAT raise fails
      ok   E2: a hash change with a KG_FORMAT raise passes
    Results: 5 passed, 0 failed
- attached:r-99c29e1b exit 0 at 2026-12-24T23:37:56.107Z: evidence/49273e35-aos-ev10-version.diff (other, 49273e357281)
    steps: git fetch origin; git diff origin/main...HEAD -- src/version.ts
- attached:r-961f31f5 exit 0 at 2026-12-24T23:37:56.630Z: evidence/1b5a097d-aos-ev11-scripts.txt (log, 1b5a097d169b)
    steps: git fetch origin; git diff --name-status origin/main...HEAD -- scripts/
- run:r-075fae7a exit 0 at 2026-12-24T23:53:30.920Z: gh run view 51687625226 --exit-status --json headSha,conclusion
    {"conclusion":"success","headSha":"a6b469fcfe2688bf171f9df6b10b9c4a806cac0c"}
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
- earlier: 42 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
