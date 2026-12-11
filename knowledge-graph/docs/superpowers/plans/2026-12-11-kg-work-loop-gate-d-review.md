# Gate D fixes (G1, D2, D3, D5): independent opus review

Reviewer: opus (Plan agent, read-only), 2026-12-11. Diff reviewed: uncommitted G1 (lead) + D2/D3/D5 (builder-gd).
Suites at review time: pr-hook 206/0, pr-packet 45/0, goal 175/0, sync-base 43/0, pr-gate 40/0. No HIGH.

## MED
1. gate.ts:338-341 the target-branch check runs only after the packet opens, so every earlier open path lets a code
   commit on main through with a `not gated` line: a linked worktree on main without a local packet (326), an old
   packet on main whose mirror cannot be restored (324), any broken packet folder (331), the 2 s read timeout (329).
   An old packet on main with a K2 violation also gets "fill the Epic" first. Fix: compare against
   `pr.target_branch` right after the detached-HEAD check, before the packet lookup; keep the `o.packet.target` check.
2. Four sites decide "target branch" differently: commit gate (gate.ts:339) and nudge (gate.ts:382) use packet
   target OR setting; `kg pr new` (cli.ts:251) only `--target` / setting; `kg pr rebind` (cli.ts:408) `--target` /
   packet target, never the setting. `kg pr new x --target develop` on main succeeds and then every commit blocks.
   Fix: one helper used by all four.
3. gate.ts:378-380 the D5 nudge in a linked worktree says "No packet" while the gate accepts the branch through the
   main worktree's packet (state/pr is gitignored); this can drive a duplicate `kg pr new`. Fix: fall back to
   `mainWorktreeRoot` like the gate. No test.

## LOW
4. Nudge git calls have no timeout (a hung git holds every Edit up to the hook timeout); "one git call" is wrong
   (`findTrackedPacket` runs `git ls-files`). Fix: short timeout, correct the claim.
5. gate.ts:373-374 a file outside the project counts as not KG-owned, so the nudge fires for /tmp or sibling repos.
   Fix: silent outside the project.
6. cli.ts:1051-1056 runInit raises kg_format after installAndPrint; an install exit 1 (no jq) skips the raise, and a
   write error is uncaught. Fix: raise before the install, inside try.
7. CLAUDE.md:225 the D2 sentence splits "has no packet ... or `commit: fill the Epic...`"; rebind refusal "the same
   way" but the prefix differs; the `pr <sub>` row (219) does not mention the D2 refusal of new/rebind.
8. Test gaps: packet target != setting; linked worktree on target; K2-on-target message; nudge with only a tracked
   mirror, detached HEAD, outside-project file, linked worktree; hook test for the D3 text on the target branch.

## Verified ok
Slash branch names compared exactly; targets never carry a remote prefix; detached HEAD still blocks, nudge silent;
KG-data-only commits pass before D2; KG_PR_GATE_SKIP bypasses D2 (tested); `kg pr new` refuses before reading the bead
and writes nothing; refused rebind leaves the packet unchanged; fresh kg init already writes KG_FORMAT and the daemon's
raise is unconditional; inline KG_SETTINGS in the command cannot move the target; nudge fails open; no new template
literals in src/pr.

## Lead rulings
Fix all (MED 1-3, LOW 4-8). MED 2: a branch is a target branch when it equals `pr.target_branch` OR the packet's own
target (the given `--target` for `kg pr new` / `kg pr rebind`); one helper for the four sites. A release packet on the
integration branch is blocked by design (KG_PR_GATE_SKIP remains). LOW 4: timeout 500 ms per git call in the nudge.
