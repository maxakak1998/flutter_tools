# U1 Steps core: independent review (opus, read-only), 2026-12-11

Verdict: NO-GO until H1, M2, M3, M4, M5 are fixed. Lead rulings at the end.

## HIGH
- H1 `issue_update {status: closed}` closes an Epic with open steps (`src/tools/issue.ts` handleIssueUpdate); the
  refusal lives only in handleIssueClose. After that, planStepSync skips the closed Epic, abandon cannot drop the
  steps, re-close is a no-op: steps stay open forever. Fix: the open-step check in handleIssueUpdate when the
  next status is closed and the bead is not closed yet.

## MED
- M1 No escape when the packet folder is not on this machine (teammate imported the steps; after
  `kg pr remove --purge`): cannot close the Epic, a step, or abandon.
- M2 `(after ...)` self-reference, later-phase id, or cycle not rejected: tick refuses forever. Fix: I3 flags them.
- M3 The close refusal names only `kg pr tick`; the usual cause is unsynced TODO.md. Fix: name
  `kg pr todo sync`, `kg pr tick T-x`, `kg pr abandon`.
- M4 Doc drift: docs/tool-handlers.md:207 (approval), :209 (closed_steps), docs/mcp-server.md:65 (tick),
  step-ref.ts:38 comment (close sweep).
- M5 W4 "no captured proof" branch untested. Fix: delete EV-4's run file, resync, expect E4,W4 / E7,W4.

## LOW
- L1 Stale-lock break race (two waiters; finally removes someone else's lock). Fix: rename the stale lock to a
  unique name, then remove it.
- L2 Lock held through syncSteps (15 s fetch timeout) but waiters give up after 5 s.
- L3 packet.json written non-atomically; other writers do not take the lock. Fix: temp file + rename in
  writePacket.
- L4 Misplaced `(after ...)` stays as text silently. Fix: warn when the text still holds `(after `.
- L5 The notes exemption is any `- [EV-x] ...` line, same as E4 (deviation 1 described it as stricter).
- L6 Unknown `after` ids stored as blockers. Fix: filter `after` to the requested tids in planStepSync.
- L7 W4 skips silently on a broken ledger. Fix: the same info line as the E rules.

## Deviations
1 accept, 2 accept (T-4.1 was already ticked in the fixture), 3 accept, 4 reject (see M5), 5 accept.

## Lead rulings
- Fix: H1, M2, M3, M4, M5, L1, L2 (wait 20 s), L3, L4, L6, L7. L5: no code change.
- M1 deferred to U5b: the tracked packet mirror puts the packet folder in git, so a teammate has it. The
  `--purge` case stays a known limit until then.
