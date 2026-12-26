# Account: The commit check obeys the settings of the folder a commit goes to, and three smaller faults met while using kg are gone
## Summary
Four faults met while working with kg are fixed. The main one: a command acting on an extra working copy was judged by the settings of the folder the session stood in, so a stop could be false or could be skipped.
## What was built
- The commit, push, ready and merge check reads the shared settings of the working copy a command acts on. The parts of one command line still see each other.
- A proof command that sends a package program to another folder is checked against that folder's script list; unclear forms get a "not checked" note.
- Every data file kg saves in the sync folder is written beside the target and renamed over it, and git ignores the second file.
- The health check prints no delete command for a database folder that another working copy of the repository reaches.
## What changes for its users
- A session gets the same answer for a command into another working copy on a branch as a session inside that copy.
- A test command such as `npm test --prefix sub` is accepted when that folder has the script.
- Readers of the sync folder no longer meet a half-written file saved by kg.
## Choices
- A working copy with no branch checked out keeps the earlier answer (lead ruling, after the builder found the clash with an existing rule).
- The first manifest written by `kg init` is saved the same whole way, although the output contract's list of writers did not name it (builder).
## Checks and reviews
The Epic and the output contract passed the agent reviews, including the run after the amendment for a working copy with no branch. The code validation and the merge check results are recorded in the packet.
## Tests
Failing runs on the old code are recorded for the four faults. The new and changed test files pass on the rebased head; the proof file lists each run.
## Risks
- R-10: a project that has not run `kg init` since this change does not ignore the second file, so a crash during a save can leave one visible to git.
- R-11: the health check does not see a use of a database folder from another repository or from outside git.
- R-15: a commit into a working copy with no branch checked out passes with a note from outside and is refused from inside, as before.
- PB-1: the clash found after the reviews is closed by the added criteria; no other case of it is known.
## Pending
None.
