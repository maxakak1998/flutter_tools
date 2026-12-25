# Evidence
## 1. Summary
- PR: refactor/split-pr-cli
- Commit: 13a9c911fcd01ddd00389e33a41f064e0d13257a
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] Before the first move, a record lists each open pull request and worktree branch that is not merged and edits `src/pr/cli.ts`, with its diff of that file, and lists each command and helper of the file as it is then with its target file. The record shows one such branch and no other: `fix/approvals-one-switch` at ce7fc0d, which changes one line (the `--review takes agent` usage error of `kg change new`, line 479 on cbc7be7). That packet merges after this one and puts its change in `src/pr/commands/packet.ts`; its own check of that message fails if the line is lost. | EV-1 | PASS |
| [R-2] Each command and helper sits in the file of the table above (or where BR-1 and BR-3 place a new one); `src/pr/cli.ts` holds no handler, no help line and no helper beyond the list in Expected Behavior. | EV-2 | PASS |
| [R-3] The lines of the old file and the lines of the new files are the same, apart from import lines, comments about the old place, code indentation, the word `export` and the lines that wrap a group or join the tables; no helper body is there twice. | EV-3, EV-4 | PASS |
| [R-4] The printed text and the exit code of each command name with `--help` and without options, and of `kg change`, `kg pr` and `kg settings` alone, with `--help` and with an unknown name, are byte-equal before and after; both runs happen in an empty throwaway folder outside any project. | EV-3, EV-4, EV-5, EV-12, EV-13, EV-14 | PASS |
| [R-5] The full suite passes; the only test files the change edits are the ones that read the source by its path, and each edited test fails when a line it forbids is put into a file of `src/pr/commands/` as a trial. | EV-6, EV-7, EV-8, EV-10, EV-12 | PASS |
| [R-6] `docs/architect/M10-pr-packet/module.yaml` owns the new folder with one line, its README names it, and `kg change modules --check` passes on a newly made import graph with no edit of a `contract.yaml` or of the boundaries baseline. | EV-9, EV-10 | PASS |
| [R-7] `docs/key-files.md`, `docs/testing.md`, `docs/mcp-server.md`, `.claude/rules/pr-flow.md` and `.claude/rules/links-push.md` name the new home of what they describe; `docs/key-files.md` has one row for the folder with its groups, and its row for `src/pr/cli.ts` says routing table. The comments in `src/approvals/cli.ts` and `src/pr/bead-write.ts` that name the old place follow. | EV-10 | PASS |
| [R-8] A trial edit that adds an option to `kg change evidence` and one that adds an option to `kg change lint` change one file each, not the same one and not `src/pr/cli.ts`. | EV-11 | PASS |
| [EV-1] Capture made before the first move: the open pull requests, the worktree branches that are not merged with their changes to `src/pr/cli.ts` (the diff of the file of each such branch: exactly `fix/approvals-one-switch` with its one line), and the list of commands and helpers with their target files (attached file) | attached:r-1e06bb2d evidence/d80468a4-ev1.txt, exit 0 | PASS |
| [EV-2] Capture on the final code: the sums of E-4 for both tables; each helper with the file that defines it (one each) and the files that use it, against the table; the text of `src/pr/cli.ts`; and a search for imports of `cli.js` in `src/pr/commands/` with no hit (attached file) | attached:r-ca03084a evidence/84a30d6e-ev2.txt, exit 0 | PASS |
| [EV-3] Capture of the line comparison of the old file at the merge base with the new files (`moved-lines.sh`): it counts repeated lines, so a helper that is there twice shows; each line left over is one of the kinds R-3 allows, with a note per kind (attached file) | attached:r-652d5f70 evidence/36ec9c75-ev3.txt, exit 0 | PASS |
| [EV-4] Capture of the texts and exit codes before (the build of the merge base) and after (`usage-text.sh`, which makes the throwaway folder itself), and their empty comparison (attached file) | attached:r-84a4f6aa evidence/22aace87-ev4.txt, exit 0 | PASS |
| [EV-5] `npx tsx scripts/pr-cli-test.ts` passes, file unchanged | run:r-ab93bf4e npx tsx scripts/pr-cli-test.ts, exit 0 | PASS |
| [EV-6] `npx tsx scripts/pr-runner-test.ts` passes | run:r-1687046f npx tsx scripts/pr-runner-test.ts, exit 0 | PASS |
| [EV-7] `npx tsx scripts/coverage-close-test.ts` passes | run:r-47dd08c1 npx tsx scripts/coverage-close-test.ts, exit 0 | PASS |
| [EV-8] Capture of the two trials: a file in `src/pr/commands/` that imports `child_process` makes `scripts/pr-runner-test.ts` fail, and a request that names `issue_close` in the coverage file makes `scripts/coverage-close-test.ts` fail; a test edited later under BR-8 gets its own trial; each trial is undone (attached file) | attached:r-e133fac8 evidence/ecc1a950-ev8.txt, exit 0 | PASS |
| [EV-9] `npm run arch:check` passes on the final build; it first makes the import graph new from the code, then runs `kg change modules --check` on it | run:r-a395703f npm run arch:check, exit 0 | PASS |
| [EV-10] Capture of the names of all files changed against the merge base, with the diff of `docs/architect` and of the test files, and the search for `src/pr/cli.ts` in `docs/*.md`, `docs/architect`, `.claude/rules`, `skills` and the comments of `src`: each remaining hit has its reason, and none gives the file as the home of a moved command (attached file) | attached:r-15144d40 evidence/76d6a98e-ev10.txt, exit 0; attached:r-4cc0efa8 evidence/52112fee-ev10.txt, exit 0 | PASS |
| [EV-11] Capture of the two trial edits of R-8 with the files each changed; both are undone (attached file) | attached:r-1af4d9e8 evidence/9db208db-ev11.txt, exit 0 | PASS |
| [EV-12] Capture of the CI suite result of the pull request, green on the final commit; it runs the test files that call the commands, among them `scripts/pr-lint-test.ts`, `scripts/pr-gate-test.ts`, `scripts/pr-evidence-test.ts`, `scripts/pr-export-test.ts`, `scripts/pr-packet-test.ts`, `scripts/pr-modules-test.ts`, `scripts/pr-review-converge-test.ts` and `scripts/approvals-gate-test.ts` (attached file) | attached:r-ca9069e8 evidence/fa335720-ev12.txt, exit 0 | PASS |
| [EV-13] `npx tsx scripts/pr-packet-test.ts` passes, file unchanged | run:r-7d5019a8 npx tsx scripts/pr-packet-test.ts, exit 0 | PASS |
| [EV-14] `npx tsx scripts/pr-gate-test.ts` passes, file unchanged | run:r-04b779ef npx tsx scripts/pr-gate-test.ts, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-8 | evidence/ecc1a950-ev8.txt | log | ecc1a950adf6 | add src/pr/commands/zz-trial.ts importing child_process, run npx tsx scripts/pr-runner-test.ts C; append a request naming issue_close to src/pr/commands/coverage.ts, run npx tsx scripts/coverage-close-test.ts C; undo both |
| EV-11 | evidence/9db208db-ev11.txt | log | 9db208dbbff1 | add an option to kg change evidence sync, git diff --name-only, undo; the same for kg change lint |
| EV-2 | evidence/84a30d6e-ev2.txt | log | 84a30d6e478f | npm run build; node ~/.claude/handoffs/knowledge-graph/split-pr-cli/ev2.cjs <package dir>; grep imports of cli.js in src/pr/commands; cat src/pr/cli.ts |
| EV-3 | evidence/36ec9c75-ev3.txt | log | 36ec9c75de66 | git show <merge base>:knowledge-graph/src/pr/cli.ts > old-cli.ts; bash moved-lines.sh old-cli.ts <package>/src/pr |
| EV-4 | evidence/22aace87-ev4.txt | log | 22aace872c43 | build the merge base and the head; bash usage-text.sh <dist/cli.js> before.txt\|after.txt; diff |
| EV-10 | evidence/76d6a98e-ev10.txt | log | 76d6a98ef36a | git diff --name-only <merge base>..HEAD; git diff -- docs/architect scripts; grep -rn src/pr/cli.ts in docs, rules, skills, src |
| EV-1 | evidence/d80468a4-ev1.txt | log | d80468a49da0 | gh pr list --state open; for each worktree branch not merged: git diff --numstat origin/main...<branch> -- knowledge-graph/src/pr/cli.ts; read src/pr/cli.ts for the command and helper list (capture of the start state, content unchanged) |
| EV-12 | evidence/fa335720-ev12.txt | log | fa335720325e | gh run view 51666171682 --json workflowName,headSha,status,conclusion; gh run view 51666171682 --log, keep the PASS/FAIL lines |
| EV-10 | evidence/52112fee-ev10.txt | log | 52112feefdf1 | git diff --name-only <merge base>..HEAD; git diff -- docs/architect scripts; grep -rn src/pr/cli.ts in docs, rules, skills, src |
## 3. Test Result
Diff hash: sha256:2391e1acf2829e2f6ea7cf6536691620f46393f46b61e35c142cdc24f1b55130 (base origin/main cbc7be7fd3d61e02f0c39aceafdc0acb869a7160, head 13a9c911fcd01ddd00389e33a41f064e0d13257a)
- run:r-a395703f exit 0 at 2026-12-24T20:46:50.385Z: npm run arch:check
    > knowledge-graph-mcp@1.0.0 arch:check
    > npm run arch:graph && node dist/cli.js change modules --check
    > knowledge-graph-mcp@1.0.0 arch:graph
    > tsx scripts/import-graph.ts
    import graph: 182 files -> .knowledge-graph/cache/import-graph.json
    info: boundaries: 26 faults accepted by the baseline
    ok: 16 changed source files, each owned by one module; module dependencies match the docs
- attached:r-e133fac8 exit 0 at 2026-12-24T20:48:01.372Z: evidence/ecc1a950-ev8.txt (log, ecc1a950adf6)
    steps: add src/pr/commands/zz-trial.ts importing child_process, run npx tsx scripts/pr-runner-test.ts C; append a request naming issue_close to src/pr/commands/coverage.ts, run npx tsx scripts/coverage-close-test.ts C; undo both
- attached:r-1af4d9e8 exit 0 at 2026-12-24T20:48:10.347Z: evidence/9db208db-ev11.txt (log, 9db208dbbff1)
    steps: add an option to kg change evidence sync, git diff --name-only, undo; the same for kg change lint
- attached:r-ca03084a exit 0 at 2026-12-24T20:50:58.631Z: evidence/84a30d6e-ev2.txt (log, 84a30d6e478f)
    steps: npm run build; node ~/.claude/handoffs/knowledge-graph/split-pr-cli/ev2.cjs <package dir>; grep imports of cli.js in src/pr/commands; cat src/pr/cli.ts
- attached:r-652d5f70 exit 0 at 2026-12-24T20:51:01.489Z: evidence/36ec9c75-ev3.txt (log, 36ec9c75de66)
    steps: git show <merge base>:knowledge-graph/src/pr/cli.ts > old-cli.ts; bash moved-lines.sh old-cli.ts <package>/src/pr
- attached:r-84a4f6aa exit 0 at 2026-12-24T20:51:04.378Z: evidence/22aace87-ev4.txt (log, 1ba7a7d4b4cc)
    steps: build the merge base and the head; bash usage-text.sh <dist/cli.js> before.txt|after.txt; diff
- attached:r-15144d40 exit 0 at 2026-12-24T20:51:06.558Z: evidence/76d6a98e-ev10.txt (log, 76d6a98ef36a)
    steps: git diff --name-only <merge base>..HEAD; git diff -- docs/architect scripts; grep -rn src/pr/cli.ts in docs, rules, skills, src
- run:r-ab93bf4e exit 0 at 2026-12-24T20:51:09.601Z: npx tsx scripts/pr-cli-test.ts
      ✅ kg change epic review --help changes no file (no packet, no daemon files)
      ✅ kg change evidence run --help prints its usage on stdout and exits 0
      ✅ kg change evidence run --help changes no file (no packet, no daemon files)
      ✅ kg change evidence attach --help prints its usage on stdout and exits 0
      ✅ kg change evidence attach --help changes no file (no packet, no daemon files)
      ✅ kg change bead write --help prints its usage on stdout and exits 0
      ✅ kg change bead write --help changes no file (no packet, no daemon files)
      ✅ kg change bead refresh --help prints its usage on stdout and exits 0
      ✅ kg change bead refresh --help changes no file (no packet, no daemon files)
      ✅ kg change todo sync --help prints its usage on stdout and exits 0
      ✅ kg change todo sync --help changes no file (no packet, no daemon files)
      ✅ kg change templates show --help prints its usage on stdout and exits 0
      ✅ kg change templates show --help changes no file (no packet, no daemon files)
      ✅ kg change templates init --help prints its usage on stdout and exits 0
      ✅ kg change templates init --help changes no file (no packet, no daemon files)
      ✅ kg change new <slug> --bead B --help still prints the usage of new
      ✅ a --help after -- belongs to the command, not to kg
      ✅ serve:PORT parsing is unchanged for other commands
    📊 Results: 79 passed, 0 failed
- run:r-1687046f exit 0 at 2026-12-24T20:51:53.179Z: npx tsx scripts/pr-runner-test.ts
      ✅ E-4: Epic reviewer model 5 refused with layer and fix
      ✅ E-4: output reviewer model 5 refused
      ✅ E-4: 5 from KG_SETTINGS names the variable
      ✅ a hidden user-file reviewer model is not refused
      ✅ E-5: validator model "" refused
      ✅ E-5: validator model "" from KG_SETTINGS
      ✅ E-5: validator model 5 refused
      ✅ E-5: validator model 5 from KG_SETTINGS
      ✅ E-5: validator model sonnet is allowed
      ✅ SEALED_RUNNER_KEYS is budget_usd only
      ✅ E-6: an old runners.claude.model is renamed, never refused
      ✅ E-6: the validation starts with sonnet, both reviews with opus
      ✅ E-6: runners.claude.args is still refused
      ✅ budget_usd may stay
      ✅ E-9: --runner codex for the validation names pr.code_validator.runner
      ✅ E-9: --runner mine for the Epic review names pr.epic_reviewer.runner
      ✅ a setting names the role key in its fix
      ✅ launcherReport prints Runner epic_reviewer, output_reviewer and code_validator
    📊 Results: 75 passed, 0 failed
- run:r-47dd08c1 exit 0 at 2026-12-24T20:52:30.705Z: npx tsx scripts/coverage-close-test.ts
      ✅ the record file is coverage-<hash16>.json
      ✅ the next: line names the umbrella and the first 12 hex characters of the record hash
      ✅ a fail: exit 1, no next: line
      ✅ a re-review: the earlier findings and the changes are in the folder, the answer is shown
      ✅ R-2, R-3: --answer P1 after the umbrella text changed: exit 2, no start, no earlier finding to answer
      ✅ R-2: the run without answers is a re-review with EPIC_CHANGES.md
      ✅ an error run: exit 4, the record keeps the error, no next: line
      ✅ pr.output_reviewer.model sonnet refuses the coverage review before any start
    📋 Part C: no close call, and the three texts (T-4.1, R-11, R-12)
      ✅ R-11: src/pr/coverage.ts and the coverage command call no issue_close or issue_update and import neither close-gate nor tools/issue
      ✅ R-11: the next: message string is no call (the pattern looks for a daemon request, not the bare word)
      ✅ R-11: the pattern does match a request naming the method and an import of tools/issue
      ✅ R-12: skills/kg-work/SKILL.md: the umbrella row names kg change coverage review before the consent line
      ✅ R-12: .claude/skills/kg-work/SKILL.md: the umbrella row names kg change coverage review before the consent line
      ✅ R-12: the issue_close description sends an umbrella to kg change coverage review before the consent
      ✅ R-5: the issue_close description: merged_change needs no consent, no_packet_reason needs the person's consent
      ✅ R-4: the docs/cli.md coverage row names the capture command with workflowName
    59 passed, 0 failed
- run:r-7d5019a8 exit 0 at 2026-12-24T20:53:14.132Z: npx tsx scripts/pr-packet-test.ts
      ✅ with every file
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-RPp95B/work
      ✅ an old hotfix packet opens as full, with the info line
      ✅ rebind --full is gone: usage error
      ✅ diff-hash prints the hash; base and head on stderr
      ✅ the same hash from the lib/ subfolder
      ✅ modules --diff maps the changed path to its module
      ✅ modules --paths text output
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-rwhO2z/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-rwhO2z/work
      ✅ status: every slot ok for the good packet
      ✅ status --json: an emptied file is missing
      ✅ status exits 1 when a slot has problems
      ✅ items: kg change new exits 0
      ✅ items: the fixture Epic has criteria
      ✅ items: one entry per criterion, in Epic order
      ✅ items: each value is the sha256 of the criterion text
      ✅ LOW-5: --packet ../../x is refused as a bad id
    📊 Results: 63 passed, 0 failed
- run:r-04b779ef exit 0 at 2026-12-24T20:54:57.131Z: npx tsx scripts/pr-gate-test.ts
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: packetHash is stable for a packet without modules.md
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: a packet with modules.md hashes differently
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: a verdict edit changes the hash
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: removing modules.md gives back the old hash (a packet without the file hashes as before)
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: with a current record and a current validation the gate passes
      ✅ R-8: a validation recorded before a verdict edit fails its packet-hash rule (V2)
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
    [knowledge-graph] Discovered project "fixture" at $TMPDIR/kg-pr-fx-sWmieP/work
      ✅ R-8: an urgent packet with a current review passes (urgent packets get the same J rules)
      ✅ R-8: a person review recorded before a verdict edit is stale (U2)
      ✅ BR-12: an urgent packet with no verdict gets J1 at the gate
      ✅ R-4: the gate stops with J1 when a touched module has no verdict
    📊 Results: 45 passed, 0 failed
- attached:r-1e06bb2d exit 0 at 2026-12-24T20:58:34.307Z: evidence/d80468a4-ev1.txt (log, 1b9802550de2)
    steps: gh pr list --state open; for each worktree branch not merged: git diff --numstat origin/main...<branch> -- knowledge-graph/src/pr/cli.ts; read src/pr/cli.ts for the command and helper list (capture of the start state, content unchanged)
- attached:r-ca9069e8 exit 0 at 2026-12-24T21:13:24.861Z: evidence/fa335720-ev12.txt (log, bb09b6b8d669)
    steps: gh run view 51666171682 --json workflowName,headSha,status,conclusion; gh run view 51666171682 --log, keep the PASS/FAIL lines
- attached:r-4cc0efa8 exit 0 at 2026-12-24T21:24:17.980Z: evidence/52112fee-ev10.txt (log, 52112feefdf1)
    steps: git diff --name-only <merge base>..HEAD; git diff -- docs/architect scripts; grep -rn src/pr/cli.ts in docs, rules, skills, src
- earlier: 6 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
