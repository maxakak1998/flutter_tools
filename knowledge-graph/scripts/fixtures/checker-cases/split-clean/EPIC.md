Split src/pr/cli.ts by command, so packets that add a kg change command stop meeting in one file

# In short
The code of all `kg change` commands sits in one file, so changes built side by side keep colliding there and have to be redone against each other. This work moves the commands into 12 smaller files, grouped by what they do, and leaves a short list in the old file. Nothing a user sees changes: same commands, same texts, same results.

# Problem
Changes built at the same time collide in `src/pr/cli.ts`, because it holds the code, the help text and the import lines of each `kg change` and `kg settings` command (source: file:src/pr/cli.ts).
- The file has 1,135 lines (source: file:src/pr/cli.ts).
- Of the 56 commits that changed it since 2026-12-15, 34 also changed its shared import lines, so even two changes to different commands often touch the same lines, counted with the history of the file at commit cbc7be7: git log --no-merges --since=2026-12-15T00:00:00 (source: file:src/pr/cli.ts).
- In two earlier rounds of work four to five changes per round edited the file, and one builder had to bring his branch up to date four times in one build (source: bead:knowle-jhuz4l0).
- The owner agreed to do it now: "có, bạn có rất nhiều quota để làm nhé", in English: yes, there is plenty of quota for it (source: human:owner 2026-12-24).
This is a reorganisation of working code. It corrects no fault in what the commands do.

# Goal
Two changes that work on commands of different groups no longer edit the same source file for them. The exception is a change to a helper that several groups share: that still meets in the shared file.

# Terms
- KG: the knowledge graph, the tool this repository builds.
- `kg`: the command line of the KG.
- `kg change`: the group of commands that run one change from plan to hand-over, for example `kg change lint`.
- `kg pr`: the old name of `kg change`; it still works.
- `kg settings`: the group of commands that read and write the project's settings.
- `kg change lint`: the command that checks the planning and proof files of a change.
- `kg change evidence`: the command that records proof of a change.
- `kg change gate`: the command that refuses a commit or merge that breaks a rule.
- `kg change modules --check`: the command that checks that each source file has one owner module and that the links between modules match the architecture documents.
- `src/pr/cli.ts`: the file all these commands live in today.
- `src/pr/commands/`: the new folder for the command files.
- `src/pr/commands/shared.ts`: the new home of the helpers that two or more command files use.
- Command file: one file in that folder with the commands of one group, their help lines and the helpers only they use.
- Helper: a small piece of code a command calls, for example the one that reads the options of a command.
- Routing table: the list that says which code runs for which command name. It stays in `src/pr/cli.ts`.
- Import lines: the lines at the top of a source file that name the other files it uses.
- Packet: the planning and proof files of one change; an open packet is a change that is not merged yet.
- Module M10: the part of the architecture documents that describes the change flow and lists the files it owns.
- main: the shared branch that finished changes are merged into.

# Users
- Agents and developers who add or change a `kg change` command.
- Everyone who runs these commands; they should notice nothing.

# User journey
1. Two builders work at the same time: one on `kg change evidence`, one on `kg change lint`.
2. Each edits the command file of that command and nothing in `src/pr/cli.ts`.
3. The first change is merged; the second has no collision in these files.

# Business rules
- [BR-1] Commands that share helpers or serve the same step sit in one command file. Example: the epic and output commands, which both ask for a review of a text, share a file and the helpers that only they use.
- [BR-2] There are 12 groups. The words in brackets are the command names.
  Setup (setup, templates): prepare a project. Packet (new, rebind, abandon): open, move or drop a packet. Status (status, list): show where packets stand. Bead (bead): write or refresh the work item's text. Tasks (todo, tick): the task list. Evidence (evidence): record proof. Modules (modules, diff-hash): which module owns a file, and the fingerprint of a change. Checks (lint, gate, validate): judge a packet. Reviews (epic, output): ask for a review of a planning text. Coverage (coverage): check the table that closes a large work item. Handover (export, review, stamp, feedback): hand the work over and take the answer in. Settings (show, set, unset, all of `kg settings`).
  The approval commands (ask, wait, approve, reject, approved) already have their own file and stay there. Example: the command that ticks a task moves to the tasks file.
- [BR-3] A helper has one home. A helper that one command file uses sits in that file; a helper that two or more use sits in `src/pr/commands/shared.ts`; none is copied. Example: the helper that reads the options goes to the shared file, the one that checks the person's consent to drop a packet goes to the packet file. A helper that code outside the folder uses, such as the approval commands or the routing table, also sits in the shared file.
- [BR-4] A command's help line sits next to its code. Changing or adding a command in an existing group needs no edit in `src/pr/cli.ts`; a new group adds one import line and one table entry there. Example: a new option of `kg change evidence` edits only the evidence file.
- [BR-5] Nothing changes for a user: command names, options, printed text, exit codes. Example: `kg change lint --help` prints the same line before and after.
- [BR-6] The code is moved, not rewritten. Apart from import lines, comments that describe the old place, the spaces at the start of a line, the marker that lets another file use a helper, and the few lines that wrap each group, a moved line stays as it was. Example: the code of `kg change evidence` has the same lines after the move.
- [BR-7] When the work starts, no other change that is not merged edits `src/pr/cli.ts`, with one named exception: the change about approval settings (built at the same time, commit ce7fc0d) changes one line there, the text `kg change new` prints when it refuses a wrong value of its review option. That change is merged after this one and puts its line in `src/pr/commands/packet.ts`; its own check of that text fails if the line is lost. Any other such change still stops the start. The work starts from main as it is then. A change that edits the old file only after the start (for example the one about small annoyances in the change flow) is merged after this one and moves its own lines. A command or helper that was added in the meantime follows BR-1 to BR-3; the packet's task file names it under Problems. Example: if another change adds a command that shows a packet, it goes to the status file.
  If a change to the old file is merged after this work started, its lines are carried into the right command file and the comparisons of AC-2 and AC-3 are made again against the new main. Example: another change adds an option to `kg change lint` meanwhile; the option goes into the checks file.
- [BR-8] A test that reads the source file by its path is pointed to the new place and checks at least as much as before; the other tests stay as they are. Example: the test that no other file starts an outside program today lists only the files directly in the folder, so it has to look into the new folder too.

# Assumptions & Constraints
Assumptions (including external dependencies):
- The tests that run the commands cover their behaviour; the captured texts of the commands add a check of each command name.
- The other open packets that edit the old file are merged first, except as BR-7 says; the lead of the work decides when this one starts.
Constraints:
- Other source files and tests that take helpers from `src/pr/cli.ts` keep working without an edit.
- The architecture documents of module M10 name the new folder, and `kg change modules --check` passes.

# Out of scope
- Any change of behaviour, command names or printed text.
- The other large file, which starts all `kg` commands (source: file:src/cli.ts).
- Splitting a command's own code into smaller parts.

# Acceptance criteria
- [AC-1] When the source is read after the change, then `src/pr/cli.ts` holds only the routing table, the printing of the command list, the start of a command and the names it passes on, and each command sits in the file of its group.
- [AC-2] When each command name of `kg change`, `kg pr` and `kg settings` is run with the help option and without options, and each of the three is run alone, with the help option and with an unknown command name, before and after the change, then the printed text and the exit code are the same. Both runs happen in an empty throwaway folder outside any project, where the texts hold no date, path or fingerprint.
- [AC-3] When the lines of the old file are compared with the lines of the new files, then the only differences are those BR-6 allows, and no helper appears twice.
- [AC-4] When the full test suite runs, then it passes, and only the tests that read the source file by its path were edited. When a line that breaks such an edited test's rule is placed in a file of the new folder as a trial, then that test fails.
- [AC-5] When `kg change modules --check` runs on a newly made import list (the file that says which source file uses which, made from the current code), then each new file belongs to module M10 and no link between modules is new or missing.
- [AC-6] When a reader looks for a command in the project's documents, then they name the file it is in now, and a search of the documents and the rules in use finds no line that names `src/pr/cli.ts` as the home of a moved command. Old plans and design records keep their text.
- [AC-7] When the builder starts, then a kept record lists each change that is not merged and edits `src/pr/cli.ts`, with its edit, shows no other than the exception of BR-7, and lists the commands and helpers found with the file each goes to.
- [AC-8] When one trial edit adds an option to `kg change evidence` and another adds one to `kg change lint`, then the two edits have no source file in common and neither touches `src/pr/cli.ts`.
