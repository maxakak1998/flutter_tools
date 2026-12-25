# Account: One setting decides whether the agent stops for the person
## Summary
`pr.approvals.<point>` is now the one switch for the stops at the Epic, the output contract, the hand-over and the release. Before, a project with `agent` points was still asked, because `kg change ask` never read the setting and the skill told the agent to ask whatever it said.
## What was built
- `kg change ask` writes a record only where the point is `owner`; where it is `agent` it says that the agent decides and writes nothing.
- The built-in value of the Epic, output contract and hand-over points is now `owner`; release stays `agent`.
- A value in the shared settings file replaces the built-in value; a personal file can still only raise a point to `owner`.
- This repository's settings file sets its three points to `agent`.
- The skill, the approval design, the command reference and the short texts say the same as the code.
## What changes for its users
- A project that set `agent` is no longer asked, and kg board shows nothing for those points.
- A project that set nothing now stops at the Epic, the output contract and the hand-over until the owner answers.
## Choices
- An urgent packet's hand-over stays the owner's whatever the setting says (planner).
- The fixture project of the tests writes its four points as `agent`, because its users test the gate and not approvals (planner).
- A rule of the settings layers changed: an `owner` that comes from the built-in value does not block a shared `agent` (planner, needed once the built-in value became `owner`).
## Checks and reviews
- The Epic and the output contract passed an independent agent review.
- The person decided the rule on 2026-12-24.
## Tests
- `scripts/approvals-switch-test.ts` (parts A to F) was recorded failing on the old code and passes on the new one.
- The approval, release, agent-review, goal, worktree-hook, skill and docs tests named in the proof rows pass.
## Risks
- A project that never set the points is stopped at its next Epic, output contract or hand-over until the owner answers (R-3).
## Pending
- A chat reply saved with `kg change review --person` is stored without judging its words; a later bead covers it.
