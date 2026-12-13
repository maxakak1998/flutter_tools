# Evidence
## 1. Summary
- PR: fix/committed-proof-commands
- Commit: 5a0f4a069eceffa4282f68e436c3bac18ef4ae67
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] One module judges a command's path words (the Epic's Terms) in two modes: the lint mode fails a machine path, including one reached through a symbolic link committed at the given head; the record mode does the same against HEAD and also fails a file reference that is not in HEAD or whose real path on disk leaves the top-level folder; anything else is an argument and passes. Each failure gives the piece, the reason (`machine path`, `leads through a symbolic link`, `not committed at HEAD <sha7>`) and the fix. `npm test`, `pnpm test` and `yarn test` count as the package script `test`. | EV-1, EV-2, EV-5 | NOT_PROVEN |
| [R-2] captureRun runs the check against HEAD before it starts the command; a failure records nothing (no record, no output file) and `kg pr evidence run` prints the reason and fix and exits 2. | EV-1, EV-5 | NOT_PROVEN |
| [R-3] X4 runs the same check on every cited run record at the head of the change (`range.head`, HEAD with no diff), in lint, gate and both hand-over checks; its Makefile-target and package-script checks read Makefile and package.json at that head. | EV-2, EV-3, EV-5 | NOT_PROVEN |
| [R-4] package.json has `"test": "npm run build && bash scripts/run-tests.sh"`; scripts/run-tests.sh runs each given test file (default every scripts/*-test.ts, sorted) with `npx tsx`, one after another, prints `PASS <file> <seconds>s` or `FAIL <file> <seconds>s` per file and exits 1 when any failed; the CLAUDE.md Testing section names `npm test`. | EV-4, EV-5 | NOT_PROVEN |
| [EV-1] Test cases in scripts/pr-evidence-test.ts: `kg pr evidence run` with `/tmp/x.sh`, `bash /abs/x.sh`, `bash ../outside/x.sh`, `make gate SCRIPT=/tmp/x.sh`, `node --import=/tmp/h.mjs x`, `sh -c 'bash /tmp/x.sh'`, `sh -c 'bash $HOME/x.sh'`, `sh -c 'cd ..; bash x.sh'`, `node dist/cli.js` (ignored), an uncommitted `bash scripts/new.sh` and a committed symbolic link to /tmp exits 2 with the reason, leaving no record and no output file; with the script committed it records; `make gate TEST=test/export_test.dart`, `sh -c 'echo a'`, `git diff origin/main` and a command writing to an ignored output path given as an option value still record, twice in a row; `splitCommand(quoteArg...)` returns the original words for bare, spaced and quoted arguments |  | NOT_PROVEN |
| [EV-2] Test cases in scripts/pr-lint-test.ts on records written straight to runs/<id>.json (captureRun now refuses them): an absolute command (the LOW-6 `/usr/bin/true` case flips to a violation), a path leaving the repository and a path through a committed symbolic link to /tmp fail X4 with the piece and reason in `kg pr lint --complete` and `kg pr gate`, and the same record gives the same X4 lines with and without an ignored file of that name on disk; a script deleted after the run is reported by E2; a committed relative script, a committed folder and `npx tsx <committed test>` give no X4 line; a project in a repository subfolder accepts `bash ../tools/x.sh` with tools committed and refuses a path above the top level; the other existing X4 cases still hold |  | NOT_PROVEN |
| [EV-3] Test cases in scripts/pr-handover-test.ts: a hand-over folder whose shipped run has an absolute command fails X4 in `kg pr gate --packet-dir` and in `kg pr lint --packet-dir` |  | NOT_PROVEN |
| [EV-4] scripts/run-tests-test.ts runs scripts/run-tests.sh on scripts/fixtures/runner-pass.ts and scripts/fixtures/runner-fail.ts: two lines, PASS and FAIL, both files run, exit 1; on the passing one alone, exit 0 |  | NOT_PROVEN |
| [EV-5] `npm test` on this branch exits 0: every scripts/*-test.ts file passes |  | NOT_PROVEN |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
## 3. Test Result
Diff hash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 (base origin/feat/kg-goal-session-prime 5a0f4a069eceffa4282f68e436c3bac18ef4ae67, head 5a0f4a069eceffa4282f68e436c3bac18ef4ae67)
## 4. Reproduce Failure
None.
## 5. Notes
None.
