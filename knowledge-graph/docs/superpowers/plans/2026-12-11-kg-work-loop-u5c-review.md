# U5c Commit gate (replaces S6): independent review (opus, read-only), 2026-12-11

Owner ruling behind U5c: KG decision f647c429. Verdict: NO-GO (two HIGH). Checked fine: no misfire on "git commit"
inside strings, echo/grep, commit-tree, log --grep, `git -c k=v commit`, stash; heredoc, -am, -sm, -C HEAD parse;
-a with deletions and renames; commit from a subfolder; tick line quoting; S6 code fully removed; internal errors
fail open; non-commit commands cost nothing beyond the shell case.

## HIGH
- H1 scripts/setup-hooks.sh ~1210 (and the deployed kg-pr-gate.sh): the shell prefilter starts kg only for
  `git push`, `git -C`, `git -c` and PR words, so a plain `git commit` is never judged; Part B of pr-hook-test has
  no commit case. Fix: add `*"git commit"*`, raise ARTIFACTS_HASH (and KG_FORMAT), test through the script.
- H2 gate.ts ~239-244: `git add x && git commit` is judged on the index before the add runs: clean index -> no
  paths -> pass. It is the line kg pr tick prints. Fix: a commit after git add/rm/mv/apply/stash/checkout on the
  same line is judged on `git diff HEAD --name-only` plus untracked non-ignored files (or the add's pathspecs).

## MED
- M1 nested repo / submodule / linked worktree inside root judged against the outer repo (outer branch's packet).
  Fix: for commits, compare `git -C where rev-parse --show-toplevel` with root's; differ -> open ("not gated").
- M2 worktree session: its state/pr is empty and the mirror may not be committed -> blocked, and the fix line
  makes the agent create a duplicate packet. Fix: when git-common-dir differs from git-dir, also look in the main
  worktree's state/pr, else open.
- M3 one broken packet folder (findPacket `unreadable`, also left by a failed restoreFromMirror) blocks every
  code commit. Fix: for commits, unreadable -> open; ambiguous stays a block; restore must not leave a folder
  without packet.json.
- M4 required + not adopted (incl. enabled:false) blocks every commit, KG sync too, skip ignored. Fix: compute
  paths first; KG-data-only commits pass before the missing block.

## LOW
- --pathspec-from-file skipped: bypass. Fix: treat like -a or open.
- --dry-run judged. Fix: return null.
- CommitInfo.only parsed, never read.
- shQuote between tickTask's JSDoc and the function.
- hook-commands.ts header still "open, ready, or push".
- `cd x && git -C y commit` resolves y against cwd.
- Adoption files (.knowledge-graph/settings.json, installed.json, .claude/**) committed on main are blocked:
  acceptable, document it.
- A bypass with a mirror-only packet is recorded in the activity log, not the packet (findPacket without restore).
- readBead may wait up to 5 s when the daemon hangs.
- Skills do not mention the commit gate (kg-troubleshooting; kg-pr-flow is deleted in U6).
- Holes: merge, rebase --continue (no new authored code: accepted); cherry-pick, revert, am, aliases (narrow:
  list as known holes in CLAUDE.md).

## Builder decisions
1-7 and 10 accepted; 8 (nothing recorded -> pass) only once H2 is fixed; 9 (not adopted blocks KG-only
commits) rejected (M4).

## Lead rulings
Fix H1, H2, M1-M4 and every LOW in U5c. H1 changes an artifact: raise KG_FORMAT to 5 and ARTIFACTS_HASH now;
U6 and U7 change artifacts again on the same undeployed branch and refresh the hash with KG_FORMAT staying 5.
Deploy U5a..U6 together, after the clone test of Gate D (KG decision 4c6617c7). Partial suite before fixes:
33 run, all exit 0.
