# TODO: Split src/pr/cli.ts by command, so packets that add a kg change command stop meeting in one file
Build this packet last, when the lead says that the packets that edit `src/pr/cli.ts` are merged. Helper scripts: `<home>/.claude/handoffs/knowledge-graph/split-pr-cli/usage-text.sh` and `<home>/.claude/handoffs/knowledge-graph/split-pr-cli/moved-lines.sh` (each names its arguments in its first lines). `kg change evidence run --row` and `attach --row` take EV ids only.
## Phase 1: Check the start and lay the base
Goal: the file is free, its old state is kept, and the first command file works.
- [x] [T-1.1] No code. Rebase the branch on main. Check open pull requests and the worktree branches for edits of `src/pr/cli.ts`; when there is one, stop and tell the lead. Read the file again: list commands and helpers, compare with the table of the output contract, write each difference under Problems with its target file. Search `scripts/` for tests that read `src/pr/cli.ts` or list `src/pr` by path. Keep a copy of the old file, build main, and save the texts with `usage-text.sh` as the "before". (R-1, R-4, E-1, EV-1)
- [x] [T-1.2] New `src/pr/commands/shared.ts` with the shared helpers; `src/pr/cli.ts` imports them and passes on the names it exports today. Move `readTextFile` and `takeAnswers` here too. In the same commit: the owner line `src/pr/commands/**` in `docs/architect/M10-pr-packet/module.yaml` and its README, and Part C of `scripts/pr-runner-test.ts` lists the new folder too. Then move `evidence.ts` as the first group with the joined tables. Tests: `pr-cli`, `pr-runner`, `pr-startdir`, `settings-source-line`, `pr-evidence`, `pr-evidence-rerun`, `pr-evidence-show`. (R-2, R-3, R-5, R-6, E-4, E-5, EV-6) (after T-1.1)
**Definition of Done:** EV-1 is attached, the "before" texts are saved, and the tests of T-1.2 pass.
## Phase 2: Move the other groups
Goal: one commit per command file, each green.
- [x] [T-2.1] `reviews.ts`, then `coverage.ts` with the edit of Part C of `scripts/coverage-close-test.ts`. Tests: `pr-agent-review`, `pr-review-converge`, `review-rulings`, `review-cascade`, `coverage-close`, `coverage-rows`. (R-2, R-3, R-5, EV-7) (after T-1.2)
- [x] [T-2.2] `packet.ts`, `status.ts`, `bead.ts`, `tasks.ts`. Tests: `pr-packet`, `close-consent-gate`, `pr-resume`, `pr-list`, `bead-refresh`, `bead-write`, `pr-steps`. (R-2, R-3, EV-13) (after T-2.1)
- [x] [T-2.3] `modules.ts`, `checks.ts`. Tests: `pr-modules`, `boundaries-cli`, `module-impact`, `pr-sync-after-merge`, `pr-lint`, `pr-gate`, `pr-hook`, `pr-validate`. (R-2, R-3, EV-14) (after T-2.2)
- [x] [T-2.4] `setup.ts`, `handover.ts`, `settings.ts`. Tests: `pr-setup`, `pr-templates`, `pr-export`, `pr-stamp`, `pr-feedback`, `pr-urgent`, `pr-settings`, `pr-settings-write`, `pr-no-literal`, `change-flow-words`. (R-2, R-3, EV-5) (after T-2.3)
**Definition of Done:** `src/pr/cli.ts` holds no handler; the tests of each task pass.
## Phase 3: Documents and proof
Goal: the documents name the new files and the proof shows that nothing changed.
- [x] [T-3.1] The documents and comments of R-7, through the `sync-docs` skill. No shipped skill or hook changes, so KG_FORMAT and ARTIFACTS_HASH should stay; if one moves, it is recomputed at merge time. (R-6, R-7, EV-9) (after T-2.4)
- [x] [T-3.2] Make and undo the trials. (R-5, R-8, EV-8, EV-11) (after T-3.1)
- [x] [T-3.3] Rebase at merge time. When main changed `src/pr/cli.ts`, carry the lines over and save the old file and the "before" texts again from the new base. Then make the captures, push and wait for CI. (R-2, R-3, R-4, R-5, R-6, R-7, E-2, E-3, EV-2, EV-3, EV-4, EV-10, EV-12) (after T-3.2)
**Definition of Done:** each capture is attached for the final code and CI is green.
## Problems
- [PB-1] T-1.1: `fix/approvals-one-switch` edits one line of `src/pr/cli.ts` (usage error of `kg change new`). Lead ruling: not a stop (E-1); that line goes to `src/pr/commands/packet.ts` if it is merged first.
- [PB-2] T-1.1: a third test reads the file by path, `scripts/pr-sealed-validate-test.ts` Part E (R-25, "the command-line parser does not mention a seam"). It is not edited: the check two lines above it walks all of `src/` recursively, so `src/pr/commands/` is covered. No command or helper differs from the table of the output contract.
