# TODO: A proof run uses only commands anyone can re-run from the change
## Phase 0: Baseline
Goal: know which suite files fail before any change.
- [x] [T-0.1] Build and run every scripts/*-test.ts on the base, ; if a file fails, stop and list it with its first error under Problems for a decision. (EV-5)
**Definition of Done:** Problems states the base's failures.
## Phase 1: Tests first
Goal: every new case exists and is recorded failing.
- [x] [T-1.1] Add the EV-1 cases to scripts/pr-evidence-test.ts, the EV-2 cases to scripts/pr-lint-test.ts (the LOW-6 cases commit their Makefile, the `/usr/bin/true` case is written as runs/<id>.json and flips to a violation, other pre-rule records are written the same way) and the EV-3 cases to scripts/pr-handover-test.ts; run them and record which fail. (EV-1, EV-2, EV-3) (after T-0.1)
- [x] [T-1.2] Add scripts/run-tests-test.ts with its two fixture test files. (EV-4) (after T-0.1)
**Definition of Done:** The new cases exist and fail for the reason the contract names.
## Phase 2: The rule and the runner
Goal: one command check used at record time and at lint time; `npm test` runs the suite.
- [x] [T-2.1] Add src/pr/proof-command.ts (the R-1 check) and `splitCommand`, call them from captureRun (R-2) and X4 (R-3, Makefile and package.json read at the head). (R-1, R-2, R-3) (after T-1.1)
- [x] [T-2.2] Add scripts/run-tests.sh, the `test` script and the CLAUDE.md Testing line. (R-4) (after T-1.2)
**Definition of Done:** The EV-1 to EV-4 cases pass.
## Phase 3: Prove
Goal: the whole suite is green through `npm test`.
- [x] [T-3.1] Record the changed tests and `npm test` as proofs with `kg pr evidence run`. (EV-1, EV-2, EV-3, EV-4, EV-5) (after T-2.1, T-2.2)
**Definition of Done:** Every row is proven by a committed command.
## Problems
- [PB-1] The baseline (T-0.1, 2026-12-14) ran all 71 suite files green on origin/feat/kg-goal-session-prime 5a0f4a0. The builder's deviations, accepted: the EV-3 hand-over case exports a clean hand-over and rewrites its ci/runs records, because kg pr export lints first and refuses a bad run; the subfolder-project case of EV-2 calls checkProofCommand directly, because the PR fixture cannot build a project below the top level, so the lint path is not exercised for a subfolder project (follow-up: a subfolder option in makePrProject); bad pre-rule records are written by the new fixture helper injectRun; X4 no longer prints `is not checked` for a bare program (BR-2).
