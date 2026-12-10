# Team readiness sub-project 5 (one install command) Implementation Plan: index

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A teammate runs one command per machine (`bash flutter_tools/knowledge-graph/install.sh`, or
`curl -fsSL <raw install.sh URL> | bash`) and then only starts `claude` in the project root: the installer builds from
either source, provides `jq`, registers the MCP server at user scope, and ends with `kg doctor` inside a KG project;
`kg serve` started where there is no KG answers with zero tools and one line instead of failing; the README holds the
one install procedure, and `CLAUDE.md` and `docs/` agree with it.

**Architecture:** `install.sh` stays the one command (spec 7.2): the remote form clones into `$KG_HOME/repo` and copies
its package folder to `$KG_HOME/src`, the same place the local form copies to, so the build, the links and the MCP
registration have one layout; the script body is one function so `curl | bash` reads it whole. `kg serve` without a
project runs a tool-less MCP server (`serveNoProject` in `src/client.ts`). Two new tests: `scripts/install-test.ts`
(spec 8.3 Part D, fully hermetic: temp `HOME`/`KG_HOME`/`KG_BIN_DIR`, fake `claude`/`brew`/`npm`, a local bare
remote made from this working tree) and `scripts/serve-noproject-test.ts` (Part G).

**Tech Stack:** bash 3.2 (macOS `/bin/bash`), Node.js >= 18, TypeScript (NodeNext ESM, `.js` suffixes),
`@modelcontextprotocol/sdk` 1.26.0 (`McpServer` with `instructions`, the low-level `server.setRequestHandler`),
git, rsync, curl (`file://` only in tests); tests as `scripts/*-test.ts` run with `npx tsx`.

**Source of truth:** `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"): 2.1, 2.5, 7.2,
8.3 parts D and G, 9 item 5, 10 (O7, O8), 11; rulings `2026-12-09-kg-team-readiness-review-round1.md` (TR-8 wins:
"The MCP server started in a folder without a KG must end with one clear line, not a bare Connection closed").

**Not in this plan:** TR6 (two-clone acceptance, spec 8.4). Any change to a shipped artifact (decision 11). `kg
uninstall` behaviour (decision 12). Windows/Linux package managers (spec 11).

**Prerequisite:** HEAD `c6e8854` (TR4 + W0 built). Working tree: only `.claude/`, `.knowledge-graph/` and
`../.gitignore` noise is uncommitted.

---

## The two parts

| Part | File | Tasks | What it delivers alone |
|---|---|---|---|
| a | `2026-12-09-team-readiness-tr5-a.md` | T1, T2 | `install.sh` (spec 7.2 items 1, 2, 3's install side, 4) with `scripts/install-test.ts` (Part D) (T1); the README's one procedure (T2). |
| b | `2026-12-09-team-readiness-tr5-b.md` | S1, S2 | `kg serve` without a project and `kg setup`'s printed command, with `scripts/serve-noproject-test.ts` (Part G) (S1); `CLAUDE.md`, `docs/`, the spec 7.2 amendment through `sync-docs` (S2). |

## Parallel lanes and builders

Tasks in one lane run in order. Lanes coordinate ONLY through marker files `/tmp/kg-tr5/<TASK>.done`
(`mkdir -p /tmp/kg-tr5` first; a task touches its marker as its last step, after its done check passed). A wait is a
foreground loop with no `exit` inside: `until [ -f /tmp/kg-tr5/T1.done ] && [ -f /tmp/kg-tr5/T2.done ] && [ -f /tmp/kg-tr5/S1.done ]; do sleep 30; done`
(repeat the call when the Bash timeout ends it).

| Lane | Tasks, in order | Builder | Waits for |
|---|---|---|---|
| install | T1 -> T2 | i1 (sonnet, effort medium) | nothing |
| serve | S1 -> S2 | s1 (sonnet, effort medium) | S2: `T1.done`, `T2.done`, `S1.done` |

Critical path: T1 (three real builds inside its test, a few minutes) -> T2 -> S2. Both lanes start at once and write
their tests first. The lanes share no file (owner table below).

Every builder is spawned with `model: "sonnet"`, `effort: "medium"`, and its brief says: "Before writing code load the
skill `andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read
`~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`)."

### Who owns which file

| File | Owner (tasks) |
|---|---|
| `install.sh`, `scripts/install-test.ts` (new) | T1 |
| `README.md` | T2; S2 only for a factual mismatch it finds after `T2.done` |
| `src/client.ts` (`noProjectLine`, `serveNoProject`, one import), `src/cli.ts` (`runServe` no-project branch, `runSetup` printed lines), `scripts/serve-noproject-test.ts` (new) | S1 |
| `CLAUDE.md`, `docs/*.md`, `docs/architect/**` (only if `archdocs check` asks), the spec 7.2 amendment paragraph | S2 |
| `scripts/setup-hooks.sh`, `artifacts.json`, `rules/`, `skills/`, `src/version.ts` (shipped artifacts and their hash) | nobody (decision 11) |
| Every test written before TR5 (`team-onboarding-test.ts` included, `project-root-test.ts`, `session-test.ts`, `build-artifact-test.ts`, ...) | nobody edits them; they must stay green. A task that breaks one fixes its own source, not the test. |
| Every other source file | nobody |

## Task list and done checks

| Task | What | Done when (exact check) |
|---|---|---|
| T1 | `install.sh`: `main()` wrapper, `KG_REPO_URL`, jq check (Homebrew on macOS, else stop naming the command), remote clone in `$KG_HOME/repo` + copy to `$KG_HOME/src`, daemon restart scoped to `$KG_HOME`, `KG_BIN_DIR`, `KG_INSTALL_SKIP_OLLAMA`, user-scope MCP registration, closing `kg doctor` in a KG project; `scripts/install-test.ts` (guard, D0-D3) | `bash -n install.sh` exit 0; `npx tsx scripts/install-test.ts` prints `0 failed`, exit 0; `grep -c 'pkill -f "dist/daemon.js"' install.sh` = 0 |
| T2 | `README.md`: the one install procedure, "Add a KG to a project", "Remove", prerequisites, CLI lines, troubleshooting row; the old Setup steps and the `.mcp.json` snippet gone | the four greps of part a T2 Step 2 print `0`, `0`, `1`, `1` |
| S1 | `serveNoProject` (zero tools, instructions line, exit 0 on stdin end); `runServe` uses it; `runSetup` prints `claude mcp add --scope user knowledge-graph -- node <cli> serve`; `scripts/serve-noproject-test.ts` (G1-G3) | locked build; `npx tsx scripts/serve-noproject-test.ts` `0 failed`; `project-root-test`, `session-test`, `daemon-integration-test`, `build-artifact-test`, `team-onboarding-test` exit 0; tsc exit 0 |
| S2 | `sync-docs`: `CLAUDE.md` (commands, testing, operating mode, CLI table, key files), `docs/mcp-server.md`, `docs/claude-interaction.md`, `docs/hooks-deep-dive.md`, spec 7.2 amendment; README agreement | the five checks of part b S2 Step 3 |

## Final verification (the lead)

1. `bash /tmp/kg-suite.sh /tmp/kg-tr5-suite.log`: every line `exit=0` (it picks up `install-test` and
   `serve-noproject-test` by itself; `install-test` takes a few minutes; `regression-test` needs Ollama with bge-m3, as
   always) and `archdocs:` with 0 violations.
2. `git diff --stat` shows only files in the owner table plus the three plan files.
3. Deploy (the lead only): `bash install.sh` in `knowledge-graph/`. Expected, new: no jq line (jq is on PATH); "Stopped
   running daemon(s)" only for daemons under `~/.knowledge-graph/src/dist`; `MCP server knowledge-graph is already
   registered in Claude Code (left as is)` (the owner's user-scope registration, `node ~/.knowledge-graph/src/dist/cli.js
   serve`, is kept); the run ends with this repository's `kg doctor` page (it was started inside the project).
4. Manual, after the deploy: `mkdir /tmp/kg-tr5-noproj && cd /tmp/kg-tr5-noproj && git init -q && claude`, then `/mcp`:
   `knowledge-graph` is connected with no tools (before TR5: "Connection closed"). Close the session; delete the folder.
5. Record the decisions below in the KG (`decision_record`, domain `kg-roadmap`), and commit TR5.

## Decisions (agent, automated mode)

1. Decision (agent, automated mode): spec 8.3 Parts D and G live in their own files, `scripts/install-test.ts` and
   `scripts/serve-noproject-test.ts`, not in `scripts/team-onboarding-test.ts` (whose header says "TR5 adds D and
   G"): the lead's rule forbids editing tests written before TR5, and two files keep the two lanes disjoint. That
   header comment stays as it is; `CLAUDE.md` names the two files.
2. Decision (agent, automated mode): the remote form clones `KG_REPO_URL` into `$KG_HOME/repo` (pulls it when it
   exists) and copies its package folder (the clone root when it holds `package.json`, else `knowledge-graph/`) to
   `$KG_HOME/src`, where the local form copies too; the build always runs in `$KG_HOME/src`. Spec 7.2 item 1 said
   "the build runs in `$KG_HOME/src/knowledge-graph`"; one layout keeps the owner's registration
   (`~/.knowledge-graph/src/dist/cli.js`), `CLAUDE.md`'s "runs from `~/.knowledge-graph/src/dist/`" and every later
   step valid whichever form was used last.
3. Decision (agent, automated mode): the MCP registration is `claude mcp add --scope user knowledge-graph -- node
   $KG_HOME/src/dist/cli.js serve` (the owner's own form, read from `~/.claude.json`), not spec 7.2's `-- kg serve`:
   it does not depend on where `kg` was linked or on Claude Code's `PATH` holding that folder. An existing
   `knowledge-graph` registration (`claude mcp get` succeeds) is never changed; a failed `add` warns and the install
   goes on; both `claude` calls read `/dev/null`.
4. Decision (agent, automated mode): `install.sh` gains `KG_BIN_DIR` (link folder; default unchanged) and
   `KG_INSTALL_SKIP_OLLAMA=1` (skips step 7, for the test) besides the spec's `KG_REPO_URL`. The MCP step is NOT
   skipped in the test, unlike spec 8.3's "MCP steps skipped by environment": a fake `claude` on the hermetic `PATH`
   exercises register, already-registered and absent.
5. Decision (agent, automated mode): the daemon restart becomes `pkill -f "$KG_HOME/src/dist/daemon.js"`: only this
   install's daemons. Today's `pkill -f "dist/daemon.js"` kills every KG daemon on the machine, including a test's or
   another install's; a test of `install.sh` could not run without it.
6. Decision (agent, automated mode): `jq` is checked in step 1, before `KG_HOME` is created; Homebrew installs it on
   macOS only (`brew install jq`); otherwise the install stops with `jq not found ... brew install jq (macOS) or sudo
   apt-get install jq (Debian/Ubuntu)` (spec 7.2 item 2, O8).
7. Decision (agent, automated mode): the script body is one `main()` called on the last line, so `curl ... | bash`
   parses all of it before running any of it; without it a child that reads stdin (`npm`, `brew`, `claude`) would
   swallow the rest of the script. The body is not re-indented.
8. Decision (agent, automated mode): "started inside a KG project" (spec 7.2 item 4) is decided by the built
   `discoverProject` (`node -e` importing `$KG_HOME/src/dist/project.js`, from `CLAUDE_PROJECT_DIR` or the start
   folder, as `kg` itself does): one rule, no shell copy. The doctor page is printed after "Installation complete!";
   its exit code is ignored (it exits 1 whenever Ollama is down, which must not fail an install).
9. Decision (agent, automated mode): the tool-less server is `serveNoProject` in `src/client.ts` (module M01 "MCP
   proxy" owns the MCP surface; no new file, no `owns` change). `McpServer` answers `tools/list` only after a tool is
   registered (SDK 1.26 `setToolRequestHandlers` is lazy), so it is created with `capabilities: { tools: {} }` and an
   empty `tools/list` handler on `server.server`; the process exits 0 when stdin ends. The line goes to stderr once
   and is the server's `instructions`.
10. Decision (agent, automated mode): `kg setup` prints the `claude mcp add --scope user` command instead of the
    `.mcp.json` snippet, so no second registration procedure is documented anywhere (the done criterion "the README's
    procedure is the only one").
11. Decision (agent, automated mode): no shipped artifact changes in TR5, so `ARTIFACTS_HASH` and `KG_FORMAT` stay
    (`1ad8aea2a73041c7`, 1). The hook texts that name the install (`kg-run.sh prime`: "install it with bash install.sh
    from the knowledge-graph source"; the two gates' "install: bash install.sh from the knowledge-graph source") already
    match one of the README's two forms; rewording them would force a `KG_FORMAT` raise, which makes every older kg
    refuse to export into the project (R9), for a wording change.
12. Decision (agent, automated mode): `kg uninstall` is not changed. It deletes `mcpServers['knowledge-graph']` from
    `~/.claude/settings.json`, which is not where `claude mcp add --scope user` writes (`~/.claude.json`); the README's
    "Remove" names `claude mcp remove --scope user knowledge-graph` instead of claiming uninstall does it.
13. Decision (agent, automated mode): Part D's remote is a temp work repository laid out like `flutter_tools` (no root
    `package.json`, the package in `knowledge-graph/`) holding THIS working tree's files (`git ls-files -co
    --exclude-standard`, minus `.knowledge-graph/`, `.claude/`, `docs/`), then a bare clone of it, used as
    `file://<bare>`. Spec 8.3 said "a local bare clone of this repository"; a bare clone carries HEAD, whose
    `install.sh` is the pre-TR5 one. The fake `npm install` links this checkout's `node_modules` (no registry; npm also
    runs with `npm_config_offline=true`); `npm run build` is real.
14. Decision (agent, automated mode): the test's `PATH` is hermetic: fake `claude`/`brew`/`npm`, a folder holding only
    `node`, an allow-list of `/usr/bin` tools WITHOUT `jq` (macOS ships `/usr/bin/jq`, so "no jq" needs `/usr/bin`
    off the PATH), and `/bin`; never `/usr/local/bin` (real `kg`) or node's real bin folder (real `ccs`). A static
    `guard()` refuses to run any install unless `install.sh` honours `KG_REPO_URL`, `KG_BIN_DIR`,
    `KG_INSTALL_SKIP_OLLAMA` and the scoped restart; that refusal is T1's red run (today's script would clone from
    GitHub, link into `/usr/local/bin` and kill every daemon).
15. Decision (agent, automated mode): the README's curl line is
    `curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/main/knowledge-graph/install.sh | bash`
    (`origin/HEAD` is `main`; the package sits in `knowledge-graph/`). It installs what is merged to `main` on GitHub;
    reachability was not checked (no network).

## Spec claims the code contradicts (checked at `c6e8854`)

1. Spec 7.2 item 1 "the build runs in `$KG_HOME/src/knowledge-graph`": replaced by decision 2.
2. Spec 7.2 item 3 "`claude mcp add --scope user knowledge-graph -- kg serve`": the owner's registration is
   `node /Users/<owner>/.knowledge-graph/src/dist/cli.js serve` (`~/.claude.json`, read only); decision 3.
3. Spec 8.3 Part D "`KG_REPO_URL` pointing at a local bare clone of this repository": a bare clone carries HEAD, not
   the working tree under test; decision 13.
4. Spec 8.3 Part D "the Ollama and MCP steps skipped by environment": Ollama yes, MCP no (decision 4).
5. Spec 8.3 "Part D ... Part G" in `team-onboarding-test.ts`: own files (decision 1).
6. Not in the spec, found in `install.sh`: `pkill -f "dist/daemon.js"` (`install.sh:103`) kills every KG daemon on the
   machine, and step 6 links into `/usr/local/bin` whenever it is writable (`:140-143`), which on this Mac holds the
   real `kg`; with neither scoped, no test of the installer can run safely (decisions 4, 5, 14).
7. Not in the spec: `curl | bash` without a wrapper lets any stdin-reading child swallow the script (decision 7).
8. Spec 2.1 "`install.sh` never checks for `jq`, only `kg setup-hooks` does": since TR4 `kg init` and `kg doctor` also
   need it (hook generation); still no check in `install.sh` (T1 adds it).
9. README "uninstall: Remove installed files, config, and MCP registration": `runUninstall` edits
   `~/.claude/settings.json`, not the `claude mcp add` registration in `~/.claude.json` (decision 12).
10. Spec 2.1 "`kg serve` ... exits 1": still true (`src/cli.ts:940-946`), now after the TR1 walk-up; S1 replaces it.
11. Not in the spec: `KG_HOME` does not reach `CONFIG_PATH` (`src/config.ts:69`, `homedir()`) or `kg pr setup`'s skill
    source (`src/pr/setup.ts:43`, `homedir()/.knowledge-graph/skills`): with a custom `KG_HOME`, `kg pr setup` finds
    no skill. Pre-existing, not fixed here (risk 4).

## Risks

1. **Part D is slow** (three real `tsc` builds in temp folders, a few minutes) and depends on `/usr/bin/git` (an
   Xcode shim) working through a symlink; its preflight asserts `git --version` on the test `PATH`.
2. **The curl form installs `main` from GitHub**: until TR5 is merged and pushed there, the README's curl line installs
   the old, non-building layout. The submodule form works at once.
3. **A real second machine** (another user's Homebrew, PATH, GitHub access) is not tried (spec 11.1); TR6 runs two
   clones on this Mac.
4. **Custom `KG_HOME`**: config and the PR-flow skill source still follow `$HOME/.knowledge-graph` (claim 11).
5. **The local form copies the source folder's own `.knowledge-graph/`** (database, daemon files) into
   `$KG_HOME/src` (`rsync` excludes only `node_modules` and `dist`). Pre-existing, unchanged.
6. **`curl | bash` run inside a KG source folder** takes the local form (`SCRIPT_DIR` falls back to `$PWD` when piped).
   Pre-existing, unchanged.
7. **The deploy no longer kills test daemons** started from this checkout's `dist/` (decision 5); they idle out after
   5 minutes as before.

## Constraints every builder follows

- `kg query "<topic>"` from the repository root before each edit cycle, output not cut (the consult gate's marker
  hook looks for the `Results for "...` line on stdout; `| tail` loses it). Say in one line what it returned.
- Prefer Edit over a whole-file Write for existing files.
- Tests never start a real `claude`, `ccs` or `ollama`, never touch `~/.knowledge-graph`, `~/.claude.json`,
  `/usr/local/bin` or the upcoz-mobile KG, never reach the network: temp `HOME`, `KG_HOME`, `KG_BIN_DIR`,
  `KG_SESSIONS_DIR`; `OLLAMA_URL=http://127.0.0.1:9`; a hermetic `PATH`; `file://` remotes only.
- Never run `install.sh` outside `scripts/install-test.ts`, and never remove or weaken its `guard()`.
- No writes under `/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside `flutter_tools/knowledge-graph`.
- macOS has no `timeout`; waits are `until ...; do sleep 30; done` loops in the foreground, with no `exit` inside.
- Build only under `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock`.
  (`install-test` builds inside its temp folders, not this checkout's `dist/`: it needs no lock.)
- No `git push`, no commit, no `bash install.sh`: the lead commits and deploys.
- Tests written before TR5 are not edited.
- Docs only through the `sync-docs` skill, as the last task (S2), under `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... `rmdir /tmp/kg-docs.lock`.
- Full suite (the lead only): `bash /tmp/kg-suite.sh <log>`.
- Each builder ends with ONE final report (under 4000 characters): tasks done, markers touched, test outputs, anything
  that deviated from the plan.

## Self-review (2026-12-10)

Checked against spec 2.1, 2.5, 7.2 (items 1-4, the procedure block, "Without Ollama"), 8.3 Parts D and G, 9 item 5,
10 O7/O8, 11, ruling TR-8, and the code at `c6e8854`: `install.sh` (every step), `package.json`, `src/cli.ts`
(`runSetup` :336, `runDoctor` :370 with its exit 1 on failures, `runServe` :940, `runInit`, `cliStartDir` :1321,
`runUninstall` :759), `src/client.ts` imports, `src/project.ts` `discoverProject` (logs to stderr only), SDK 1.26.0
(`ServerOptions.instructions`, lazy tool handlers, `tools/list` capability assertion), `scripts/team-onboarding-test.ts`
(helpers reused in style), `scripts/build-artifact-test.ts` (no new `src/` file), the README, `CLAUDE.md`, `docs/`,
`docs/architect` (M01 owns `src/client.ts`; `archdocs check` 0 violations today), and the shipped hook texts.
Coverage: 7.2 item 1 -> T1 4d (D1, D3); item 2 -> T1 4c (D0, D1); item 3 -> T1 4h (D1, D2, D3) and S1 (G1, G2);
item 4 -> T1 4h (D1, D2); the procedure -> T2; "Without Ollama" -> T2 (README paragraph); done criterion "only
procedure documented" -> T2, S1 4c (G3), S2. No placeholder left except T2's uninstall sentence, which the builder
writes from `runUninstall` as instructed.
