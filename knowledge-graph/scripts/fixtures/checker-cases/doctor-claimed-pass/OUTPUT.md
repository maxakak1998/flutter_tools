# Output
## Expected Behavior
- Root cause: `leftoverWorktreeDatabases` in `src/cli.ts` (lines 431 to 450 at d52846c) looks at `<worktree>/.knowledge-graph/data` with `existsSync`, which follows links, compares it with nothing, and does not ask which project kg uses in that worktree.
- "Worktree" here means an extra git working copy; a link is a symbolic link. For each worktree that has a data folder, `kg doctor` decides in this order: (1) the real path of the data folder equals the real path of the checked project's data folder: no line; (2) kg in that worktree would use another project (`discoverProject` on the project's place in that worktree), or the `config.json` in that worktree's `.knowledge-graph` cannot be read: no line; (3) the real path of the data folder is not the worktree's real path plus the project's place plus `.knowledge-graph/data`, so a link lies between: the linked line; (4) else: the leftover line.
- The leftover line keeps its text: `leftover database in a worktree: <real path> (<n> MB) | fix: rm -rf '<real path>' (the project uses the main checkout's database; kg deletes nothing)`.
- The linked line is new: `linked database folder in a worktree: <path in the worktree> leads to <real path> (<n> MB) | fix: check who uses that folder before you remove anything; another project may use it (kg deletes nothing)`. It holds no `rm`.
- The line of `kg doctor` with no project reads: `no project here — run kg init in the project root; in a linked git worktree do not run kg init: make a real .knowledge-graph folder at the same place as in the main checkout and copy config.json, and settings.json when there is one, from the main checkout's .knowledge-graph into it`. It is printed in every folder with no project; the check does not find out whether the folder is a worktree.
- Known exceptions, kept on purpose: a worktree with a data folder and no `config.json` keeps the leftover line, or the linked line when a link lies between; a link made after the check is not seen; a path that holds a single quote is quoted as today; how kg and its hooks find a project (`src/project.ts`, `scripts/setup-hooks.sh`) does not change.
## Expected Development Workflow
- Test first: the new test fails on the old code before `src/cli.ts` changes, and that run is kept.
- The test works only in its own temp folder with a temp HOME. It does not run a printed delete command in a shell: it takes the path out of the line, checks that the path lies in the temp folder and equals its own real path, and then deletes that path itself.
## Acceptance Criteria
An R id names one requirement: a thing the finished work must do; its brackets at the end name the Epic rule or criterion it serves.
- [ ] [R-1] A worktree whose data folder has the same real path as the checked project's data folder gets no line, in both directions of the link. (AC-1, BR-1)
- [ ] [R-2] A worktree with its own unused data folder and no link between gets exactly one leftover line with the real path, the size and the delete command; deleting the path the line names leaves the main checkout's data folder and its file in place. (AC-2, BR-2)
- [ ] [R-3] A worktree that reaches another folder through a link gets exactly one linked line that names both paths and the size and holds no `rm`. (AC-3, BR-3)
- [ ] [R-4] A worktree in which kg uses another project, or whose `config.json` cannot be read, gets no line; this is asked before R-2 and R-3. (AC-4, BR-4)
- [ ] [R-5] With no project, the health check prints the no-project line above, and a worktree set up as it says uses the main checkout's project and its shared settings. (AC-5, BR-5)
- [ ] [R-6] The health check deletes nothing, and its exit code is the same with and without these lines. (AC-6, BR-6)
- [ ] [R-7] `docs/cli.md` (row `doctor`) describes the order, both lines and the no-project text; `.claude/rules/artifacts-install.md` (project discovery) names the supported way for a kg folder kept out of git; `docs/testing.md` and `docs/key-files.md` name the new test. (AC-1, AC-3, AC-5)
## Edge Cases / Failure Cases
An E id names one edge or failure case: an unusual input or a failure, and what must happen; its brackets name the requirement it tests.
- [E-1] The worktree's `.knowledge-graph` is a link to the main checkout's (the reported failure) → no line. (R-1)
- [E-2] The worktree has a real `.knowledge-graph` whose `data` is a link to the main data folder → no line. (R-1)
- [E-3] The main checkout's `data` is a link to the worktree's own data folder → no line. (R-1)
- [E-4] The worktree's `.knowledge-graph` is a link to an archive folder that has its own `config.json`, while the main checkout holds the project → the linked line. (R-3)
- [E-5] The worktree has a real `.knowledge-graph` whose `data` is a link to another real folder → the linked line. (R-3)
- [E-6] The main checkout holds no project and two worktrees each have their own → the check in one prints no line about the other. (R-4)
- [E-7] The worktree's `config.json` is not valid JSON and it has its own data folder → no line. (R-4)
- [E-8] The worktree has a data folder and no `config.json` → the leftover line. (R-2)
- [E-9] The check runs from inside the worktree of E-1, of E-4 and of a true leftover → the same lines as from the main checkout. (R-1, R-2, R-3)
- [E-10] The project sits in a subfolder of the repository, and in one worktree that subfolder is a link to a folder elsewhere with its own data folder and no `config.json` → the linked line. (R-3)
- [E-11] The project being checked lives in a worktree, the main checkout holds none, and a second worktree's `.knowledge-graph` links to it → no line about the second. (R-1)
- [E-12] The main checkout holds no project; a second worktree has its own `config.json` and a `data` that is a link to a folder elsewhere → no line, because the "another project" question comes before the linked line. (R-4)
## Evidence Required
An EV id names one proof to collect (a test, a run or a capture); its brackets name the requirements and cases it proves.
- [ ] [EV-1] `npx tsx scripts/doctor-worktree-link-test.ts` passes on the new code; it covers each edge case, the exit code, that no file is deleted, the supported way of R-5 in a project whose kg folder is kept out of git, and reads the four doc files of R-7 (R-1, R-2, R-3, R-4, R-5, R-6, R-7, E-1, E-2, E-3, E-4, E-5, E-6, E-7, E-8, E-9, E-10, E-11, E-12)
- [ ] [EV-2] `npx tsx scripts/doctor-worktree-link-test.ts` run on the test-first commit fails on E-1, E-2, E-4, E-6 and the no-project line (red run, `--old-code`) (R-1, R-3, R-4, R-5, E-1, E-2, E-4, E-6)
- [ ] [EV-3] `npx tsx scripts/newcomer-cli-test.ts` passes: the older checks of the leftover line are unchanged (R-2, R-6)
- [ ] [EV-4] Capture of the CI suite result of the pull request, green on the final commit (attached file) (R-1, R-2, R-3, R-4, R-5, R-6, R-7)
