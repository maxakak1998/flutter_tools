# Account: The health check no longer tells a person to delete the project's real database when a worktree links to it
## Summary
`kg doctor` could print a delete command that removed the project's real database, when a worktree reached it through a link. It now follows links before it judges a folder.
## What was built
- A four-step rule for each worktree: the project's own database, then another project's database, then a database behind a link, then a true leftover.
- A new warning without a delete command for a database reached through a link.
- A longer no-project line that says how to connect a worktree.
- A test with real linked worktrees, and the matching docs.
## What changes for its users
A worktree linked to the main kg folder gives no warning. A worktree behind a link to some other folder gives a warning naming both paths and no command. A true leftover gives the same line and command as before.
## Choices
- No delete command behind a link: kg cannot know who uses that folder (BR-3, decided in the Epic, agent review).
- How kg finds a project is unchanged; the line only names the way that works today (Epic, out of scope).
## Checks and reviews
- Epic and output contract: agent review, converged.
- Plan lint: passed.
- Code validation, first run: failed on R-2. With the project in a worktree, the main checkout could get the delete command (PB-1). Fixed: the main checkout never gets a line; a test covers it.
- CI run 51702241582 on 3df9e06: see the attached file.
- CI run 51699498584 on bcdcfef: green. One test outside this change, `scripts/close-gate-test.ts`, failed its first attempt and passed alone: it reads a sync chunk file (line 379) while `src/sync/export.ts` line 162 is still writing it. Not fixed here.
## Tests
- `scripts/doctor-worktree-link-test.ts`: 31 passed, 0 failed; on the old code (before the last case was added) 13 passed, 17 failed.
- `scripts/newcomer-cli-test.ts`: 27 passed, 0 failed.
## Risks
None.
## Pending
Validation, the gate and the merge. The flaky test named under Checks needs its own fix.
