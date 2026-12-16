# Owner checklist after the automated roadmap (2026-12-10)

Replaced on 2026-12-16 by owner-rollout-upcoz.md; the steps below are kept as history and several no longer exist.

Everything below needs a person, a real `claude` session, or a write the agents may not make
(push, upcoz-mobile files, live KG). The roadmap's code is built, tested and committed locally
(not pushed). Order = suggested order.

## A. Publish (5 min)

1. Review and push this branch: `git log --oneline origin/feat/kg-goal-session-prime..HEAD`
   (L1, W1, PR sub 2-6, L2, W3, TR1-TR6). The README's `curl | bash` line installs from GitHub
   main, so it only works after this reaches main.
2. This repository: `kg init` already ran here; `.claude/` (rule, 8 skills, hooks, shared
   `settings.json`), `.knowledge-graph/installed.json` and the change to the tracked
   `.claude/settings.local.json` (55 KG hooks moved out) are left uncommitted for you. Backup of the
   old local file: `/tmp/kg-tr4-settings.local.before.json`.

## B. upcoz-mobile, the real repository (15 min, one MR)

1. 2040 of its 3102 KG chunk files are untracked (`git status .knowledge-graph/sync`); a teammate's
   clone gets only 1062. Commit them.
2. `kg init` at the root, read the lines it prints.
3. `git rm --cached .knowledge-graph/sync/manifest.json` (per machine since TR2).
4. Delete by hand: `.claude/skills/knowledge-graph/SKILL.md` (hub), the nested
   `.claude/skills/knowledge-graph/knowledge-graph-guide/` (hand-edited copy, kept by the installer),
   `.claude/hooks/kg-safe-prime.sh`, `.claude/hooks/kg-safe-context.sh`.
5. Commit `.claude/`, `.knowledge-graph/installed.json`, `.knowledge-graph/config.json` (gains
   `kg_format: 1`) as one MR.
6. Optional: the step-bead amendment for upcoz CLAUDE.md (text in the index of
   `docs/superpowers/plans/2026-12-09-pr-flow-sub4.md`).
7. New session there: `Skill("kg-session-state")` resolves, `kg doctor` all `ok`.

## C. Live-session checks (real `claude`, ~30 min total)

DONE 2026-12-10 by the agent at the owner's request, all items PASS: `2026-12-10-live-checks.md` (proof per
item, the edge-count difference explained, 7 findings to fix).

1. W1, 9 items: `docs/superpowers/plans/2026-12-09-workflow-tools-w1.md`, section "The
   coordinator's manual check after a deploy".
2. W3: `kg pr approve` from your own terminal makes the next prime show the Epic goal with
   `Source: Epic ..., approved by ...` and no new `goal_set` in the audit
   (`docs/superpowers/plans/2026-12-09-workflow-tools-w3.md`, T7).
3. Links L2: `kg links confirm <ref> <other> --relation fixes` on a /tmp clone (terminal only).
4. PR sub 4: one real `kg pr validate` with the claude runner (costs a model call).
5. PR sub 5: a real feature through `kg pr new` -> approve -> gate -> `kg pr feedback`
   (`docs/superpowers/plans/2026-12-09-pr-flow-sub5-c.md`, "Owner checklist").
6. TR6 live part, on the kept `/tmp/kg-tr6` (see
   `docs/superpowers/acceptance/2026-12-10-team-readiness-tr6.md`): start `claude` with
   `HOME=/tmp/kg-tr6/home-A` in A and `home-B` in B; the rule is loaded and a KG skill resolves; an
   edit before a `kg query` is blocked; make a KG-held conflict and resolve it with
   `kg sync resolve <8+ char id> keep-local|accept-remote`; pull twice each side, status empty;
   then `kg stop` in each clone and `rm -rf /tmp/kg-tr6`.

## D. Decisions only you make

1. Edge backfill: review `~/Downloads/kg-backfill-candidates-2026-12-09.tsv`; applying it is yours.
2. `kg session repair` (rewrites session links machine-wide).
3. Add a repro+fix task for "vector search empty after re-embed" (life chunk bc93111f)? yes/no.
4. CI: a missing sync-file approval is `info`; say "make it fail" to make it strict.
