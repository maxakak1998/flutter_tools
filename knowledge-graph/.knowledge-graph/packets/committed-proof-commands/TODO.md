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
## Phase 4: Code review fixes
Goal: close the holes the opus code review found (PB-2) with the shell-code rule, nested values and file references without `/`.
- [x] [T-4.1] Add the EV-6 cases and record them failing. (EV-6) (after T-3.1)
- [x] [T-4.2] Change src/pr/proof-command.ts, evidence.ts, lint.ts and scripts/run-tests.sh to the amended Epic (shell code, value pieces, `file:` URLs, file references without `/`, the ignored exemption for values only, one head-tree read per lint, head not available, unsplittable command, absolute runner arguments), and make the citation parser skip `file:` URLs (R-5: outside the bead's modules, widened because the amended Epic's own example `node --import=file:///tmp/h.mjs x` fails X1 as a citation of `///tmp/h.mjs`). (R-1, R-2, R-3, R-4, R-5) (after T-4.1)
- [x] [T-4.3] Re-record every proof (the changed tests and `npm test`). (EV-1, EV-2, EV-3, EV-4, EV-5, EV-6) (after T-4.2)
- [ ] [T-4.4] Make X1 and X2 skip citations inside the evidence file's test-result section (copied run output), with the EV-6 cases written failing first, then re-record every proof. (R-5, EV-6) (after T-4.3)
**Definition of Done:** The EV-6 cases pass and every row is proven again on the final code.
## Problems
- [PB-1] The baseline (T-0.1, 2026-12-14) ran all 71 suite files green on origin/feat/kg-goal-session-prime 5a0f4a0. The builder's deviations, accepted: the EV-3 hand-over case exports a clean hand-over and rewrites its ci/runs records, because kg pr export lints first and refuses a bad run; the subfolder-project case of EV-2 calls checkProofCommand directly, because the PR fixture cannot build a project below the top level, so the lint path is not exercised for a subfolder project (follow-up: a subfolder option in makePrProject); bad pre-rule records are written by the new fixture helper injectRun; X4 no longer prints `is not checked` for a bare program (BR-2).
- [PB-2] The opus code review of 2026-12-14 found holes in the path-word rule (fix first): HIGH-1 a script named without `/` (`bash ev3.sh`) is never a path word; HIGH-2 shell code in one word (`sh -c '$HOME/x.sh'`, `sh -c 'x;/tmp/y.sh'`) passes; MED-3 nested and list option values and `file:` URLs hide machine paths; MED-4 the ignored-file exemption also covers inputs (`npx tsx tmp/x.ts`); LOW-5 an unsplittable command crashes lint; LOW-6 a missing head passes; LOW-7 one git process per path piece per record; LOW-8 `$` in an argument with spaces is refused although no shell runs (accepted: shell code is refused as a whole, fix text says to commit a script); LOW-9 the ignored-file lint case passes without the fix; LOW-10 run-tests.sh resolves relative arguments after `cd`. A syntax deny-list kept leaking across three reviews, so the Epic (v2, issue_update) now refuses shell code as a whole and treats any word naming a file as a file reference.
- [PB-3] Found at T-4.3 (2026-12-14): pr-parse-test prints `file:` followed by a relative path in a passing line, `kg pr evidence sync` copies that tail into the test-result section and X1 judged it as a citation of a missing file. Root cause: X1/X2 read citations in text the programs wrote, not only in text people wrote; T-4.4 makes them skip the test-result section. The machine also rebooted during T-4.3 and /tmp was wiped (red outputs and drafts lost; the npm test proof r-1ae3e97e had been recorded).
