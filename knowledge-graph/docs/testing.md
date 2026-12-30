# Testing

Per-test commands and the suite runners, moved word for word from the package CLAUDE.md.

### Testing

`npm test` is the full suite: it builds, then runs every `scripts/*-test.ts` one after another (`scripts/run-tests.sh`), prints one `PASS`/`FAIL` line per file (a `FAIL` line is followed by the last 80 lines of that file's log, each indented by 4 spaces) and exits 1 when any file fails; the per-file commands below run one test. `bash scripts/run-suite-parallel.sh [FILE...]` is the faster form: it builds once, runs the files 4 at a time, re-runs each failed file alone once and prints `FLAKY <file>` (passes alone) or `REAL <file>` (fails again; the last 80 lines of its re-run log follow, each indented by 4 spaces, so a proof log holds the reason; a `FLAKY` file prints only its line); it ends with `WALL <seconds>s` and exits 1 only for a real failure, or when `KG_SUITE_MAX_WALL=<seconds>` is set and the run took that long (`OVER` line). It starts every given file whatever its path length; a given file that got no `PASS`/`FAIL` line is printed `NOT RUN <name>` (in the given order, before the re-runs) and the runner then exits 2, which wins over 1. When no test file is left to run (a skip list names them all) it prints `no test files to run` and exits 2, before its `logs:` line and the build. It re-runs failed files in the order their first runs finished. `KG_SUITE_SKIP_BUILD=1` skips the build. `KG_SUITE_SKIP=<list>` (no file arguments only) leaves out the files of a skip list and prints `SKIP <file> <reason>` for each; a line without a reason or naming a missing file exits 2. Its own test is `scripts/run-suite-parallel-test.ts`. **CI**: the workflow `.github/workflows/kg-ci.yml` (job `kg-ci / suite`, ubuntu-latest, 60 minutes, no secret, no packet file) runs `npm ci`, `npm run build` and this runner with `KG_SUITE_SKIP=scripts/ci-skip.txt` on every pull request that changes `knowledge-graph/` or the workflow; `scripts/ci-skip.txt` lists each file the runner cannot run with its reason (today `regression-test.ts`, which needs a real Ollama); the job summary lists the `FLAKY` and `REAL` lines and a failed job prints the last 80 lines of each `REAL` file's re-run log. `scripts/ci-workflow-test.ts` pins the workflow and the skip list (plain text checks).

```bash
# Evidence kinds and the doubt line (knowle-d129tsb): parts A model, B handler, C storage, D tool results, E words, F hook texts; B, D, F need a build
npx tsx scripts/evidence-doubt-test.ts [A|B|C|D|E|F]
# The same verdicts between two machines, and the upgrade from sync_extra
npx tsx scripts/evidence-doubt-sync-test.ts

# Regression test — all tool handlers (store, query, validate, promote, evolve, list, delete)
# Requires Ollama running with bge-m3. Uses a temp KuzuDB, cleans up after.
npx tsx scripts/regression-test.ts

# Daemon integration test — startup, health, connect/disconnect, shutdown, stale PID recovery
# IMPORTANT: Runs against built dist/ files — run `npm run build` first
npx tsx scripts/daemon-integration-test.ts

# Build artifact test — verifies dist/ contains expected compiled outputs + copied assets
npx tsx scripts/build-artifact-test.ts

# Response-envelope test — classifyError() over REAL handler messages + wrap helpers.
# Pure (no daemon, no Ollama). Runs against source via tsx.
npx tsx scripts/envelope-test.ts

# Server guards test (needs npm run build, bash, jq) — a project with no hooks: a temp daemon and real `kg serve` parts refuse
# the six store / evolve / promote / validate rules; the texts equal the lines of kg-tool-guard.sh.
npx tsx scripts/server-guards-test.ts

# Chunk-id prefix test — storage prefix lookup + resolver (temp KuzuDB), then a
# daemon RPC with an 8-char prefix. Part B uses dist/ — run `npm run build` first.
npx tsx scripts/chunk-id-test.ts

# Sync gate test — own exports keep the import gate closed, pulled add/modify/delete
# open it; a sync file without sync_id imports exactly once. Temp KuzuDB, no Ollama.
npx tsx scripts/sync-gate-test.ts

# Sync data-loss test — unparseable/empty sync file, shutdown drain-then-flush, flush under the RPC
# mutex, no export over pulled-but-unimported files, evolve archive export. Temp KuzuDB, no Ollama.
npx tsx scripts/sync-dataloss-test.ts
npx tsx scripts/sync-self-write-race-test.ts   # self-write ledger: a pull inside a flush or a full export is imported, not skipped (source, temp KuzuDB, no daemon)
npx tsx scripts/sync-whole-write-test.ts   # every JSON file under sync/ is saved whole: an open reader keeps the old text; the ignore line, the docs (source, temp KuzuDB, no daemon)
npx tsx scripts/settings-whole-write-test.ts   # settings and config files are saved whole; links, permissions, write protection, the ignore line, the docs (source, temp folders, no daemon)

# Team readiness 2 — sync keeps both sides. sync-rules: format/merge helpers, base map, write helper, import rules
# (parts A-D). sync-base: sync_extra column, status file, kg_format, exporter, CLI (parts A, B, C, E). All temp KuzuDB,
# fake embedder, no Ollama.
npx tsx scripts/sync-rules-test.ts
npx tsx scripts/sync-base-test.ts
# Daemon wiring (R2, R7, format raise, sync_resolve): temp daemon + fake Ollama; run `npm run build` first.
npx tsx scripts/sync-daemon-test.ts
# The same test on a copy whose daemon is slow or wrong at the status file (a built folder): scripts/fixtures/slow-status.sh <folder> <MS|never|unsaved> (MS: clears it that much later; never: does not clear it; unsaved: does not write the task again).
# Two machines, one bare git remote: T-0..T-7, T-10..T-13 (real git in temp folders, no Ollama). One case: pass T-6.
npx tsx scripts/team-sync-test.ts
# Team readiness 3 — sync problems are visible. sync-visible: status helpers (A), exporter failure map and shutdown record (B), hook + kg sync status lines (D);
# source, temp KuzuDB, no Ollama. sync-defer: R8 deferred embeddings, retryDeferred, DeferredRetry + Ollama probe, import_failed (parts A-D, P). Source, fake embedders.
npx tsx scripts/sync-visible-test.ts
npx tsx scripts/sync-defer-test.ts
# T-8 (failed export) and T-9 (no Ollama on B): two clones, real git, no Ollama. One case: pass T-9.
npx tsx scripts/team-sync-visible-test.ts
# Daemon end to end: forced export failure -> hook + kg sync status, shutdown record, re-queue at next start. Temp daemon + fake Ollama; run `npm run build` first.
npx tsx scripts/sync-visible-daemon-test.ts
# knowle-9599g1l: `daemon.port` and `daemon.pid` appear whole: a preload (scripts/fixtures/slow-write.cjs) holds the daemon's plain writes empty for 400 ms and pauses after each removal; a start writes the number file first, a stop removes the address file first; and `kg stop`, `status`, `query` and `prime` with a process number and no address file (temp daemon + fake Ollama; run `npm run build` first).
npx tsx scripts/daemon-port-file-test.ts
# TR6 P1: no idle shutdown during the startup import (temp daemon, import stretched by KG_TEST_STARTUP_IMPORT_DELAY_MS; run `npm run build` first).
npx tsx scripts/sync-idle-daemon-test.ts
# Dogfood 10 item 66: the idle countdown restarts at the end of every call and never fires during one (temp daemon, 2 s limit, fake Ollama delay; run `npm run build` first; about 1 min).
npx tsx scripts/daemon-idle-use-test.ts
# "importing N of M" (knowle-jbmt52z): the line, the importer's count and progress, the client envelope (in-process, no daemon).
npx tsx scripts/import-progress-test.ts
# Same bead, daemon side: temp HOME, temp daemons with a fake Ollama that counts its answered embeds (order, not clocks); kg query and kg prime against them (run `npm run build` first; about 2 min).
npx tsx scripts/import-progress-daemon-test.ts
# TR6 P4: `kg list --limit N` prints "showing N of TOTAL" when it cuts the list (temp daemon, CLI from source; run `npm run build` first).
npx tsx scripts/list-total-test.ts
# knowle-sjc6cup: the temp daemon fixture stops the daemon on a fresh connection (not the fetch pool) and stops the daemon that serves the project NOW (a CLI child may have replaced it); `stop()` and `shutdownAndWait(url, pidFile, waitMs = 30_000)` of fixtures/pr-daemon.ts are one implementation, which throws with the POST outcome and the daemon log's tail when the process stays; and (dogfood 9) it registers the test process as the daemon's client, so a 3 s idle limit does not stop it, while `{ client: false }` keeps the idle rule; and (knowle-l0ek4cj) it leaves a `.write-1.tmp` whose file is gone in sync/chunks, so a test that opens every name there fails in each run: list with `itemFiles` (scripts/fixtures/sync-files.ts); run `npm run build` first.
npx tsx scripts/temp-daemon-stop-test.ts
# Dogfood 9 item 30: `endInput` (scripts/fixtures/child-input.ts) hands input to a child and ignores EPIPE; the test runs child processes for it and scans scripts/ so no test goes back to a bare `stdin.end(`.
npx tsx scripts/child-input-test.ts
# Replay a test under CPU load (the stress profile: 2 x cores `yes` burners, killed on exit), one result line per run; logs in $KG_STRESS_LOGS. Use it to prove a flake red, then green (a re-run pass is no proof).
bash scripts/stress-repeat.sh scripts/list-total-test.ts 10
# The docs name the stop test and the helper, src/pr/evidence.ts changed by under 40 lines (BR-7 of knowle-sjc6cup), CLAUDE.md size test.
bash scripts/two-flakes-check.sh

# activity.log test — size-based rotation (src/activity-log.ts) + the generated
# hook scripts (setup-hooks.sh into a temp project; rotation under the lock file + turn_stop). Needs jq.
npx tsx scripts/activity-log-test.ts

# Goal test — per-session anti-drift north star. Part A pure; Part B/W against dist/
# (bind/set/clear/on-close/on-anchor/pre-edit/prime, no daemon); Part C temp daemon + fake Ollama
# (prime with an anchor). Run `npm run build` first. Part N2 (the no-packet note against real layouts): the content checks E-13 to E-17 run with `KG_PUSH_NO_DEADLINE=1`, which also lifts the
# note's 500 ms git cut to 30 s; E-18 keeps the promise (without the switch, or with any value but `1`, a git that answers after 700 ms silences the note); E-21 is judged from the hook's timeline by `judgeE21`
# (each git spawn of the note was cut at 500 ms, none waited for git's 5 s), never from the hook clock, so a slow Node start-up cannot fail it. Every hook run of the file gets a `TMPDIR` inside its own test folder.
# Items 59 (session id of another session in a goal check) and 61 (the hang check's read limit before the work call) were tried and not reproduced: decision 983b292b holds what was run and what would reopen each.
npx tsx scripts/goal-test.ts

# Hook injections (knowle-qkylt3j): the pointer guard (a hand-run kg prime keeps the lead's /clear chain), the pure pieces (hookBlock,
# namedBeads, staleLine, readsAsStandingRule), every hook with broken input / no daemon / unreadable sync folder, and the byte budget
# of every hook on recorded fixtures with a fake daemon (hook-size-test; KG_SIZE_REPORT=1 prints the old figures, KG_SIZE_SHAPE=0 and
# KG_SIZE_CONTENT=0 judge bytes alone, which is how the run on the old code is made). Needs npm run build.
npx tsx scripts/session-pointer-test.ts
npx tsx scripts/hook-block-test.ts
npx tsx scripts/hook-robust-test.ts
npx tsx scripts/hook-size-test.ts
# The shell note (knowle-qvvk5bf): the start mark of the real kg-pr-gate.sh then `kg goal post-shell` over a scratch repository; the time promise uses the hook clock and a logging git. Needs npm run build, bash, jq and perl. Its run() drops EPIPE, so a child that ends without reading its input (even 1 MiB of it) does not end the test.
npx tsx scripts/shell-edit-hook-test.ts

# W1 hooks: nudges reach the model (additionalContext), subagent nudge completed vs async_launched,
# the helper text at SubagentStart, no refusal on leaving planning, the retired consult scripts and a silent tool-failure hook, actor-keyed markers (partActor), registrations once, removal, doctor
# (needs npm run build). bash + jq, temp project.
npx tsx scripts/workflow-hooks-test.ts

# Hook set (needs npm run build, bash, jq). hook-upgrade-test: older installs upgraded by kg init, shared and --local, edited
# and own hooks kept (an argument runs one part). hook-post-tool-test: `kg hook post-tool` vs the four old
# subcommands. tool-guard-test: kg-tool-guard.sh vs the frozen old guard scripts. hook-count-test: registrations, scripts and
# processes per event, no `async` on the log writer (argument `docs`: no doc presents a removed script as present).
npx tsx scripts/hook-upgrade-test.ts [installer|local|upgrade|remove]
npx tsx scripts/hook-post-tool-test.ts
npx tsx scripts/tool-guard-test.ts
npx tsx scripts/hook-count-test.ts [docs]

# Links L1 anchor edge — autoLinkToIssue writes a manual (synced, relink-proof) edge; backfill dry-run
# selection + guards. Source, temp KuzuDB, no Ollama; case 9 uses a temp dist daemon +
# scripts/fake-ollama.ts (needs npm run build).
npx tsx scripts/links-anchor-test.ts

# Links L1 prime Refs line — Part A pure; Part B temp daemon + `kg prime`. Run `npm run build` first.
npx tsx scripts/links-format-test.ts

# F3 + F4 (concurrency C2, C5): anchor and focus trail per actor, board per actor grouped by root. Part A source (temp
# database, temp KG_SESSIONS_DIR; argument `surreal` runs SurrealDB with the same row checks); B, C, D (kuzu only) temp dist daemon + fake Ollama, the generated kg-tool-guard.sh and an MCP
# stdio client. Run `npm run build` first.
npx tsx scripts/actor-state-test.ts [kuzu|surreal]

# Links L2 git reader: commits naming a bead, ticket keys, blame (-w -C), rarity-weighted file history, size cache,
# the code kind (floors, sweeps, moved-by). Scratch git repositories, no daemon, no Ollama.
npx tsx scripts/links-git-test.ts

# Links L2 stored links: the bead_links column, element model, sync merge (latest wins, re-export of a merged
# chunk), issue_relate / issue_related base / related_beads on create. Temp KuzuDB, fake embedder, no Ollama.
npx tsx scripts/links-sync-test.ts

# Links L2 which beads relate: no bead-to-bead auto edge (store, import relink); the assembled lookup.
# Temp KuzuDB, fake embedder, no Ollama.
npx tsx scripts/links-related-test.ts

# Links L2 `kg links` / `kg links confirm`, MCP issue_related / issue_relate; L3 --text and chunk id. Part B needs `npm run build`.
npx tsx scripts/links-cli-test.ts

# Links L3: the knowledge kind (links-related-test Part C), a chunk as subject, a text as subject (scratch git repo), issue_show related, the prime cache (Part B needs `npm run build`).
npx tsx scripts/links-chunk-test.ts
npx tsx scripts/links-text-test.ts
npx tsx scripts/links-show-test.ts
# prime runs with no git deadline and a 1 ms git budget, so the related block does not depend on git's speed (the timed-out line is bead-files-test)
npx tsx scripts/links-prime-related-test.ts

# Decision promises (Epic knowle-n53hs7h): work field + decision_set_work (temp KuzuDB, fake embedder); the open-promise reader and the closed-elsewhere rule, kg promises, the prime line (Parts B, C need npm run build); the client close gate, Part E = merged_change (needs npm run build); the daemon close rules are Part G of step-beads-test; Part E of decision-work-test = a closed work bead is linked (knowle-1urqg80)
npx tsx scripts/decision-work-test.ts
# knowle-gmk6t27 part C: the import relink note and the removal check past 10,000 chunks (Part B takes about 4 minutes), the settings line of a linked worktree (needs npm run build), kg issue show (temp daemon, needs npm run build), the prompt hook's goal cut (needs npm run build); --help on every kg change subcommand is in pr-cli-test
npx tsx scripts/import-relink-note-test.ts
npx tsx scripts/settings-source-line-test.ts
# Bead knowle-n11vnk6: every linked worktree uses the shared settings of the main checkout: reads, writes, the line about a differing copy, full paths, close-asks, change flow, layouts kg does not map, the docs (temp repos with real worktrees, own HOME, no daemon)
npx tsx scripts/worktree-settings-test.ts
npx tsx scripts/issue-show-cli-test.ts
npx tsx scripts/prompt-goal-cut-test.ts
npx tsx scripts/promises-test.ts
npx tsx scripts/close-gate-test.ts
# merged-branch proofs (Epic knowle-e4ud9au): after a merge sync, run, attach, rerun and status use the handed-over hash; the source check of every diffHash call (temp git repos, no build)
npx tsx scripts/pr-sync-after-merge-test.ts
# after a merge a packet is judged by the merged commits (Epic knowle-5rcv8aq): real merges in temp git repos, fake runner, no build. `pr-merged-change-test.ts [A|B|C|D|E|F|G|H|I|J|K|L|M][n]`: a letter runs all its parts, B2 one part. A the story of the bead and the code check from each folder; B own commits after the hand-over; C where git cannot tell; D squash, rebase, rewritten branch; E a code check with nothing to read; F the docs; G a branch inside a branch; H CI proofs and the module rules; I a branch continued in another copy that pulled the hand-over in, CI proofs in the main folder, another branch's folder; J helper branches, two lines from the hand-over, the sealed copy; K 60 histories made at random from a fixed seed, the own commits worked out in the test; L cited files and ordinary proofs from any folder; M the module rules after a merge, the tip on another line, the name of the target, a tag, a rewritten branch with --base, an uncommitted edit, a sub-folder; `pr-merged-change-test.ts N` (Epic knowle-h0coq7c): `evidence rerun` in a folder that cannot prove a merged change
npx tsx scripts/pr-merged-change-test.ts
# packet dogfood6b: every-item reads (limit spy on a temp Kuzu storage, the `kg list` request through a stand-in daemon port; needs npm run build) and the listChunks limit scan (fixture text and the real src/)
npx tsx scripts/all-items-read-test.ts
npx tsx scripts/list-limit-scan-test.ts

# kg board (Epic knowle-79m9b55; board-family Epic knowle-vib4568): reader (parents, last_work/active over every packet of a bead, the start time of a Building card read from the ticks of every packet), git step (the remote-tracking merged rule; at most 3 git calls for 12 open changes with none merged and one more per target with a merged bead, 1 for no open change), server and command (code_changed; needs npm run build), the saved port in `board.json` (fresh HOME per case), page logic in vm (project row, family marks, panel close rules, the two-line panel entries, the parts line, the stopped line and the token per board run through mount())
npx tsx scripts/board-reader-test.ts
npx tsx scripts/board-git-test.ts
npx tsx scripts/board-days-test.ts       # when each card moved into its column (reader, merge times from real git, parents, close record) and the page's day groups, time line and Done window; fixed times and zones
npm run proof:board-server   # build + scripts/board-server-test.ts (each `kg change wait` it starts ends by a 30 s SIGTERM deadline, named in its output)
npx tsx scripts/board-page-test.ts
npx tsx scripts/board-view-test.ts       # board files list and the /view page: refusals, headers, review records, the entries of each approval row and the account page, no-write snapshot
npx tsx scripts/board-media-test.ts      # /api/media and /media: the items of a bead, bytes, ranges, headers, refusals, a linked .knowledge-graph, no write and no daemon
npx tsx scripts/board-markdown-test.ts   # renderMarkdown: formatting forms and hostile input
# kg projects prune (Epic knowle-1x57bbe): needs npm run build
npx tsx scripts/projects-prune-test.ts
# Full suite after a build, as one proof command (package script)
npm run proof:board-suite

# Packet honest (Epic knowle-zs1ifqo): pr-honest-test = lint --planning, X2 info before --complete, E8/E9/W6, the test result with current runs only and its count line (temp git repos); pr-resume-test = kg change status --resume; close-gate-test Part C = a close from main with the branch in a linked worktree; the tick warning is pr-steps-test Part D (needs npm run build), the KG-data-only change gate pr-hook-test Part E
npx tsx scripts/pr-honest-test.ts
npx tsx scripts/pr-resume-test.ts
# Evidence rerun (Epic knowle-sihi315): pr-evidence-rerun-test = out-of-date commands re-run once, dirty tree, attached files listed, red-first left alone (needs `npm run build`).
npx tsx scripts/pr-evidence-rerun-test.ts
# Evidence friction (Epic knowle-li625md): pr-evidence-friction-test = `--row` refusal, CI proof commit check and replacement, rerun push line, re-attach file name, old-code line, docs phrases, the answer for a task or edge-case id, two commands under one id and the usage words; needs the build
npx tsx scripts/pr-evidence-friction-test.ts
# Handover commands (Epic knowle-hsvkyrt): pr-evidence-show-test = `kg change evidence show`, the `EVIDENCE.md.prev` copy of a sync and a rerun; the cut GitHub body, the footer line, the one account line and the runner fix line are in pr-export-test and pr-lint-proof-test; needs the build
npx tsx scripts/pr-evidence-show-test.ts
# Proofs of the old code (Epic knowle-jpcdd00): pr-old-code-test = `--old-code` records, one proofState judge for rows, W4, E2 and E8, the test-result marks, fix texts; no build needed
npx tsx scripts/pr-old-code-test.ts
# Proof truth (Epic knowle-frcnol9): proof-truth-test = a CI proof follows today's head (E2, rerun), the behind-target info line, the validator's facts about an attached file, E4 for a requirement, E7 and the validate stop for a CI row, the docs phrases; needs the fixture packet, no build. An old-code proof of it is recorded on the test-first commit with `--old-code`: an old-code tree builds its own dist (check out the old commit, `npm ci` or a linked node_modules, `npm run build`; never a linked dist, which a board test would write through)
npx tsx scripts/proof-truth-test.ts
# Unchecked merge and proof (bead knowle-imlklpv): unchecked-merge-test = parts merge (a merge through `glab api` / `gh api`), account (S4: ACCOUNT.md edited after the last export), result (a CI answer without a commit), question (a `gh` or `glab` command as an old-code proof), docs; each part runs alone by its name; needs `npm run build`
npx tsx scripts/unchecked-merge-test.ts
# Red CI (Epic knowle-sbz8uap): red-ci-test = a CI proof needs the result `success` (field `ci_conclusion`: red, cancelled, unfinished and unnamed results, rerun's CI line, an older record, the coverage check U8, the docs phrases); a stand-in `gh` on PATH; needs `npm run build`
npx tsx scripts/red-ci-test.ts
# CI proof (bead knowle-c85vrbs). `scripts/ci-proof.ts` (GitHub only) makes the proof of a row that only says a test passes, from the one green CI run of the pushed commit: run it alone first, then `kg change evidence run --row <ids> -- npx tsx scripts/ci-proof.ts scripts/<name>-test.ts...`. Its first line is the marker `ci-run: <run number> <full commit>`; a refusal exits 126 and names what is missing; a test CI skipped or has no line for is run here, and a flaky one is fixed first.
# ci-proof-test = the script against a stand-in gh, one check per refusal (needs git). ci-marker-test A = kg's side of the marker (record, lint, rerun, old records; needs the build), B = the guide text and the docs phrases.
npx tsx scripts/ci-proof-test.ts
npx tsx scripts/ci-marker-test.ts A
npx tsx scripts/ci-marker-test.ts B
# Real copy of dist (Epic knowle-frcnol9): dist-copy-test = `copyDist` (scripts/fixtures/dist-copy.ts) copies a linked dist as real files, board-server-test uses it; no build needed
npx tsx scripts/dist-copy-test.ts

# consult-push R-1 `kg links --path`: ranking per file in a root project and a subfolder project, sweep, tie, empty lines,
# 3-decimal score, ignore_paths, time budget. Scratch repositories, source via tsx, no daemon, no Ollama.
npx tsx scripts/links-path-test.ts

# consult-push EV-2..EV-5: the KG block of `kg goal pre-edit` (beads, decisions and rules, hits at the 0.55 floor, the limits), the
# silences and the per-agent record (kg-pushed-<key>) with its cleanup, the failure lines (fake git, no daemon, failing or slow
# search, keyword fallback), and `kg init` retiring the consult gate from an old-gate project (scripts, registrations in both settings
# files, installed.json, doctor, kg_format 6, the format guard, ARTIFACTS_HASH). Temp daemon + scripts/fake-ollama.ts (its `vectorFor` sets known similarities); run `npm run build` first.
npx tsx scripts/consult-push-test.ts
# hook-speed: `issue_briefs` (the edit hook's one bead request; temp KuzuDB, no daemon): one read of the bead list, unknown and repeated refs, `linked` equal to `issue_show`'s. links-path-test, consult-push-test and shell-edit-hook-test pin the git programs of a cold ranking (6 for the edit hook, 1 rev-parse and 1 for-each-ref per shell command, `-F -i`, one `--stdin` call per list).
npx tsx scripts/issue-briefs-test.ts

# Hook clock (Epic hook-time): the timed hook checks measure the hook's own clock, never this process's wall clock. `scripts/fixtures/hook-clock.cjs` is a
# test-only preload (never under src/, never in dist/): `NODE_OPTIONS="--require <it>"` plus `KG_TEST_HOOK_CLOCK` (output file) and `KG_TEST_HOOK_DELAY_MS`
# (a start delay) make a Node hook wait, then write {pid, clockMs, exitAt} at exit; it deletes both variables first, so child Node processes do nothing.
# Tests that judge CONTENT (what the push or note says) run with `KG_PUSH_NO_DEADLINE=1` (no deadline at all; never a raised budget number); only the hook-clock checks and the budget-already-spent check of consult-push-test (AC2) use the real 2000 ms budget.
# `scripts/fixtures/hook-clock.ts` has HOOK_KILL_MS (20 s), `preloadEnv` and `judgeClock` (one failure line: killed, no clock file, bad clock, other pid, call never received).
# Stand-in clock (Epic hook-speed): the preload's second mode, switched on by `KG_TEST_STANDIN_CLOCK` (a clock file) and `KG_TEST_STANDIN_SPENT_MS`, set by `standInEnv` (one-hour `KG_PUSH_BUDGET_MS`, `STANDIN_BUDGET_MS`). The hook's `Date.now` (whole ms) and `performance.now` read a stand-in: it stands still the time spent before the lookup after the hook's start (it does not follow the real clock, so the two reads of one deadline agree) and `move N` lines move it, frozen N ms before the deadline by a `freeze N` line (the next git program gets N ms of real time), and running again from the deadline once the hook's own process starts its next child (the preload wraps `spawnSync`). A stand-in git appends the lines to the clock file; a line written before the start counts. shell-edit-hook-test decides every cut and count with it (never a real duration), so `bash scripts/fixtures/slow-machine.sh --git-delay 1 -- npx tsx scripts/shell-edit-hook-test.ts` passes.
# The slow-lookup checks of consult-push-test (K2 hung Ollama, F5 slow daemon, G1 slow git) run on the stand-in clock: the stand-in git (for G1 the clock file before the start) writes `freeze N`, and `judgeLimits(timeline, N)` (fixtures/hook-clock.ts) gives null or one failure line: each git call and fetch needs a limit of its own, N-1 to N after the freeze, and none may start after the cut one.
# goal-test Part N2 (the no-packet note against real layouts, slow and fast git wrappers that log first) and the U5c hang check of
# pr-hook-hang-test.ts use it; the hang check runs the built dist/cli.js, so run `npm run build` first. This test needs no daemon and no Ollama.
# Timeline (Epic knowle-lfi0bfa): the preload's third mode, switched on by `KG_TEST_HOOK_TIMELINE` (a log file, set by `timelineEnv`; deleted from process.env, so a child Node process writes none). It appends one line per
# event at once, `<wall clock ms> <kind> <rest>` (`readTimeline` reads them): `spawn start|end` (spawnSync, execFileSync, spawn; the first three words), `fetch start|end|error <path>`, `timer set|fired <ms>` (setTimeout of
# 1000 ms or more, such as the 5000 ms read limit of the commit hook), `limit <ms> spawn|fetch` (the time limit of a `spawnSync` and of `AbortSignal.timeout`), `freeze <N>` (the stand-in clock stops) and `stall <ms>` (the event loop did not run for over 500 ms; looked at every 100 ms and once more at the exit). A killed process keeps every line it wrote. It records what happened; it proves no cause.
# `clockLine({spawnedAt, clockMs, delayMs, timeline})` (fixtures/hook-clock.ts) is the failure line of a timed hook run: `hook clock <ms|none> | start delay <ms> | start-up <ms|unknown> | timeline: <events|none>`, events as `<ms after the spawn> <kind> <rest>`;
# start-up is the first event's time minus the spawn time minus the start delay. goal-test Part N2 (through `judgeE21`) and the slow-lookup checks of consult-push-test (through `clockDetail`) print it when a timed check fails.
npx tsx scripts/hook-clock-test.ts

# U5c hang check (Epic knowle-lfi0bfa): a daemon that answers /health and hangs on /rpc must not keep the commit hook alive (its own wait, from /health to the exit without the `stall` events, is under the 5 s read limit plus 1 s, with one /health and one /rpc request), and must not switch the check off either (knowle-i1ijone): a slow answer within the limit is judged, after it the saved copy is, with the line about it on a stopped commit; the cases with an edited contract and without a saved copy. It lives here, not in pr-hook-test.ts, and runs
# in seconds (the load runner loops this file). On a failure `hangLine()` (fixtures/hook-clock.ts) says where the time went: `health <ms|never>, work <ms|never>, exit <code> at <ms>` (or `killed at <ms>`), the hook's last stderr
# line, its timeline, and after a kill its live children and last event, all in ms after the test spawned the hook. Three controls inject one fault on purpose (a reproduction, not a fix) through the same `runHangCheck()`:
# /health never answered (the hook gives up after its own 2 s, so /rpc is never sent), a hung stand-in git first on PATH (the hook is killed once it has started), and a hook stopped for 6,500 ms after the work call. Four groups of cases run side by side, each on its own copy of the packet. Run `npm run build` first.
npx tsx scripts/pr-hook-hang-test.ts

# The light bead read (Epic knowle-i1ijone): `issue_show` with `text_only` answers the bead alone and asks the embedder nothing (temp daemon, fake Ollama), an older daemon's whole view reads the same, and no other reader of the
# change flow asks for the whole view. `docs` runs the source and docs part alone. Run `npm run build` first.
npx tsx scripts/bead-text-test.ts

# Daemon-call wrapper (Epic knowle-lfi0bfa): goal-test part C sends its daemon calls through `makeDaemonCaller()` (fixtures/daemon-call-diag.ts). A failed call prints one line (method, error chain, time since the previous call and
# since the daemon started (the pid file's modification time, printed as `(pid file time)`), the daemon pid and whether it runs, the last 20 lines of daemon.log) and rethrows. This test drives it against a stand-in server that resets the connection and a pid that never runs. Run `npm run build` first.
npx tsx scripts/daemon-call-diag-test.ts

# Load reproduction of the two failures seen only on a busy machine: the hang check and goal-test, three runs each under twelve busy processes (the runner is described under Slow machine above):
bash scripts/fixtures/suite-load-run.sh scripts/pr-hook-hang-test.ts scripts/goal-test.ts

# Slow machine (Epic timed-tests-2): `bash scripts/fixtures/slow-machine.sh [--git-delay SECONDS] [--start-delay MS --start-match TEXT] [--runner-delay MS] -- COMMAND` runs a command as if the
# machine were slow, to replay a timed test's red and green runs: `--git-delay` puts a git first on PATH that sleeps and then runs the real git; `--start-delay` makes the first Node process whose command line
# holds TEXT wait before any code loads (`scripts/fixtures/slow-start.cjs` through NODE_OPTIONS; a marker file makes it once-only, and the helper exits 3 when no process matched); `--runner-delay` exports
# `KG_TEST_RUNNER_DELAY_MS`, which pr-sealed-validate-test reads when it writes its fake `claude`. It prints `slow-machine: ...` lines on stderr and exits with the command's code. Test-only: nothing under src/ or dist/ loads it.
# The tests of timed-tests-2 keep no deadline of their own: links-path-test freezes `Date.now` until the call before the hang has answered, module-awareness-test and shell-edit-hook-test run under `KG_PUSH_NO_DEADLINE=1`,
# pr-sealed-validate-test and worktree-kg-test wait for an event or the end of its process (printing `waiting for <event>` first), worktree-kg-test registers as a client of its temporary daemon.
# `bash scripts/fixtures/suite-load-run.sh FILE...` runs the suite runner on those files three times in a row under twelve busy processes and fails on any run that is not clean (no `FLAKY` or `REAL` line).
# Its first stderr line is `suite-load-run: pid <pid>; stop it with: kill <pid>`: that kill (or SIGINT, SIGHUP) stops the processes below the runner, the runner and the burners by pid and exits with 128 plus the signal;
# the burners end by themselves when the helper is gone (also after SIGKILL); `KG_SUITE_SKIP_BUILD=1` skips its own build. Nothing needs a machine-wide kill by name.
npx tsx scripts/slow-machine-test.ts

# Load helper (packet backend-fixes): scripts/fixtures/suite-load-run.sh on the stand-in scripts/fixtures/suite-load-wait.ts (it waits for a file): the pid line,
# SIGTERM/SIGINT/SIGHUP, SIGKILL, a run that ends on its own, a decoy outside the helper stays alive, and no shell script under scripts/ holds a machine-wide kill by name.
# Its waits end on what the helper does and give up on the processor time of one burner of the decoy (30 s of it), not on the clock: a busy machine does not fail it, a helper that hangs does.
npx tsx scripts/suite-load-run-test.ts
# The same test on a copy whose burners end late: scripts/fixtures/slow-burners.sh <folder> <SECONDS|never> (2 burners for each helper; SECONDS: each ends that long after its stop signal; never: those of the helper that ends by itself go on until the script ends).

# The docs of packet backend-fixes name the stop line, the SurrealDB 3.x syntax and the new files.
npx tsx scripts/backend-fixes-docs-test.ts

# Module awareness EV-1: `issue_create` / `issue_update` `modules` as tags module:<ID>, `issue_show`, the `issue_list` filter, widening
# refused without `modules_reason` and the dated line with one, bad ids. Temp KuzuDB, fake embedder, no daemon.
npx tsx scripts/issue-modules-test.ts

# Module awareness EV-2: the module lines of `kg goal pre-edit` on a fixture docs folder (reader, card once per actor, scope line, offer,
# silences, `modules.pre_edit`, step anchor, unreadable file, the index cache, the seen-record cleanup). No daemon; run `npm run build` first.
npx tsx scripts/module-awareness-test.ts

# Module awareness EV-3: `kg prime` shows the anchored bead's modules next to the goal. No daemon; run `npm run build` first.
npx tsx scripts/module-prime-test.ts
npx tsx scripts/module-impact-test.ts   # the J1 to J6 lint rules, modules.md, kg change modules --diff --write, modules.impact
npx tsx scripts/module-coverage-test.ts   # the O0, O2, O3 lint rules, modules.coverage, kg change modules --check
npx tsx scripts/doctor-module-line-test.ts   # the doctor Module map check (needs dist/)
npx tsx scripts/arch-map-test.ts   # every src file has one owner in docs/architect
npx tsx scripts/boundaries-test.ts   # gate 2 unit cases: depends_on, modules.import_graph graph, D1 to D7, boundaries-baseline.json
npx tsx scripts/boundaries-cli-test.ts   # gate 2 in temp git repositories: kg change modules --check, lint --complete scoping (slow)
npx tsx scripts/import-graph-test.ts   # the import graph producer
npx tsx scripts/boundaries-docs-test.ts   # the docs of gate 2 name the setting, graph form, depends_on, baseline and D1 to D7
npx tsx scripts/arch-adoption-cut.ts --verify   # this repository's depends_on and baseline cut (needs npm run arch:graph)
bash scripts/module-docs-check.sh

# W2 a bead's files (issue_show.files, prime `Files of`, attachment_add refusal). Part B needs `npm run build`.
npx tsx scripts/bead-files-test.ts

# Worktree-shared KG (Epic knowle-ftsge71): a linked worktree uses the main checkout's KG (temp daemon + fake Ollama; run `npm run build` first),
# and F7 registry.json under concurrent writers (needs `npm run build`).
npx tsx scripts/worktree-kg-test.ts

# Cross-project gate (Epic knowle-8zu3a0g): a command into another KG project's folder is judged by that project; a command that opens, marks ready or merges a change and names the repository of the session's own project is judged by that own project, except from a second copy of the repository that uses the change flow itself, and a second kg project inside the same repository does not judge a command that is run from the first project's folder (run from its own folder it does) (scratch projects from makeGoodPacketCopy, real git, no daemon; sockets-free, run with TMPDIR=/tmp)
TMPDIR=/tmp npx tsx scripts/pr-hook-cross-project-test.ts

# Handover flow (Epic knowle-85ve9zk): pr-handover-cycle-test = the mark-draft hook command, the unbroken && chain, the S3 draft route and the deadlock run end to end (temp git repos, no daemon); the proof-command refusal of the KG's own validate/gate is in pr-lint-proof-test, the water-filled change text in pr-export-test.
npx tsx scripts/pr-handover-cycle-test.ts
# Worktree hook folder (Epic knowle-rh8cloq): pre-edit and prime judge the folder an edit happens in (temp git repo, real `git worktree add` under .claude/worktrees, no daemon; run `npm run build` first); the commit-gate worktree cases live in pr-hook-test.
# Gate hook substitutions (bead knowle-zfh9nz8): npx tsx scripts/pr-hook-parse-test.ts = Part A the parser reads $(...), backticks, <(...) and >(...) (pure), Part B a push from a real linked worktree is hashed from that worktree's commit (temp git repos, no daemon), Part C the docs text; every check line starts with its E id.
# Forms of a push, a commit and an opened change (bead knowle-9fc3cv8): npx tsx scripts/commit-check-forms-test.ts = Part A git's options, --git-dir, gh api and glab api (pure), Part B comments inside $(...) with a table that /bin/bash runs, Part C the question of the installed script, Part D the hook's answers on real packets, Part E two lines through the script with the real kg; every check line starts with its R or E id.
# Gate hook holes (bead knowle-ykedcho): npx tsx scripts/pr-gate-hook-holes-test.ts = Part A brackets in the parser (pure), Part B S3 on a bracketed push in a real linked worktree, Part C the skip record of a gated command, Part D the ready record written by a mark-ready the hook lets through (never by an export), Part E the S3 line and the two skills name the way out, Part F an old branch without the change-flow section is judged like any other branch, Part G where a text given with `<<<` or `<<` ends, with a table that bash itself runs with a stand-in git and gh (bead knowle-86grcro); every check line starts with its R or E id.
# Parts D and E (knowle-el5whql): the same for a submodule (`git -c protocol.file.allow=always submodule add`) and separate-git-dir repositories, and editFolder through symbolic links.
npx tsx scripts/worktree-hook-test.ts
npx tsx scripts/registry-test.ts

# One project rule — Part A source (discoverProject walk-up, .git stop, kg init); Part B kg-lib.sh
# kg_find_dir vs the built discoverProject (bash + jq); Part C the CLI from a subfolder (doctor,
# setup-hooks/skills, prime, serve). Run `npm run build` first for B and C. Optional argument A|B|C.
# Also (knowle-el5whql): worktrees of a submodule and of separate-git-dir repositories (core.worktree forms, untrusted targets, links, no git process).
npx tsx scripts/project-root-test.ts

# Team readiness 4 — shared project artifacts. artifacts-test: the installer src/artifacts.ts (A pure, B install/states/legacy
# cleanup/format refusal); source, temp folders, bash + jq. team-onboarding-test: kg init / setup-hooks / setup-skills / doctor
# end to end (parts H, A, F, C, E1, B, E2: a clone with no kg on PATH, ARTIFACTS_HASH vs KG_FORMAT); needs `npm run build`.
# protocol-test (W0): R the rule and artifacts.json, S the 9 skills, L the reader and `previous` hashes (source); P kg prime
# with and without the rule (needs `npm run build`). All use temp HOME / KG_SESSIONS_DIR, never a real claude.
npx tsx scripts/artifacts-test.ts
# Change flow rename (Epic knowle-nxvw46h): change-name-test = kg change vs its old name `pr` on two copies of one fixture (needs `npm run build`), the AC-2 word scan of every
# printed text, lint JSON pinned from main, MCP errors through a temp daemon, roles hash; change-flow-words-test = the fixed search of src literals and the text files
# (WORDS_LIST=1 lists every match); artifacts-test Part C = the upgrade from main's texts; pr-hook-test Part I = the old and the new gate hook through the real kg.
npx tsx scripts/change-name-test.ts
npx tsx scripts/change-flow-words-test.ts
# Quick start (Epic knowle-0xlvmyk): quickstart-docs-test = every `kg` command on docs/QUICKSTART.md and the owner rollout list exists (read from the built `dist/cli.js`),
# the README link, the 150-line limit, no machine path, the fixed headings and texts; a self-test part runs one case per rule on inline text. Needs `npm run build`.
npx tsx scripts/quickstart-docs-test.ts
npx tsx scripts/team-onboarding-test.ts
npx tsx scripts/protocol-test.ts
# Team readiness 5 — one install command. install-test: install.sh end to end (spec 8.3 Part D: no jq, curl | bash
# from a file:// URL in a KG project, the local form, the update path); temp HOME/KG_HOME/KG_BIN_DIR, hermetic PATH,
# fake claude/brew/npm, no network; three real builds in temp folders (minutes). serve-noproject-test: kg serve with
# no project (Part G) and kg setup's line; needs `npm run build`. D5 covers the release channel (KG_REF branch, tag, commit id,
# a missing ref, an old clone on main) and the install record; six real builds.
npx tsx scripts/install-test.ts
# Newer-build hand-off (Epic knowle-btlkh93): pr-newer-build-test = a block of the installed kg judged again by a qualifying
# build of the branch's checkout (hook and close), with the abuse cases (older judge, unclean inputs, edited dist, env-forged install
# record, no answer); temp repos and stand-in install records only; E-15 runs the built CLI, so run `npm run build` first.
# build-stamp-test = writeStamp, ownCommit, qualify. install-test D1/D2 also check ownCommit on real sandbox installs.
npx tsx scripts/pr-newer-build-test.ts
npx tsx scripts/build-stamp-test.ts
# Release channel: install-source-test (doctor's Installed from / Update available lines; A pure, B temp bare repo + a hanging
# fake git, C the built CLI, needs `npm run build`); release-test (scripts/release.sh on scratch repos with a bare remote).
npx tsx scripts/install-source-test.ts
npx tsx scripts/release-test.ts
npx tsx scripts/serve-noproject-test.ts
# Stale client notice: stale-client-test (A the notice state, B a real kg serve relay on a temp daemon, D the server part run directly, E the build checks ignore KG_INSTALL_SOURCE_FILE, B and D run from a temp copy of dist/ with its own record; needs `npm run build`).
npx tsx scripts/stale-client-test.ts
# Dogfood 10 items 53, 54, 56: install-doctor-test (A setup --overwrite, B kg projects check, C the doctor Database line; temp HOME, no daemon) and compact-test (kg compact on real kuzu with temp daemons, also a database whose old vector index finds nothing and a process number without an address file; run `npm run build` first).
npx tsx scripts/install-doctor-test.ts
npx tsx scripts/compact-test.ts
# A failed save loses no text (bead knowle-t4zyibo): checkpoint-loss-test (A the texts and the repair, B engine settings and close, C waiting statements, D differing or failing rebuild, E killed at each step, F kg compact and reset-db, G the shared file, H the open that fails, I docs, J one process at a time, K a command during a repair and the 10 s limit of `kg issue show` and `kg query`, L a command that starts the daemon, M prime and the hooks during a repair, N links, the bead and the commit check during one; real kuzu, pool 64 MB; `npm run build` first, 3 to 6 min; parts as arguments).
npx tsx scripts/checkpoint-loss-test.ts
# Relay: mcp-relay-test (fake server part, restart rule, replay, list_changed, exits; needs `npm run build`); mcp-relay-docs-test (docs name the relay).
npx tsx scripts/mcp-relay-test.ts
npx tsx scripts/mcp-relay-docs-test.ts

# The gate starts the required validator (Epic knowle-u1n678b): validator-start-test (A when `kg change gate` starts it and when not, B the next line, C the one diff rule, D the retired key, E the skill text and the stand-in `claude` of `scripts/fixtures/no-model/`; fake runner, temp repos).
npx tsx scripts/validator-start-test.ts

# Stop after repeated fails (Epic knowle-6ce0k8n): repeat-stop-test (every combination of the stop table, the counting, the faults of a table of situations, the mark) and repeat-stop-commands-test (validate, gate, status, ask recheck, kg change new; fake runner, temp repos):
npx tsx scripts/repeat-stop-test.ts
npx tsx scripts/repeat-stop-commands-test.ts
# Settings (bead knowle-eq0modt): settings-known-test (F7 and F8, what `set` refuses, the commands in a fixture project, the docs; no daemon, no model) and settings-effect-test (each setting names the check that shows its effect; the effects no other file shows).
npx tsx scripts/settings-known-test.ts
npx tsx scripts/settings-effect-test.ts
# change flow (src/pr, module M10): settings, templates, parser, packets, evidence, linter. Source via tsx,
# scratch git repos in temp folders, no daemon, no Ollama. pr-lint (split in three files, helpers in `scripts/fixtures/pr-lint-helpers.ts`), pr-evidence, pr-change-table take minutes. The sample packet is built once per test file and options key (`makeGoodPacketCopy`, golden copy in its own temp folder, removed at exit) and every check takes its own copy, so a check may break its packet freely; `makeGoodPacket` stays the fresh build. `npx tsx scripts/pr-fixture-copy-test.ts` covers the copy isolation.
for t in pr-cli pr-diff-hash pr-settings pr-settings-write pr-list pr-bead pr-modules pr-templates pr-epic-quality pr-parse pr-item-ids pr-no-literal \
         pr-packet pr-evidence pr-lint pr-lint-extra pr-lint-proof pr-change-table pr-gate pr-hook pr-honest pr-resume pr-stamp pr-export pr-setup pr-prime \
         pr-steps pr-runner pr-verdict pr-validate pr-sealed-validate pr-feedback pr-skill settings-roles-docs; do npx tsx scripts/$t-test.ts; done
# The parallel suite runner marks PASS / FLAKY / REAL, runs long paths, prints NOT RUN with exit 2, prints `no test files to run` with exit 2 when a skip list leaves nothing, and no test file starts a build (sets KG_SUITE_SKIP_BUILD): npx tsx scripts/run-suite-parallel-test.ts
# The runner gives each test file a fresh folder (`mktemp -d /tmp/kgs.XXXXXX`) as `TMPDIR` and `KG_SUITE_FILE=<name>` plus its own `KG_SUITE_RUN=<id>` in its environment (two runners with a file of the same name never stop each other's children). When the file ends it counts the entries of that folder (except tsx's own `tsx-<digits>`,
# `tsx-cache-<digits>` and `node-compile-cache`) and the processes whose environment holds both markers (`ps axeww`; macOS hides the environment of Apple's own binaries such as `sleep`, so only other programs, Node among them, are found).
# Anything left prints `LEFTOVER <name> <n> folders, <m> processes: <first 4 names>` (a process is `<pid>:<command>`), stops the processes (SIGTERM, then SIGKILL after 2 s), removes the folder, and the run exits 1.
# A test file makes its folders with `tempDir()` and records its children with `track()` (scripts/fixtures/test-cleanup.ts), which clean up on exit and on SIGINT, SIGTERM and SIGHUP: npx tsx scripts/test-cleanup-test.ts
# Long suites on macOS: a Bash tool call that times out kills its whole process group and there is no `setsid` command, so start a long run with `bash scripts/fixtures/detached.sh LOG -- COMMAND...` (a new session through perl; it prints
# `detached: pid <pid>; log <LOG>` and returns at once) and read LOG: npx tsx scripts/detached-test.ts
# Which tests to run for a change: `npx tsx scripts/tests-for.ts [FILE...]` prints `<file>: <test files>` or `<file>: none` (no FILE: the branch's changed files against origin/main plus uncommitted ones): npx tsx scripts/tests-for-test.ts
# `clearLedger(g)` (scripts/fixtures/pr-fixture.ts) empties a good packet's run ledger so every proof row shows no run (checked by pr-fixture-copy-test.ts).
# The doc lines of packet test-load (the new files, the helper names, `decision: 1500`, this paragraph, decision 983b292b): npx tsx scripts/test-load-docs-test.ts
# CI workflow + skip list contract (plain text checks of ../.github/workflows/kg-ci.yml and scripts/ci-skip.txt; the job also prints the last 80 lines of the FAILED FIRST ATTEMPT of every FLAKY file and uploads the runner's logs folder as the artifact kg-suite-logs): npx tsx scripts/ci-workflow-test.ts
# kg change feedback (A-C pure and CLI; D needs npm run build): npx tsx scripts/pr-feedback-test.ts
# --grounding and the kg-work skill (shape, line budget, names it uses): npx tsx scripts/pr-skill-test.ts
# Root-cause rule in the reviewer prompts (Epic knowle-41xyrsa): rule 9 of VALIDATION_PROMPT, rule 3 of REVIEW_PROMPT (symptom patches, old-code proof, bug-fix definition, exceptions, no never/always), the set loaded without a project copy, `pr.code_validator.required` in this repository's shared settings, the docs lines, rule 6's item on a test that goes red after the merge and the pr-flow notes of the change-flow frictions. No daemon, no model.
npx tsx scripts/review-root-cause-test.ts
npx tsx scripts/finding-cause-test.ts
# Validator instructions fit the validator's tools (bead knowle-xplvsyx): the tool list is read from `BUILTIN_RUNNERS.claude.args`; the text must name the tools, say what the validator cannot do, ask for no run, helper agent or outside call, and judge runs from the captured proof in rule 5. No daemon, no model.
npx tsx scripts/validator-tools-test.ts
# Checker accuracy (Epic knowle-nj1tn3i): checker-accuracy-test (the order of the question, the instruction texts, the place check on passed requirements, verdicts.jsonl, the setup line, the docs) and checker-replay-test (the replay command, its fixed rules, `--judge` and the saved cases; fake `claude`, no model):
npx tsx scripts/checker-accuracy-test.ts
npx tsx scripts/checker-replay-test.ts
# The effect list of the code check (Epic knowle-8jfznq8): the run that lists the effects, the table that answers them, broken rows, the history line, the printed lines, rule T2 and the docs (fake runner, no model):
npx tsx scripts/effect-list-test.ts
# The early read (Epic knowle-lr1hpdx): part A the question, the answers, the findings, the lines and the file; part B the stored files and gate, refusals, changes during the run, the status line (fake runner, no model):
npx tsx scripts/early-read-test.ts A
npx tsx scripts/early-read-test.ts B
# Replay of past checker cases (by hand only; each run is a paid model run). When: the instructions, the material or the model of a checker changes, for that checker's cases, before and after.
#   npx tsx scripts/checker-replay.ts [--checker code|epic|output] [--case NAME] [--runs N] [--start-paid-runs]
# Without `--start-paid-runs` it lists the cases and the number of runs and starts none; with it and the variable CI set it exits 2 and starts none. Three runs per case unless `--runs` says another number. At most six runs are open at a time, no run repeated for its answer.
# Each replay writes a new record `.knowledge-graph/state/checker-replay/<UTC time>-<commit>.json` (commit, sha256 of the instructions, models, and each run's status, rows, findings, full answer and verdict); older records stay.
# The table: one line per case with its known answer, `holds 3 of 3`, `does not hold 2 of 3` or `gap 0 of 3` (a known gap counts neither way), then each run's status, the rows kg changed (`changed by kg`) and the titles of BLOCKER and HIGH findings. Exit 0 when each case that is no gap holds, else 1.
# Judged by fixed rules: a clean case is right on `pass`. A fault case is right when the status is not `pass` and a finding of at least the case's severity holds one word of each key-word group, or a named requirement is FAIL or NOT_PROVEN and its reason holds one word of each group (a row that kg changed does not count). A right finding in other words: add the word to `case.json` with an entry in `changes`, then `npx tsx scripts/checker-replay.ts --judge <record>` judges the stored answers again and starts no run. `no answer` names a run without an answer; after its cause is gone the whole case may be replayed and both records stay.
# How to cut a case (`scripts/fixtures/checker-cases/<name>/`): `case.json` (checker, kind fault/clean/gap, packet, bead, for a code check the full base and head sha, branch, module tags, the expected severity, key-word groups and requirement ids, the lint lines the question shows, why the answer is known, a gap's reason, `changes`), `EPIC.md` and what the checker got: `OUTPUT.md`, `TODO.md`, `EVIDENCE.md`, `ACCOUNT.md`, `modules.md`, the run records, logs and attached files of that head. Take the packet texts of that time from the packet folder, or from the stored review record when they were edited later; drop problem items and proof records made after the head; keep a log of more than 200 lines as its first 20 and last 180 lines with one marker line; replace home folders, mail addresses and other projects' names and bead numbers; compute the sha256 values and record ids of changed logs and files again. Each case folder holds at most 300,000 bytes; the whole folder has no limit. A word with the form of a bead number without a digit (up to 6, a dash, 7) that stands in a case is listed in `WORDS` in `scripts/checker-replay-test.ts`; read it before you add it. Read each case for names before it is committed (this repository is public): a project name has no fixed form for the test to find.

# Sealed validation (Epic knowle-um4mc6z; A the copy, B the command, C endings and faults, D signals with a real child process, E docs phrases and seam grep; fake `claude` on PATH, TMPDIR private; the real-claude probes are `npx tsx scripts/probes/sealed-probe.ts <1|2|3> <file outside the tree>` and cost a few cents): npx tsx scripts/pr-sealed-validate-test.ts [A|B|C|D|E]
# Epic key (Epic knowle-n1z37og): the title-line split, `epic_key` and the lookup: npx tsx scripts/epic-key-test.ts; a "# T" file review then `kg change new` (fake runner): npx tsx scripts/epic-file-review-test.ts; the daemon's refusal of a copied title and `issue_show` `description`: npx tsx scripts/issue-title-copy-test.ts
# Agent review (Epic knowle-mpwa6d9; A the reviewer's start and the record, B epic review / output review, C kg change new and the commit gate (and the item 56 flow), D autonomy V4/V5, E Review: agent, F lint V1-V5, G an issue that cannot be read; fake runner, no daemon): npx tsx scripts/pr-agent-review-test.ts [A|B|C|D|E|F|G]
# Review convergence (Epic knowle-t9aqmft; `src/pr/review-converge.ts`, the re-review and `--answer`; A the pure rules, B re-review sequences with the fake runner, C `--answer` through the commands, D old and new records against the gate, E docs and prompt text; `scripts/pr-review-converge-test.ts` [A|B|C|D|E]): npx tsx scripts/pr-review-converge-test.ts
# Review cascade (Epic knowle-7m4qrap; `src/pr/agent-review.ts`, `reviewEpic` in `src/pr/commands/reviews.ts`; A the Epic check before the review, B one history per Epic and the round, C an Epic or umbrella edit in an output or coverage review and the gate line, D docs text; fake runner, no model; `scripts/review-cascade-test.ts` [A|B|C|D]): npx tsx scripts/review-cascade-test.ts
# Review rulings (dogfood 10 items 8 to 12; `src/pr/review-converge.ts`, `src/pr/agent-review.ts`, `--rule` in `src/pr/commands/shared.ts`; E-1 to E-18: stable P-numbers, rulings and their refusals, round of cap and the words past it, kg_commit, CLI, prompt and docs text; fake runner, no model): npx tsx scripts/review-rulings-test.ts
# Urgent work (Epic knowle-0579qjm; the person record and the kg context hook, new --urgent, review --person and the reply it refuses, U1/U2, status line; no daemon): npx tsx scripts/pr-urgent-test.ts

# Owner approval points (Epic knowle-o8tud2r part 1; temp projects, real child processes; release-test and hooks need `npm run build`):
npx tsx scripts/approvals-switch-test.ts [A|B|C|D|E|F|G]   # pr.approvals is the one switch: A ask, B layers, C gates, D kg init and this repository, E short texts, F skill, spec, docs, G kg projects close-asks (temp HOME, linked worktrees)
npx tsx scripts/approvals-settings-test.ts   # pr.approvals, owner_only policy, F6, this repository's four points
npx tsx scripts/approvals-store-test.ts      # records, ask, wait, race, terminal words (every child it starts is stopped at a 30 s deadline, so a hung wait fails by name)
npx tsx scripts/approvals-gate-test.ts       # commit gate, A1-A3, urgent, rebase, pending and rejected under agent
npx tsx scripts/approvals-chat-test.ts       # the question line, a plain chat reply, the board row, the ask next line
npx tsx scripts/approvals-docs-test.ts       # the amended approval spec and the docs text
npx tsx scripts/approval-words-test.ts       # duyet, release replies, the ask line, refusals, the start block's pending records, the filler words of a yes (knowle-e7erx1q)
npx tsx scripts/approvals-hooks-test.ts      # start line, Stop hook, repository registration

# Step beads (decision 6c0e065f, sub-project 4 part 0): ref form, placeholder embedding, sync plan (A, pure);
# issue_steps_sync (B), hidden from issue_list/ready/stale + listed by issue_show + the Epic cannot close while a step is open (C),
# import without embedding or relink (D). Temp KuzuDB, fake embedder, no Ollama, no daemon.
npx tsx scripts/step-beads-test.ts
# Item ids and closing brackets (Epic knowle-hx04pu1): the id fault names the form and the next free id, C2 names the words that are not ids. Scratch repos.
npx tsx scripts/pr-item-ids-test.ts
# Step beads and the plan lint (Epic knowle-hx04pu1): a failing lint --planning syncs nothing, dropped tasks are named; temp daemon from dist/; the test never builds (it stops with `dist/cli.js is missing` when `npm run build` has not run).
npx tsx scripts/pr-planning-steps-test.ts
# A Refs trailer git does not read is caught right after the commit (knowle-jlzmnf7): refsCase table, `kg goal post-shell` over scratch repos, B5 agreement, skill text. Needs npm run build.
npx tsx scripts/trailer-check-test.ts
# A step names its Epic: B5 and the links code kind / bead files fold a step into its Epic. Scratch repos.
npx tsx scripts/step-links-test.ts

# Bead as Epic, server side: the legacy issue_approval column (never written, KG decision 07a5a90c), its sync file, issue_create source,
# the 30,000 cap (schema and daemon handlers), MAX_EMBED_CHARS. Temp KuzuDB, fake embedder, no Ollama, no daemon.
npx tsx scripts/issue-approval-test.ts

# W3 goal from the Epic (kg change new): goal-store decision (pure), src/pr/epic-goal.ts, kg change new + kg prime
# through the CLI.
npx tsx scripts/goal-epic-test.ts

# Dogfood items 38 to 42 (teammate goal): hook owner and pointer lines, the close sweep, a pane teammate's anchor and the decision
# fields; built hooks on temp projects plus a temp dist daemon; needs `npm run build`.
npx tsx scripts/teammate-goal-test.ts

# Packet truth (knowle-dpwtrnc): E1 facts, skip lines, K2 added optional sections, the bead line; temp repos, no daemon; needs `npm run build`.
npx tsx scripts/packet-truth-test.ts

# Two kg commands on one packet (knowle-2up4i8v): every writer of packet.json, the packet lock with several processes and a
# linked worktree, evidence sync, a source scan; temp repos, no daemon, about a minute (one case waits the 10 s lock limit).
npx tsx scripts/packet-concurrent-test.ts [A|B|C|D]

# A packet that changes while the code check runs (knowle-2up4i8v): the verdict's fingerprint and the stop of the check;
# fake `claude` on PATH, no model, no daemon; several minutes on a busy machine.
npx tsx scripts/validate-packet-change-test.ts [A|B|C|D]

# kg change bead refresh (knowle-d3z4522): temp repo and sessions folder, no daemon; needs `npm run build`.
npx tsx scripts/bead-refresh-test.ts

# Review skill packet (knowle-2zfznuy): rules 2 and 5 of the plan-review prompt and the fixture Epic; the committed .claude copies against
# the shipped set (inspectProject); the review-rounds measurement (fixture records, no daemon); the docs names.
npx tsx scripts/review-prompt-rules-test.ts
npx tsx scripts/repo-artifacts-test.ts
npx tsx scripts/review-rounds-measure-test.ts
npx tsx scripts/review-rounds-measure.ts   # read only: prints the rounds and the bars for this project's records
npx tsx scripts/review-skill-docs-test.ts

# kg change bead write (knowle-qhvtilb): temp project, temp daemon with the fake Ollama, the built CLI as a child; needs `npm run build`.
npm run build && npx tsx scripts/bead-write-test.ts
# The docs name the command and the 30,000 cap, and no doc or skill tells anyone to POST a bead change to the daemon.
npx tsx scripts/bead-write-docs-test.ts

# A close note does not change the bead hash of the change flow (knowle-zgymje5): the stripping function, real closes through a temp daemon, the gate and the hook across a close; needs `npm run build`.
npm run build && npx tsx scripts/close-note-hash-test.ts

# The umbrella close through a coverage review (knowle-quswalr): A the table parser and checks U1 to U8, B coverage review with the fake claude runner, C no close call in the coverage sources and the skill, its copy and the issue_close description; scripts/close-gate-test.ts Part F holds the close-gate cases (needs `npm run build` for the daemon part).
npx tsx scripts/coverage-close-test.ts
npx tsx scripts/coverage-rows-test.ts        # moved rows, proof cells, EV ids, the converged close, coverage new (knowle-e7erx1q)

# Vector hits nearest first, also after updateChunk re-embeds a chunk and after reopen (knowle-plz7771):
# Both search methods order by distance; a re-created chunk has the same place as before.
# Temp KuzuDB, no Ollama; argument `surreal` runs the SurrealDB backend.
npx tsx scripts/vector-reembed-test.ts

# The search by meaning keeps finding every note (bead knowle-cmhdrps): both searches against a full comparison of all
# stored vectors after replaced and deleted notes, on an old database whose vector index returns nothing, edge cases and
# filters, a new database and compactDatabase, duplicates and links. Temp KuzuDB, fixed vectors, no Ollama, no daemon.
npx tsx scripts/vector-scan-test.ts

# SurrealDB backend on the installed engine (packet backend-fixes): every `IStorage` method on a temporary database
# with fixed 1024-number vectors, no Ollama, no daemon; imports only the SurrealDB backend (the KuzuDB and SurrealDB native
# addons must not share a process); runs in the CI suite.
npx tsx scripts/surreal-storage-test.ts

# Archived versions hidden everywhere (A), governing_rules in knowledge_query (B), the no-anchor warning on
# knowledge_store / life_store / decision_record (D, temp dist daemon + fake Ollama; run `npm run build` first).
# A and B: temp KuzuDB, fake embedder, no Ollama.
npx tsx scripts/governing-rules-test.ts

# Live-check findings (knowle-cwu6t2g): A `kg sync status` lists held conflicts, B change dirty check ignores KG-owned files, D archives are never auto-link sources, E evolve writes nothing when the re-embedding fails. Temp KuzuDB / git repo, fake embedder, no Ollama.
npx tsx scripts/live-findings-test.ts

# Near notes (knowle-aut3ugg): A the `near` list, B a replaced note is no duplicate, C knowledge_link supersedes and its refusals, D a temp daemon (needs `npm run build`), E the rule, skill and schema texts. Fake embedders, no Ollama.
npx tsx scripts/near-at-store-test.ts [A|B|C|D|E]
# By hand (not in the suite; real Ollama with bge-m3): replay of recorded stores, counts only.
npx tsx scripts/near-replay.ts <data folder>

# The size of a knowledge_query answer (knowle-zgpp0ie): short beads, `left_out`, full decisions and rules, the daemon's answer uncut; `issue_show` sends a bead's text once. A temp daemon, a real MCP session and a fake Ollama; run `npm run build` first.
npx tsx scripts/query-answer-test.ts

# The filters of a search (knowle-rf5ywx3): linked chunks and keyword hits pass the same filters as vector hits; governing rules stay outside them. Temp KuzuDB, fake embedder, no Ollama.
npx tsx scripts/search-filter-test.ts

# bead writes: the sync file is written before the answer (needs build); argument `queue`: only a throwing flush loses no work
npx tsx scripts/bead-file-before-answer-test.ts
# kg stop / reset-db end only this project's daemon (needs build); argument `docs`: the doc phrases only
npx tsx scripts/stop-own-daemon-test.ts
# kg reset-db leaves other kg programs running (needs build); argument `docs`: the doc phrases only
npx tsx scripts/reset-db-servers-test.ts
# shared notes come back after reset-db; daemon starts at one moment (needs build); argument `docs`: the doc phrases only
npx tsx scripts/reset-notes-and-starts-test.ts
```

**Prerequisites**: Node.js >= 18, Ollama running (`ollama serve`), bge-m3 model (`ollama pull bge-m3`)

**IMPORTANT**: After making any code changes, run `bash install.sh` to sync the build to `~/.knowledge-graph/` (the user-scope install). The MCP server runs from `~/.knowledge-graph/src/dist/`, not from this project directory. Without syncing, Claude Code will still use the old code.

### Tests added after the list above (refreshed against scripts/)

```bash
# Capture audit (knowle-7ztnu3i): scripts/capture-audit.ts over fixture sync, sessions and activity files and a fake daemon over HTTP. No real daemon, no Ollama.
npx tsx scripts/capture-audit-test.ts
# issue_close capture count (knowle-ig3nuc4): src/close-capture.ts over an in-memory storage fake (classes, step fold, dedupe, archived/refuted, zero line). No daemon, no Ollama; the daemon route is case 9 of links-anchor-test.
npx tsx scripts/close-capture-test.ts
# Embed retry: the Embedder retries transient Ollama failures (5xx / EOF) with backoff, fails fast on permanent ones (model not found, 4xx). Fake Ollama HTTP server.
npx tsx scripts/embed-retry-test.ts
# One id per new chunk (daemon-tools): every creator makes id === sync_id, import keeps the sync id (temp KuzuDB, fake embedder).
npx tsx scripts/one-id-test.ts
# The wordings of the daemon-tools docs (decision target 1500, runner-fault 400, one id, ended-goal rules) in docs and source.
npx tsx scripts/tool-texts-docs-test.ts
# Self-heal: the MCP client's callWithRevive respawns a dead daemon and retries the RPC once. Fake daemon; a well-formed JSON-RPC error does not revive.
npx tsx scripts/self-heal-test.ts
# `kg init` .gitignore entries when the project sits in a subfolder of a repo or under a submodule (temp folders + git).
npx tsx scripts/init-gitignore-test.ts
# Ghost-issue fix: knowledge_evolve refuses beads, issue_update edits in place (Part B needs `npm run build` + Ollama).
npx tsx scripts/issue-ghost-test.ts
# Local-only packets (knowle-xnzgw4r): a packet stays in .knowledge-graph/state/pr/<id>/, kg never writes a packet file git tracks. Scratch repository, no daemon.
npx tsx scripts/local-packets-test.ts
# Dogfood list 2 (knowle-p4knd8w): the shared executable helper (scripts/fixtures/exe.ts writeExe: writes, chmods and runs a fake executable once, because the first exec of a new file can wait ~3.3 s on the macOS scan; a scan test forbids hand-written chmod 0o7xx), citations outside the project folder, brief issue_create, the capture warning, the change-flow-off line, the epic-goal refresh, OLLAMA_URL, identical vectors / mixed int-fraction lists in kuzu, hooks without node, the shell-edit hook, and a slow git for the prime warning.
npx tsx scripts/exe-helper-test.ts && npx tsx scripts/pr-citation-outside-test.ts && npx tsx scripts/issue-create-brief-test.ts && npx tsx scripts/capture-bead-warning-test.ts && npx tsx scripts/doctor-flow-line-test.ts && npx tsx scripts/epic-goal-refresh-test.ts && npx tsx scripts/ollama-url-test.ts && npx tsx scripts/vector-duplicates-test.ts && npx tsx scripts/hook-no-node-test.ts && npx tsx scripts/shell-edit-hook-test.ts && npx tsx scripts/prime-slow-git-test.ts
# A kg older than the project (bead knowle-er5t2im): kg-run-behind-test = the wrapper kg-run.sh with a stand-in kg behind, equal and newer than the project: the update line
# at the session start, a failure without an answer ends quietly, every other answer byte-equal (temp project, bash + jq). `bash scripts/fixtures/old-kg-hooks.sh <commit>` is the trial
# with a real old kg: installs the kg of that commit in a home of its own, makes a project with this folder's dist/ and calls each registered hook once in the project and once in a linked worktree of it (needs `npm run build`, the npm cache; not run by the suite).
npx tsx scripts/kg-run-behind-test.ts
# Tests that start a daemon never block the event loop for more than 5 s between two daemon calls (spawnSync, a run of git commits): the daemon closes an idle keep-alive socket after 5 s and the next fetch fails with ECONNRESET (dogfood items 36, 38, 40; use an async spawn). consult-push-test prints its hook runs and the daemon log when a check fails.
# A teammate's first kg commands (Epic knowle-8fcunma): list/query/sync start the daemon, a failed start names its cause, kg context starts none, status with no packet exits 0, doctor warns about leftover worktree databases (temp HOME, scratch repos with real linked worktrees, real daemon; run `npm run build` first)
npx tsx scripts/newcomer-cli-test.ts
# kg doctor and worktrees behind links (Epic knowle-jfhfo4o): the delete command only for an unused database inside the worktree, the linked line, no line for the project's own or another project's database, the no-project text and the worktree kg folder, the docs (temp HOME, scratch repos with real linked worktrees, no daemon; run `npm run build` first)
npx tsx scripts/doctor-worktree-link-test.ts
# CLAUDE.md size guard (knowle-mnfpi7c): the package CLAUDE.md stays at or under 30000 characters; detail goes to docs/ or .claude/rules/. Pure.
npx tsx scripts/claude-md-size-test.ts
# Person record store (Epic knowle-o8vwrgn): person-race-test = two windows of one root save at once, window A a child stopped before its first write or first delete (E-1, E-2); person-records-test = record names, 20-record cleanup, the reader (old file then folder), read-only folder, envelope, vanishing file, removed temporary file (E-3 to E-11). Both sandboxed (TMPDIR), child helper `scripts/fixtures/person-writer.ts`
npx tsx scripts/person-race-test.ts
npx tsx scripts/person-records-test.ts
```

# Close consent (Epic knowle-z2lrhvq): close-consent-test = word rules, command and yes forms, the deciding record, the person record fields, `kg context` end to end (sandboxed hook folder and sessions); close-consent-gate-test = closeParams without a packet and `kg change abandon` with no consent (raw person records, loads against the base build); close-gate-test Part F = the umbrella close at the client and the daemon; pr-steps-test Part K = abandon consent through the command; promises-test Part U = umbrella counted done: npx tsx scripts/close-consent-test.ts && npx tsx scripts/close-consent-gate-test.ts

# Rule codes in output (knowle-k16elvi): a test checks a rule code (W4, P1) on command output only through `hasRule` / `lacksRule` (`scripts/fixtures/rule-id.ts`), never as a bare `/W4/.test(out)` or `out.includes('W4')`: a random temp folder name such as kg-x-W4abc can hold the same letters. A regex is judged by what it finds, not by how it is written: `/A[123]/`, `/P\d/` and `/A3|W4/` find a code in a random folder name and nothing in one without a code, so they are flagged; `/^A[123] /m` is not. rule-id-scan-test runs `findBareRuleMatches` (`scripts/fixtures/rule-id-scan.ts`) on the `*-test.ts` files of scripts/ and fails with file and line for each bare match; a search on a list of codes is not flagged, and a new name for output text goes into `OUTPUT_NAMES`.

```bash
npx tsx scripts/rule-id-scan-test.ts
npx tsx scripts/rule-id-test.ts
```

# Plan checks (packet plan-checks, bead knowle-9wgjnl7): pr-plan-checks-test.ts = the Epic check accepts a repeated source word, punctuation spans, this project's bead refs and step refs (four entry points), joined Terms names; P3 by the shape of the template line; the X1 line names the short sha and the folder; the planning X4 judges only a spaced planned command (temp folders, no daemon).
```bash
npx tsx scripts/pr-plan-checks-test.ts
```
