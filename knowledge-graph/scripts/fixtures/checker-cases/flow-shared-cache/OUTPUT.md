# Output
## Expected Behavior
Part A, commit check (`src/pr/gate.ts`):
- Root cause: `hookDecision` finds the project from `input.cwd` (line 415) and puts each action whose folder is in this repository in one group; `judgeProject` (line 510) and `openPacket({ root: c.root })` in `commitCheck` then load the shared settings of that project's `workDir`, the session's working copy. The branch and the folder are resolved per action, the settings are not.
- Fix: an action of this repository whose folder lies in another working copy (`resolveFolder` says `ok`, not `sameCheckout`, and names a branch) is judged with the project that `discoverProject` finds at the project's own place in that working copy, when its `projectDir` is the same after links are followed. So the actions are grouped by `workDir`, and `judgeProject` runs once per group, as it does for other repositories today. When no such project is found there (no kg folder, an unreadable `config.json`, another project), the action stays with the session's project.
- The parts of one line still see each other: the two places in `judgeProject` that look at the other actions of the line (the mark-draft that frees a push, the push that comes before a mark-ready) get all actions of this repository, not only those of the group.
- The hand-over to a newer build (`handOff`) keeps working: with no other repository in the line, the block lines and branches of all blocked groups of this repository are joined, and `handOff` gets the project of the first blocked group.
- No head line and no other new text: a hook sends zero more characters to a model. For a working copy on a branch the answer is the one a session inside it gets.
- Known exception: a working copy with no branch checked out (`resolveFolder` gives branch null) stays with the session's project, so its answer is exactly today's. Example: `git -C <detached worktree> commit` from the main copy passes with the note `no branch is checked out in <folder>`, while the same commit from inside is refused with `HEAD is detached`. That difference between inside and outside is older behaviour which this packet leaves alone: it changes which settings decide, not the rule for a detached working copy; `scripts/pr-hook-test.ts` (its E-3) and `.claude/rules/pr-flow.md` keep their lines.
- The change named by a number or a branch is already read in its branch's working copy (`withBranchCheckout`, then `openPacket`); that stays.
- The packet approval-defaults lists working copies in `src/approvals/close-asks.ts` with a private function for open questions; this packet needs one folder only, uses `resolveFolder` and does not share code with it. The rule is the same: the working copy decides.

Part B, proof check (`src/pr/lint.ts`, rule X4):
- Root cause: lines 656 to 661 read `headFile(root, 'package.json', x4Head)` and look at `words[1]` and `words[2]` only.
- Fix: one function takes the words and gives (folder, script), or "not checked", or "not this form". Folder options read: `npm` `--prefix X`, `--prefix=X`, `-C X` anywhere before a lone `--`; `pnpm` `-C X`, `--dir X`, `--dir=X` before the script's name (for `pnpm test`, before the word test); `yarn` `--cwd X`, `--cwd=X` as the first word after `yarn`. Checked on 2026-12-25 by running each form (npm 11.5.1, pnpm 9, yarn 1.22.22, yarn 4.19.0) and in the npm and pnpm manuals. `npm --dir X` and `npm --cwd X` do not exist, so they are not read.
- "Not checked" (the existing `info: X4 ... is not checked` line): a package selection option (`-w`, `--workspace`, `-ws`, `--workspaces` for `npm` anywhere before a lone `--`; `-r`, `--recursive`, `-F`, `--filter` for `pnpm` before the script's name; after it they belong to the script); any other option before the script's name; two folder options; a `pnpm` or `yarn` folder option at another place than the ones above, such as `pnpm test --dir sub` (after a lone `--` it belongs to the script and does not count); X outside the repository (such as `/tmp`, the one absolute folder the older machine-path rule of X4 lets through; that rule refuses every other absolute path before this check, as today) or behind a link in the head tree; a `yarn` folder with no `package.json`.
- "Not this form" (`npm start`, `yarn workspace app test`, `npm t`): accepted with no line, as today.
- The file read is X, taken from the project folder, at the head of the change, from the git tree. A missing script gives `<X>/package.json has no script "<s>"`; a missing file gives `no <X>/package.json at the head`. With no folder option the file and the texts stay as today. Each folder's file is read once per lint.

Part C, whole files in the sync folder:
- Root cause: `writeFileSync` on the final path empties the file and then fills it (`src/sync/export.ts:162`). It concerns every reader on this computer: `git add`, the bead lookup of the commit check, kg board, a second kg program. A pull on another computer is written by git, not by kg. A trial with one saving and one reading program gave 20561 cut reads of 195855, with the same text as the failed CI run 51699498584 (`scripts/close-gate-test.ts:379`).
- Fix: one helper in the new file `src/sync/write-file.ts` writes `.write-<process id>.tmp` in the folder of the target and renames it onto the target, as `src/sync/status.ts` does for its own file; when it fails it removes that file and throws the error on. All direct writes of JSON files under `sync/` use it: chunk, edge and manifest in `src/sync/export.ts`, `src/sync/attachment-sync.ts`, `src/sync/self-writes.ts`, manifest and conflict list in `src/sync/import.ts`.
- `ensureGitignoreEntries` (`src/project.ts`) gets the line `.knowledge-graph/sync/**/.write-*.tmp`, and so does this repository's `knowledge-graph/.gitignore`. A project gets it at its next `kg init`; until then a crash in the middle of a save can leave one such file visible to git.
- The time stamp for the self-write ledger is read after the rename. A rename also changes the folder's own time; the ledger records the folder times after each export as today, so the import gate does not start an extra import.

Part D, health check (`leftoverWorktreeDatabases` in `src/cli.ts`):
- Root cause: the loop judges each worktree alone (line 433 on).
- Fix: before the delete line is printed, the data folders of all other listed working copies, the main one included, are followed to their real paths. When one of them equals the folder or lies inside it, the line is `database folder in a worktree that another working copy uses: <real path> (<n> MB), reached from <data path of the other> | fix: check who uses that folder before you remove anything (kg deletes nothing)`. With several, the first is named. The other three outcomes (no line, linked line, delete line) and their order stay.
- Known exceptions: a use from another repository or from outside git is not seen; a link made after the check is not seen.

All parts: no shipped skill, hook or template changes, so KG_FORMAT and ARTIFACTS_HASH stay at the base's value at merge time.
## Expected Development Workflow
- Reproduce each failure with a failing test first; the tests are committed with no `src/` change and their failing runs are kept as old-code proofs.
- The test of Part C does not race: it opens the file, lets kg save, and reads the rest through the open handle. The old code gives the new text there, the new code gives the complete old text. No retry, wait or longer limit is added to any test, and `scripts/close-gate-test.ts` is not edited.
- The test of Part D never runs a printed delete command.
## Acceptance Criteria
An R id names one requirement: a thing the finished work must do; its brackets at the end name the Epic rule or criterion it serves.
- [ ] [R-1] A code commit from the main copy into a linked worktree that is on a branch (`git -C`, `cd ... &&`) gives the same exit code and lines as the same commit from inside that worktree: passed when the worktree says "agent" and the main copy "owner", refused with the epic and output approval lines when the values are swapped. (AC-1, AC-2, BR-1, BR-2)
- [ ] [R-13] `git push`, `gh pr ready` and `gh pr merge` with no number, run from the main copy into a linked worktree that is on a branch, also give the exit code and lines of the same command from inside that worktree. (BR-1, BR-2)
- [ ] [R-14] For a command that names a change by number or a branch, only the switch that turns the check on and the remote's name come from the working copy of the command's folder; everything else comes from the branch's working copy. (BR-3)
- [ ] [R-2] The personal settings of the project raise a point to "owner" and do not lower it, from both session folders. (AC-10, BR-1)
- [ ] [R-3] A commit into a worktree that holds no kg project is judged by the session's project, with the answer the old code gives. (AC-3, BR-3)
- [ ] [R-15] A command from the main copy into a linked worktree with no branch checked out gives the answer the old code gives. (AC-13, BR-3)
- [ ] [R-4] `gh pr ready <n>` from the main copy is decided by the hand-over setting of the working copy that holds the change's branch, in both directions. (AC-11, BR-3)
- [ ] [R-5] A command into another repository, and any command from a folder with no kg project, gets the answer the old code gives. (AC-12, BR-3)
- [ ] [R-6] The parts of one line in two working copies see each other, and the line is refused when one part is refused; a block that one branch causes still reaches a newer build. (AC-4, BR-4)
- [ ] [R-7] For each folder option of Part B the script is looked up in that folder's `package.json` at the head: found gives no X4 line, a missing script or (for `npm`, `pnpm`) a missing file gives an X4 violation that names the file. (AC-5, BR-5, BR-6)
- [ ] [R-8] Each "not checked" case of Part B gives the info line and no violation; a command that is not of this form gives no line. (AC-6, BR-6)
- [ ] [R-9] A reader that opened a chunk, edge, attachment or conflict file, or the manifest (written by the export, by the import and by the self-write ledger, each one tested), before kg saved it reads the complete old text; a new reader gets the complete new text. (AC-7, BR-7)
- [ ] [R-10] After a save, also after one that failed, no `.write-*.tmp` file is left; git ignores such a file once `ensureGitignoreEntries` has run; the import gate still takes kg's own saves for its own. (AC-8, BR-7)
- [ ] [R-11] `kg doctor` prints the new line of Part D, and no delete command, for a leftover data folder that another working copy of the repository reaches; without such a copy the delete line is as before; the exit code stays and nothing is deleted. (AC-9, BR-8)
- [ ] [R-12] The docs say it: `.claude/rules/pr-flow.md` (settings per action, X4 folder options), `.claude/rules/sync.md` and `.claude/rules/artifacts-install.md` (whole files, the ignore line, the doctor line where the others are described), `docs/cli.md` (row `doctor`), `docs/testing.md`, `docs/key-files.md`, and the file list of module M06. (BR-1, BR-5, BR-7, BR-8)
## Edge Cases / Failure Cases
An E id names one edge or failure case: an unusual input or a failure, and what must happen; its brackets name the requirement it tests.
- [E-1] The session stands in one linked worktree and commits into another one → the other one's settings decide. (R-1)
- [E-2] The command names a subfolder of the worktree, or the project lies in a subfolder of the repository → the worktree's settings decide. (R-1)
- [E-3] The worktree's settings file has no `pr` section while the main copy has one → the same `change flow missing` line as from inside the worktree. (R-1)
- [E-4] The worktree's settings file does not parse → the same `not gated` line as from inside the worktree. (R-1)
- [E-5] The worktree has a kg folder whose `config.json` cannot be read → the session's project judges, as today. (R-3)
- [E-6] `gh pr ready --undo <n> && git -C <worktree> push` from the main copy after a ready hand-over → passes; `git -C <worktree> push && gh pr ready <n>` gives no "never pushed" line. (R-6)
- [E-7] `git commit -m a && git -C <worktree> commit -m b`, where only the worktree says "owner" → refused with the worktree's lines. (R-6)
- [E-8] A line with `KG_PR_GATE_SKIP` that commits in two working copies → passes, and each packet gets its skip record. (R-6)
- [E-19] The worktree's settings name another remote than the main copy's, and `gh pr ready` with no number runs for its branch that was never pushed → the "never pushed" line names the worktree's remote. (R-13)
- [E-20] The worktree's settings switch the check off (`pr.enabled` false) while the main copy's have it on, for `git push` and `gh pr merge` with no number → the same answer as from inside the worktree. (R-13)
- [E-21] The main copy's settings switch the check off, the branch's working copy has it on, and `gh pr ready <n>` runs in the main copy → the main copy's switch decides, as today. (R-14)
- [E-25] The two copies' settings name different remotes and `gh pr ready <n>` runs in the main copy for a branch that was never pushed → the "never pushed" line names the main copy's remote, as today. (R-14)
- [E-26] The linked worktree has no branch checked out and its settings say "owner" while the main copy says "agent", and the two values swapped → `git -C <worktree> commit` passes with the `no branch is checked out` note both times. (R-15)
- [E-22] Only the other working copy's part is refused, and the build in that working copy qualifies as newer → the newer build judges the whole line; its pass lets the line through with the existing "judged by the newer build" line. (R-6)
- [E-23] Two working copies each cause a refusal in one line → two branches are named, so no newer build is asked, as today for two branches; the block lines of both are printed. (R-6)
- [E-24] `pnpm test --filter x` → the option belongs to the script, so the project's own `package.json` decides. (R-7)
- [E-9] `npm test -- --prefix sub` → the option belongs to the script, so the project's own `package.json` decides. (R-7)
- [E-10] `npm --prefix sub test`, where the project's own file has the script and the one in sub does not → a violation; the old code gave no line. (R-7)
- [E-11] The kg project lies in a subfolder of the repository, and the same folder name with a `package.json` exists at the top → the one under the project folder decides. (R-7)
- [E-12] `npm run --silent test` → not checked; the old code said there is no script "--silent". (R-8)
- [E-13] The rename fails (the target is a folder) → the error reaches the caller and no `.write-*.tmp` is left. (R-10)
- [E-14] Two programs save the same chunk at once → their second files have different names, and the file at the end parses. (R-9)
- [E-15] The main copy holds no project; doctor runs in worktree A; B has a data folder and no `config.json`; C's data folder is a link to B's → the new line names C. (R-11)
- [E-16] As E-15 with C's link leading to a folder inside B's data folder → the new line. (R-11)
- [E-17] The main copy holds the project, B has a leftover data folder and C's data folder links to it → the new line for B, the linked line for C, no delete command. (R-11)
- [E-18] The main copy holds no project and its own data folder is a link to B's → the new line names the main copy. (R-11)
## Evidence Required
An EV id names one proof to collect (a test, a run or a capture); its brackets name the requirements and cases it proves.
- [ ] [EV-1] `npx tsx scripts/pr-hook-cross-project-test.ts` on the test-first commit fails for R-1, R-13, E-1, E-7, E-19 and E-20 (red run, `--old-code`) (R-1, R-6, R-13, E-1, E-7, E-19, E-20)
- [ ] [EV-2] `npx tsx scripts/pr-hook-cross-project-test.ts` passes on the new code; the checks of R-3, R-4, R-5 and R-15 also pass on the old code (R-1, R-2, R-3, R-4, R-5, R-6, R-13, R-14, E-1, E-2, E-3, E-4, E-5, E-6, E-7, E-8, E-19, E-20, E-21, E-23, E-25, E-26, R-15)
- [ ] [EV-3] `npx tsx scripts/pr-lint-proof-test.ts` on the test-first commit fails for R-7, R-8, E-10 and E-12 (red run, `--old-code`) (R-7, R-8, E-10, E-12)
- [ ] [EV-4] `npx tsx scripts/pr-lint-proof-test.ts` passes on the new code; it holds one case per option form and per "not checked" case (R-7, R-8, E-9, E-10, E-11, E-12, E-24)
- [ ] [EV-12] `npx tsx scripts/pr-newer-build-test.ts` passes with the new case of E-22 (R-6, E-22)
- [ ] [EV-5] `npx tsx scripts/sync-whole-write-test.ts` on the test-first commit fails for each file kind of R-9 (red run, `--old-code`) (R-9)
- [ ] [EV-6] `npx tsx scripts/sync-whole-write-test.ts` passes on the new code; it also reads the doc lines of R-12 (R-9, R-10, R-12, E-13, E-14)
- [ ] [EV-7] `npx tsx scripts/doctor-worktree-link-test.ts` on the test-first commit fails for E-15, E-16, E-17 and E-18 (red run, `--old-code`, after `npm run build`) (R-11, E-15, E-16, E-17, E-18)
- [ ] [EV-8] `npx tsx scripts/doctor-worktree-link-test.ts` passes on the new code, the older cases unchanged (R-11, E-15, E-16, E-17, E-18)
- [ ] [EV-9] `bash scripts/run-suite-parallel.sh scripts/pr-hook-test.ts scripts/pr-hook-parse-test.ts scripts/pr-handover-cycle-test.ts scripts/pr-gate-hook-holes-test.ts scripts/sync-gate-test.ts scripts/sync-self-write-race-test.ts scripts/init-gitignore-test.ts scripts/newcomer-cli-test.ts scripts/close-gate-test.ts scripts/arch-map-test.ts` ends with exit code 0: no test file failed twice (R-5, R-15, R-6, R-10, R-11, R-12)
- [ ] [EV-10] Capture: one program saves a chunk in a loop while a second one reads it for six seconds, on the old and on the new code; the new code shows no cut read (attached, replay steps with the script text) (R-9)
- [ ] [EV-11] Capture: the result of the CI check named suite on the pull request's head, green (attached, replay steps) (R-1, R-7, R-9, R-11)
