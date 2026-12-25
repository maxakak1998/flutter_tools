# TODO: The health check no longer tells a person to delete the project's real database when a worktree links to it
## Phase 1: Reproduce, fix, prove
Goal: the health check prints a delete command only for an unused database that lies inside the worktree itself.
- [x] [T-1.1] Test first, no product code: new `scripts/doctor-worktree-link-test.ts` (built CLI, temp HOME, scratch repositories with real `git worktree add`, no daemon; take the fixture style of `scripts/newcomer-cli-test.ts`, folders from `scripts/fixtures/test-cleanup.ts`) with one check per edge case, the exit code, the supported way and the doc files of R-7. Run `npm ci` and `npm run build` in the worktree, commit, then record the red run. (R-1, R-2, R-3, R-4, R-5, R-6, E-1, E-2, E-3, E-4, E-5, E-6, E-7, E-8, E-9, E-10, E-11, E-12, EV-2)
- [x] [T-1.2] `src/cli.ts`, `leftoverWorktreeDatabases`: the four steps in the order of the output contract, both sides of each comparison as real paths, `discoverProject(<folder>, true)` for step 2; update its comment. (R-1, R-2, R-3, R-4, R-6, EV-1, EV-3) (after T-1.1)
- [x] [T-1.3] `src/cli.ts`, `runDoctor`: the new no-project text. (R-5, EV-1) (after T-1.2)
- [x] [T-1.4] Docs through the `sync-docs` skill: `docs/cli.md`, `.claude/rules/artifacts-install.md`, `docs/testing.md`, `docs/key-files.md`; commit, then record the passing runs. (R-7, EV-1, EV-3) (after T-1.3)
- [x] [T-1.5] Rebase at merge time, push, wait for CI and attach its result. The plan touches no shipped hook, rule or skill, so KG_FORMAT, ARTIFACTS_HASH and installed.json are not expected to change; if the diff then says otherwise they are recomputed at merge time. (EV-4) (after T-1.4)
**Definition of Done:** EV-1 and EV-3 pass, the red run EV-2 is recorded and EV-4 is green.
## Problems
None.
