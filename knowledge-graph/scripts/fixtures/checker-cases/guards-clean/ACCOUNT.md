# Account: The KG server itself refuses a store, new version, promotion or validation that breaks a KG rule, so the guards also hold where hooks are missing
## Summary
Six KG rules on a store, a new version, a promotion and a validation were checked only by a hook script, so a machine without the script accepted a careless write. The KG server now makes the same checks itself, with the same words.
## What was built
- The shared part of the server refuses a call that breaks one of the six rules before anything is saved, and names every broken rule in one answer.
- The session part remembers that the topic list was read and tells the shared part with each store; a caller cannot set that value itself.
- A refusal carries the error code that means "correct the call", also when it quotes a text that looks like another fault.
- The script that gives advice after a failed KG call says nothing about a rule refusal.
- The docs say what the server checks and what the script still adds.
## What changes for its users
An agent without the hooks is now refused a wrong store, new version, promotion or validation and is told how to fix it. A validation whose evidence is only spaces is refused. With the hooks installed, nothing visible changes: the script refuses first, as before. A correct call answers as before.
## Choices
- The guard script stays as it is (two layers); the plan made that choice in the Epic.
- Only an explicit "not read" refuses a store for the topic list, so a session part from before the update and a direct program call are not judged by that rule.
- The branch was built on a local temp base before the reduction of the scripts was merged, by the lead's ruling, and moved onto the target branch with `git rebase --onto` (PB-1). The Epic's assumption line was amended to match.
- The parity test covers the rule cases of the script's test that have a server counterpart; the cases about jq, unreadable input, a missing session id and agent ids belong to the script alone.
## Checks and reviews
- The Epic and the output contract passed their agent reviews, converged, after the amendment.
- Rebase onto the target branch: no conflict.
- The module check reports each changed source file owned by one module.
## Tests
- The new server test runs real session parts against a temporary daemon with no hook installed: 150 checks pass; on the old code 73 of them failed.
- The envelope, hook-workflow and guard-script tests pass; the first two failed on the old code.
- Two comparisons with the old code are attached: a new session part on an old shared part saves a store, and tool list, answer fields and start block are unchanged.
- The full suite runs in CI on the pull request.
## Risks
- A project that has not run `kg init` since this change keeps the old advice script, which adds wrong advice about a locked database after a server refusal (R-13, R-16).
- A helper agent that never read the topic list passes the server when its main agent did; only the script judges helpers one by one (R-10).
## Pending
None.
