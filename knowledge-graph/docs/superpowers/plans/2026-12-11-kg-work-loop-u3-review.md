# U3 Remove the approval command: independent review (opus, read-only), 2026-12-11

Verdict: GO, with MED-1 and LOW-2..6 in the same commit. Old data checked: old goal files (approved_by/at
ignored), old sync files (issue_approval ignored, column still round-trips), old EPIC.md with an `Approved:`
footer (skipped; packetHash excludes the footer); no caller of issue_approve / approveBead /
waitForSyncApproval is left.

## HIGH
none

## MED
1. scripts/pr-handover-test.ts (~99): the only test that the CI gate fails on an EPIC.md edited after export now
   only asserts "no B2". The guarantee holds through S5 (Epic content hash in packetHash, gate.ts ~41, ~159) but
   nothing tests it. Fix: assert runGateDir gives an S5 violation with reason "edited" on that variant.

## LOW
2. src/pr/gate.ts:165 HANDOVER_SKIPPED still mentions "whether a person made the approval".
3. Stale comments: packet-store.ts:49, step-ref.ts:2, issue-steps.ts:60.
4. Docs: CLAUDE.md runApprove / Part D mentions (~180, ~1038), garbled "no approval" (~1023), "(U3)" plan-unit
   citations in permanent docs (docs/tools.md:3, CLAUDE.md ~935, ~175-177, docs/storage.md): cite KG decision
   07a5a90c.
5. Orphans: unused approvalFor import (pr-handover-test.ts:56); pr-lint-test.ts:43,45,185 set issue_approval
   only to silence the deleted B2.
6. isReplacement's old-text acceptance (goal-store.ts:186) untested: archive with `replaced by the approved Epic`,
   assert takeLastEnding returns null.
7. Accepted: an old CLI against a new daemon gets `Unknown method: issue_approve` (internal); install.sh replaces
   both. A CI job must use a kg build with U3 (note for Gate D 1c).
8. Accepted gap until U5b: the Epic's git history replaces the approval hash; S5 still catches edits after export.

## Deviations
1-4 accepted (4 with MED-1); 5 accepted for the fixture, rejected for B2-only callers (LOW-5).

## Lead rulings
Fix MED-1, LOW-2..6 in U3. LOW-7 and LOW-8 accepted; LOW-7's CI note goes to Gate D.
