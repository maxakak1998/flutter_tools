# U5a Mandatory flow and the S6 push block: independent review (opus, read-only), 2026-12-11

Verdict: NO-GO until H1 is fixed. Checked: remote is pr.remote; no refspec -> current branch; detached HEAD ->
nothing; HEAD dst -> current branch; `+` and refs/heads/ stripped; --delete, `:x`, --tags pass; a branch never
pushed works (base = target); a missing remote ref -> "not gated"; internal errors fail open.

## HIGH
- H1 src/cli.ts ~1048: `kg init` writes the pr section with no flowRequired condition. Any repair `kg init` in
  upcoz (before U6) adopts the project for every teammate once committed: the old gate switches on. Fix: call
  setupSettings only when flowRequired(target) is true after installAndPrint.

## MED
- M1 `enabled: false` is a dead end: hook/doctor/prime say "run kg init", setupSettings sees an object and
  changes nothing; KG_PR_GATE_SKIP ignored. Fix: setupSettings deletes `pr.enabled: false` and says so.
- M2 gate.ts ~235: the not-adopted block runs before the scope checks: `git -C ../other push`, `cd ../x && git
  push`, `gh pr create --repo other/x`, drafts and non-git folders are blocked. Fix: per action, after dir/repo
  checks and the draft skip.
- M3 gate.ts ~203: bare tag names (`git push origin v1.2.0`, `git push origin tag v1.2.0`) are treated as branches
  and blocked by S6. Fix: a src that is a tag and not a branch passes; skip the `tag` keyword.
- M4 bypasses: a draft-MR push (`git push -o merge_request.create -o merge_request.draft`, `glab mr create --draft
  --push`) skips S6; `--all` / `--mirror` are "not judged". Fix: S6 on the refspecs of every action that pushes,
  before the draft skip; in a required project block --all/--mirror with a fix line.

## LOW
- src:dst with different names: lookup by dst only. Fix: also by the src branch.
- findTrackedPacket accepts untracked/ignored/forged files; pr.handover.dir base not checked under
  .knowledge-graph/reports/. Fix: only git-tracked files (ls-files / ls-tree), reuse export's base check.
- --no-merges: only content a merge commit adds itself escapes; accepted (optional --cc check).
- Doctor prints `PR flow: ok` without flowRequired. Fix: both doctor lines behind the condition.
- Speed: 3 git processes per commit in commitIsKgDataOnly. Fix: one `git log --name-only -z` (or top/prefix once).
- Test gaps: bare tag, a:b, HEAD, HEAD:refs/heads/x, -u, +, refs/heads/, --all, --delete, detached HEAD, a merge
  commit, a draft-MR push, git error failing open, doctor PR flow, kg init output.

## Deviations
- Block ignores KG_PR_GATE_SKIP when not adopted: accept (spec W5.1: missing or disabled is not off); the escape is
  kg init / kg pr setup writing the section locally, then KG_PR_GATE_SKIP works. Requires M1.
- setCheck fixes still `kg pr setup`; findTrackedPacket scans packets + reports; pr-setup-test deletes the skill
  folder by hand: accept.

## Lead rulings
Fix H1, M1-M4 and every LOW except --no-merges (accepted) in U5a. Partial suite before fixes: 33 run, all exit 0.
