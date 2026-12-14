# Evidence
## 1. Summary
- PR: https://github.com/maxakak1998/flutter_tools.git
- Commit: 73998a3486f532c5bb2175be0ea0e862d21326bc
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] One module judges a command's path words (the Epic's Terms) in two modes: the lint mode fails a machine path, including one reached through a symbolic link committed at the given head; the record mode does the same against HEAD and also fails a file reference that is not in HEAD or whose real path on disk leaves the top-level folder; anything else is an argument and passes. Each failure gives the piece, the reason (`shell code`, `machine path`, `leads through a symbolic link`, `not committed at HEAD <sha7>`) and the fix. `npm test`, `pnpm test` and `yarn test` count as the package script `test`. | EV-1, EV-2, EV-6, EV-5 | PASS |
| [R-2] captureRun runs the check against HEAD before it starts the command; a failure records nothing (no record, no output file) and `kg pr evidence run` prints the reason and fix and exits 2. | EV-1, EV-6, EV-5 | PASS |
| [R-3] X4 runs the same check on every cited run record at the head of the change (`range.head`, HEAD with no diff), in lint, gate and both hand-over checks; its Makefile-target and package-script checks read Makefile and package.json at that head. | EV-2, EV-3, EV-6, EV-5 | PASS |
| [R-4] package.json has `"test": "npm run build && bash scripts/run-tests.sh"`; scripts/run-tests.sh runs each given test file (default every scripts/*-test.ts, sorted) with `npx tsx`, one after another, prints `PASS <file> <seconds>s` or `FAIL <file> <seconds>s` per file and exits 1 when any failed; the CLAUDE.md Testing section names `npm test`. | EV-4, EV-6, EV-5 | PASS |
| [R-5] A `file:` URL (`file://...`) in a packet file is not a `file:` citation: the citation parser (src/pr/roles-parse.ts) skips it, so X1 never judges it; neither X1 nor X2 judges a citation inside the run output that `kg pr evidence sync` copies into the evidence file's test-result section (role test_result), because that text is written by the programs that ran, not by a person; a `file:` citation of a relative path elsewhere is unchanged. | EV-6 | PASS |
| [EV-1] Test cases in scripts/pr-evidence-test.ts: `kg pr evidence run` with `/tmp/x.sh`, `bash /abs/x.sh`, `bash ../outside/x.sh`, `make gate SCRIPT=/tmp/x.sh`, `node --import=/tmp/h.mjs x`, `sh -c 'bash /tmp/x.sh'`, `sh -c 'bash $HOME/x.sh'`, `sh -c 'cd ..; bash x.sh'`, `node dist/cli.js` (ignored), an uncommitted `bash scripts/new.sh` and a committed symbolic link to /tmp exits 2 with the reason, leaving no record and no output file; with the script committed it records; `make gate TEST=test/export_test.dart`, `sh -c 'echo a'`, `git diff origin/main` and a command writing to an ignored output path given as an option value still record, twice in a row; `splitCommand(quoteArg...)` returns the original words for bare, spaced and quoted arguments | run:r-b901d89d npx tsx scripts/pr-evidence-test.ts, exit 0 | PASS |
| [EV-2] Test cases in scripts/pr-lint-test.ts on records written straight to runs/<id>.json (captureRun now refuses them): an absolute command (the LOW-6 `/usr/bin/true` case flips to a violation), a path leaving the repository and a path through a committed symbolic link to /tmp fail X4 with the piece and reason in `kg pr lint --complete` and `kg pr gate`, and the same record gives the same X4 lines with and without an ignored file of that name on disk; a script deleted after the run is reported by E2; a committed relative script, a committed folder and `npx tsx <committed test>` give no X4 line; a project in a repository subfolder accepts `bash ../tools/x.sh` with tools committed and refuses a path above the top level; the other existing X4 cases still hold | run:r-d7360bf7 npx tsx scripts/pr-lint-test.ts, exit 0 | PASS |
| [EV-3] Test cases in scripts/pr-handover-test.ts: a hand-over folder whose shipped run has an absolute command fails X4 in `kg pr gate --packet-dir` and in `kg pr lint --packet-dir` | run:r-0b5b8810 npx tsx scripts/pr-handover-test.ts, exit 0 | PASS |
| [EV-4] scripts/run-tests-test.ts runs scripts/run-tests.sh on scripts/fixtures/runner-pass.ts and scripts/fixtures/runner-fail.ts: two lines, PASS and FAIL, both files run, exit 1; on the passing one alone, exit 0 | run:r-ede2da88 npx tsx scripts/run-tests-test.ts, exit 0 | PASS |
| [EV-6] Test cases for the code review findings, written failing first: in scripts/pr-evidence-test.ts `bash ev3.sh` and `node check.mjs` uncommitted, `npx tsx tmp/x.ts` with tmp/ ignored, `sh -c '$HOME/x.sh'`, `sh -c 'x;/tmp/y.sh'`, `env NODE_OPTIONS=--import=/tmp/h.mjs npm test`, `PYTHONPATH=src:/tmp/x make gate` and `node --import=file:///tmp/h.mjs x` are refused, `--coverage-path=coverage/lcov.info` (ignored) and `make build` with an ignored build folder on disk still record; in scripts/pr-lint-test.ts a record with an unsplittable command and one whose head is gone give one X4 line each, an ignored uncommitted symbolic link `link-out -> /tmp` on disk adds no X4 line, and a ledger of 50 runs lints with at most a fixed number of git processes for X4 (counted with a wrapper on PATH); run-tests-test runs the runner with a relative file argument from another folder; in scripts/pr-parse-test.ts a line holding a `file:///tmp/x` URL yields no citation and a `file:` citation of a relative path with a line number still does; in scripts/pr-lint-test.ts a run whose output tail prints a `file:` citation of a missing path gives no X1 line, while the same citation written in the evidence file's notes does | run:r-b901d89d npx tsx scripts/pr-evidence-test.ts, exit 0; run:r-d7360bf7 npx tsx scripts/pr-lint-test.ts, exit 0; run:r-ede2da88 npx tsx scripts/run-tests-test.ts, exit 0; run:r-c90650c1 npx tsx scripts/pr-parse-test.ts, exit 0 | PASS |
| [EV-5] `npm test` on this branch exits 0: every scripts/*-test.ts file passes | run:r-a42d8db8 npm test, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
## 3. Test Result
Diff hash: sha256:98b9d50085336fe9b4daa1f28e61a78b297b64ce3b7fc5dabf719e8ef2bbdb24 (base origin/feat/kg-goal-session-prime 5a0f4a069eceffa4282f68e436c3bac18ef4ae67, head 73998a3486f532c5bb2175be0ea0e862d21326bc)
- run:r-3b03b1c4 exit 0 at 2026-12-14T00:17:05.078Z: npm test
    PASS scripts/run-tests-test.ts 1s
    PASS scripts/self-heal-test.ts 1s
    PASS scripts/serve-noproject-test.ts 3s
    PASS scripts/session-test.ts 5s
    PASS scripts/step-beads-test.ts 3s
    PASS scripts/step-links-test.ts 2s
    PASS scripts/sync-base-test.ts 7s
    PASS scripts/sync-daemon-test.ts 2s
    PASS scripts/sync-dataloss-test.ts 4s
    PASS scripts/sync-defer-test.ts 7s
    PASS scripts/sync-gate-test.ts 1s
    PASS scripts/sync-idle-daemon-test.ts 6s
    PASS scripts/sync-rules-test.ts 3s
    PASS scripts/sync-visible-daemon-test.ts 5s
    PASS scripts/sync-visible-test.ts 2s
    PASS scripts/team-onboarding-test.ts 28s
    PASS scripts/team-sync-test.ts 15s
    PASS scripts/team-sync-visible-test.ts 4s
    PASS scripts/vector-reembed-test.ts 4s
    PASS scripts/workflow-hooks-test.ts 3s
- run:r-05e06283 exit 0 at 2026-12-14T00:24:06.219Z: npx tsx scripts/pr-evidence-test.ts
      ✅ the files table has one row per proof row and file
      ✅ the log row
      ✅ the EV row cites the file proof and stays PASS
      ✅ the test result section writes the file out
      ✅ a second sync changes nothing
      ✅ issue_show: an evidence section with one entry per distinct file
      ✅ issue_show (L10: with the absolute evidence folder): rows, kind, short sha256, size, replay steps and whether the copy is on this machine
      ✅ issue_show: no evidence key (and no failure) without a packet or a packet folder
      ✅ issue_show: a missing copy shows on_disk false
      ✅ M4: the dirty message names the paths and says to capture outside the work tree
      ✅ a dirty tree still attaches, records dirty and warns
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-njNVla/work
      ✅ after a commit the attached file no longer proves its row (tied to the diff hash at attach time)
      ✅ H1: attach a new capture after the commit
      ✅ H1: EV-1 lists only the new capture; a row not re-captured keeps its (now stale) file
      ✅ H1: detach drops the record and its copy
      ✅ detach refuses a run record and an unknown id (exit 2)
      ✅ M2: one shared path check accepts evidence/<name> and nothing else
    📊 Results: 92 passed, 0 failed
- run:r-c16a695e exit 0 at 2026-12-14T00:24:18.046Z: npx tsx scripts/pr-lint-test.ts
      ✅ a filled short packet: lint --complete has no violation (no C, E3, P3, X)
      ✅ a filled short packet: only the P4, step-sync, bead-read and bead-changed info lines remain
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b E1: an attached file missing from the evidence-files table
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b: after evidence sync the packet lints clean
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b E1: a hand-edited cell of the files table (and nothing else fires)
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b X3: a stored file edited after attach
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b X3: a stored file missing on this machine is an info line, not a violation
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-7kWUCt/work
      ✅ U6b E2: a stale attached file, with an attach fix
    📊 Results: 111 passed, 0 failed
- run:r-0205a1c5 exit 0 at 2026-12-14T00:25:08.861Z: npx tsx scripts/pr-handover-test.ts
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
      ✅ LOW-6: kg pr gate --packet-dir without --base: exit 2 and a usage line
      ✅ LOW-6: with --base it runs
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
      ✅ LOW-7: a symlinked file in the folder: refused, exit 2
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-KgNTp1/work
      ✅ LOW-7: a symlinked folder: refused, exit 2
      ✅ LOW-5: the job script parses (sh -n)
      ✅ LOW-5: set -f and a newline IFS around the folder loop
      ✅ LOW-5: a trailing slash of HANDOVER_DIR is stripped
      ✅ LOW-5: exit codes 2 and 4 stay distinct (not collapsed to 1)
      ✅ MED-3: the KG package path and a required KG_REF pin
      ✅ LOW-5: the doc says the job must be required (allow_failure, ci.skip)
      ✅ MED-2: the doc warns about secrets in ci/runs
    📊 Results: 75 passed, 0 failed
- run:r-396bd747 exit 0 at 2026-12-14T00:25:23.701Z: npx tsx scripts/run-tests-test.ts
      ✅ one PASS or FAIL line per file (two files, two lines)
      ✅ the failing file prints FAIL <file> <seconds>s
      ✅ the file after the failing one still runs and prints PASS <file> <seconds>s
      ✅ exit 1 when one file failed
      ✅ the passing file alone: PASS and exit 0
    📊 Results: 5 passed, 0 failed
- run:r-1ae3e97e exit 0 at 2026-12-14T00:44:56.466Z: npm test
    PASS scripts/run-tests-test.ts 2s
    PASS scripts/self-heal-test.ts 1s
    PASS scripts/serve-noproject-test.ts 2s
    PASS scripts/session-test.ts 6s
    PASS scripts/step-beads-test.ts 2s
    PASS scripts/step-links-test.ts 3s
    PASS scripts/sync-base-test.ts 7s
    PASS scripts/sync-daemon-test.ts 2s
    PASS scripts/sync-dataloss-test.ts 4s
    PASS scripts/sync-defer-test.ts 7s
    PASS scripts/sync-gate-test.ts 1s
    PASS scripts/sync-idle-daemon-test.ts 6s
    PASS scripts/sync-rules-test.ts 3s
    PASS scripts/sync-visible-daemon-test.ts 4s
    PASS scripts/sync-visible-test.ts 3s
    PASS scripts/team-onboarding-test.ts 27s
    PASS scripts/team-sync-test.ts 15s
    PASS scripts/team-sync-visible-test.ts 4s
    PASS scripts/vector-reembed-test.ts 4s
    PASS scripts/workflow-hooks-test.ts 3s
- run:r-c67097b4 exit 0 at 2026-12-14T01:34:54.253Z: npx tsx scripts/pr-evidence-test.ts
      ✅ the files table has one row per proof row and file
      ✅ the log row
      ✅ the EV row cites the file proof and stays PASS
      ✅ the test result section writes the file out
      ✅ a second sync changes nothing
      ✅ issue_show: an evidence section with one entry per distinct file
      ✅ issue_show (L10: with the absolute evidence folder): rows, kind, short sha256, size, replay steps and whether the copy is on this machine
      ✅ issue_show: no evidence key (and no failure) without a packet or a packet folder
      ✅ issue_show: a missing copy shows on_disk false
      ✅ M4: the dirty message names the paths and says to capture outside the work tree
      ✅ a dirty tree still attaches, records dirty and warns
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-HJP136/work
      ✅ after a commit the attached file no longer proves its row (tied to the diff hash at attach time)
      ✅ H1: attach a new capture after the commit
      ✅ H1: EV-1 lists only the new capture; a row not re-captured keeps its (now stale) file
      ✅ H1: detach drops the record and its copy
      ✅ detach refuses a run record and an unknown id (exit 2)
      ✅ M2: one shared path check accepts evidence/<name> and nothing else
    📊 Results: 104 passed, 0 failed
- run:r-4247f9b9 exit 0 at 2026-12-14T01:35:52.324Z: npx tsx scripts/pr-lint-test.ts
      ✅ a filled short packet: lint --complete has no violation (no C, E3, P3, X)
      ✅ a filled short packet: only the P4, step-sync, bead-read and bead-changed info lines remain
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b E1: an attached file missing from the evidence-files table
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b: after evidence sync the packet lints clean
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b E1: a hand-edited cell of the files table (and nothing else fires)
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b X3: a stored file edited after attach
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b X3: a stored file missing on this machine is an info line, not a violation
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-w9yaeu/work
      ✅ U6b E2: a stale attached file, with an attach fix
    📊 Results: 115 passed, 0 failed
- run:r-00df3f6d exit 0 at 2026-12-14T01:41:01.913Z: npx tsx scripts/pr-handover-test.ts
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
      ✅ LOW-6: kg pr gate --packet-dir without --base: exit 2 and a usage line
      ✅ LOW-6: with --base it runs
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
      ✅ LOW-7: a symlinked file in the folder: refused, exit 2
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-5lxsBy/work
      ✅ LOW-7: a symlinked folder: refused, exit 2
      ✅ LOW-5: the job script parses (sh -n)
      ✅ LOW-5: set -f and a newline IFS around the folder loop
      ✅ LOW-5: a trailing slash of HANDOVER_DIR is stripped
      ✅ LOW-5: exit codes 2 and 4 stay distinct (not collapsed to 1)
      ✅ MED-3: the KG package path and a required KG_REF pin
      ✅ LOW-5: the doc says the job must be required (allow_failure, ci.skip)
      ✅ MED-2: the doc warns about secrets in ci/runs
    📊 Results: 75 passed, 0 failed
- run:r-98b610c2 exit 0 at 2026-12-14T01:42:23.083Z: npx tsx scripts/run-tests-test.ts
      ✅ one PASS or FAIL line per file (two files, two lines)
      ✅ the failing file prints FAIL <file> <seconds>s
      ✅ the file after the failing one still runs and prints PASS <file> <seconds>s
      ✅ exit 1 when one file failed
      ✅ the passing file alone: PASS and exit 0
      ✅ a relative file argument from another folder runs
    📊 Results: 6 passed, 0 failed
- run:r-3ff72e33 exit 0 at 2026-12-14T01:42:26.651Z: npx tsx scripts/pr-parse-test.ts
      ✅ a ticked task
      ✅ a heading inside a fenced block is not a heading
      ✅ splitRow honours \|
      ✅ test citation with a name holding spaces, attributed to its item
      ✅ file citation with a line
      ✅ a file:// URL is not a file: citation; file:src/a.ts:3 still is
      ✅ skeleton of EPIC: 8 sections, no items
      ✅ skeleton of OUTPUT: 5 sections, no items
      ✅ skeleton of TODO: 2 sections, no items
      ✅ skeleton of EVIDENCE: 6 sections, no items
      ✅ skeleton writes the table header and separator
      ✅ skeleton has no example text
      ✅ a repeating heading is written once with n=1 and the title
      ✅ items render and parse back
      ✅ formatItem: an unchecked item without refs
      ✅ tableRow escapes |
      ✅ repeating sections render with their parts
      ✅ epicText: title line, blank line, description
    📊 Results: 38 passed, 0 failed
- run:r-a42d8db8 exit 0 at 2026-12-14T01:56:34.589Z: npm test
    PASS scripts/run-tests-test.ts 4s
    PASS scripts/self-heal-test.ts 1s
    PASS scripts/serve-noproject-test.ts 3s
    PASS scripts/session-test.ts 10s
    PASS scripts/step-beads-test.ts 3s
    PASS scripts/step-links-test.ts 16s
    PASS scripts/sync-base-test.ts 39s
    PASS scripts/sync-daemon-test.ts 2s
    PASS scripts/sync-dataloss-test.ts 5s
    PASS scripts/sync-defer-test.ts 7s
    PASS scripts/sync-gate-test.ts 2s
    PASS scripts/sync-idle-daemon-test.ts 6s
    PASS scripts/sync-rules-test.ts 4s
    PASS scripts/sync-visible-daemon-test.ts 9s
    PASS scripts/sync-visible-test.ts 7s
    PASS scripts/team-onboarding-test.ts 114s
    PASS scripts/team-sync-test.ts 72s
    PASS scripts/team-sync-visible-test.ts 20s
    PASS scripts/vector-reembed-test.ts 10s
    PASS scripts/workflow-hooks-test.ts 32s
- run:r-b901d89d exit 0 at 2026-12-14T02:26:30.462Z: npx tsx scripts/pr-evidence-test.ts
      ✅ the files table has one row per proof row and file
      ✅ the log row
      ✅ the EV row cites the file proof and stays PASS
      ✅ the test result section writes the file out
      ✅ a second sync changes nothing
      ✅ issue_show: an evidence section with one entry per distinct file
      ✅ issue_show (L10: with the absolute evidence folder): rows, kind, short sha256, size, replay steps and whether the copy is on this machine
      ✅ issue_show: no evidence key (and no failure) without a packet or a packet folder
      ✅ issue_show: a missing copy shows on_disk false
      ✅ M4: the dirty message names the paths and says to capture outside the work tree
      ✅ a dirty tree still attaches, records dirty and warns
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-Xe5oPE/work
      ✅ after a commit the attached file no longer proves its row (tied to the diff hash at attach time)
      ✅ H1: attach a new capture after the commit
      ✅ H1: EV-1 lists only the new capture; a row not re-captured keeps its (now stale) file
      ✅ H1: detach drops the record and its copy
      ✅ detach refuses a run record and an unknown id (exit 2)
      ✅ M2: one shared path check accepts evidence/<name> and nothing else
    📊 Results: 104 passed, 0 failed
- run:r-d7360bf7 exit 0 at 2026-12-14T02:27:27.489Z: npx tsx scripts/pr-lint-test.ts
      ✅ a filled short packet: lint --complete has no violation (no C, E3, P3, X)
      ✅ a filled short packet: only the P4, step-sync, bead-read and bead-changed info lines remain
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b E1: an attached file missing from the evidence-files table
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b: after evidence sync the packet lints clean
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b E1: a hand-edited cell of the files table (and nothing else fires)
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b X3: a stored file edited after attach
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b X3: a stored file missing on this machine is an info line, not a violation
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-fx-4TMhA2/work
      ✅ U6b E2: a stale attached file, with an attach fix
    📊 Results: 118 passed, 0 failed
- run:r-0b5b8810 exit 0 at 2026-12-14T02:34:12.726Z: npx tsx scripts/pr-handover-test.ts
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
      ✅ LOW-6: kg pr gate --packet-dir without --base: exit 2 and a usage line
      ✅ LOW-6: with --base it runs
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
      ✅ LOW-7: a symlinked file in the folder: refused, exit 2
    [knowledge-graph] Discovered project "fixture" at /private/var/folders/tp/_nwnb5yx4lj3qw9g9vj3h54j_s_qkn/T/kg-pr-ho-e5-UYhO9L/work
      ✅ LOW-7: a symlinked folder: refused, exit 2
      ✅ LOW-5: the job script parses (sh -n)
      ✅ LOW-5: set -f and a newline IFS around the folder loop
      ✅ LOW-5: a trailing slash of HANDOVER_DIR is stripped
      ✅ LOW-5: exit codes 2 and 4 stay distinct (not collapsed to 1)
      ✅ MED-3: the KG package path and a required KG_REF pin
      ✅ LOW-5: the doc says the job must be required (allow_failure, ci.skip)
      ✅ MED-2: the doc warns about secrets in ci/runs
    📊 Results: 75 passed, 0 failed
- run:r-ede2da88 exit 0 at 2026-12-14T02:35:52.425Z: npx tsx scripts/run-tests-test.ts
      ✅ one PASS or FAIL line per file (two files, two lines)
      ✅ the failing file prints FAIL <file> <seconds>s
      ✅ the file after the failing one still runs and prints PASS <file> <seconds>s
      ✅ exit 1 when one file failed
      ✅ the passing file alone: PASS and exit 0
      ✅ a relative file argument from another folder runs
    📊 Results: 6 passed, 0 failed
- run:r-c90650c1 exit 0 at 2026-12-14T02:35:56.608Z: npx tsx scripts/pr-parse-test.ts
      ✅ a ticked task
      ✅ a heading inside a fenced block is not a heading
      ✅ splitRow honours \|
      ✅ test citation with a name holding spaces, attributed to its item
      ✅ file citation with a line
      ✅ a file:// URL is not a file: citation; file:src/a.ts:3 still is
      ✅ skeleton of EPIC: 8 sections, no items
      ✅ skeleton of OUTPUT: 5 sections, no items
      ✅ skeleton of TODO: 2 sections, no items
      ✅ skeleton of EVIDENCE: 6 sections, no items
      ✅ skeleton writes the table header and separator
      ✅ skeleton has no example text
      ✅ a repeating heading is written once with n=1 and the title
      ✅ items render and parse back
      ✅ formatItem: an unchecked item without refs
      ✅ tableRow escapes |
      ✅ repeating sections render with their parts
      ✅ epicText: title line, blank line, description
    📊 Results: 38 passed, 0 failed
## 4. Reproduce Failure
None.
## 5. Notes
None.
