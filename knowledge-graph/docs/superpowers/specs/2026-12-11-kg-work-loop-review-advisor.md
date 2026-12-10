# Work loop review: advisor (advisor-work-loop, opus, 2026-12-11)

Reviewed: 2026-12-11-kg-work-loop-design.md. Verdict: approve once the 3 changes at the end are made; two spec
claims are false in today's code.

Note: this report was written before the owner's ruling that hotfix is never an exception (decision 311b346c);
its answer to Q1 and its chore mode are superseded where they conflict with that ruling.

## 1. Open questions

- Q1 hotfix: keep it as the only exception to APPROVAL, but add a follow-up check: a hotfix packet merged with no
  approval of its bead within N days shows up in doctor/prime. Hotfix is already narrow (S1: branch_patterns +
  target_patterns, gate.ts:52-68, cli.ts:289-295). [Superseded by decision 311b346c.]
- Q2 approver: a shared `pr.approvers` list (git emails), and approve refuses when CLAUDECODE /
  CLAUDE_CODE_SESSION_ID is set. Today the only guard is `isTTY` (cli.ts:564), and `--by` is free text
  (cli.ts:568). An agent gets past it with `script -q /dev/null kg pr approve X --by Owner`. "Records the name"
  proves nothing.

## 2. "Mandatory" holes (code evidence)

- A push with no packet passes: findPacket 'none' -> continue (gate.ts:271), and S3 judges only branches already
  handed over. A direct push to main, or a branch that never opens a change, is never checked.
- Pre-edit hooks match Edit/Write only. Bash edits (sed -i, cat >) skip the step line and the "no code before
  approval" rule.
- KG_PR_GATE_SKIP is an env word the agent can set itself. It is recorded (gate.ts:244-255), and S4 makes a hook
  bypass info only.
- No CI, or a teammate without kg: the hooks fail open.

Smallest fix:
- (a) State honestly that CI `--packet-dir` plus branch protection is the only real enforcement; local hooks
  guide.
- (b) A packet is required per DIFF, not per task: read-only work (questions, reviews, spikes never merged) needs
  none, and prime prints info, not "open one".
- (c) A `chore` mode built like hotfix: allowed only when the diff matches `pr.chore.paths` (docs/**, *.md) and
  stays under about N lines; one-line EPIC, no approval, one task, one evidence run.
- (d) The gate blocks a push that carries commits not on target when the branch has no packet.

## 3. Write-back

- W2 (findings referenced): keep, cheap and real.
- W1: agents game it by re-running until green or by adding vague task lines, and flaky tests add noise; check it
  only at `--complete`, against ONE "Problems" log in TODO.md.
- Cut W3 and the four Revisions sections: the approval hash already proves a change and a person re-reads before
  approving. Pure ceremony.
- Keep `--resume` (computed); it needs a snapshot of each task's served items at tick time.

## 4. Step anchors

- The goal mismatch compare is strict: `goal.issue_ref !== ref` (cli.ts:1964, 2397). Every step anchor
  `<epic>/<pkt>/T-x` prints "goal belongs to bead X ... goal_clear". Fold step refs to their epic first.
- Refusing the anchor does not stop the work. The agent runs unanchored, and resolveAnchor falls back to the
  root's anchor, so captures lose the link. Warn on a blocked step and enforce at TICK instead: lint rejects a
  ticked task whose blocker is open.
- F3 known limit 1: in auto mode the subagent's tag is dropped, so its step anchor overwrites the LEAD's anchor.
- Parallel subagents ticking one TODO.md hit Edit conflicts. Add `kg pr tick T-x` (atomic edit + todo sync).
- FALSE CLAIM: "epic cannot close early". handleIssueClose does not check blocked_by and SWEEPS open steps closed
  (issue.ts:419-446); blocked_by only filters issue_ready. Either refuse to close while steps are open (abandon is
  the escape) or fix the text.
- FALSE CLAIM: "each task is a step bead". Steps are created only after epic approval, so hotfix packets have
  none. Say so.

## 5. Missing / cut

- Missing: chore mode; tick command; the epic-close rule; step->epic folding in goal/prime; what counts as "a
  task" (per diff).
- Cut: W3, the Revisions sections, the anchor refusal (becomes a tick-time lint), `kg pr switch` for now (classes
  3/4 work with approve + new + `issue_ready`; build it when a real pause happens), and the 5 worked examples
  (keep 3: screenshot bug, hotfix, feature).

## 6. Order

Put W5.5 first: the packet for knowle-d90xs2t needs step anchors, tick and the close rule from day 1. Then W5.1
together with chore mode, then W5.4, then W5.2-lite. W5.3 last, or dropped.

## Top 3 changes before approval

1. Packet per diff plus a pattern-bound chore mode. Name CI `--packet-dir` plus branch protection as the only hard
   gate, and add the no-packet push block.
2. Approval: `pr.approvers` list plus refusal when the agent env vars are set. Hotfix keeps its exception, with a
   follow-up approval check. [Hotfix part superseded by decision 311b346c.]
3. Fix the two false claims (epic close sweeps steps; hotfix has no steps). Replace anchor refusal and
   W3/Revisions with tick-time lint, `kg pr tick`, step->epic ref folding, and one Problems log.

## Addendum (after the owner's ruling that hotfix is never an exception)

This replaces the Q1 answer and the chore mode above: no mode may skip a file or the approval.

What hotfix mode is today (code):
- set.json `modes: { full: [EPIC, OUTPUT, TODO, EVIDENCE], hotfix: [EVIDENCE] }`: a hotfix packet has one file.
- Every `mode === 'full'` branch skips the bead/approval checks for hotfix: lint.ts:245 and :462, gate.ts:41,
  :102, :147, :178, :188, export.ts:168, handover.ts:118.
- `kg pr evidence claim` stands in for acceptance criteria.
- No approval means no step beads and no epic goal (cli.ts:314).
- S1 (gate.ts:52-68) plus `rebind` tie hotfix mode to `pr.hotfix.branch_patterns` and `target_patterns`.

What it must become:
1. Delete the `hotfix` entry from `modes` and every `mode !== 'full'` skip. All checks run on every packet: P1
   (all four files), B (approval valid for the content hash), C, E, W4.
2. Keep "hotfix" only as a label for the branch mechanics (S1, cut from a release branch, `kg pr rebind` back to
   main): `kind: hotfix` in packet.json instead of `mode`.
3. Remove `kg pr evidence claim` (or keep it as a migration path that writes the claim as an OUTPUT required
   proof). A claim is an acceptance criterion: "AC-1 the crash on X no longer happens [repro test]".
4. Hotfix packets then get step beads, an epic goal and anchors.

How an urgent fix stays fast (approval waiting is the only real cost):
1. `kg pr new <slug> --hotfix --bead <ref> --from-incident "<what broke>"` pre-fills all four files from a short
   hotfix template set: EPIC (problem, 1 AC "reproduction passes", out_of_scope "everything else"), OUTPUT (1
   requirement, 1 required proof), TODO (T-1.1 reproduce with a failing test, T-1.2 fix, T-1.3 prove), EVIDENCE
   (empty ledger). `kg pr epic check` passes as generated.
2. Investigation before approval is allowed (read, run, reproduce); no commit. The diff starts after approval.
3. Approval by whoever is on call in a shared `pr.approvers` list; prime and the agent print the exact command.
4. No separate follow-up approval; a later full feature links to it via `issue_relate`.

Revised chore answer: replace "chore mode" with SHORT FORM: the same four files and the same approval, from
minimal skeletons (the same template mechanism as the hotfix set). Nothing is skipped. Keep: packet per diff, not
per conversation; CI `--packet-dir` plus branch protection as the hard gate; block a push of new commits with no
packet; `pr.approvers` plus refusal when the agent env vars are set.

Build impact: the hotfix-mode removal is small (delete the mode and its branches, adjust pr-lint/gate/handover
tests that use hotfix fixtures, migrate claim rows). Do it inside W5.1 with the short-form/hotfix templates.
