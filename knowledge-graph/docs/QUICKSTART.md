# Quick start

The knowledge graph (KG) is the team's shared memory for upcoz-mobile: Claude reads it before it works and writes back what it learns.
Everything on this page was run on macOS; other systems are not covered.

## Install

One command per machine. A first install also sets up Ollama (the local model the KG needs) and downloads its `bge-m3` model.

```bash
curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh | bash
```

It ends with this line (your commit differs):

```
==> Installed from: env/live (branch) @ <commit> of https://github.com/maxakak1998/flutter_tools.git
```

Install only this way. The copy under `flutter_tools/` inside upcoz-mobile is an old build: do not use it.

## Check

In the root of upcoz-mobile:

```bash
kg doctor
```

```
knowledge-graph doctor

  Project: upcoz-mobile (<project>)

  ✓ Node.js: v24.6.0
  ✓ Ollama: http://localhost:11434
  ✓ bge-m3 model: installed
  ✓ Hooks: 22/22 scripts installed
  ✓ Skills: 9/9 installed
  ✓ Installed from: env/live @ <commit> (https://github.com/maxakak1998/flutter_tools.git)

All checks passed!
```

`All checks passed!` is the pass sign. Lines that start with `!` are warnings: read them, they do not stop you.

## First start

Start `claude` in the root of upcoz-mobile (a subfolder does not work).
The first start reads all shared records once: about 10 to 20 minutes (17 minutes for 3682 records on a measured start, 14 minutes for 3102).
Until it ends, every KG call answers with a progress line instead of the result. Wait once; do not restart:

```
KG is importing 2319 of 3682 chunks (about 6 min left). Every KG tool answers when the import is done; call again then.
```

## Your first change

Tell Claude what you want, in plain words. The agent leads the change flow; you stop four times:

1. You state the request.
2. You review the Epic: the problem, the rules and the acceptance criteria, in plain words.
3. You review the output contract: what the finished work must do. Then the agent builds and proves each task.
4. You review the hand-over: the proof list, the attached files and the change itself.

Urgent: only you declare it, by writing "urgent" with the task. The agent starts at once and you review once, before the merge.

`kg change status` shows where your branch stands. On a branch with no work packet yet it prints:

```
packet: branch feat/first-change has no packet | fix: kg change new <slug> --bead <ref>
```

## Update

When the owner announces a new KG, do these three things:

1. Run the install command above again.
2. Pull upcoz-mobile main: `git pull` on main.
3. Then restart Claude: a running session keeps the hooks it read at its start.

On a feature branch, rebase onto main; an open work packet stays, and `kg change status` names the same packet after the rebase:

```bash
git fetch
git rebase origin/main
```

## New project

Run `kg init` once, in the root of a project with no KG yet; never in upcoz-mobile, whose format changes only through the owner's change.

## Trouble

- `kg` not found: the install folder is not on your PATH. Add the folder the installer named (`/usr/local/bin` or `~/.local/bin`) to PATH, open a new terminal.
- Claude shows no KG tools: it was started outside the project root. Quit it and start `claude` in the root of upcoz-mobile.
- First start is slow: it can take 10 to 20 minutes, and every KG call answers "KG is importing N of M chunks" until it ends. Wait once; the number is on the First start step.
- Ollama is not running: storing new text fails. Start Ollama (`ollama serve`); reading keeps working.
- A session started before an update still has the old KG: restart Claude.
- The installed KG is newer than your branch (`kg doctor` warns that the rule, hooks and skills are stale and suggests `kg init`): do not run it in upcoz-mobile. The KG still starts and answers, but it raises `kg_format` in `.knowledge-graph/config.json`, which git then shows as changed. Restore it, never commit it, then pull main after the owner's announcement and rebase your branch:

  ```bash
  git checkout -- .knowledge-graph/config.json
  ```

- Your branch is newer than the installed KG (`kg doctor` says the project needs a newer format and to update): run the install command again.
- The owner moved env/live back and a command here says it is unknown: install the previous release, leave the change flow to the agent and wait for the announcement:

  ```bash
  curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh | KG_REF=live-2026.12.16-r1 bash
  ```

- A pull stops on changed files under `.knowledge-graph/sync/` ("Your local changes ... would be overwritten"): commit them on a branch, then pull:

  ```bash
  git switch -c chore/kg-data
  git add .knowledge-graph/sync
  git commit -m "chore(kg): sync data"
  git switch main
  git pull
  ```
