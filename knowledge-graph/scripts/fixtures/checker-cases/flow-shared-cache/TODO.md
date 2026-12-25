# TODO: The commit check obeys the settings of the folder a commit goes to, and three smaller faults met while using kg are gone
## Phase 1: Tests first
Goal: Each fault is a test that fails on the old code. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code. The worktree has its `node_modules`; run `npm run build` before the doctor test.
- [x] [T-1.1] Add the cases to `scripts/pr-hook-cross-project-test.ts` (real linked worktrees, shared settings set per working copy; compare the answer from the main copy with the one from inside the worktree), `scripts/pr-lint-proof-test.ts` (`injectRun` with one case per form), the new `scripts/sync-whole-write-test.ts` (open handle, then save; no daemon), `scripts/pr-newer-build-test.ts` (E-22) and `scripts/doctor-worktree-link-test.ts`. Load a new export at run time, so the old-code run ends with failed lines and not with an import error. Commit with no `src/` change, then record the four failing runs with `kg change evidence run --old-code`. (R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8, R-9, R-10, R-11, E-1, E-2, E-3, E-4, E-5, E-6, E-7, E-8, E-9, E-10, E-11, E-12, E-13, E-14, E-15, E-16, E-17, E-18, R-13, R-14, E-19, E-20, E-21, E-22, E-23, E-24, E-25, E-26, R-15, EV-1, EV-3, EV-5, EV-7)
**Definition of Done:** EV-1, EV-3, EV-5 and EV-7 are old-code runs with exit 1 and a failed line for each id they name.
## Phase 2: The four fixes
Goal: The tests of Phase 1 pass; one commit per task.
- [x] [T-2.1] `src/pr/gate.ts`: group this repository's actions by the working copy they act on, hand all actions of the repository to the two look-arounds, join blocked groups for `handOff`. (R-1, R-2, R-3, R-4, R-5, R-6, E-1, E-2, E-3, E-4, E-5, E-6, E-7, E-8, R-13, R-14, E-19, E-20, E-21, E-22, E-23, E-25, E-26, R-15, EV-2, EV-12) (after T-1.1)
- [x] [T-2.2] `src/pr/lint.ts`: the function for folder and script, the head read per folder. (R-7, R-8, E-9, E-10, E-11, E-12, E-24, EV-4) (after T-1.1)
- [x] [T-2.3] The new `src/sync/write-file.ts`, its use in `src/sync/export.ts`, `src/sync/attachment-sync.ts`, `src/sync/self-writes.ts` and `src/sync/import.ts`; the ignore line in `src/project.ts` and `.gitignore`; the file in `docs/architect/M06-git-sync-and-attachments/module.yaml`. (R-9, R-10, E-13, E-14, EV-10) (after T-1.1)
- [x] [T-2.4] `src/cli.ts`, only `leftoverWorktreeDatabases`. (R-11, E-15, E-16, E-17, E-18, EV-8) (after T-1.1)
- [x] [T-2.5] With the `sync-docs` skill: the docs named in R-12, only the lines about these four parts. (R-12, EV-6, EV-9) (after T-2.1) (after T-2.2) (after T-2.3) (after T-2.4)
**Definition of Done:** EV-2, EV-4, EV-6, EV-8, EV-9, EV-10 and EV-12 are recorded and pass.
## Phase 3: Merge time
Goal: The change is proven on the final base.
- [x] [T-3.1] After the packets ahead are merged: rebase once (shared files: `src/cli.ts` with approval-defaults; `docs/cli.md`, `docs/testing.md`, `docs/key-files.md`, `.claude/rules/pr-flow.md`, `.claude/rules/artifacts-install.md`), run the stale rows again, push, open the draft, wait for CI and capture EV-11. (R-1, R-7, R-9, R-11, EV-11) (after T-2.5)
**Definition of Done:** each EV row is recorded for the pushed head.
## Problems
- [PB-1] Builder-found gap after the reviews: R-1 clashed with today's rule for a working copy with no branch checked out (`scripts/pr-hook-test.ts`, its E-3). Lead ruling: that case keeps today's answer; it is now Epic BR-3 (e), AC-13, R-15 and E-26.
