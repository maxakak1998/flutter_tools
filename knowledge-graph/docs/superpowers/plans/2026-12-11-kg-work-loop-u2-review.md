# U2 Steps visible: independent review (opus, read-only), 2026-12-11

Verdict: NO-GO until M1 is fixed with a test. Checked and correct: marker key equals kg_marker_key; the packet id
from parseStepRef cannot hold `/` or start with `.`; missing or bad TODO.md never fails pre-edit; no daemon, git
or openPacket on the hot path; blockers by the planStepSync rule; folding at prime, on-anchor, decideEpicGoal,
not on-close.

## HIGH
none

## MED
- M1 A ticked step still reads "ready" on every edit (`src/pr/steps.ts` StepView has no done flag). Fix: `done`
  in StepView, `stepLine` prints `| done: anchor the next ready step`; test.
- M2 Anchoring a step with no goal proposes a goal on the step (cli.ts goal_set line at on-anchor and prime); after
  the tick the goal is archived; one goal per step, never the epic. Fix: goal_set line for beadFamily(ref) with the
  epic's title from sync.

## LOW
- L1 `state/steps/` markers never pruned (SubagentStop / SessionEnd cleanup).
- L2 A subagent that never anchored, or a /clear successor, finds no marker; daemon falls back to the root's anchor.
  Fix: fall back to the root's marker.
- L3 on-close with anchor_cleared does not clear the marker.
- L4 "Next ready step" can name a bead not synced yet. Fix: hint `kg pr todo sync`.
- L5 `beadFamily` inserted between decideEpicGoal's doc comment and the function.
- L6 Docs: docs/hooks-deep-dive.md (~796), CLAUDE.md goal-test row (Part S), prime row (full mode only).
- L7 The `ok:false writes nothing` case runs after the marker was deleted (proves nothing). PATH-only no-git check
  accepted.

## Deviations
1-4 accepted (one JSON emit; keep marker when current_issue absent; ready line only for full packets; test helper
file name mapping).

## Lead rulings
Fix M1, M2, L1-L7 (L7: only the ok:false case) in U2.
