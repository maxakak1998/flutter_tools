The commit check obeys the settings of the folder a commit goes to, and three smaller faults met while using kg are gone

# In short
Four faults met on 2026-12-25 while working with kg. The main one: a commit made in an extra working copy was judged by the settings of the folder the session stood in, so work that needed no owner was stopped, and the opposite also happens: a stop the owner asked for can be skipped. The other three: a valid test command is refused, a note file can be read half written, and the health check can still advise deleting a database that another working copy uses.
# Problem
Each item below is a fault with a proven cause.
1. Commit check (this Epic fixes it). The check runs before each commit. It finds the branch and the folder of the commit correctly, but it reads the settings of the folder the session runs in. Cause: `src/pr/gate.ts` looks up the project from the session's folder and loads that folder's settings (source: file:src/pr/gate.ts:415). A trial in a throwaway project showed both directions: with "owner" in the main folder and "agent" in the extra working copy the commit into that copy was refused; with the two values swapped it was let through, although the same commit run from inside the copy was refused.
2. Proof check for package scripts (this Epic fixes it). A recorded proof such as `npm test --prefix sub` runs the tests of the folder named after `--prefix`, but the check looks for the script in the project's own `package.json` and says there is none. Cause: the check reads one fixed file and never looks at the option (source: file:src/pr/lint.ts:659).
3. Half-written note files (this Epic fixes it). kg saves each note as a file that git and other kg programs read. It empties the file and then fills it, so a reader in between gets an empty or cut file. Cause: the save writes straight into the final file (source: file:src/sync/export.ts:162). One test run on the build server failed this way with "Unexpected end of JSON input". A trial with one program saving and one reading got a cut file about once in ten reads.
4. Health check (this Epic fixes it). kg doctor prints a delete command for a database folder that another working copy of the same repository uses through a link. Cause: each working copy is judged alone and nothing asks whether another one leads to the same folder (source: file:src/cli.ts:433). A trial with three working copies printed the delete command for the folder in use.
# Goal
A commit into a working copy that is on a branch and holds the kg project gets the same answer from every session of that project, wherever the session stands. A proof command that names another folder is checked against that folder. No reader sees a half-written file that kg saved in the sync folder. The health check gives no delete command for a database folder that another working copy of the repository reaches.
# Terms
- working copy: a folder in which git has checked out one branch; a repository has one main copy and may have extra ones (git calls them linked worktrees)
- commit check: the program part that kg runs before a commit, push or merge command and that can refuse it
- shared settings: the project's settings file that git tracks, so each branch can hold its own version
- personal settings: a settings file on one computer that git does not track; there is one per project, in the main copy
- "owner" and "agent": the two values of an approval point; "owner" means the work waits for the owner's yes, "agent" means it does not
- packet: the plan and proof files of one change, kept in the main copy for every working copy
- proof check: the part of kg that reads a recorded test command and says whether it can serve as proof
- sync folder: the project folder with the note files that git shares with the team
- database folder: the folder in which kg keeps a project's database; it is leftover when kg in that working copy uses another one
- approval point: a moment in the work (the plan, the output contract, the finished change, a release) that a setting gives to the owner or to the agent
- bead: a work item in kg, with a short name such as knowle-mblbd9v
- `.knowledge-graph/settings.json`: the file of the shared settings
- link: a symbolic link, a name in one folder that leads to another folder
- `src/pr/gate.ts`: the code of the commit check
- `src/pr/lint.ts`: the code of the proof check
- `src/sync/export.ts`: the code that saves the note files
- `src/cli.ts`: the code of the health check
- `package.json`: the file in which a JavaScript package lists its scripts, such as its test
- `--prefix`, `-C`, `--dir`, `--cwd`: options that tell a package program to work in another folder
- `npm`, `pnpm`, `yarn`: three programs that run package scripts
- `config.json`: the file that marks a folder as a kg project
# Users
- Agents and people who run kg from one folder and commit in another working copy.
- Projects whose tests live in a subfolder.
- Anyone who reads the health check's advice.
# User journey
1. A builder's session stands in the main copy. It commits in an extra working copy whose settings say "agent".
2. The commit is refused with "epic needs the owner's approval", while the same check run inside that copy passes.
3. In another project a green test run in a subfolder is refused as proof.
# Business rules
- [BR-1] A commit, push, ready or merge command is judged by the shared settings of the working copy it acts on: the folder it names, or the session's folder when it names none. The personal settings still count as before: they can raise a point to "owner" and cannot lower it. This is not a new meaning of a setting. The documents already say: "In a linked worktree the shared layer is the worktree's own `.knowledge-graph/settings.json`" (source: file:docs/cli.md:42), and about the check: "every action is judged for the folder it acts on (gate-target.ts), never for the folder the hook runs in" (source: file:src/pr/gate.ts:521). The code did not follow them. Example: the main copy says "owner", the extra copy says "agent", and a session in the main copy commits into the extra copy: the commit does not wait for the owner.
- [BR-2] The rule works in both directions, so a stop is not lost. Example: the main copy says "agent", the extra copy says "owner", and a session in the main copy commits into the extra copy: the commit waits for the owner.
- [BR-3] Exceptions to BR-1. (a) A command that names a change by its number, or a branch, is checked with the settings of the working copy that holds that branch, as today; only the switch that turns the check on and the name of the remote come from the command's folder. (b) A working copy that holds no kg project of its own, for example because the kg folder is kept out of git, is judged by the session's project as today. (c) A folder in another repository is judged by that repository's own project as today. (d) A session that stands in a folder with no kg project is not checked, as today. (e) A working copy with no branch checked out is judged by the session's project as today, so a commit into it from the main copy passes with a note, while the same commit from inside it is refused. That difference is older behaviour, and this change leaves it alone. Example for (e): an extra copy made at a commit without a branch; the commit from the main copy passes with the note "no branch is checked out". Example for (b): the extra copy has no kg folder, the main copy says "owner", and the commit from the main copy waits for the owner.
- [BR-4] One command line may act in several working copies. Each part is judged by its own copy, the line is refused when any part is refused, and parts that depend on each other still see each other. Example: "put change 84 back to draft, and then push from the extra copy" is let through as today, although the two parts act in two copies.
- [BR-5] A proof command that sends `npm`, `pnpm` or `yarn` to another folder of the project's repository is checked against the `package.json` of that folder. Only the options and places the program itself accepts count: for `npm` it is `--prefix` or `-C` before a lone `--`; for `pnpm` it is `-C` or `--dir` before the script's name; for `yarn` it is `--cwd` as the first word after `yarn`. Example: `npm test --prefix sub` passes when the folder sub has a test script and fails when it has none.
- [BR-6] When kg cannot tell which `package.json` counts, it prints a note that the command is not checked, and does not refuse it. Cases: an option that selects packages, by name or all of them, wherever it stands before a lone `--` for `npm` or before the script's name for `pnpm` and `yarn`; any other option before the script's name, more than one folder option; a folder option of `pnpm` or `yarn` at another place than BR-5 names, because versions of these programs differ there; a folder outside the repository or behind a link, and a `yarn` folder with no `package.json` (`yarn` then looks in the folders above). Examples: `npm test -w app` and `npm test --workspaces` give a note. Commands that do not have the form "program, options, then test or run with a script's name", such as `yarn workspace app test` or `npm start`, are outside this check: they are accepted with no note, as today. A named folder with no `package.json` is refused for `npm` and `pnpm`, because these programs fail there. Example: `npm test --prefix docs`, with no `package.json` in the folder docs, is refused.
- [BR-7] kg saves each data file in the sync folder whole: it writes a second file beside it and then swaps the name, so a reader gets the old text or the new text. The second file is one that git ignores, and its name holds the number of the running program, so two kg programs that save at the same moment do not share it: each swap is whole and the last one stays. Inside one program the saves come one after another. Exceptions: files that git itself writes during a pull are not kg's; and a project that has not run `kg init` since this change does not ignore the second file yet, so a crash in the middle of a save can leave one visible to git. Example: a reader that opened a note before the save reads the old note to its end.
- [BR-8] The health check prints no delete command for a database folder when another working copy of the same repository reaches that folder, or a folder inside it, through a link. It prints one line that names both places and tells the person to check first. Exception: a use from another repository or from outside git cannot be seen. Example: copy C's database folder is a link to copy B's; the line about B names C and holds no delete command.
# Assumptions & Constraints
Assumptions (including external dependencies):
- The options of `npm`, `pnpm` and `yarn` were read in their manuals and tried on 2026-12-25 with npm 11, pnpm 9 and yarn 1 and 4.
- Swapping a file's name is one step on the disks kg runs on.
Constraints:
- No setting is added, and no value of a setting changes its meaning.
- No test is retried, delayed or loosened; the test that failed on the build server stays as it is.
- The texts that hooks send to a model do not change.
- The health check deletes nothing and its exit code does not change.
# Out of scope
- Checking a commit made from a session folder with no kg project.
- Which file a package program picks when no folder option is given.
- Files kg writes outside the sync folder.
- Which working copy decides about an open question of the owner: change approval-defaults (bead knowle-mblbd9v) does that with the same idea.
# Acceptance criteria
- [AC-1] When a session in the main copy commits code into an extra copy whose settings say "agent" while the main copy says "owner", then the commit is not stopped for the owner's approval.
- [AC-2] When the extra copy says "owner" and the main copy says "agent", then the same commit is refused with the line that names the owner's approval.
- [AC-3] When the extra copy holds no kg project, then a commit into it from the main copy gets the same answer as before this change.
- [AC-13] When the extra copy has no branch checked out, then a commit into it from the main copy passes with the same note as before this change, whatever the settings of the two copies say.
- [AC-4] When one line puts a change back to draft and then pushes from another working copy, then it is let through; when one line commits in two copies and one of them needs the owner, then the whole line is refused.
- [AC-10] When the shared settings of the extra copy say "agent" and the personal settings say "owner", then a commit into it is refused until the owner approves, from every session folder; when the shared settings say "owner" and the personal ones "agent", it is refused too.
- [AC-11] When a session in the main copy marks a change ready by its number, then the approval settings of the working copy that holds the change's branch decide, whatever the main copy says.
- [AC-12] When a commit goes into another repository, or the session stands in a folder with no kg project, then the answer is the same as before this change.
- [AC-5] When a recorded proof names a folder with one of the options of BR-5 and that folder's `package.json` has the script, then the proof check accepts it; when the script is missing there, or that folder has no `package.json` (`npm`, `pnpm`), then it refuses it and names that folder's file.
- [AC-6] When one of the cases that BR-6 lists for the note applies, then the proof check prints the note and does not refuse the proof; when the command is outside the check, such as `yarn workspace app test`, then it is accepted with no note.
- [AC-7] When kg saves a data file in the sync folder while a reader has the old one open, then the reader gets the complete old text, and the next reader gets the complete new text.
- [AC-8] When kg has saved files in the sync folder of a project that ran `kg init` with this version, then no second file is left there, and git ignores one that a crash left.
- [AC-9] When another working copy of the repository reaches a leftover database folder through a link, then kg doctor prints one line naming both places and no delete command; when none does, then the delete command is printed as before.
