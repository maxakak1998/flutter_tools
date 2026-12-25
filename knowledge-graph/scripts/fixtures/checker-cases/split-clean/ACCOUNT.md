# Account: Split src/pr/cli.ts by command, so packets that add a kg change command stop meeting in one file
## Summary
All `kg change` and `kg settings` commands sat in one file of 1,135 lines, so changes built side by side kept colliding there. They now sit in one file per group of commands, and the old file only routes a command name to its handler. Nothing a user sees changes.
## What was built
- Twelve command files, one per group of related commands, each with its handlers, help lines and own helpers.
- One shared file for the helpers that two or more groups use.
- A short routing file that joins the groups, prints the command list and starts a command.
- The architecture module of the change flow owns the new folder; the documents name the new places.
## What changes for its users
Nothing: the printed text and exit code of 127 command calls are byte-equal before and after. Developers who change one command group edit only that group's file.
## Choices
- The routing file holds one list of command files; a new group adds one import and one list entry (agent, to meet the rule that a new command of a group needs no edit there).
- The lines were cut from the old file by a script that follows the syntax tree, not retyped (agent).
- The third test that reads the old file by path (the seam check of the sealed validator) was not edited: the check just above it already reads every source folder (agent).
- This change merges before the unmerged approvals branch, which edits one line of the old file; that branch puts its line into `src/pr/commands/packet.ts` when it rebases (lead).
- The Epic and the output contract now name that one branch as the exception to "no other open change edits the old file": the first validation failed on R-1, E-1 and EV-1 because the start condition was already false when the contract was approved (lead).
## Checks and reviews
- Agent reviews of the Epic and of the output contract, at planning and again after the exception was written in (one low finding open: BR-7 does not say which of its two rules for a later edit of the old file is the normal case).
- Line comparison of the old file with the new files: only comments, wrapping lines and table lines differ; no helper is there twice.
- Module check on a new import graph: passes, with no contract or baseline edit.
- Trials: a forbidden line in a command file makes each of the two edited tests fail; an option added to one group changes only that group's file.
## Tests
The test files named by the tasks pass on the build; the CI suite of the pull request runs the full set. Two tests were edited to read the new places.
## Risks
- [PB-1] The unmerged approvals branch edits one line of the old file; it merges after this change and has to carry that line into `src/pr/commands/packet.ts`.
- [R-3] A second unmerged branch (small annoyances in the change flow) edited two help lines of the old file after this work started; it merges after this change and moves them itself.
## Pending
None.
