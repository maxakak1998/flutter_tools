# KG team readiness: the smallest set of changes that lets a team use it (design, 2026-12-09)

Status: design, written without the owner (roadmap step 5, written early at the lead's request), revised
after the round-1 review (`2026-12-09-kg-team-readiness-review-round1.md`, rulings TR-1 to TR-9). No code
exists. Nothing here was stored in the KG. Every claim about code was checked on 2026-12-09 in this tree
(branch `feat/kg-goal-session-prime`, uncommitted work included) and in upcoz-mobile (read only).
`src/cli.ts` and `src/tools/issue.ts` were being edited by another build while this was written, so `src/cli.ts`
citations name the function as well as the line.

Inputs: `2026-12-09-ai-pr-flow-architecture.md` (D1-D22; D12, D17, D19 and D22 bind this design),
`2026-12-09-ai-pr-flow-design.md` (section 2 row "The KG's own readiness for a team", section 4.2, section 5
settings layers, `src/pr/project-root.ts` in 3.1), `2026-12-09-kg-links-design.md` (style; 6.2 `bead_links`),
`2026-12-09-kg-workflow-tools-design.md` (3A.4, the installer seam), the code named in section 2, and the
Claude Code settings documentation (read through Context7, `/websites/code_claude`).

## 1. The answer in brief

The question: "Is the system mature enough to hand to an engineering team?" Today: no, for four reasons
found in the code, two of them worse than the reviewers said.

1. **A teammate's fresh clone imports nothing, or carries the owner's sync state.** In a project made by
   `kg init`, `sync/manifest.json` is gitignored, and the startup import, the automatic import and the
   pre-export import all return early when it is missing (2.3): the teammate sees an empty KG until their
   first own write. upcoz-mobile is the other case: its manifest is ignored but still tracked, so a clone
   does import, and every daemon rewrite of that tracked file leaves the clone dirty (2.3).
2. **Every lifecycle change blocks every other machine.** A chunk whose lifecycle differs between the
   local database and the file is reported as a conflict, without asking which side changed (2.3). One
   person promoting a rule makes every teammate's next prompt say "RESOLVE BEFORE PROCEEDING".
3. **Edge files change on every export,** so two machines that both touched the graph conflict on every
   edge file (upcoz-mobile: each of the last three commits that touched `sync/edges/` rewrote all 376
   tracked edge files, one `created_at` line each).
4. **Nothing a teammate needs is shared or installable in one step:** hooks are registered in an
   uncommitted file, the skills are installed where Claude Code never finds them, the protocol rule the
   owner asked for (D22) does not exist, the remote install path cannot build, the MCP server is not
   registered, `jq` is assumed, and the CLI and the hooks disagree about which project a folder belongs to.

After the six sub-projects of section 9, the answer is yes, proven by section 8: a second person runs one
install command, opens Claude Code in their clone, and has the owner's hooks, skills, protocol rule and
knowledge; two clones editing the same project's knowledge at once lose nothing, and every case where a
person must choose is shown to them instead of being decided silently. The acceptance runs two clones of
one bare remote on one machine; a real second machine was not tried (11.1).

The design changes behaviour in one place only, the sync rules (section 5): **the file is the merge point
and git is the merge tool; the KG takes the file's side unless this machine changed the same chunk since it
last synced it, judged by content and never by time, and then it stops and asks.** Everything else is
plumbing: one project-root rule, one installer for the committed project artifacts (hooks, skills, the
protocol rule) that `kg init` runs and re-runs, one status file, one install command per machine.

## 2. What exists today (checked in the code)

### 2.1 Onboarding (gap 1)

| Fact | Where |
|---|---|
| `install.sh` already installs Ollama when missing (brew cask or the official script), starts it, and pulls `bge-m3`; a failed pull only warns | `install.sh:162-200` |
| The remote path clones `https://github.com/maxakak1998/flutter_tools.git` into `$KG_HOME/src` and runs `npm install` / `npm run build` there; that repository's root has no `package.json` (the package is in `knowledge-graph/`), so a remote install cannot build. Only the local path (running `install.sh` from inside `knowledge-graph/`) works | `install.sh:26`, `:64-79`, `:86-89`; `ls flutter_tools` (no `package.json`) |
| upcoz-mobile carries the KG source as a shallow git submodule `flutter_tools`, so a teammate with an initialised submodule can use the local path | upcoz-mobile `.gitmodules`; `git ls-files -s flutter_tools` (mode 160000) |
| Step 8 runs `kg setup`, which only PRINTS an `.mcp.json` snippet; nothing registers the MCP server. upcoz-mobile's `.mcp.json` is gitignored; the owner's `knowledge-graph` server is registered at user scope in `~/.claude.json` | `install.sh:205-207`, `src/cli.ts` `runSetup` (`:301`, prints at `:325`); upcoz-mobile `.gitignore:274` |
| `kg serve` in a folder without a project logs one stderr line and exits 1, which Claude Code shows as a bare "Connection closed"; with a user-scope registration that happens in every repository without a KG | `src/cli.ts` `runServe` (`:866-872`) |
| The generated hooks parse their input with `jq`; `install.sh` never checks for `jq`, only `kg setup-hooks` does | `scripts/setup-hooks.sh:13`, `:572`, `:809`; `src/cli.ts` `runSetupHooks` (`:1190`) |
| `install.sh` ends by telling the user to run `kg init` and `kg doctor` | `install.sh:215-216` |

### 2.2 Hooks, skills and `kg doctor` (gap 2)

| Fact | Where |
|---|---|
| `setup-hooks.sh` writes the scripts into `$PWD/.claude/hooks/` and merges every registration into `$PWD/.claude/settings.local.json` | `scripts/setup-hooks.sh:16-17`, `:1093-1107`, `:1300` |
| upcoz-mobile commits `.claude/hooks/` (25 files) and `.claude/skills/knowledge-graph/`, has no `.claude/settings.json`, and ignores `.claude/settings.local.json`. A teammate gets the scripts and the skills but not one registration, so no KG hook runs for them | `git ls-files .claude`; upcoz-mobile `.gitignore:259` |
| Claude Code merges hooks across settings files. It reads `.claude/settings.json` from the session's starting folder only (no parent fallback); it reads `.claude/settings.local.json` from the git repository root (and still reads a legacy one in the starting folder). It runs identical handlers once, but an old `kg prime` and a new `.claude/hooks/kg-run.sh prime` are different strings | Claude Code docs: hooks-guide "Configure hook location", settings "Where Claude Code keeps the local file", permissions "Where output styles, hooks, and local settings load from"; hooks docs (reviewer) |
| `kg doctor` looks for hooks, settings and skills under `process.cwd()`, and finds the project with `discoverProject(process.cwd())` | `src/cli.ts` `runDoctor` (`:335`; `:399`, `:443`, `:535`) |
| **Why `kg doctor` says "Hooks: not installed" in this repo**: reproduced. Run in `knowledge-graph/` it reports `Hooks: 18/18`, `Skills: 8/8`, all checks passed. Run in `knowledge-graph/src/` or in `flutter_tools/` (the git top level) it reports `Hooks: not installed`, `Skills: not installed`, and a DB path of `~/.knowledge-graph/data/knowledge`: it checks the starting folder only and falls back to the global database. The consult gate stays active because each hook command is anchored at `"$CLAUDE_PROJECT_DIR"` and the hook walks up | `kg doctor` run in three folders on 2026-12-09; `scripts/setup-hooks.sh:1136-1146` |
| Doctor expects 18 hook scripts; `setup-hooks.sh` generates 22 (`kg-sync-conflict-check.sh`, `kg-mark-state-used.sh`, `kg-nudge-plan-capture.sh`, `kg-nudge-subagent-learning.sh` are not checked) | `src/cli.ts:400-419` (`runDoctor`); `grep -c 'cat > "$HOOKS_DIR' scripts/setup-hooks.sh` = 22 |
| Hook staleness is judged by mtime against `~/.knowledge-graph/scripts/setup-hooks.sh`; upcoz-mobile reads "18/18 installed but STALE". A git clone gives every file a fresh mtime, so on a teammate's machine the check says nothing true either way. Skills, by contrast, are compared by content | `src/cli.ts:422-432`, `:547-562` (`runDoctor`) |
| `package.json` version is `1.0.0` and has not changed in the last three commits that touched it: it cannot tell two builds apart | `package.json:3`; `git log -3 -- package.json` |
| `kg setup-skills` copies the 8 shipped skills to `.claude/skills/knowledge-graph/<name>/SKILL.md`. Claude Code discovers `.claude/skills/<name>/SKILL.md` only, so in a freshly set-up project none of the 8 can trigger as a skill (`Skill("kg-session-state")` answers "Unknown skill", verified by the lead in this session). upcoz-mobile also has a hand-written hub `.claude/skills/knowledge-graph/SKILL.md` that no installer produces; the hub IS a discoverable skill and routes to the nested copies by path, so there they are reachable through it. Of its 8 nested copies, 6 are byte-equal to the shipped files; `kg-beads` and `knowledge-graph-guide` differ, with no record of why | `src/cli.ts` `runSetupSkills` (`:2343`, target `:2351`), `EXPECTED_SKILLS` (`:2332`); D22; `ls` and `cmp` against `skills/*/SKILL.md` |
| No project has a KG rule file; upcoz-mobile's `.claude/rules/` holds only `flavors-prelive.md`. `install.sh` copies `skills/` to `~/.knowledge-graph/skills/` but ships nothing else for a project | D22; `git ls-files .claude/rules`; `install.sh:123-130` |
| Claude Code loads `.claude/rules/*.md` from the starting folder and every parent folder, and skills from `.claude/skills/` in the starting folder up to the repository root; unlike `.claude/settings.json`, both therefore work from a subfolder | Claude Code docs (memory "Project rules", agent-sdk "CLAUDE.md load locations", skills "Set cwd to load skills") |
| `kg init` on an initialised project throws "Already initialized"; `--force` means "allow a nested project" | `src/project.ts:132-136`; `src/cli.ts:139-141`, `:193` |

### 2.3 Sync (gaps 3 and 4)

| Fact | Where |
|---|---|
| The sync format: one file per chunk `sync/chunks/<sync_id>.json`, one per manual edge `sync/edges/<hash>.json`, keys sorted, 2-space indent | `src/sync/format.ts:11-52`, `:130-132` |
| **Only named fields travel**: `exportChunk` lists every field it writes (the type's comment: "fields not listed here are dropped on export"), and the three import paths copy named fields into fixed columns, so a field this kg does not know is lost at the first import and absent from every file it writes | `src/sync/format.ts:28-30`; `src/sync/export.ts:31-56`; `src/sync/import.ts:470-506`, `:557-581`, `:598-617` |
| **Import takes the file's side for every field it imports**: a new file creates the chunk, a changed content hash re-embeds and overwrites, changed metadata overwrites; learning fields stay local. `attachment_refs` is the one set-union; `blocked_by` is overwritten by the file's list | `src/sync/import.ts:173-216`, `:548-580`, `:591-619`; union `:521-540`; `blocked_by` `:576`, `:612` |
| **Lifecycle is never imported**: `hasMetadataChanged` and both update paths leave it out; a differing lifecycle is a "conflict" whatever side changed, the chunk is skipped (content too) and listed in `.conflicts.json` until `kg sync resolve` | `src/sync/merge.ts:17-33`; `src/sync/import.ts:192-199`, `:624-650`, `:337` |
| **Delete-by-absence**: every local chunk with a `sync_id` whose file is absent is deleted, with its attachment refs and its local learning fields, unless the import was given it in `protectSyncIds` | `src/sync/import.ts:164`, `:218-242` |
| The `UserPromptSubmit` hook shows any `.conflicts.json` entry and any `<<<<<<<` in `sync/chunks` or `sync/edges` as "SYNC CONFLICTS DETECTED - RESOLVE BEFORE PROCEEDING" | `scripts/setup-hooks.sh:126-166` |
| `kg sync resolve <id> accept-remote` sets only the lifecycle from the file, not the other fields | `src/daemon.ts:1153-1157` |
| A file that fails to parse (git conflict markers) keeps its chunk and skips the whole delete pass | `src/sync/import.ts:43-61`, `:218-222`; test `scripts/sync-dataloss-test.ts` bug 1 |
| **Every export writes the file unconditionally**, including over a file that holds conflict markers: `exportChunkToFile`, `exportAll`, and the edge refresh, which deletes every edge file and writes them all again | `src/sync/export.ts:116-123`, `:162-173`; `src/sync/auto-export.ts:182-204` |
| An edge has no stored creation time (`GraphEdge`), so every edge file gets `created_at: now` at each export. There is no unlink tool and import never removes an edge: edges die only with their chunks | `src/types.ts:479-486`; `src/sync/export.ts:100-105`; `src/sync/import.ts:244-287` |
| Every `updateChunk` stamps `updated_at = now`, also for a local-only change (`knowledge_validate` only moves confidence, and does not raise `version`) and for an import; a chunk created by an import keeps the file's `updated_at`, so a teammate's clock (or a date written by hand, 2099 in the reviewer's run) lands in this database | `src/storage/kuzu.ts:373`, `:417-420`; `src/tools/validate.ts:59`; `src/sync/import.ts:489`; `src/daemon.ts:595-599`; `/tmp/review-team-readiness/exp.mts` |
| The automatic import before a tool call runs only for `knowledge_*` methods and at most once per 30 s; `issue_*`, `decision_record` and `attachment_*` never trigger it | `src/daemon.ts:428-439`, `:494-497`, comment `:196-197` |
| Before writing, the exporter imports pulled files (`importIfNewer`) and protects its pending chunks from the delete pass only; a pending chunk whose pulled file differs is overwritten in the database by the pulled version | `src/sync/auto-export.ts:139-156`; `src/daemon.ts:198-204`; `src/sync/import.ts:164`; test bug 4 asserts "pulled wins" |
| **A missing `manifest.json` disables every automatic import**: the startup import returns, the automatic import returns, and `importIfNewer` returns null. `importAll` itself would treat it as an initial import. `kg init` gitignores the file, and a committed `config.json` already has `version: 2`, so the v1 migration (which would write it) does not run either | `src/daemon.ts:165`, `:449-451`; `src/sync/import.ts:102-104`, `:155-158`; `src/project.ts:118` |
| **upcoz-mobile still tracks its manifest**: added 2026-03-27 (`7dd3fb86e`), the ignore line came on 2026-07-11 (`bea6f3036`) with no `git rm --cached`, last committed 2026-09-08 (`02d69049c`), modified in the working tree now. A clone therefore gets the owner's manifest and does import; every daemon rewrite dirties a tracked file, which blocks `git pull` on any machine once someone commits it | upcoz-mobile `git ls-files`, `git check-ignore -v` (`.gitignore:297`), `git log`, `git status` |
| The manifest has three writers, each writing a fixed field list (so any field they do not name is dropped): the import, `exportAll`, and the self-write ledger | `src/sync/import.ts:316-327`; `src/sync/export.ts:191-202`; `src/sync/self-writes.ts:67-80` |
| The manifest appears on the first local write (`recordSelfWrites` creates it with an empty `last_import_at`), after which the next gate check imports everything | `src/sync/self-writes.ts:60-76`; `src/sync/sync-gate.ts:23`, `:37-43` |
| A failed export of one chunk is logged and the chunk is dropped from the queue; a failed flush is logged. Nothing else records it | `src/sync/auto-export.ts:176-178`, `:82-84`, `:206-208` |
| `log()` writes to stderr and to `logs/daemon.log`; the daemon is spawned with `stdio: 'ignore'`, so stderr goes nowhere. `/health` reports only `startup_import`; `kg sync status` prints counts and two timestamps | `src/types.ts:526-533`; `src/daemon-manager.ts:79`, `:96`; `src/daemon.ts:1259-1266`; `src/cli.ts` `runSyncStatus` (`:2630`) |
| The embedder retries 3 times (250, 500, 1000 ms), then throws; `importNewChunk` and `importUpdatedChunk` do not catch it, so one embedding failure aborts the whole import (logged as "non-fatal") | `src/engine/embedder.ts:109-160`; `src/sync/import.ts:471`, `:556`; `src/daemon.ts:189-191`, `:465-467` |
| A full `importAll` with nothing new to import took 40-130 s on ~3,000 files under the RPC mutex (the reason for the self-write ledger) | `src/sync/self-writes.ts:9-13` |
| When the pre-export import throws, the exporter puts everything back and defers the flush; at shutdown the exporter is destroyed after one more flush, so a deferred export is lost and the next import reverts the database to the file | `src/sync/auto-export.ts:147-154`, `:331-348` |

### 2.4 Which project a folder belongs to (gap 5)

| Fact | Where |
|---|---|
| `discoverProject` checks only `<startDir>/.knowledge-graph/config.json` | `src/project.ts:58-83` |
| 19 CLI calls pass `process.cwd()` to `discoverProject`: `runDoctor`, `runResetDb`, `runServe`, `runServeStandalone`, `runStatus`, `runLogs`, `runStop`, `runPrime`, `runContext`, `runGoal` (three), `runList`, `runQuery`, `runSyncStatus`, `runSyncExport`, `runSyncImport`, `runSyncResolve`, `runImportMemoryBank`. Paths built from `process.cwd()` that mean "project root": `runDoctor` (hooks, settings, skills folders), `runSetupHooks` and `runRemoveHooks` (the script's `cwd`), `runSetupSkills`, `runRemoveSkills`. The session record's `project_dir` and `branch`: `src/client.ts:323-324` and `runPrime`'s `fillSession` | `grep -n "discoverProject(process.cwd())\|process.cwd()" src/cli.ts` |
| Five generated hooks find the KG by walking up from `$PWD` to `/` looking for a `.knowledge-graph` FOLDER: `kg-sync-conflict-check.sh`, `kg-learning-capture-check.sh`, `kg-activity-tracker.sh`, `kg-require-consult-before-edit.sh`, `kg-collect-plan-findings.sh`. The command is anchored at `$CLAUDE_PROJECT_DIR`, but `$PWD` moves after a Bash `cd` while the MCP server stays in its start folder, so after a `cd` into a nested project the hooks and the MCP tools read different KGs | `scripts/setup-hooks.sh:112`, `:287`, `:392`, `:799`, `:941`; comment `:1136-1146` |
| So from `flutter_tools/` (no KG of its own) the hooks find upcoz-mobile's `.knowledge-graph/` one level up, in another repository, while the CLI finds none | the two rules above; repo layout |
| `kg init` refuses a nested project by walking up to `/`; `ensureGitignoreEntries` walks up to the first folder holding `.git` (a folder or a file) | `src/project.ts:139-163`, `:102-108` |
| The PR-flow design already plans the walk-up as `src/pr/project-root.ts` ("walk up to the git top level") for `kg pr` and `kg settings` only | `2026-12-09-ai-pr-flow-design.md` 3.1, 4.1 (`:259-262`) |

### 2.5 Without Ollama (checked, not assumed)

| Works (no embedding) | Fails with `ollama_failed` (retryable) after ~1.75 s |
|---|---|
| `knowledge_list`; `knowledge_query` falls back to keyword-only search (`src/engine/retriever.ts:47-49`); `issue_list/show/ready/stale/orphans`; `issue_update` of status, priority or `blocked_by`; `issue_close`; `knowledge_validate`, `knowledge_promote`, `knowledge_link`, `issue_link`; `attachment_*`; every `state_*`; `goal_set`; `kg prime`, `kg context` | `knowledge_store` (`src/tools/store.ts:152`, `:214`), `knowledge_evolve` (`src/tools/evolve.ts:198`), `issue_create` (through `handleStore`), `issue_update` of title or description (`src/tools/issue.ts:343-347`), `decision_record` (through `handleStore`, `src/tools/decision.ts:6`), `life_store` (`src/tools/life-store.ts:74`), `knowledge_ingest` (`src/tools/ingest.ts:121`); and today every import (2.3) |

## 3. Gaps kept, added and dropped

| # | Gap | Verdict |
|---|---|---|
| 1 | Onboarding is several manual steps | Kept, corrected: Ollama and bge-m3 are already installed by `install.sh`; the real gaps are the broken remote path, no MCP registration (and a bare failure without a KG), no `jq` check (2.1) |
| 2 | Hooks only in `settings.local.json`; doctor says "not installed" | Kept; cause of the doctor report found: starting-folder lookup, not a missing install (2.2) |
| 3 | Export errors reach only the daemon log | Kept, worse: a failed export is dropped from the queue and the next import reverts or deletes the chunk (2.3) |
| 4 | Concurrent edits never tried | Kept; answered in section 5.1 case by case |
| 5 | CLI and hooks disagree about the project | Kept; the PR flow's planned `project-root.ts` is folded in (2.4) |
| 6 | `kg init` skipped `.gitignore` under a parent `.git` | Fixed already (context only); its list is reused in sections 5 and 6 |
| A | A fresh clone never imports (missing manifest); where the manifest is still tracked it imports, but the clone is dirty | **Added**, the most serious: without it no teammate sees the team's knowledge |
| B | Lifecycle changes block every other machine | **Added** |
| C | Edge files rewritten on every export (376-file diffs) | **Added** |
| D | Doctor checks 18 of 22 hooks, by mtime | **Added**, small |
| E | Skills installed in a layout Claude Code does not discover (lead's finding, D22) | **Added**: the installer's target paths, 7.1 |
| F | No protocol rule file in any project (D22) | **Added**: installed by `kg init`, 7.1; its text is not this design's |
| G | Two kg builds on one project strip each other's fields and flip artifacts back and forth (review finding 5) | **Added**: R9 |
| - | "Ollama needs a manual setup" | **Dropped** as stated: `install.sh:162-200` does it; what remains is the degraded mode of 7.2 |

## 4. One rule for "which project" (gap 5)

**Rule.** Start at a folder. Walk up. The project is the nearest folder that holds
`.knowledge-graph/config.json`. Stop after checking the first folder that holds `.git` (a folder or a file:
repository root, submodule, linked worktree) or the filesystem root; if nothing was found by then, there is
no project. A config that does not parse is reported (as today, `src/project.ts:77-80`) and the walk stops
there with no project, so a broken config never silently falls through to a parent's KG.

Consequences in this tree: `knowledge-graph/src` -> `knowledge-graph`; `flutter_tools/` -> no project
(it no longer borrows upcoz-mobile's); upcoz-mobile and its subfolders -> upcoz-mobile.

**Where it lives.** `discoverProject(startDir)` in `src/project.ts` does the walk; there is no second
function. The PR flow's planned `src/pr/project-root.ts` is not created (if sub-project 2 of the PR flow
lands first, its file becomes a one-line re-export and this design removes it). `ProjectInfo.projectDir`
stays "the folder that holds `.knowledge-graph/`", so every caller below gets the root for free.

**Callers that change** (all listed in 2.4):

1. Every `discoverProject(process.cwd())` in `src/cli.ts`: no code change, the function changes.
2. Every `process.cwd()` that means the project root becomes `project.projectDir`: `runDoctor` (hooks,
   settings, skills folders), `runSetupHooks` and `runRemoveHooks` (the script's `cwd`), `runSetupSkills`
   and `runRemoveSkills`. Without a project they keep `process.cwd()` and say so.
3. `kg init` (`runInit`) keeps `process.cwd()` as its target; its nested-project check
   (`src/project.ts:139-163`) stops at the same `.git` boundary, so a project in a submodule of another
   project's repository is allowed without `--force`.
4. `src/client.ts:323-324` and `runPrime`'s `fillSession` record `project.projectDir` as the session's `project_dir`
   (the branch is read there too).
5. The five hooks of 2.4 source one generated helper, `.claude/hooks/kg-lib.sh`, whose `kg_find_dir`
   implements the same rule in about 10 lines of shell (test `-f .../.knowledge-graph/config.json`, stop at
   `.git`), instead of five copies of a different rule. The walk starts at `$CLAUDE_PROJECT_DIR` (the
   session's start folder, which a Bash `cd` does not move), and at `$PWD` only when that is unset, so the
   hooks and the MCP server always read the same KG.
6. No new command: the parity test (8.1 Part B) compares `kg_find_dir` with `node -e` calling the built
   `discoverProject`.

What the rule cannot fix: Claude Code reads the shared `.claude/settings.json` only from the session's
starting folder (2.2), so hooks registered there run only for sessions started at the project root. The MCP
server and every CLI command work from any subfolder after this change; `kg doctor` run from a subfolder
says "start Claude Code in <root> for the project hooks to load".

## 5. Sync: what two machines do to each other (gap 4, and A, B, C, G)

### 5.1 Every case, today and after

"Merge" below is a git merge (or rebase) that brings another machine's sync files into this clone. The
KG sees only its result. Each row names what happens TODAY and whether a test covers it.

| Case | What git produces | Today | After this design |
|---|---|---|---|
| Both create different chunks or beads | two new files, no conflict | safe: imported as new (`import.ts:181-186`); no test with two clones | same; covered by T-1 |
| Teammate edits a chunk this machine did not change (a local `knowledge_validate` is not a change) | changed file | content and metadata imported (test `sync-dataloss-test.ts` bug 4); **a lifecycle change blocks the chunk** (gap B, no test) | whole file imported, lifecycle included; no conflict (R0, R1; T-2, T-13) |
| Both edit the same chunk and both committed | conflict markers in that file (the `updated_at` and `version` lines change on every edit, `kuzu.ts:373`, `:420`, `issue.ts:357`, so two edits always overlap) | chunk kept, delete pass skipped (bug 1); the hook shows the file; **the next local export of that chunk writes over the markers with the local version, dropping the teammate's edit without a word** (`export.ts:116-123`) | export refuses to write a file that does not parse; the chunk stays pending and is listed in the status file until a person resolves the markers (R4) |
| Both changed only merge fields of one chunk (attachments, `blocked_by`, `bead_links`) before either flushed | changed file | attachments set-union; `blocked_by` the file's list wins, the local change is lost | merged by each field's rule, no conflict; the merged result is re-exported (R1; T-11) |
| One deletes, the other edits | git modify/delete conflict; git leaves the edited file in the working tree | edited file present -> chunk kept on the editor's machine, re-created on the deleter's (`import.ts:181-186`). Edit wins unless the person resolves with `git rm`. No test | same (correct: deleting needs the person who resolves to choose it); covered by T-4 |
| The file of a chunk changed here vanishes (teammate deleted it before this edit was pushed; `git stash -u`, `git clean`, a checkout or rebase onto a branch without it) | file absent | **chunk deleted silently, with its local learning fields** (`import.ts:218-242`) | chunk kept; a `kind: "delete"` conflict asks the person (R3; T-10) |
| A file left with conflict markers | unparseable file | chunk and its attachment bytes kept; delete pass skipped for everybody (bug 1) | same, plus R4 and the status file |
| Pulled, then edited here before the 30 s import gate or with an `issue_*` call | the file is the teammate's version; the database still the old one | the edit is made on the old database state; the pre-export import then overwrites the database with the pulled file (bug 4's "pulled wins"), **so this machine's edit is lost although the tool answered ok** | every mutating call runs the import gate first (R2); a remaining overlap becomes a conflict, never a silent loss (R3) |
| An export failed (disk, permission, a marker file) | nothing | chunk dropped from the queue; the next import reverts it to the file or, for a new chunk, deletes it (2.3) | chunk stays queued and protected; listed in the status file (R4, section 6) |
| Both touched any edge | every edge file rewritten with a new `created_at` on both sides -> conflict in every edge file | the edge import skips unparseable files silently; the next refresh rewrites them from the local graph | an edge file is written only when it is missing or unparseable, and deleted only when an endpoint's chunk file is absent (R6) |
| Fresh clone | all files, no `manifest.json` (or, where it is still tracked, the owner's) | **nothing imported** until the first local write (gap A); with a tracked manifest, imported, but the clone is dirty from then on | a missing manifest means "never imported": import everything at startup; a tracked manifest is untracked once by the project's owner (R7; T-0) |
| Embedding fails during an import | - | the whole import aborts at the first new or changed chunk | that chunk is deferred and retried, the rest imports (R8) |
| Teammate on an older kg build | - | its export drops the fields it does not know and commits the result; its `kg init` "updates" the newer artifacts back | an older kg refuses to export or install into a newer project; unknown fields survive a round-trip (R9; T-12) |

Already safe and tested today: unparseable or empty files never delete (bug 1); shutdown and the debounce
never lose a queued export while the daemon is healthy (bugs 2a-2c); the exporter never overwrites a pulled
file it has not imported, for chunks it is not itself writing (bug 4); the evolve archive is exported (bug
5); the daemon's own writes do not trigger imports and a pulled add, change or delete does
(`sync-gate-test.ts` part A); a hand-written file without `sync_id` imports once (part B).

### 5.2 The rules

**R0, the principle.** The sync file is the merge point; git, and the person who resolves a git conflict,
is the merge tool. The importer takes the file's side unless this machine changed the same chunk since it
last synced it. Then it stops and asks. It never decides between two edits itself; the only automatic
combining is the per-field merge rule of R1's merge fields, which links design 6.2 already specifies for
`bead_links`.

**"Changed here since last synced" is decided by content, never by time.** Each machine keeps
`.knowledge-graph/sync/.synced.json` (gitignored, added to `ensureGitignoreEntries`, `src/project.ts:111-119`;
~64 KB for upcoz-mobile): `{ "<sync_id>": { "h": "<16 hex>", "blocked_by": [...] } }`, `blocked_by` for
beads only (R1's merge base). `h` hashes (sha256, first 16 hex) the chunk's *projection*: the body
`exportChunk` would write (R9's unknown fields included) minus `updated_at` and the merge fields. It is
rewritten after every import of the chunk (from the resulting database state) and every export write or R5
no-op. A chunk is *locally changed* when it has no entry or its current projection hashes differently. So
a `knowledge_validate` (it stamps `updated_at`, changes no projected field) is no change, nor is a
teammate's future `updated_at` on an imported chunk, and bug 4's `c1` (queued, unchanged) still takes the
pulled edit. A missing file (first start after the upgrade, or deleted by hand) is seeded before the first
import with every chunk that has a `sync_id`, except chunks re-queued from the status file (section 6):
today's "the file wins", once, instead of every chunk reported as changed.

**R1, lifecycle is a field; merge fields merge.** `hasMetadataChanged`, `importUpdatedChunk` and
`importMetadataUpdate` import `lifecycle` like `summary`. `detectLifecycleConflict` is replaced by R3.
Local learning fields (confidence, counts) stay local, as today. Three list fields are **merge fields**,
combined by their own rule whichever side is kept, in an import and in a `kg sync resolve` either way:
`attachment_refs` by set-union on sha256 (today's rule, `import.ts:521-540`); `bead_links` per other ref,
the element with the latest `at` (links design 6.2, when it lands); `blocked_by` three-way against the
`.synced.json` base, so a ref added or removed on either side since the last sync is applied and a removal
made on one machine travels (today the file's list overwrites the local one). A difference found only in
merge fields is never a conflict. When the merged value differs from the file, the import queues an export
of the chunk, so git carries the merge: this matches links design 6.2 ("a merging import re-exports") and
extends it to `attachment_refs` and `blocked_by`.

**R2, import before every write.** The import gate (`checkForNewerSyncFiles`, a stat of each sync file,
about 1,900 files in upcoz-mobile) runs before every mutating RPC, with no cooldown: `knowledge_store`,
`_evolve`, `_delete`, `_validate`, `_promote`, `_link`, `decision_record`, `issue_create`, `_update`,
`_close`, `_link`, `attachment_add`, `_remove`. Read-only calls keep today's 30 s cooldown for
`knowledge_*` (`daemon.ts:428-439`). One set in `src/daemon.ts` lists the mutating methods. The gate fires
a full import only when a sync file is new or changed; R8's retry is not part of it.

**R3, a real concurrent edit stops.** During an import, a chunk that is locally changed AND whose file's
projection differs from the database's is not imported and not exported. It gets an entry in
`.conflicts.json` (`kind: "edit"`, `fields`: the non-merge names that differ, both `updated_at` for the
person to read). Delete-by-absence (`import.ts:218-242`) never deletes a locally changed chunk: it keeps
it and records `kind: "delete"`. `kg sync resolve <id> keep-local` writes the database version (for a
delete, the file comes back); `accept-remote` imports the whole file through the normal update path (today
it copies only the lifecycle, `daemon.ts:1153-1157`), or deletes the chunk for a `delete` entry. Either way
the merge fields merge (R1). The hook text keeps its wording; its jq line prints `kind` and `fields`
instead of the two lifecycles. The pending export of such a chunk stays queued and is skipped while the
entry exists.

**R4, never write over markers.** One write helper serves `exportChunkToFile`, `exportAll` and the
auto-exporter: if the target file exists and does not parse, it does not write, keeps the chunk pending and
records `git_conflict` in the status file (section 6). After the person removes the markers, the next import
applies the file (or R3 asks), and the pending export resumes.

**R5, no write without a change.** The same helper compares the file it would write with the file on disk,
ignoring `updated_at`; equal means no write. A local-only change (`knowledge_validate` moving confidence)
then touches no file, so two people validating the same rule no longer conflict.

**R6, stable edge files; edges die only with chunks.** The edge refresh computes the wanted set and writes
only missing or unparseable files (`created_at` is the time the file was first written). It deletes an
edge file only when the chunk file of one of its endpoints is absent: an edge whose endpoint is deferred
(R8), not imported yet, or in conflict keeps its file, which matches the code having no unlink and the
import never removing an edge (2.3).

**R7, a missing manifest means "never imported".** `runStartupDeltaImport`, `autoImportIfStale` and
`importIfNewer` read a missing manifest as `last_import_at: ""`, which the gate already treats as "every
file is new" (`sync-gate.ts:23`, `:37-43`). The comment on `ensureGitignoreEntries` that says import
"falls back" (`src/project.ts:93-96`) becomes true. Where the manifest is still tracked (upcoz-mobile, 2.3),
the catch-up of that project (7.1) includes `git rm --cached .knowledge-graph/sync/manifest.json` and a
commit, run in the project's own repository by its owner, never by an agent from outside; until then
`kg doctor` prints that line (it runs `git ls-files` in the project root, a local read).

**R8, an embedding failure defers one chunk.** `importNewChunk` and `importUpdatedChunk` catch an
embedding error per chunk: the chunk is deferred (its `sync_id` counts as present, so it is never deleted,
and it is not exported while deferred, so a pending local write cannot overwrite the pulled file), the
import goes on, and after the first failure the rest of that run defers without calling Ollama.
`last_import_at` advances as today; the deferred ids go to the status file and are retried at the next KG call, at most once per
30 s (today's cooldown, kept for mutating calls too; the retry runs only inside the import before a call, not on a
timer) by re-reading only their files. A probe (a tiny POST to `/api/embed`, 5 s) and a one-attempt embed bound the
cost while Ollama is down or hung: at most ~5 s per 30 s per daemon, under the RPC mutex; a full import instead would
cost 40-130 s (2.3), which is why the earlier draft's "do not advance `last_import_at`" (a full import
before every write) is cut.

**R9, a format version guards version skew.** `.knowledge-graph/config.json` (committed) gets
`kg_format`, an integer; each build has `KG_FORMAT` in `src/version.ts`, and the daemon raises the
project's value to its own at start (a one-line change the next KG commit carries). A kg with a lower
`KG_FORMAT` still imports but never exports (status file: "this project needs kg format N, this kg has M:
update kg"), and its `kg init` refuses to install. Any change that adds a synced field or changes a
shipped artifact raises `KG_FORMAT`; `ARTIFACTS_HASH` beside it, checked by 8.3 Part E, makes a forgotten
raise fail, so one format means one artifact set and `installed.json` cannot flip between builds. A sync
file field this kg does not know is kept in a new chunk column `sync_extra` (JSON; `kuzu.ts` and
`surreal.ts` as links 6.2 does for `bead_links`) and written back by `exportChunk`: the second defence,
for a field added without a raise.

**Amended by the sub-project 2 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr2.md, decisions 1-5 and 13).** (1) The base map lives beside the database, `<dbPath>.synced.json`, not in `sync/`, because two databases may share one sync folder. (2) `version` is outside the projection, so two machines that changed only merge fields never conflict. (3) The decision is three-way (database, file, base), so a local edit not yet exported is never reverted by the file that is this machine's own last export. (4) Protection from the delete pass covers only chunks that have no base entry (never synced). (5) An exported, unchanged chunk whose file vanishes is deleted; one changed after its export is held as a `delete` conflict. R5 compares the canonical forms of the two files (every known field with the storage's default, unknown fields kept) minus `updated_at`.

## 6. Failures a person can see (gap 3)

One new per-machine file, `.knowledge-graph/sync/.status.json` (gitignored, added to
`ensureGitignoreEntries`, `src/project.ts:111-119`), written by the daemon, rewritten in full after each
flush and each import:

```json
{
  "updated_at": "2026-12-09T10:00:00.000Z",
  "export_failed": [{ "sync_id": "1b2c...", "error": "EACCES ...", "since": "...", "attempts": 3 }],
  "git_conflict": ["chunks/1b2c....json"],
  "import_deferred": [{ "sync_id": "9f8e...", "reason": "ollama_failed" }],
  "export_refused": null,
  "import_failed": null
}
```

- **The auto-exporter re-queues a failed chunk** (instead of dropping it, `auto-export.ts:176-178`) and
  passes its pending `sync_id`s to every import as `protectSyncIds`, so a failing export can never be
  reverted or deleted by an import. A flush that failed before writing (`:147-154`) stays queued too. At
  shutdown, a non-empty queue is written to the status file before `destroy`, so the loss is at least
  visible; the next daemon start re-queues those chunks from it (they are still in the database).
- **Shown in two places**: the `UserPromptSubmit` hook `kg-sync-conflict-check.sh` (one more file read, no
  daemon call; worded "KG sync problem: ...", not "resolve before proceeding", for `export_failed`,
  `import_deferred` and `export_refused`) and `kg sync status`.
- The file is never committed and holds no content, only ids, file names and error messages.

**Amended by the sub-project 3 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr3.md, decisions 1-13, plus the lead ruling).** A failed write is re-queued with no timer and retried by the next flush; at shutdown only chunks not held by `.conflicts.json` or `import_deferred` are recorded. `import_failed` is filled and shown too. The hook does not repeat `git_conflict` (its marker grep already shows those files). The R8 retry is one throttle (`DeferredRetry`) that counts a deferring import as an attempt and re-reads only the deferred files plus the edge files; before it embeds anything it probes Ollama once (`GET <url>/api/tags`, about 2 s) and skips the round when the probe fails, so a hung Ollama cannot hold the RPC mutex under the embedder's 3 x 60 s timeouts. The seeding exception of R0 is not built (risk 4 of the plan). T-8 and T-9 live in `scripts/team-sync-visible-test.ts`; T-8's import is the forced one, since a pull cannot write into a read-only folder.

## 7. Onboarding: one install, then nothing (gaps 1 and 2)

### 7.1 Shared project artifacts: hooks, skills, the protocol rule

**The seam with `2026-12-09-kg-workflow-tools-design.md`.** That design owns the CONTENT: the protocol
text, the rule file's name, which skills exist, their layout under `.claude/skills/`, their descriptions,
and which hooks the workflow needs. This design owns the INSTALLER: one list of shipped artifacts read by
one command, where each artifact lands, that every landing place is committed and discoverable by Claude
Code, idempotency, versions, the catch-up path, and what `kg doctor` reports. The interface between the
two is a single file in the KG source, `artifacts.json` (copied by `install.sh` to `~/.knowledge-graph/`
with `skills/` and a new `rules/` folder), one entry per artifact: `{ "kind": "rule" | "skill" | "hooks",
"source": "<path under the KG source>", "target": "<path under the project root>" }`. The content design
fills the entries; the installer makes one check on them: it refuses a skill entry whose target Claude Code
would not discover (anything but `.claude/skills/<name>/SKILL.md`).

**One installer, run by `kg init`.** Following the owner's suggestion (D22), `kg init` installs every
artifact after creating `.knowledge-graph/`, and **re-running `kg init` on an initialised project is the
catch-up**: instead of "Already initialized" (`src/project.ts:132-136`) it skips the creation step and
installs or refreshes the artifacts, printing one line per artifact (`added`, `updated`, `unchanged`,
`kept: locally modified`). It refuses when the project's `kg_format` is newer than this kg's (R9).
`kg setup-hooks` and `kg setup-skills` stay as the same installer limited to one kind. An
already-initialised project (upcoz-mobile, this repository) catches up with: `kg init` in the project root,
then commit `.claude/` and `.knowledge-graph/installed.json`; where the manifest is still tracked, the same
commit carries its `git rm --cached` (R7). Both steps are the project owner's, in his repository.

**Versions without a release process.** An artifact's version is the first 12 hex characters of the
sha256 of its content (for hooks: of each generated script and of the KG part of the registrations).
The installer writes `.knowledge-graph/installed.json` (committed): per target, the version it installed.
Without that record a stale shipped file cannot be told from a person's edit, so a safe automatic refresh
is impossible. Doctor compares three things per artifact: the shipped version (from `~/.knowledge-graph/`;
for hooks, the installed `setup-hooks.sh` run into a temporary folder), the recorded version, and the file
on disk. Four states:

| Doctor state | Meaning | Fix it prints |
|---|---|---|
| ok | file = recorded = shipped | - |
| stale | file = recorded, shipped differs | `kg init` (refresh) and commit; if the project's `kg_format` is newer, update kg (R9) |
| modified | file differs from what was recorded (a local edit) | the installer never overwrites it; `kg init --overwrite` replaces it, or move the edit upstream |
| missing | target absent | `kg init` and commit |

A file in a KG folder that no entry names is not a state: doctor prints a note line, `not managed: <path>`,
and a person decides. `--overwrite` is its own flag; `--force` keeps its one meaning, "allow a nested
project". The installer deletes only files it installed, plus a legacy nested copy
`.claude/skills/knowledge-graph/<name>/SKILL.md` (names in `EXPECTED_SKILLS`) that is byte-equal to the
shipped file once the skill is installed flat. A differing copy (upcoz-mobile: `kg-beads`,
`knowledge-graph-guide`) is kept and reported `modified`; the hand-written hub is left alone, reported
`not managed`, with the note that it routes to nested copies that may be gone (workflow-tools 3A.3).

**Hooks** (the hook part of the artifact list):

- `kg setup-hooks` writes the KG's registrations into the project root's **`.claude/settings.json`**
  (committed), and moves any KG registration it finds in `.claude/settings.local.json` out of it (a KG
  registration is a command that starts with `kg ` or names `.claude/hooks/kg-`); a backup is kept as today
  (`setup-hooks.sh:1099-1104`), other local hooks are untouched. `--local` keeps today's behaviour for a
  project that is not shared. This amends PR-flow design 4.2 step 3: the PR gate hook lands in the same
  shared file, so teammates do not run `kg setup-hooks`.
- `.claude/hooks/kg-*.sh` (with `kg-lib.sh` and `kg-run.sh`), the skills, the rule file and
  `.knowledge-graph/installed.json` are all committed; nothing the team needs lives in a local file.
- **A teammate without `kg`** (or with a hook `PATH` that misses it) must not get an error on every tool
  call. Registrations that run `kg` go through one generated wrapper, `.claude/hooks/kg-run.sh <args>`:
  it extends `PATH` with `~/.local/bin`, `/usr/local/bin`, `/opt/homebrew/bin` (the same list as
  upcoz-mobile's hand-made `kg-safe-prime.sh`), runs `kg <args>` when found, and otherwise exits 0; for
  `prime` it prints one line, "KG not installed on this machine: run <install command>". The shell hooks
  that need no `kg` are unchanged.
- **Hooks registered twice.** On a machine set up before this change, the local file still holds the old
  registrations, which differ as strings from the shared ones, so Claude Code runs both (2.2). For `prime`,
  `kg-run.sh` checks the project root's `.claude/settings.local.json` with the same KG-registration test and,
  when one is there, prints one line: "KG hooks are also registered in .claude/settings.local.json and run
  twice: run `kg init` in <root> once".
- **Doctor reads both settings files** from the project root and reports where each KG registration lives
  (`shared`, `local`, `both`: both means it runs twice). The expected hook set is the generated one, not
  the hard-coded 18 names (2.2).

**Amended by the sub-project 4 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr4.md, decisions 1-21).** The artifact list and sources are read from the running build's package root, not from copies under ~/.knowledge-graph (decision 1); KG_FORMAT stays 1 and ARTIFACTS_HASH is introduced at 1 (decision 2); the TypeScript installer runs setup-hooks.sh in a temp folder and writes the shared registrations itself, --local runs the script as before (decision 3); an unrecorded target that differs is stale for hooks and registrations, modified for the rule and skills (decision 6); a legacy nested copy is removed when it equals the shipped version or an earlier shipped one listed in previous (decision 7; the upcoz-mobile copies in its working tree are such versions, but its committed guide copy is a hand edit that no KG revision holds, so `kg init` keeps it as `kept legacy` and the owner deletes it); kg-pr-flow stays with kg pr setup (decision 8); kg init refuses $HOME without --force (decision 10).

### 7.2 One install command

`install.sh` stays the one command; four changes:

1. **Remote path builds.** After cloning, the build runs in `$KG_HOME/src/knowledge-graph` when the clone's
   root has no `package.json` (all later paths, `dist/cli.js`, `scripts/`, `skills/`, use that folder).
   `REPO_URL` may be overridden by `KG_REPO_URL` (for the test of 8.3).
2. **`jq`** is checked; on macOS with Homebrew it is installed, otherwise the install stops with the
   command to run.
3. **MCP at user scope.** When `claude` is on `PATH` and `claude mcp get knowledge-graph` finds nothing,
   run `claude mcp add --scope user knowledge-graph -- kg serve` (the owner's own registration is user
   scope; upcoz-mobile ignores `.mcp.json`). Otherwise print the command, as today. Because the
   registration then starts in every repository, `kg serve` without a project (by section 4's rule) no
   longer exits 1 (`runServe`, 2.1): it answers the MCP handshake with no tools and one line of server
   instructions, "knowledge-graph: no KG project in <folder>; KG tools are off here." (the kg init hint goes to stderr only:
   the instructions enter the model's context in every repository, and must not invite an agent to init an unrelated one).
4. **Ends with `kg doctor`** when it was started inside a KG project (by section 4's rule), so the teammate
   sees one page that says what is left.

**Amended by the sub-project 5 plan (docs/superpowers/plans/2026-12-09-team-readiness-tr5.md).** (Decision 2) The remote form clones `KG_REPO_URL` into `$KG_HOME/repo` and copies its package folder to `$KG_HOME/src`, where the local form copies too; the build always runs in `$KG_HOME/src`, not `$KG_HOME/src/knowledge-graph`. (Decision 3) The registration is `claude mcp add --scope user knowledge-graph -- node <KG_HOME>/src/dist/cli.js serve`, not `-- kg serve`, so it does not depend on where `kg` was linked. (Decisions 4 and 5) `install.sh` gains `KG_BIN_DIR` and `KG_INSTALL_SKIP_OLLAMA`, and its daemon restart is scoped to `$KG_HOME/src/dist/daemon.js`. (Decision 1) Parts D and G of 8.3 live in their own files, `scripts/install-test.ts` and `scripts/serve-noproject-test.ts`.

The teammate's whole procedure, written into the README by sub-project 5:

```text
git clone --recurse-submodules <project>      # or: git submodule update --init
bash flutter_tools/knowledge-graph/install.sh  # in a project that carries the KG as a submodule
# or, anywhere:  curl -fsSL <raw install.sh URL> | bash
claude                                         # started in the project root
```

No `kg init` (the project's `config.json`, hooks, skills, rule file and `installed.json` are committed),
no `kg setup-hooks`, no `kg setup-skills`. The
first daemon start imports the whole sync folder (R7): about 1,060 chunks in upcoz-mobile, embedded once.
Calls made meanwhile queue behind it (`/health` says `startup_import: running`).

**Without Ollama** (it failed to install or is stopped): the session works in the degraded mode of 2.5,
and after R8 imports still bring every chunk whose text did not change, including metadata, status and
lifecycle changes; new and edited texts wait (listed in the status file) until Ollama answers. Writes that
need an embedding fail with `ollama_failed`, as today. No hosted embedding and no queue of unembedded
writes is designed (section 11).

## 8. Test plan

Every script runs against source with `npx tsx`, a temporary KuzuDB and the fake zero embedder already
used by `sync-dataloss-test.ts`, unless it says otherwise. No script writes to a real `.knowledge-graph/`
or to `~/.knowledge-graph/` (`KG_SESSIONS_DIR` and `HOME` point at temporary folders).

### 8.1 `scripts/project-root-test.ts` (sub-project 1)

A temporary tree: `repo/.git`, `repo/.knowledge-graph/config.json`, `repo/a/b`, `repo/sub/.git` (a file,
like a submodule) with its own KG, `outer/.knowledge-graph` above `repo`. Asserts: from `repo/a/b` ->
`repo`; from `repo/sub/x` -> `repo/sub`; from `repo/c` with `repo/c/.git` and no KG -> none (the `.git`
stop, `outer` is not borrowed); an unparseable config -> none plus a warning; `kg init` in `repo/sub`
without `--force` succeeds. Part B runs `node -e` with the built `discoverProject` and the generated
`kg_find_dir` from each folder and asserts the same answer; `kg_find_dir` with `CLAUDE_PROJECT_DIR=repo`
and `$PWD` in `repo/sub/x` answers `repo`. Part C: `kg doctor` from `repo/a/b` reports the root's hooks
and skills, not "not installed".

### 8.2 `scripts/team-sync-test.ts` (sub-projects 2 and 3): the two-machine test

Two clones `A/` and `B/` of a temporary bare repository, each with its own database and auto-exporter,
wired as `daemon.ts` wires them (import gate before writes, `beforeWrite`, flush under a mutex). Real `git
commit`, `push`, `pull --no-rebase`. Each case asserts both databases and both working trees at the end.

| Test | Steps | Must hold |
|---|---|---|
| T-0 fresh clone | A has 20 chunks, 5 edges, pushed; B clones and starts. (a) manifest ignored, so B has none; (b) A's manifest committed | (a) B's database has all 20 and 5 before any write (R7). (b) B imports all 20 too, and its daemon's rewrite shows the manifest modified in `git status`; after A runs `git rm --cached` with the ignore line and pushes, B pulls without a conflict and its manifest stays local and untracked |
| T-1 parallel creates | A and B each create 3 chunks and a bead, push, pull | both have all 8; `git merge` reported no conflict |
| T-2 lifecycle | A promotes X, pushes; B pulls | B's X is `promoted`; `.conflicts.json` absent (R1) |
| T-3 same chunk, both committed | A and B each evolve X, commit; B pulls -> markers | B's next write of X leaves the marker file byte-identical; the status file lists it; after a scripted resolution keeping both sentences, both databases hold the merged text |
| T-4 delete vs edit | A deletes Y, B edits Y; B pulls (modify/delete) and resolves by `git add` | both databases hold B's Y; then the same with `git rm`: neither has Y |
| T-5 stale base | A edits bead Z's status, pushes; B pulls and at once sets Z's priority (`issue_update`, within 30 s of its last import) | B's Z has A's status and B's priority; B's file equals B's database (R2) |
| T-6 overlap inside the debounce | B changes Z, and the pull lands before the flush | a `kind: "edit"` entry; neither version written over; `accept-remote` and `keep-local` each give the chosen version (R3) |
| T-7 edges | A and B each link a different pair and evolve one chunk, push, pull | `git merge` reports no conflict under `sync/edges/`; both graphs have both edges (R6); A validating a chunk changes no file (R5) |
| T-8 failed export | B's `sync/chunks` made read-only, B stores a chunk, an import runs, permission restored | the chunk survives the import, is in `export_failed`, and is written after the fix |
| T-9 no Ollama on B | B's embedder throws; A pushes one new chunk linked to an old one, one edited text, one status change | B imports the status change; the other two are in `import_deferred`, not deleted, not exported; the edge file to the new chunk stays (R6); with the embedder restored, the next retry (30 s on the test clock) imports them (R8) |
| T-10 delete vs local change | B evolves X and stores a new chunk N, before its flush; A deletes X and pushes; B pulls; then B's file of N is removed (`git stash -u`) and an import runs | B keeps X with a `kind: "delete"` entry, and N; `keep-local` writes X's file back, `accept-remote` deletes X (R3) |
| T-11 merge fields | bead Z has blocker Q; A attaches I1 and removes Q, pushes; B, before its flush, attaches I2 and adds blocker P; B pulls | no conflict entry; B's Z has I1, I2 and P, not Q; B's file is re-exported with that; after A pulls, A's database equals B's (R1) |
| T-12 version skew | A's build raises `KG_FORMAT` (a test constant) and writes a chunk with a field `x_future` unknown to B's build; B pulls and edits another chunk | B imports, writes no file, the status file holds `export_refused`, B's `kg init` refuses; with B's format raised, B's import and re-export of that chunk keep `x_future` byte-equal (R9) |
| T-13 validate, then a teammate's edit | B validates X (no file change); B imports a chunk F whose `updated_at` is 2099; A edits X's and F's summaries, pushes; B pulls | B's X and F have A's summaries; `.conflicts.json` absent (R0) |

Existing tests stay green: `sync-dataloss-test.ts` (bug 4's "pulled wins" holds for an unchanged queued
chunk), `sync-gate-test.ts`, `regression-test.ts`, `issue-ghost-test.ts`.

### 8.3 `scripts/team-onboarding-test.ts` (sub-projects 4 and 5)

Needs `npm run build` and `jq`; no Ollama, no `claude` (the MCP step is skipped when `claude` is absent).
Part A: a temporary git project with a KG and a `settings.local.json` holding KG and non-KG hooks; `kg
setup-hooks` -> `.claude/settings.json` holds every KG registration, the local file holds only the non-KG
ones. Part B: `git clone` of that project into a second folder with a second `HOME` and a `PATH` without
`kg`: every registered command exits 0 (ruling after the TR4 review: a committed shared hook never blocks a
teammate without kg, so the consult gate and the plan gate also exit 0, each printing the one stderr line
`kg not installed: KG gates skipped; install: ...`; with kg on `PATH` both still block, exit 2) and none prints
"command not found"; `kg-run.sh prime` prints the install line. Part H also covers `kg remove-hooks` followed by
`kg init` (heals: nothing `kept: locally modified`, every hook target `ok`), and Part F the refusal to install in
`$HOME` or outside a project. Part C: with `kg` on `PATH`, `kg doctor` in the clone reports hooks, skills and registrations
as matching; with the old KG registrations put back into the local file, `kg-run.sh prime` prints the one
fix line. Part D: `install.sh` with `KG_REPO_URL` pointing at a local bare clone of this repository and
`KG_HOME` temporary builds and links `kg` (the Ollama and MCP steps skipped by environment in the test
only). Part E: doctor's expected hook set equals the set `setup-hooks.sh` generates (catches a new hook
nobody added to doctor), and the shipped artifacts' combined hash equals `ARTIFACTS_HASH` (R9). Part F
(artifacts, with a fixture `artifacts.json` holding one rule and two skills, so the test does not depend on
the content design): `kg init` in an empty git project installs all three at their targets and writes
`installed.json`; a second `kg init` prints `unchanged` three times and changes no byte; a changed fixture
source -> doctor says `stale`, `kg init` says `updated`; a hand edit of the rule -> doctor says `modified`,
`kg init` keeps it, `kg init --overwrite` replaces it; deleting a skill -> `missing`; a project with the 8
legacy nested copies, 2 of them edited, ends with the 6 equal ones removed, the 2 edited ones kept and
reported, and the hand-written hub reported `not managed`; an entry whose skill target is nested is
refused. Part G: `kg serve` started in a folder with no KG answers `initialize` and `tools/list` (zero
tools) with the one-line instructions and does not exit.

### 8.4 Acceptance with two clones on one machine (manual, sub-project 6)

A real second machine was not tried (11.1). On the owner's Mac: a `git clone --bare` of upcoz-mobile in a
temporary folder and two clones of it, A and B, with submodules, each with its own `HOME` (own
`~/.knowledge-graph`, sessions and `~/.claude`); nothing reaches the real remote or the live KG. In each,
run the one install command and start `claude` in the root. Pass when: `kg doctor` is all `ok` in both;
the protocol rule is loaded and a KG skill resolves by name; `kg list` shows the owner's chunk count; the
consult gate blocks an edit before a KG query; then A and B each change the same bead and a different rule
within ten minutes, push to the bare remote's main (no MR flow, 11.1) and pull twice, and both end with
both changes and an empty status file, any conflict having been shown and resolved by a person.

## 9. Build order

Each sub-project is usable alone and ends with its tests green, `CLAUDE.md` and `docs/` updated through the
`sync-docs` skill, and `bash install.sh` run.

**1. One project rule.** Section 4: `discoverProject` walks up; the root-meaning `process.cwd()` uses;
`kg-lib.sh` (walk from `$CLAUDE_PROJECT_DIR`) and the five hooks; `kg init`'s nested check. *Done when:*
8.1 is green and `kg doctor` in `knowledge-graph/src` reports the same as in `knowledge-graph/`.

**2. Sync that keeps both sides.** R0-R7 and R9's sync part (section 5): `.synced.json`, merge fields,
delete conflicts, `kg_format`, `sync_extra`, doctor's tracked-manifest line. *Done when:* T-0 to T-7 and
T-10 to T-13 are green, the existing sync tests are green, and the next upcoz-mobile commit that touches
the KG changes no edge file that it did not add or remove.

**3. Sync problems are visible.** Section 6 and R8. *Done when:* T-8 and T-9 are green; a forced export
failure shows up in the next prompt's hook output and in `kg sync status`.

**4. Shared project artifacts.** 7.1: `artifacts.json` and its reader, `kg init` as installer and
catch-up (with R9's refusal), `installed.json`, the four doctor states, `--overwrite`, shared hooks,
`kg-run.sh`. The rule's and the skills' content come from the workflow-tools design; until it lands, the
entries point at today's 8 skills at flat paths and no rule. *Done when:* 8.3 parts A, B, C, E, F are
green; `kg init` re-run in upcoz-mobile and in this repository leaves a committed `.claude/settings.json`,
the rule file, discoverable skills and `installed.json`, and in upcoz-mobile an untracked manifest (the
owner commits, in his repository; no agent commits without his word), no KG registration in
`settings.local.json`, and `Skill("kg-session-state")` (or its successor's name) resolves in a new
session.

**5. One install command.** 7.2 and the README. *Done when:* 8.3 parts D and G are green and the README's
procedure is the only one documented.

**6. Acceptance.** 8.4. *Done when:* it passed once, written up with the date and both clones' `kg
doctor` output.

1 needs nothing. 2 needs nothing (it is the one that must not wait). 3 needs 2 (the pending set and the
write helper). 4 needs 1 (doctor at the root from any folder) and 2 (`kg_format`). 5 needs 4 (the shared
hooks are what make "nothing after install" true). 6 needs all. In the KG roadmap this is step 5;
sub-project 2 can be pulled earlier, because the edge churn and the lifecycle block already cost the solo
owner (every KG commit rewrites 376 files).

## 10. Decisions taken without the owner

| # | Decision | Why | Cheaper alternative |
|---|---|---|---|
| O1 | `kg setup-hooks` writes the shared `.claude/settings.json` by default; `--local` for a private project | A team gets hooks only from git; Claude Code merges hooks across files (2.2) | keep the local default and add `--shared` (every adopter must remember the flag) |
| O2 | The walk-up rule lives in `discoverProject`; the PR flow's `src/pr/project-root.ts` is not created | Daemon, MCP, CLI and hooks all need it; two functions would drift, which is gap 5 itself | build it in `src/pr/` as planned and leave the rest of the CLI on the exact folder |
| O3 | The walk stops at the first `.git`; hooks start it at `$CLAUDE_PROJECT_DIR` (TR-6) | A repository must not borrow another repository's KG (`flutter_tools` -> upcoz-mobile); matches `ensureGitignoreEntries`; a Bash `cd` must not split hooks from the MCP server | walk to `/` from `$PWD` like the hooks today (keeps both leaks) |
| O4 | Lifecycle imports like any field; conflicts only for real concurrent edits (R1, R3) | Flush-before-import makes the file the merge result; today's rule blocks every machine on every promotion | auto-accept a lifecycle change only when the chunk is not locally changed (same effect, keeps a second conflict kind) |
| O5 | No git merge driver for sync files | Markers plus R4 plus a person lose nothing; R5 and R6 remove most overlaps; a driver needs per-clone `git config` | write the driver now (about 100 lines, fewer manual resolutions) |
| O6 | Ollama stays required for writes that embed; no hosted embedding, no queue of unembedded writes | The brief forbids a hosted service; a placeholder vector would put unsearchable chunks into dedup and auto-linking | store with a placeholder vector and re-embed later |
| O7 | `install.sh` registers the MCP server at user scope; `kg serve` without a KG answers with no tools and one line (TR-8) | upcoz-mobile ignores `.mcp.json`; the owner's own registration is user scope; a user-scope server must not fail in every other repository | commit `.mcp.json` per project |
| O8 | Hooks keep using `jq`; the installer provides it | Rewriting 22 shell hooks in Node is large and slower per call | document `jq` as a prerequisite only |
| O9 | No new settings keys; D19's layers are not needed here | Every choice above is a team-wide default with no knob anyone asked for (`kg_format` is a fact about the project, not a setting) | a `sync` section in `.knowledge-graph/settings.json` |
| O10 | Sessions must start in the project root for the shared hooks; not worked around | Claude Code's rule (2.2); a workaround would mean copying settings into subfolders | none |
| O11 | `kg init` is the one installer, and re-running it is the catch-up (D22 suggestion taken) | One command to remember, for a new and an old project alike; `setup-hooks`/`setup-skills` become subsets | a separate `kg upgrade` command, leaving `kg init` as is |
| O12 | Artifact version = content hash, recorded in a committed `.knowledge-graph/installed.json`; doctor shows four states, "not managed" is a note (TR-7) | "Stale by version" without a release process (`package.json` is frozen at `1.0.0`); without the recorded hash a stale file cannot be told from a person's edit | equal/differs/missing only (git diff shows edits, but a refresh could then overwrite them) |
| O13 | The installer never overwrites a locally modified artifact without `--overwrite`, a flag of its own (TR-6) | A team member's deliberate edit to the rule must not vanish on the next `kg init`; `--force` already means "allow a nested project" | reuse `--force` for both (one flag, two meanings) |
| O14 | "Locally changed" = a per-machine content hash map in its own gitignored file `sync/.synced.json` (TR-1) | Time cannot decide it: a confidence-only change stamps `updated_at`, and an imported chunk keeps a teammate's clock (2.3). Not in the manifest: its three writers drop unnamed fields, and upcoz-mobile still tracks it, so the map would be lost or committed | the map inside `manifest.json` (three writers changed to keep fields, and the untracking made a precondition) |
| O15 | `blocked_by` merges three-way against a stored base (TR-3) | A set-union, like `attachment_refs`, would bring back every blocker a person removed; `bead_links` has a time per element, `blocked_by` has none | set-union (removals do not travel) |
| O16 | `kg_format` in `config.json`, `KG_FORMAT` + `ARTIFACTS_HASH` in the build, unknown fields kept in `sync_extra` (TR-5) | Refusal stops an old build from stripping fields or downgrading artifacts; the hash check makes a forgotten raise fail a test | a min-version line in the README (nobody reads it before `git pull`) |
| O17 | Delete-by-absence never deletes a locally changed chunk; it asks (TR-4) | A stash, clean or checkout loses local learning fields for good, and R2 makes a mid-rebase import likelier | keep deleting (today) |
| O18 | No root-printing command; status shown by the hook and `kg sync status` only; R8 is a per-chunk catch with a targeted 30 s retry (TR-7, TR-8) | The parity test can call `node -e`; two places suffice; the earlier R8 made a full import run before every write while Ollama was down | keep the four places and the full-import retry |

## 11. Left out (YAGNI)

| Left out | Why, and when to add it |
|---|---|
| A git merge driver for chunk files | O5; add it if conflict entries appear more than a few times a week |
| A hosted or shared embedding service | Forbidden by the brief; Ollama is local and installed by the installer |
| Field-level automatic merge of concurrent edits | Needs a base version the KG does not keep (beyond R1's three list fields); git keeps it, and a person resolves |
| Syncing learning fields (confidence, counts) | Local by design (`import.ts:578-579`); a team signal for confidence is its own design |
| Removals of `attachment_refs` travelling | Today's set-union is kept (R1); a removal needs a base like `blocked_by`'s, add it when someone asks |
| Windows and Linux package managers in the installer | macOS is the only platform in use; the installer already falls back to the official Ollama script |
| Release version numbers for KG builds | Content hashes plus one `KG_FORMAT` integer answer "same hooks?" and "can I write here?" without a release process |
| A `kg join` command | After 7.1 and 7.2 nothing is left for it to do; catching up is `kg init` |
| Merging a local edit into a new artifact version | `modified` is reported and kept; a person moves the edit upstream or uses `--overwrite` |

### 11.1 What this still does not cover

- **`git stash -u` or `git clean` of an exported, unchanged chunk file** reads as a teammate's delete; the file returns with `git stash pop` and the next import re-creates the chunk, without its local learning fields.
- **Main branches that take merge requests only** (upcoz-mobile: `mr-hygiene` wants one commit per MR, and
  the auto-rebase bot cannot resolve a JSON conflict): sync files changed by two MRs conflict inside a
  one-commit MR and the bot stops; this design assumes a person pulls and resolves (8.4 pushes to main).
- **Agent worktrees**: each is a second project folder with its own database (a cold re-embed of
  everything), and no goal or anchor of the main session.
- **Review of what agents commit into the KG**: their chunk and bead files reach git unread.
- **A real second machine** (8.4 runs two clones on one): repository reach outside the owner's account,
  another user's PATH and Homebrew, the first-import time there.

## 12. What was checked, and how

| Claim | How |
|---|---|
| Doctor's "not installed" | `kg doctor` run in `knowledge-graph/`, `knowledge-graph/src/`, `flutter_tools/` and upcoz-mobile on 2026-12-09 (read-only checks; the folders it would create already existed) |
| upcoz-mobile tracked KG files and ignores | `git ls-files .claude`, `git ls-files .knowledge-graph`, `git check-ignore -v`, `.gitignore` lines cited |
| upcoz-mobile still tracks `manifest.json` (corrected claim A, TR-2) | `git ls-files .knowledge-graph/sync/manifest.json` lists it; `git check-ignore -v --no-index` names `.gitignore:297`; `git log` dates its add (`7dd3fb86e`, 2026-03-27), the ignore line (`bea6f3036`, 2026-07-11) and the last commit (`02d69049c`, 2026-09-08); `git status` shows it modified |
| Edge-file churn | `git log --shortstat -- .knowledge-graph/sync/edges` (376 files per commit) and `git show 02d69049c` (every changed line is `created_at`) |
| Missing manifest disables import | reading `daemon.ts:165`, `:449-451`, `import.ts:102-104`; confirmed by the reviewer's run (`importIfNewer` returns null without a manifest) |
| Lifecycle false conflict | reading `merge.ts:17-33` and `import.ts:192-199`; confirmed by the reviewer's run (blocked=1, content not imported, `.conflicts.json` written) |
| "Locally changed" cannot be decided by time (corrected R0, TR-1) | the reviewer's run `/tmp/review-team-readiness/exp.mts`: a confidence-only `updateChunk` stamps `updated_at`, and an imported chunk keeps a 2099 `updated_at`; `import.ts:489`; `validate.ts:59` sets no `version` |
| Where a per-machine map can live (TR-1) | the manifest's three writers, `import.ts:316-327`, `export.ts:191-202`, `self-writes.ts:67-80`, each write a fixed field list |
| Merge fields (TR-3) | `import.ts:521-540` (union), `:576`, `:612` (`blocked_by` overwritten); links design 6.2 for `bead_links` |
| Unknown fields are dropped (TR-5) | `format.ts:28-30`, `export.ts:31-56`, `import.ts:470-506`, `:557-581`, `:598-617`; `config.json` has `version` (schema) and no format field (`project.ts:11-21`) |
| Edges die only with chunks (TR-6) | no unlink tool among the MCP tools; `import.ts:244-287` only creates edges |
| Nested skill copies (TR-6) | `cmp` of each upcoz-mobile copy against `skills/<name>/SKILL.md`: 6 equal, `kg-beads` and `knowledge-graph-guide` differ |
| Hooks walk from `$PWD`; MCP without a KG; full-import cost | `setup-hooks.sh:112`, `:1136-1146`; `cli.ts` `runServe` `:866-872`; `self-writes.ts:9-13` (40-130 s, not re-measured) |
| Silent loss after a pulled edit | reading `auto-export.ts:139-156` with `import.ts:202-213`; bug 4 asserts the pulled side wins; the loss of a real local edit is inferred, not run (T-5, T-6 will) |
| Remote install cannot build | `install.sh:72-89` against `ls flutter_tools` (no `package.json`); not run (it would write to `~/.knowledge-graph`) |
| Claude Code settings rules | Context7 `/websites/code_claude`: hooks-guide, settings, permissions pages; `claude mcp add --help` and `claude mcp --help` for `--scope` and `get` |
| Rules and skills load from parent folders | Context7 `/websites/code_claude`: memory and agent-sdk pages; the nested-skill "Unknown skill" result is the lead's, in this session, recorded in D22 |
| Ollama-down behaviour | reading the embed call sites listed in 2.5, `retriever.ts:47-49`, `embedder.ts:109-160`; not run with Ollama stopped |

Not verified: that the GitHub repository is reachable for a person outside the owner's account (the KG never
calls a git host, and no network check was made); Claude Code's merging of identical hook handlers is the
reviewer's reading of the hooks docs (the design moves registrations and prints a fix line, so it does not
depend on it); how long a first import of 1,060 chunks takes on another machine; anything on a real second
machine (11.1).
