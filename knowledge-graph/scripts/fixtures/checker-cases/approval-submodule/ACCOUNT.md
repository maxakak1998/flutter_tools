# Account: A project that sets nothing asks the owner about the plan and the finished work, not about the output contract
## Summary
A project with no approval lines in its settings stopped for the owner at the output contract, which he does not want to review. The built-in value of that point is now `agent`, and installing the new version closes the open questions that no longer wait for him.
## What was built
- The built-in value of the output point is `agent`; epic and hand-over stay `owner`, release stays `agent`.
- A new command, `kg projects close-asks`, closes the open questions the agent now decides in every listed project, and keeps each record with the reason.
- The waiting command prints that reason when its question is closed.
- The installer runs the new command after its check of the projects.
## What changes for its users
In a project that sets nothing, the owner is asked about the Epic and the hand-over only. After an install, the questions of points the agent decides are gone from kg board and from the reminders.
## Choices
- A question with a packet is judged by the working copy on the packet's branch, one without a packet by every working copy (Epic BR-7, decided by the lead).
- One rule for all four points, not only output: a question at an `agent` point waits for nobody.
- A project folder that fails in a way the contract does not name (for example it cannot be opened) prints `<folder>: cannot be read, left open: <error>` and the run goes on (builder).
## Checks and reviews
The Epic and the output contract passed independent agent reviews before the code. The module check and the CI suite run on the final commit (EV-6, EV-7).
## Tests
The new tests failed on the old code (40 failed lines in the switch test, 1 in the install test) and pass on the new one: 106 in the switch test, 47 in the install test, and six related test files. An extra check beside E-16 covers a question whose packet's branch is checked out on a disk that is not attached (lead's ruling on output review P6). The wait command of the old version was run against the new command and ended as closed. The first CI run failed because one new test gave a folder its permissions back in a way another test forbids (PB-3); it was fixed and CI passed.
## Risks
None.
## Pending
None.
