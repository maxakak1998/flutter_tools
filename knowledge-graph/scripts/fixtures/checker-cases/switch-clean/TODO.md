# TODO: One setting decides whether the agent stops for the person
## Phase 1: Tests first
Goal: The new rule is a test that fails on e06ae37. Load the skill `andrej-karpathy-skills:karpathy-guidelines` before writing code. Run `npm ci` in the worktree first when it has no `node_modules`. `kg change evidence run --row` takes EV ids only, never R or E ids.
- [x] [T-1.1] Write `scripts/approvals-switch-test.ts` with parts A to F (letters as arguments) on `scripts/fixtures/pr-fixture.ts`; each approval test writes its own values into the shared file. Commit it with no `src/` change, then record its failing run with `kg change evidence run --old-code --row EV-2 -- npx tsx scripts/approvals-switch-test.ts`. (R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8, R-10, R-11, R-12, R-13, R-14, E-1, E-2, E-3, E-4, E-5, E-6, E-7, EV-2)
**Definition of Done:** the test commit holds no `src/` change and EV-2 is an old-code run with exit 1 and a failed line for R-1, R-3, R-9, R-10 and R-12.
## Phase 2: The switch
Goal: The setting decides the record, and an unset point is the owner's.
- [x] [T-2.1] `src/approvals/cli.ts`: `ask` reads `approvalWho` first through one helper shared with `approved` (hand-over: with the packet's urgent mark). In the same commit, tests that ask under the built-in `agent` get their values: `scripts/approvals-store-test.ts`, `scripts/approvals-chat-test.ts`, `scripts/approval-words-test.ts` (project option `shared` with the points `owner`), `scripts/approvals-gate-test.ts` (records under `agent` through `createApproval`); add the `--ask` cases with release `agent` and unset to `scripts/release-test.ts`. (R-1, R-2, R-6, R-9, R-14, E-2, E-3, E-4, E-5, EV-1, EV-4)
- [x] [T-2.2] In one commit: the built-in values in `src/pr/config.ts`, the layer rule in `src/pr/settings.ts:276` (an `owner` from the built-in value is replaced by the shared one), the three `agent` lines in `.knowledge-graph/settings.json`, the four `agent` points in `makePrProject` of `scripts/fixtures/pr-fixture.ts`, and the checks of `scripts/approvals-settings-test.ts`. Split, this repository's own gate would wait for the owner between the commits. Then run each test file that writes its own `settings.json` and commits code (`grep -ln "settings.json" scripts/*-test.ts`); one that needs a value set gets it, and is listed under Problems with the reason. (R-3, R-4, R-5, R-7, R-8, R-10, R-11, R-16, E-1, E-6, E-7, EV-3, EV-5) (after T-2.1)
**Definition of Done:** EV-1, EV-3, EV-4 and EV-5 pass.
## Phase 3: Words
Goal: Each text says what the code does.
- [x] [T-3.1] Short texts: `src/pr/gate.ts:395`, `src/pr/status.ts:69`, `src/pr/cli.ts:479`, the comments in `src/pr/validation-rules.ts`, `src/pr/packet-store.ts`, `src/pr/config.ts`; their expected texts in `scripts/goal-test.ts` and `scripts/worktree-hook-test.ts`. (R-13, EV-6) (after T-2.2)
- [x] [T-3.2] `skills/kg-work/SKILL.md` as the output contract lists, its installed copy, `.knowledge-graph/installed.json`, the `previous` list in `artifacts.json`, KG_FORMAT and ARTIFACTS_HASH in `src/version.ts` (set again at merge time), and the pinned sentences in `scripts/pr-skill-test.ts`. (R-12, R-15, EV-7) (after T-3.1)
- [x] [T-3.3] With the `sync-docs` skill: the spec sections 1 and 3, `docs/cli.md`, `docs/key-files.md`, `docs/testing.md`, `.claude/rules/pr-flow.md`, `.claude/rules/sessions-goals.md`, and `scripts/approvals-docs-test.ts`. (R-12, EV-8) (after T-3.2)
**Definition of Done:** EV-6, EV-7 and EV-8 pass.
## Phase 4: Merge time
Goal: The change is proven on the final base.
- [x] [T-4.1] After hook-dead-chain is merged: rebase once, recompute KG_FORMAT and ARTIFACTS_HASH and the installed copies, run EV-9, capture EV-10 and EV-11, re-run the stale rows, push, wait for CI `kg-ci / suite` and capture EV-12. (R-15, R-16, EV-9, EV-10, EV-11, EV-12) (after T-3.3)
**Definition of Done:** each EV row is recorded for the pushed head.
## Problems
- [PB-1] Epic review: 4 rounds, the cap. Round 1: 4 medium, round 2: 1 medium, round 3: 1 medium, all fixed. Round 4: P7 (medium) is open for the lead: the Epic does not say that a chat reply saved with `kg change review --person` must accept the work. That command is today's behaviour and this change does not touch it.
- [PB-2] Output review, round 1: 1 high (no failing proof for the release point), 4 medium and 3 low; all fixed.
- [PB-3] EV-7 run r-ae9b7347 failed: the new flow line of the skill held backticks inside the `request ->` code block, which scripts/pr-skill-test.ts:77 refuses. Fixed by writing the line without backticks.
- [PB-4] Merge-time rebase: packet split-pr-cli moved the `--review` usage error of T-3.1 from `src/pr/cli.ts` to `src/pr/commands/packet.ts`, a file the task did not list; the same change is made there.
- [PB-5] kg change validate at 5825558 failed (R-12, EV-4). Lead OK for four fixes in commits on top: the old rule sentence in .claude/rules/pr-flow.md (and its `kg change new` row), the two refusal texts of src/pr/gate.ts with scripts/pr-hook-test.ts, pr-hook-cross-project-test.ts and local-packets-test.ts (files the tasks did not list), the unset case of scripts/release-test.ts, one label of approvals-chat-test.ts.
