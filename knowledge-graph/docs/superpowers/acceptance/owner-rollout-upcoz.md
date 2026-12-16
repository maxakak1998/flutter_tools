# Owner rollout list: KG format 18 into upcoz-mobile

Replaces `owner-checklist-2026-12-10.md`. Nine steps, in order; each ends with who does it. Every command was run on scratch
copies (proof rows in the change's proof file); what only happens at rollout is marked on its `Proof:` line.

Rules for the whole list:

- A running upcoz-mobile session keeps the hooks and code it read at its start. Close every upcoz-mobile session before step 4 and start them again at step 6.
- Nobody starts before upcoz-mobile main is on format 18 (steps 3 to 5).
- If any step fails, stop, fix the cause, run the step again. Nothing later starts on a failed step.

### Step 0: prepare the upcoz-mobile change
Cut a branch from a fresh clone of upcoz-mobile main and raise it with this change's build, installed by the local form into a scratch home
(set `HOME`, `KG_HOME` and `KG_BIN_DIR` first, so the real `kg` link is not replaced). (agent)

```bash
git switch -c chore/kg-format-18 origin/main
kg init
git grep -c "kg pr new" -- CLAUDE.md AGENTS.md .claude
kg doctor
```

The grep counts the old command name in upcoz-mobile's notes (one match in `CLAUDE.md`); change it to `kg change new`, and the grep then finds nothing (exit 1).
`kg init` raises `kg_format` to 18 and refreshes `.claude/` and `.knowledge-graph/installed.json`: commit all of it. `kg doctor` must show no failure.
Failure: if it fails, nothing is merged or released until the cause is fixed.

Proof: EV-9

### Step 1: merge this change into the KG's main branch
This change is held after its hand-over. Merge it as the last change before the live release. (agent)

Before the merge, check two things, each with its own repeat:

- If the KG's main moved since step 0, rebase this change onto it and run step 0 again.
- If `git tag -l 'live-*' --sort=-creatordate` shows a tag newer than `live-2026.12.16-r1`, put that tag in the Trouble section of `docs/QUICKSTART.md`, run the checks of step 0 again, and run proof rows EV-13 (at the new tag) and EV-1 again.

Proof: EV-1, EV-13 (the tag check)
Proof: not provable before it happens (the merge itself)

### Step 2: release dev, then live
In the same session, because GitHub shows main's README with the link from then on. (agent)

```bash
bash scripts/release.sh dev
bash scripts/release.sh live
```

A release that cannot fast-forward pushes nothing. Fix the cause and run it again before step 3.
The way back, if the owner decides on it after a day (a backward push only the owner makes): install the newest `live-*` tag below the new release
(`git tag -l 'live-*' --sort=-creatordate`), with `KG_REF=<tag>` given to the install command.

Proof: EV-9 (both commands with `--dry-run`: the dev run names the push it would make; the live run says env/live is at env/dev until dev has moved)
Proof: not provable before it happens (the real pushes and the backward move of env/live)

### Step 3: the upcoz-mobile change as a merge request
Right after step 2, from an agent session outside upcoz-mobile: open the branch of step 0 as a merge request under upcoz-mobile's own rules
(its checks pass, it lands when the pipeline succeeds; marking it draft holds it). (agent)

If upcoz-mobile main moved since step 0, rebase the branch onto it and repeat the checks of step 0 before the request is opened.
If it does not merge the same day, steps 4 to 8 wait and the agent fixes the cause. Anyone who installs meanwhile has a KG newer than the branch
(see Trouble in `docs/QUICKSTART.md`).

```bash
git fetch
git rebase origin/main
```

Proof: EV-9 (the rebase and the repeated checks)
Proof: not provable before it happens (opening and merging the request)

### Step 4: the KG-data merge request
Every upcoz-mobile session closed. Apply the new, changed and deleted shared record and link files onto a new branch cut from upcoz-mobile main,
send them as one merge request and merge it. Report files never go into it; they stay untracked. (owner)

```bash
git fetch origin
git switch -c chore/kg-data origin/main
git add -A .knowledge-graph/sync
git commit -m "chore(kg): knowledge graph sync data"
git show --name-status HEAD
git push -u origin HEAD
```

`git show` lists only paths under `.knowledge-graph/sync/`. On a conflict the owner asks the agent, working from outside upcoz-mobile.
If it does not merge, steps 5 to 8 wait.

Proof: EV-9 (the commit holds the new, changed and deleted files and no report file)
Proof: not provable before it happens (opening and merging the request)

### Step 5: bring the owner's copy to main
Reset the shared folder to the fetched main (changed files restored, new untracked files removed, since main now holds them),
leave the report files untracked, then pull. (owner)

```bash
git switch main
git fetch origin
git restore --source=origin/main --staged --worktree -- .knowledge-graph/sync
git clean -fd -- .knowledge-graph/sync
git pull
```

The report files are unchanged afterwards (compare `shasum` lists before and after) and the pull does not stop.

Proof: EV-9

### Step 6: update the owner's machine, then start sessions again
Install another build at env/dev, then start the upcoz-mobile sessions again. At rollout time `kg doctor` shows the new commit on its "Installed from" line. (owner)

```bash
curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh | KG_REF=env/dev bash
kg doctor
```

Proof: EV-9 (the command works; the commit shown is the proof row's, not the rollout's)

### Step 7: check in a fresh session
In a fresh upcoz-mobile session: `kg doctor` has no failure and `kg change status` prints a line that holds `kg change new`. (agent)

```bash
kg doctor
kg change status
```

Proof: EV-4 (the same two commands on a format-18 copy)

### Step 8: announce
Send the quick start link (`docs/QUICKSTART.md`) and tell each teammate to run the install command again, pull upcoz-mobile main and restart Claude. (owner, then each teammate)

Proof: person step, no command (BR-3)
