# Account: A stored note found wrong is hidden in one call, and a note that is only doubted says so wherever it is read

## Summary
An agent that finds a stored note wrong now says how it knows. Something it checked, or the owner's own words, hides the note in one call. Reasoning alone keeps the note and adds one short "in doubt" line wherever the note is read, so the agent can ask the owner in the chat. The evidence is kept with the note and reaches the other machines of the team.

## What was built
- A refute now needs a kind (`reality`, `owner` or `reasoning`) and evidence. A confirm with `reality` or `owner` brings a refuted note back.
- Each note keeps its verdicts in one new synced list, `verdicts`, at most six entries. Whether a note is in doubt is worked out from that list.
- Refuted notes no longer show in the recent decisions, the unlinked-notes list, the notes linked to a new bead (both the back-scan and the automatic link), or the rules to confirm at a bead close. The archived old text of an evolved decision is no longer listed as recent.
- A database written by an older build moves the field into its column once, at the daemon start. The sync format number goes up by one.

## What changes for its users
- One refute with evidence hides a note. Before, it took two and the reason was only logged.
- A doubted note shows `in doubt <date>: <reason>` in query results, hook texts, `kg query` and `kg issue show`.
- An older kg build can still read the notes but refuses to write them until it is updated.
- The board shows nothing new.

## Choices
- One list with a merge rule, not tags, not a single latest verdict, and not a separate doubt column: each of those could lose the owner's answer or bring a cleared doubt back after a merge.
- A learning refuted once with `reality` or `owner` is still cleaned up after 14 days.
- When one machine refutes and another confirms before they sync, the note stays hidden and both verdicts are kept.

## Checks and reviews
- The Epic and the output contract each passed an independent agent review.
- The change was rebased over `near-at-store`; the rule file stays within 3,000 characters and the artifact check passes.

## Tests
- Two new test files failed on the old code and pass now; the sync, storage, hook and protocol tests pass.
- One run of `consult-push-test` failed with 28 checks while the machine was at load 37: the test's 60-second limit stopped `kg init` during `scripts/setup-hooks.sh`. The same code passes 144 of 144 at normal load. No limit was raised.

- CI was red twice before it passed. A date test of the PR tools (`scripts/packet-truth-test.ts`, not part of this feature) stopped passing after 2026-12-24 10:00 UTC on any branch, because it wrote a fixed time beside the real clock; its text edit no longer depends on the order (PB-2). The new test left a `surrealdb` folder in the temporary folder, which the runner counts as a failure; the case now removes it (PB-3).

## Risks
- `scripts/setup-hooks.sh` takes 10 to 19 seconds on a lightly loaded machine. This change does not touch it, so on a very loaded machine the tests that run `kg init` can time out again (PB-1).
- A note edited on the older build, and not yet exported when the machine is updated, can be reported as a clash for a person although only one side changed. OUTPUT.md moves the recorded hash for unchanged notes only, and no test covers the edited case (R-12).

## Pending
- Making `setup-hooks.sh` faster is not part of this change.
