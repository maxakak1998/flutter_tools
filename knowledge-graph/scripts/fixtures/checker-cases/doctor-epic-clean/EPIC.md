EPIC: The health check no longer tells a person to delete the project's real database when a worktree links to it
# In short
The kg health check can print a delete command that removes the project's real database.
It happens when an extra working copy of the project uses a link to the main copy's kg folder.
After this change the check sees through such links, and prints a delete command only for a database that lies inside the extra copy itself and that kg does not use.
# Problem
`kg doctor` looks for old databases left in worktrees and prints a delete command for each. It has three faults, all reproduced on 2026-12-25 in throwaway folders with the installed kg (commit d52846c):
- It takes a linked folder for a folder of the worktree. In a worktree whose kg folder is a link to the main checkout's kg folder, it printed the delete command for the real database; the same happened when only the data folder was a link (source: file:knowledge-graph/src/cli.ts:445, which follows the link and compares nothing; the issue report of 2026-12-25: the command, run on a throwaway copy, removed the main data folder).
- It takes a database in use for a leftover. In a repository whose main checkout holds no kg project, each worktree keeps its own project; the check run in one worktree printed the delete command for the live database of the other (source: file:knowledge-graph/src/cli.ts:441, which lists every worktree and never asks which project it uses).
- It gives no way out to the people who made such links. When a project keeps its kg folder out of git, a new worktree has no kg folder, kg finds no project there, and the check says "no project here" and to run `kg init` in the project root. Run in the worktree, that command made a second database there (source: file:knowledge-graph/src/cli.ts:589).
# Goal
A person can run the delete command the health check prints without losing a database that kg uses, and a person in a worktree without a kg folder reads how to connect it.
# Terms
- kg: the knowledge graph tool this project builds; it keeps a project's notes in a database.
- `kg doctor`: the health check command; it prints one line per check, and changes nothing.
- main checkout: the first working copy of a git repository.
- worktree: an extra working copy of the same repository in another folder, made with git; its kg commands normally use the main checkout's project.
- kg folder (`.knowledge-graph`): the folder that holds a project's kg files.
- data folder: the folder `data` inside the kg folder; it holds the database.
- link: a folder entry that points to another folder (a symbolic link). Deleting "through" a link deletes files in the folder it points to.
- leftover database: a data folder inside a worktree, made by an older kg, that kg no longer uses because the worktree uses the main checkout's project.
- `config.json` and `settings.json`: two small files in the kg folder; the first marks the folder as a kg project, the second holds the settings the team shares.
- `kg init`: the command that starts a new kg project in a folder.
- hook: a small script that the coding assistant runs by itself at fixed moments.
# Users
- A developer, or an agent working for one, who runs the health check in a project with worktrees.
- A team that keeps its kg folder out of git and works in worktrees.
# User journey
1. A person makes a worktree and links its kg folder to the main checkout's kg folder.
2. The person runs `kg doctor`.
3. Today they read "leftover database in a worktree" with a delete command, run it, and lose the project's database.
4. After the change that worktree gives no such line. A true leftover still gives its line and a command that is safe to run.
# Business rules
- [BR-1] A worktree gets no line when its data folder, after links are followed, is the same folder as the data folder of the project being checked. This holds in both directions: the worktree links to the project's folder, or the project's own data folder is a link to the worktree's data folder. It also holds when the project being checked lives in a worktree. Examples: eight worktrees that link to the main kg folder give no line, where today they give eight; a main checkout whose data folder is a link to a worktree's own data folder gives no line for that worktree.
- [BR-2] A worktree that passes BR-1 and BR-4 and whose data folder lies inside the worktree itself (no folder between the worktree's top and the data folder is a link) holds a leftover database. Only then a delete command is printed, and it names the folder's real path. Example: a worktree with its own unused 2 MB data folder gives the same line and the same command as today.
- [BR-3] A worktree that passes BR-1 and BR-4 and reaches its data folder through a link to some other folder gets one line that names both paths and the size, says that another project may use that folder, and prints no delete command. The reason for no command instead of one with the real path: kg cannot know who uses the other folder, and a delete there could remove another project's database. Example: the main checkout holds the project, and a worktree's kg folder links to an archive folder that has its own `config.json`. kg in that worktree still uses the main checkout's project, so BR-4 does not apply, and the worktree gives one line naming the archive folder, with no command.
- [BR-4] This rule is asked before BR-2 and BR-3 and wins over both. A worktree in which kg itself would use another project than the one being checked gets no line, because that database is in use. A worktree whose `config.json` cannot be read gets none either, because kg cannot tell. A worktree with a data folder and no `config.json` has no project of its own, so BR-2 and BR-3 decide. Example: in a repository whose main checkout holds no kg project, two worktrees that each keep their own project no longer get a delete command for each other's database.
- [BR-5] When the health check finds no kg project, its line also names the way to connect a worktree: make a real kg folder in the worktree and copy `config.json` and, when the main checkout has it, `settings.json` from the main checkout's kg folder into it; do not run `kg init` there. This way works today: tried on 2026-12-25 in a throwaway project that keeps its kg folder out of git, the worktree used the main database, got no files of its own beyond the two copies, and git listed nothing new. With `config.json` alone the database was found, but the team's settings were not. Example: a person in a new worktree reads the line, copies two files, and `kg list` shows the project's notes.
- [BR-6] The rest stays as it is: the health check deletes nothing, these lines are warnings, and they do not change its exit code. Example: with one leftover database the exit code is the same as with none.
# Assumptions & Constraints
Assumptions (including external dependencies):
- git's list of worktrees names the folders to look at, as today.
- The links are read at the moment of the check; a link made afterwards is not seen.
- The person copies `settings.json` again when the team changes it; the copy in the worktree does not follow the original.
Constraints:
- No change in how kg or its hooks find a project.
- The text is printed only when a person or an agent runs the health check; no hook sends it to a model by itself.
# Out of scope
- Finding the main checkout's project by itself from a worktree with no kg folder. Every command and every hook shares that search, so the change needs a separate change of its own; this Epic only names the way that works now.
- Removing the links or leftover folders that exist today.
- A folder path that holds a single quote character: the printed command is quoted as today.
- Everything else the health check prints.
# Acceptance criteria
- [AC-1] When a worktree's kg folder, or only its data folder, is a link to the one of the project being checked, or the project's data folder is a link to that worktree's own data folder, then the health check prints no line about that worktree's database.
- [AC-2] When a worktree holds its own unused data folder, then the health check prints one line with the folder, its size and the delete command, and running that command removes that folder and leaves the main checkout's database in place.
- [AC-3] When a worktree reaches its data folder through a link to a folder that is not the data folder of the project being checked, and AC-4 does not apply, then the health check prints one line naming both paths and no delete command.
- [AC-4] When kg in another worktree uses another project than the one being checked, or its `config.json` cannot be read, then the health check prints no line about its database.
- [AC-5] When the health check runs in a folder with no kg project, then its line names the two files to copy for a worktree, and following it in a new worktree makes kg use the main checkout's project.
- [AC-6] When any of these lines is printed, then the exit code is the same as without it and no file is deleted.
