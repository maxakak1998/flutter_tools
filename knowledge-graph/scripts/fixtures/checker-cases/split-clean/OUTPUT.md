# Output
## Expected Behavior
- This is a refactor. It corrects no fault, so no row asks for a failing run on the old code; the proof is that texts, exit codes, moved lines and tests are the same before and after.
- `src/pr/commands/` holds `shared.ts` and one file per group: `setup.ts`, `packet.ts`, `status.ts`, `bead.ts`, `tasks.ts`, `evidence.ts`, `modules.ts`, `checks.ts`, `reviews.ts`, `coverage.ts`, `handover.ts`, `settings.ts`. Each group file exports `commands` (command name to handler) and `usage` (command name to help line), the same two shapes that `src/pr/cli.ts` holds today.
- `src/pr/cli.ts` imports the group files, joins their `commands` and `usage` into the tables of `kg change` and `kg settings` with one entry per group, joins the approval commands as today, and keeps `usage` (the printed command list) and `runPrCli`. It passes on the names other files import from it today (`EXIT`, `UsageError`, `out`, `err`, `parseFlags`, `startDir` and any other exported name), so `src/links/cli.ts`, `src/promises-cli.ts` and the tests keep their imports.
- Command file to commands, by name:

| File | Commands | Helpers that only it uses |
|---|---|---|
| `setup.ts` | setup, templates | none |
| `packet.ts` | new, rebind, abandon | `newHintOptions`, `dropRefusal` |
| `status.ts` | status, list | none |
| `bead.ts` | bead | none |
| `tasks.ts` | todo, tick | none |
| `evidence.ts` | evidence | `openChecked` |
| `modules.ts` | modules, diff-hash | `targetOf` |
| `checks.ts` | lint, gate, validate | `hookStartDir` |
| `reviews.ts` | epic, output | `beadEpicText`, `urgentReviewNote`, `rulingDecisions`, `runReviewCommand`, `reviewEpic`, `reviewOutput` |
| `coverage.ts` | coverage | `COVERAGE_USAGE`, `coverageCommand`, `coverageNew` |
| `handover.ts` | export, review, stamp, feedback | none |
| `settings.ts` | `kg settings` show, set, unset | `settingsTarget`, `valueAt` |
| `shared.ts` | none | helpers of two or more files: `EXIT`, `out`, `err`, `startDir`, `UsageError`, the flag types, `parseFlags`, `ProjectContext`, `loadProjectSettings`, `requireAdopted`, `open`, `openParsed`, `stepsAfter`, `rootSessionOf`, `readTextFile`, `takeAnswers`, `Handler` |

- The table was measured on commit cbc7be7. Where main has moved on, the rules of the Epic (BR-1, BR-3) place a new command or helper, and the task file names it under Problems.
- Two tests read the source by its path and are edited: Part C of `scripts/coverage-close-test.ts` reads `src/pr/commands/coverage.ts` (the whole file, imports included), and Part C of `scripts/pr-runner-test.ts` also lists the files of `src/pr/commands/`. A test another packet adds that does the same is edited the same way and named under Problems.
## Expected Development Workflow
- One commit per command file, so that each diff is one move. After each commit `npx tsc --noEmit -p .` and the tests named in its task pass.
- Lines are moved, not retyped or reformatted. Spaces inside a printed or written text stay; only code indentation may change.
## Acceptance Criteria
An R id names one requirement: a thing the finished work must do; its brackets at the end name the Epic rule or criterion it serves.
- [ ] [R-1] Before the first move, a record lists each open pull request and worktree branch that is not merged and edits `src/pr/cli.ts`, with its diff of that file, and lists each command and helper of the file as it is then with its target file. The record shows one such branch and no other: `fix/approvals-one-switch` at ce7fc0d, which changes one line (the `--review takes agent` usage error of `kg change new`, line 479 on cbc7be7). That packet merges after this one and puts its change in `src/pr/commands/packet.ts`; its own check of that message fails if the line is lost. (AC-7, BR-7)
- [ ] [R-2] Each command and helper sits in the file of the table above (or where BR-1 and BR-3 place a new one); `src/pr/cli.ts` holds no handler, no help line and no helper beyond the list in Expected Behavior. (AC-1, BR-1, BR-2, BR-3, BR-4)
- [ ] [R-3] The lines of the old file and the lines of the new files are the same, apart from import lines, comments about the old place, code indentation, the word `export` and the lines that wrap a group or join the tables; no helper body is there twice. (AC-3, BR-3, BR-6)
- [ ] [R-4] The printed text and the exit code of each command name with `--help` and without options, and of `kg change`, `kg pr` and `kg settings` alone, with `--help` and with an unknown name, are byte-equal before and after; both runs happen in an empty throwaway folder outside any project. (AC-2, BR-5)
- [ ] [R-5] The full suite passes; the only test files the change edits are the ones that read the source by its path, and each edited test fails when a line it forbids is put into a file of `src/pr/commands/` as a trial. (AC-4, BR-8)
- [ ] [R-6] `docs/architect/M10-pr-packet/module.yaml` owns the new folder with one line, its README names it, and `kg change modules --check` passes on a newly made import graph with no edit of a `contract.yaml` or of the boundaries baseline. (AC-5)
- [ ] [R-7] `docs/key-files.md`, `docs/testing.md`, `docs/mcp-server.md`, `.claude/rules/pr-flow.md` and `.claude/rules/links-push.md` name the new home of what they describe; `docs/key-files.md` has one row for the folder with its groups, and its row for `src/pr/cli.ts` says routing table. The comments in `src/approvals/cli.ts` and `src/pr/bead-write.ts` that name the old place follow. (AC-6)
- [ ] [R-8] A trial edit that adds an option to `kg change evidence` and one that adds an option to `kg change lint` change one file each, not the same one and not `src/pr/cli.ts`. (AC-8, BR-4)
## Edge Cases / Failure Cases
An E id names one edge or failure case: an unusual input or a failure, and what must happen; its brackets name the requirement it tests.
- [E-1] A branch that is not merged edits `src/pr/cli.ts` at the start, other than the one change R-1 names → the builder stops and tells the lead; no line is moved. (R-1)
- [E-2] A change to the old file is merged after the start → its lines go into the right command file, and the captures of R-3 and R-4 are made again with the old file and the old texts of the new base. (R-3, R-4)
- [E-3] `--help` for an approval command, which has no help line in the table today, prints the same refusal as before. (R-4)
- [E-4] The same command name in two group files, where the later one would win silently → the count of names in the `kg change` table equals the sum of the names in its group files plus the approval commands, and the `kg settings` table is counted against `settings.ts` alone. (R-2)
- [E-5] A command file imports from `src/pr/cli.ts`, which would make a circle → no file in `src/pr/commands/` imports it. (R-2)
## Evidence Required
An EV id names one proof to collect (a test, a run or a capture); its brackets name the requirements and cases it proves.
- [ ] [EV-1] Capture made before the first move: the open pull requests, the worktree branches that are not merged with their changes to `src/pr/cli.ts` (the diff of the file of each such branch: exactly `fix/approvals-one-switch` with its one line), and the list of commands and helpers with their target files (attached file) (R-1, E-1)
- [ ] [EV-2] Capture on the final code: the sums of E-4 for both tables; each helper with the file that defines it (one each) and the files that use it, against the table; the text of `src/pr/cli.ts`; and a search for imports of `cli.js` in `src/pr/commands/` with no hit (attached file) (R-2, E-4, E-5)
- [ ] [EV-3] Capture of the line comparison of the old file at the merge base with the new files (`moved-lines.sh`): it counts repeated lines, so a helper that is there twice shows; each line left over is one of the kinds R-3 allows, with a note per kind (attached file) (R-3, E-2)
- [ ] [EV-4] Capture of the texts and exit codes before (the build of the merge base) and after (`usage-text.sh`, which makes the throwaway folder itself), and their empty comparison (attached file) (R-4, E-2, E-3)
- [ ] [EV-5] `npx tsx scripts/pr-cli-test.ts` passes, file unchanged (R-4)
- [ ] [EV-6] `npx tsx scripts/pr-runner-test.ts` passes (R-5)
- [ ] [EV-7] `npx tsx scripts/coverage-close-test.ts` passes (R-5)
- [ ] [EV-8] Capture of the two trials: a file in `src/pr/commands/` that imports `child_process` makes `scripts/pr-runner-test.ts` fail, and a request that names `issue_close` in the coverage file makes `scripts/coverage-close-test.ts` fail; a test edited later under BR-8 gets its own trial; each trial is undone (attached file) (R-5)
- [ ] [EV-9] `npm run arch:check` passes on the final build; it first makes the import graph new from the code, then runs `kg change modules --check` on it (R-6)
- [ ] [EV-10] Capture of the names of all files changed against the merge base, with the diff of `docs/architect` and of the test files, and the search for `src/pr/cli.ts` in `docs/*.md`, `docs/architect`, `.claude/rules`, `skills` and the comments of `src`: each remaining hit has its reason, and none gives the file as the home of a moved command (attached file) (R-5, R-6, R-7)
- [ ] [EV-11] Capture of the two trial edits of R-8 with the files each changed; both are undone (attached file) (R-8)
- [ ] [EV-12] Capture of the CI suite result of the pull request, green on the final commit; it runs the test files that call the commands, among them `scripts/pr-lint-test.ts`, `scripts/pr-gate-test.ts`, `scripts/pr-evidence-test.ts`, `scripts/pr-export-test.ts`, `scripts/pr-packet-test.ts`, `scripts/pr-modules-test.ts`, `scripts/pr-review-converge-test.ts` and `scripts/approvals-gate-test.ts` (attached file) (R-4, R-5)
- [ ] [EV-13] `npx tsx scripts/pr-packet-test.ts` passes, file unchanged (R-4)
- [ ] [EV-14] `npx tsx scripts/pr-gate-test.ts` passes, file unchanged (R-4)
