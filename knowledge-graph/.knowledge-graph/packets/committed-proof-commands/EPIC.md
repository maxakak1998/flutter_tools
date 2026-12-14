EPIC: A proof run uses only commands anyone can re-run from the change: files committed in the repository and project scripts, never a machine path

A proof run uses only commands anyone can re-run from the change: files committed in the repository and project scripts, never a machine path

# Problem
`kg pr evidence run` records any command it is given and runs it as is (source: file:src/pr/evidence.ts:106). Rule X4 checks only that a Makefile target or a package script exists, or that a relative first word exists on this machine; for an absolute path it prints `is not checked` and passes (source: file:src/pr/lint.ts:380), and so it does for a bare program name, whose arguments are never looked at (source: file:src/pr/lint.ts:384). So a proof can be a script in /tmp that no reviewer can read and no other machine or CI job can run: packet epic-citations-at-base proved its full-suite row with `/tmp/kg-runner/ev3.sh <absolute folder>` and the gate passed (source: human:agent run 2026-12-14). A relative script that is not committed passes too, because only its presence on this machine is checked (source: file:src/pr/lint.ts:383). The knowledge-graph repository has no committed command for its full suite (source: file:package.json:13), so agents keep writing their own outside the repository.
# Goal
Every run recorded as proof can be read by a reviewer and re-run by a teammate or a CI job from the change alone, because every file it names is committed in the repository; everything else in it is a program found on PATH or an argument.
# Terms
- Proof run: a record `kg pr evidence run` writes to the packet's ledger: the command, its exit code, a hash of its output and the diff it ran on; the evidence file cites it as `run:<id>`.
- Shell code: a word holding `$`, a backquote, `;`, `|`, `&`, `<`, `>` or a newline. No shell runs a proof's command, so such a word is code meant for a shell (as in `sh -c '...'`): an uncommitted script.
- Path word: a word holding `/` or starting with `~`, `..` alone, each piece of a word holding spaces (split on spaces and quotes), and each piece of the value of an option or assignment (`--opt=v`, `-Cv`, `NAME=v`; the value split on `=`, `:` and `,`, so `NODE_OPTIONS=--import=/tmp/h.mjs` and `PYTHONPATH=src:/tmp/x` are judged piece by piece). A URL (holding `://`) is not a path word unless it is a `file:` URL, whose path is judged.
- Machine path: a path word that is absolute, starts with `~`, or leads outside the repository's top-level folder from the project folder, or that leads there through a symbolic link committed at the head.
- File reference: at record time, a word or piece holding `/` that names a file or folder in the working tree or at HEAD, or a word or piece without `/` that names a file there (so `bash ev3.sh` counts, while `make build` with an ignored build folder does not); a git-ignored name that is the value of an option or assignment stays an argument, because it is an output path the run itself writes (`--coverage-path=coverage/lcov.info`). Any other word (a git ref such as origin/main, a pattern such as ./..., a test id such as tests/a.py::name) is an argument.
- Committed: present in the head commit of the change, not merely on disk.
- Project command: a Makefile target (`make <target>`) or a package script (`npm run <name>`, `npm test`, and the same for pnpm and yarn), which X4 already checks.
- Hand-over check: `kg pr lint --packet-dir` and `kg pr gate --packet-dir`, which a project's CI runs on a hand-over folder.
# Users
- Reviewers and teammates who read a packet's proofs and want to re-run them.
- CI jobs that run the hand-over check on another machine.
- Agents that record proofs and need to be told at once when a command cannot serve as one.
# User journey
1. An agent records a proof with `kg pr evidence run -- <command>`.
2. kg checks every path word of the command before running it; a machine path or an uncommitted file is refused with the reason and the fix (commit the script, run it by its path relative to the project).
3. Lint, the gate and the hand-over check apply the machine-path check to every cited run at the head, so an older record made with such a command fails until it is re-run with a committed one, and every machine reaches the same verdict.
4. A reviewer or CI reads the committed script in the change and runs the same command.
# Business rules
- [BR-1] Shell code or a machine path in a proof run's command fails rule X4 and is refused at record time; at record time a file reference must also be committed at HEAD and lead nowhere outside the repository; each failure names the piece, the reason and the fix (commit the script and run it by its path relative to the project, or make it a Makefile target or package script). Lint judges only what is the same on every machine: the command's text and the head commit, never the working tree or an older commit; a head that is not available (a shallow clone, an amended commit) is one X4 line, not a pass.
- [BR-2] A first word that is a bare program name (for example npx, node, bash, flutter) is accepted without a line; its path words are still judged by BR-1. `npm test` counts as the package script `test`. The existing Makefile-target and package-script checks stay, read from the head commit.
- [BR-3] `kg pr evidence run` refuses, before running anything, a command that BR-1 would fail: exit 2, the same reason and fix, nothing recorded. It judges against the HEAD commit of the working tree.
- [BR-4] Lint, the gate and both hand-over checks judge every cited run by BR-1 and BR-2 at the head of the change, including runs recorded before this rule; a script deleted after its run changes the diff, so rule E2 already reports that run as stale.
- [BR-5] The knowledge-graph repository gets a committed full-suite command, `npm test`, that builds the project, then runs every scripts/*-test.ts file one after another, prints one PASS or FAIL line per file and exits 1 when any file fails.
# Assumptions & Constraints
Assumptions (including external dependencies):
- A project's proofs run from the project folder, the working folder `kg pr evidence run` already uses.
- A command needs no machine-specific path when its scripts are committed; tools are found on PATH by name.
- Some commands name build outputs or ignored files (`node dist/cli.js`, `node_modules/.bin/x`); they fail by design and are wrapped in a package script or Makefile target that builds first, so every machine judges a command the same way.
Constraints:
- No change to the ledger format, the template set, `kg pr evidence manual` or `kg pr evidence attach`.
- No KG artifact (skills, rule, hooks) changes, so KG_FORMAT and ARTIFACTS_HASH stay as they are.
# Out of scope
- CI re-running the ledger's commands (a project's CI runs its own test jobs; the KG never owns CI); who made an attached file; checking that a proof run tests what its rows claim; trust in the programs themselves: a bare program name found on PATH, a package `npx` fetches, or code given to an interpreter without shell characters (`node -e 'x()'`) is not judged; proofs that need shell code use a committed script.
# Acceptance criteria
- [AC-1] `kg pr evidence run` with the commands `/tmp/x.sh`, `bash /abs/path/x.sh`, `bash ../outside/x.sh`, `make gate SCRIPT=/tmp/x.sh`, `sh -c 'bash /tmp/x.sh'`, `sh -c '$HOME/x.sh'`, `sh -c 'x; y'`, `env NODE_OPTIONS=--import=/tmp/h.mjs npm test` and `node --import=file:///tmp/h.mjs x` is refused with exit 2 and nothing recorded; a cited ledger record with such a command fails X4 in `kg pr lint --complete` and `kg pr gate`; tests cover each.
- [AC-2] A command naming a script that exists on disk but is not committed is refused at record time, with or without a `/` (`bash ev3.sh`) and also when git ignores it (`npx tsx tmp/x.ts`); a command through a committed symbolic link to a file outside the repository is refused and its record fails X4; `git diff origin/main` passes; `bash scripts/x.sh` with x.sh committed and `npx tsx scripts/x-test.ts` with the test committed pass with no X4 line; tests cover each.
- [AC-3] The hand-over check applies the same X4 rule to the runs shipped in the hand-over folder; a test covers it.
- [AC-4] `npm test` in the knowledge-graph repository builds, then runs every scripts/*-test.ts file, prints one PASS or FAIL line per file and exits 1 when one fails; a test runs the runner on a passing and a failing fixture test file and checks both lines and the exit code.

---
Bead: knowle-j6eo0y7
Source: prompt
Version: 3
