# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A **domain knowledge** graph MCP server for Claude Code. Stores **business logic, domain rules, and workflow rationale** as atomic nodes with semantic embeddings (Ollama/bge-m3) in a graph database. This is NOT a code index — it captures the "why" behind code (business constraints, domain decisions, cross-feature relationships) that Claude infers by reasoning across code, docs, and user context. Supports two storage backends: **KuzuDB** (default) and **SurrealDB** (embedded mode). Features confidence scoring, lifecycle management, temporal decay, validation/refutation, and proactive surfacing. It also runs a **session-state subsystem** (volatile working memory: context, plans, tasks, checkpoints), a **kg beads issue tracker** (bugs/tickets as first-class graph nodes that replace the external `beads` tool), and a **per-session goal** (an anti-drift "north star", file-backed and auto-injected) alongside the durable knowledge graph. and a **machine-wide session dictionary** (root-session attribution) alongside the durable knowledge graph. Exposes 48 tools via JSON-RPC.

### Content Boundary: Domain Knowledge vs Code Knowledge

**STORE** (domain knowledge — not derivable from a single file):
- Business rules and constraints (e.g., "Withdrawals require 3-step verification because the payment gateway rejects single-step flows over $500")
- Domain rationale / the "why" behind code decisions
- Cross-feature relationships and dependencies with business context
- User-confirmed workflow logic and edge cases
- Regulatory or compliance requirements that drive code structure

**NEVER STORE** (code knowledge — derivable by reading code):
- Class names, method signatures, inheritance hierarchies
- DI patterns, state management patterns, folder structures
- File paths, import relationships, API endpoint definitions
- Framework behavior (Flutter, Bloc, GoRouter, Firestore)
- Code syntax or technical implementation details

**Interview Protocol**: When Claude infers business logic from code but isn't certain, it MUST ask the user to confirm before storing. The KG usage skills live per-project — `kg init` (or `kg setup-skills`) installs the 9 of them flat at `<project>/.claude/skills/<name>/SKILL.md` (knowledge-graph-guide, kg-storing, kg-exploring, kg-lifecycle, kg-life-knowledge, kg-session-state, kg-beads, kg-troubleshooting, kg-work), together with the protocol rule `.claude/rules/knowledge-graph.md` that says when to load each; with the rule installed `kg prime` prints one header line instead of static rules. See `kg-storing` for interview rules. (Not a user-level skill — each project gets them through `kg init`.)

**Third boundary — session state**: The `state_*` tools store **volatile working memory** (current focus, plans, tasks, checkpoints) in a separate `SessionState` table. This is DISTINCT from both domain knowledge (durable `Chunk` truths, above) and operational learnings (`life:*` chunks — coding gotchas/patterns). Session state is transient per-work-session scratch: it is not embedded, not semantically searched, and not synced. Use it to answer "what was I doing / where did I leave off", never to record durable facts. Durable design decisions go through `decision_record` (a `Chunk`), not `state_*`. See [Session-State Subsystem](#session-state-subsystem).

## Commands

```bash
npm install          # Install dependencies
npm run build        # Clean dist/, compile TypeScript, emit all TS artifacts (including http-utils/version), copy dashboard HTML
npm run dev          # Dev mode via tsx (no build step)
npm start            # Start MCP server (production, from dist/)
npm run setup        # Write default config + print MCP registration instructions
npm run doctor       # Health check: Ollama, DB, Node version, daemon

bash install.sh      # (a piped script (`curl ... | bash`) has no file and always takes the remote form, even in a clone's package folder; remote form: KG_REF = branch, tag or commit to install, default env/live; the install records its source in $KG_HOME/src/.install-source.json) Full install: jq, build in ~/.knowledge-graph/src, link kg, Ollama + bge-m3, register MCP (user scope), kg doctor in a KG project
```

### Testing

`npm test` is the full suite: it builds, then runs every `scripts/*-test.ts` one after another (`scripts/run-tests.sh`), prints one `PASS`/`FAIL` line per file and exits 1 when any file fails; the per-file commands below run one test. `bash scripts/run-suite-parallel.sh [FILE...]` is the faster form: it builds once, runs the files 4 at a time, re-runs each failed file alone once and prints `FLAKY <file>` (passes alone) or `REAL <file>` (fails again); it ends with `WALL <seconds>s` and exits 1 only for a real failure, or when `KG_SUITE_MAX_WALL=<seconds>` is set and the run took that long (`OVER` line). `KG_SUITE_SKIP_BUILD=1` skips the build. `KG_SUITE_SKIP=<list>` (no file arguments only) leaves out the files of a skip list and prints `SKIP <file> <reason>` for each; a line without a reason or naming a missing file exits 2. Its own test is `scripts/run-suite-parallel-test.ts`. **CI**: the workflow `.github/workflows/kg-ci.yml` (job `kg-ci / suite`, ubuntu-latest, 60 minutes, no secret, no packet file) runs `npm ci`, `npm run build` and this runner with `KG_SUITE_SKIP=scripts/ci-skip.txt` on every pull request that changes `knowledge-graph/` or the workflow; `scripts/ci-skip.txt` lists each file the runner cannot run with its reason (today `regression-test.ts`, which needs a real Ollama); the job summary lists the `FLAKY` and `REAL` lines and a failed job prints the last 80 lines of each `REAL` file's re-run log. `scripts/ci-workflow-test.ts` pins the workflow and the skip list (plain text checks).

```bash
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

# Chunk-id prefix test — storage prefix lookup + resolver (temp KuzuDB), then a
# daemon RPC with an 8-char prefix. Part B uses dist/ — run `npm run build` first.
npx tsx scripts/chunk-id-test.ts

# Sync gate test — own exports keep the import gate closed, pulled add/modify/delete
# open it; a sync file without sync_id imports exactly once. Temp KuzuDB, no Ollama.
npx tsx scripts/sync-gate-test.ts

# Sync data-loss test — unparseable/empty sync file, shutdown drain-then-flush, flush under the RPC
# mutex, no export over pulled-but-unimported files, evolve archive export. Temp KuzuDB, no Ollama.
npx tsx scripts/sync-dataloss-test.ts

# Team readiness 2 — sync keeps both sides. sync-rules: format/merge helpers, base map, write helper, import rules
# (parts A-D). sync-base: sync_extra column, status file, kg_format, exporter, CLI (parts A, B, C, E). All temp KuzuDB,
# fake embedder, no Ollama.
npx tsx scripts/sync-rules-test.ts
npx tsx scripts/sync-base-test.ts
# Daemon wiring (R2, R7, format raise, sync_resolve): temp daemon + fake Ollama; run `npm run build` first.
npx tsx scripts/sync-daemon-test.ts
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
# TR6 P1: no idle shutdown during the startup import (temp daemon, import stretched by KG_TEST_STARTUP_IMPORT_DELAY_MS; run `npm run build` first).
npx tsx scripts/sync-idle-daemon-test.ts
# TR6 P4: `kg list --limit N` prints "showing N of TOTAL" when it cuts the list (temp daemon, CLI from source; run `npm run build` first).
npx tsx scripts/list-total-test.ts

# activity.log test — size-based rotation (src/activity-log.ts) + the generated
# hook scripts (setup-hooks.sh into a temp project; rotation + turn_stop). Needs jq.
npx tsx scripts/activity-log-test.ts

# Goal test — per-session anti-drift north star. Part A pure; Part B/W against dist/
# (bind/set/clear/on-close/on-anchor/pre-edit/prime, no daemon); Part C temp daemon + fake Ollama
# (prime with an anchor). Run `npm run build` first.
npx tsx scripts/goal-test.ts

# W1 hooks: nudges reach the model (additionalContext), subagent nudge completed vs async_launched,
# SubagentStop once, Stop guard, the retired consult scripts and a silent tool-failure hook, actor-keyed markers (partActor), registrations once, removal, doctor
# (needs npm run build). bash + jq, temp project.
npx tsx scripts/workflow-hooks-test.ts

# Links L1 anchor edge — autoLinkToIssue writes a manual (synced, relink-proof) edge; backfill dry-run
# selection + guards. Source, temp KuzuDB, no Ollama; case 9 uses a temp dist daemon +
# scripts/fake-ollama.ts (needs npm run build).
npx tsx scripts/links-anchor-test.ts

# Links L1 prime Refs line — Part A pure; Part B temp daemon + `kg prime`. Run `npm run build` first.
npx tsx scripts/links-format-test.ts

# F3 + F4 (concurrency C2, C5): anchor and focus trail per actor, board per actor grouped by root. Part A source (temp
# database, temp KG_SESSIONS_DIR; argument `surreal` runs SurrealDB, row checks skip there while its session_state CRUD
# fails on `type::thing`); B, C, D (kuzu only) temp dist daemon + fake Ollama, the generated kg-tag-actor.sh and an MCP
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

# Links L2 `kg links` / `kg links confirm`, MCP issue_related / issue_relate. Part B needs `npm run build`.
npx tsx scripts/links-cli-test.ts

# Decision promises (Epic knowle-n53hs7h): work field + decision_set_work (temp KuzuDB, fake embedder); the open-promise reader, kg promises, the prime line (Parts B, C need npm run build); the client close gate (needs npm run build); the daemon close rules are Part G of step-beads-test
npx tsx scripts/decision-work-test.ts
npx tsx scripts/promises-test.ts
npx tsx scripts/close-gate-test.ts

# consult-push R-1 `kg links --path`: ranking per file in a root project and a subfolder project, sweep, tie, empty lines,
# 3-decimal score, ignore_paths, time budget. Scratch repositories, source via tsx, no daemon, no Ollama.
npx tsx scripts/links-path-test.ts

# consult-push EV-2..EV-5: the KG block of `kg goal pre-edit` (beads, decisions and rules, hits at the 0.55 floor, the limits), the
# silences and the per-agent record (kg-pushed-<key>) with its cleanup, the failure lines (fake git, no daemon, failing or slow
# search, keyword fallback), and `kg init` retiring the consult gate from an old-gate project (scripts, registrations in both settings
# files, installed.json, doctor, kg_format 6, the format guard, ARTIFACTS_HASH). Temp daemon + scripts/fake-ollama.ts (its `vectorFor` sets known similarities); run `npm run build` first.
npx tsx scripts/consult-push-test.ts

# W2 a bead's files (issue_show.files, prime `Files of`, attachment_add refusal). Part B needs `npm run build`.
npx tsx scripts/bead-files-test.ts

# Worktree-shared KG (Epic knowle-ftsge71): a linked worktree uses the main checkout's KG (temp daemon + fake Ollama; run `npm run build` first),
# and F7 registry.json under concurrent writers (needs `npm run build`).
npx tsx scripts/worktree-kg-test.ts
npx tsx scripts/registry-test.ts

# One project rule — Part A source (discoverProject walk-up, .git stop, kg init); Part B kg-lib.sh
# kg_find_dir vs the built discoverProject (bash + jq); Part C the CLI from a subfolder (doctor,
# setup-hooks/skills, prime, serve). Run `npm run build` first for B and C. Optional argument A|B|C.
npx tsx scripts/project-root-test.ts

# Team readiness 4 — shared project artifacts. artifacts-test: the installer src/artifacts.ts (A pure, B install/states/legacy
# cleanup/format refusal); source, temp folders, bash + jq. team-onboarding-test: kg init / setup-hooks / setup-skills / doctor
# end to end (parts H, A, F, C, E1, B, E2: a clone with no kg on PATH, ARTIFACTS_HASH vs KG_FORMAT); needs `npm run build`.
# protocol-test (W0): R the rule and artifacts.json, S the 9 skills, L the reader and `previous` hashes (source); P kg prime
# with and without the rule (needs `npm run build`). All use temp HOME / KG_SESSIONS_DIR, never a real claude.
npx tsx scripts/artifacts-test.ts
npx tsx scripts/team-onboarding-test.ts
npx tsx scripts/protocol-test.ts
# Team readiness 5 — one install command. install-test: install.sh end to end (spec 8.3 Part D: no jq, curl | bash
# from a file:// URL in a KG project, the local form, the update path); temp HOME/KG_HOME/KG_BIN_DIR, hermetic PATH,
# fake claude/brew/npm, no network; three real builds in temp folders (minutes). serve-noproject-test: kg serve with
# no project (Part G) and kg setup's line; needs `npm run build`. D5 covers the release channel (KG_REF branch, tag, commit id,
# a missing ref, an old clone on main) and the install record; six real builds.
npx tsx scripts/install-test.ts
# Release channel: install-source-test (doctor's Installed from / Update available lines; A pure, B temp bare repo + a hanging
# fake git, C the built CLI, needs `npm run build`); release-test (scripts/release.sh on scratch repos with a bare remote).
npx tsx scripts/install-source-test.ts
npx tsx scripts/release-test.ts
npx tsx scripts/serve-noproject-test.ts

# PR flow (src/pr, module M10): settings, templates, parser, packets, evidence, linter. Source via tsx,
# scratch git repos in temp folders, no daemon, no Ollama. pr-lint (split in three files, helpers in `scripts/fixtures/pr-lint-helpers.ts`), pr-evidence, pr-change-table take minutes.
for t in pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal \
         pr-packet pr-evidence pr-lint pr-lint-extra pr-lint-proof pr-change-table pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime \
         pr-steps pr-runner pr-verdict pr-validate pr-feedback pr-skill; do npx tsx scripts/$t-test.ts; done
# The parallel suite runner marks PASS / FLAKY / REAL on scratch files (sets KG_SUITE_SKIP_BUILD): npx tsx scripts/run-suite-parallel-test.ts
# CI workflow + skip list contract (plain text checks of ../.github/workflows/kg-ci.yml and scripts/ci-skip.txt): npx tsx scripts/ci-workflow-test.ts
# kg pr feedback (A-C pure and CLI; D needs npm run build): npx tsx scripts/pr-feedback-test.ts
# --grounding and the kg-work skill (shape, line budget, names it uses): npx tsx scripts/pr-skill-test.ts

# Step beads (decision 6c0e065f, sub-project 4 part 0): ref form, placeholder embedding, sync plan (A, pure);
# issue_steps_sync (B), hidden from issue_list/ready/stale + listed by issue_show + the Epic cannot close while a step is open (C),
# import without embedding or relink (D). Temp KuzuDB, fake embedder, no Ollama, no daemon.
npx tsx scripts/step-beads-test.ts
# A step names its Epic: B5 and the links code kind / bead files fold a step into its Epic. Scratch repos.
npx tsx scripts/step-links-test.ts

# Bead as Epic, server side: the legacy issue_approval column (never written, KG decision 07a5a90c), its sync file, issue_create source,
# the 20,000 cap, MAX_EMBED_CHARS. Temp KuzuDB, fake embedder, no Ollama, no daemon.
npx tsx scripts/issue-approval-test.ts

# W3 goal from the Epic (kg pr new): goal-store decision (pure), src/pr/epic-goal.ts, kg pr new + kg prime
# through the CLI.
npx tsx scripts/goal-epic-test.ts

# Vector hits nearest first, also after updateChunk re-embeds a chunk and after reopen (knowle-plz7771):
# KuzuDB QUERY_VECTOR_INDEX returns node order, so both search methods add ORDER BY distance.
# Temp KuzuDB, no Ollama; argument `surreal` runs the SurrealDB backend.
npx tsx scripts/vector-reembed-test.ts

# Archived versions hidden everywhere (A), governing_rules in knowledge_query (B), the no-anchor warning on
# knowledge_store / life_store / decision_record (D, temp dist daemon + fake Ollama; run `npm run build` first).
# A and B: temp KuzuDB, fake embedder, no Ollama.
npx tsx scripts/governing-rules-test.ts

# Live-check findings (knowle-cwu6t2g): A `kg sync status` lists held conflicts, B PR dirty check ignores KG-owned files, D archives are never auto-link sources, E evolve writes nothing when the re-embedding fails. Temp KuzuDB / git repo, fake embedder, no Ollama.
npx tsx scripts/live-findings-test.ts
```

**Prerequisites**: Node.js >= 18, Ollama running (`ollama serve`), bge-m3 model (`ollama pull bge-m3`)

**IMPORTANT**: After making any code changes, run `bash install.sh` to sync the build to `~/.knowledge-graph/` (the user-scope install). The MCP server runs from `~/.knowledge-graph/src/dist/`, not from this project directory. Without syncing, Claude Code will still use the old code.

### CLI Commands

| Command | Description |
|---------|-------------|
| `serve[:PORT]` | Start MCP server (optionally on specific port, kills existing process if needed); with no project: zero tools and one instructions line, no exit |
| `stop` | Stop the running daemon for the current project |
| `init [--force] [--overwrite]` | Create `.knowledge-graph/` in the current directory, or catch an existing project up (no more "Already initialized"). Writes the `pr` section of `.knowledge-graph/settings.json` when missing (prints `wrote the pr section` or `pr section present`). Installs the protocol rule `.claude/rules/knowledge-graph.md`, the 9 flat skills, the hook scripts with `kg-run.sh` and their shared registrations in `.claude/settings.json`, and records the 12-hex version of each in `.knowledge-graph/installed.json`. One line per target (`added`/`updated`/`unchanged`/`kept: locally modified`/`removed legacy`/`not managed`), never overwrites a person's edit without `--overwrite`. Refuses to create a project, or to install anything, in `$HOME` without `--force` (`.claude/` there is user-global); `kg setup-hooks` and `kg setup-skills` also refuse outside a project (the message names `kg init`); refuses a project whose `kg_format` is newer or whose artifacts it cannot read (R9); in a linked worktree whose main checkout holds the project, `kg init`, `kg setup-hooks` and `kg setup-skills` are refused with one line naming the main checkout; raises an older project's `kg_format` to its own and prints `raised kg_format to N` (Gate D G1: an older kg's `kg init` would otherwise put its older artifacts back before the first daemon start raised it). Exit 1 only when the artifact list cannot be read or hook generation fails (no `jq`), after the project itself was created. A step of its own, before the registrations are judged, retires the consult gate (see **KG push**) |
| `serve-standalone` | Start daemon + dashboard without MCP (standalone browsing mode) |
| `setup` | Write default config + print the `claude mcp add --scope user` command |
| `doctor` | Check dependencies (Ollama, DB, Node, daemon, port); also the PR-flow launchers (`Launcher <runner>`, a missing one is a warning with its fix line), runners (`Runner <name>`), the F rules (F1-F4) and every setting whose layer is not the built-in default. Also a `PR flow` check once the flow is required (kg-work recorded): `ok` with a pr section, `fail` (`no pr section in .knowledge-graph/settings.json | fix: kg init`) without; nothing before that. It also reports each installed artifact as `ok` / `stale` / `modified` / `missing` (`Rule:`, `Hooks: N/N scripts installed`, `Skills: 9/9 installed`, `Hook registrations: ok, shared`) judged by content version against `installed.json`, plus `note:` lines (legacy nested skill copies, targets it does not manage); the hooks of both settings files are read. It also prints `Installed from:` (the ref and commit `install.sh` recorded in `.install-source.json`, `unknown` without a record, a warning for a local-form install) and, for a remote install of a branch, a 3-second `Update available:` warning when the branch moved on (silent on any failure; warnings never fail doctor) |
| `reset-db` | Delete the database (all chunks, edges, embeddings) |
| `uninstall` | Remove installed files, config, and MCP registration |
| `prime [--full]` | Output skill context for hook injection (SessionStart; recovers after compaction via source=compact). With `.claude/rules/knowledge-graph.md` installed it prints one header line per source (startup: `# Knowledge Graph active (protocol: .claude/rules/knowledge-graph.md)`; compact, resume and clear one line each; resume adds `Anchored on <ref>` for an open bead) and no static rules; without the rule it injects today's short rules block (~1K chars) plus `KG protocol rule missing: run kg init, then commit .claude/`. `--full` or `KG_PRIME_FULL=1` injects the full knowledge-graph-guide (~14K). On every source it prints `packets are local only but .gitignore lacks .knowledge-graph/packets/ | fix: kg init, then commit .gitignore` when `git check-ignore -q .knowledge-graph/packets/x` (500 ms) says the folder is not ignored (silent outside git or on a git error; never edits `.gitignore`). Also prints `Commits on this branch end with: Refs: <ref>` when the session has a `current_issue`; with an anchor and no goal it prints the ready goal_set call, with a goal for another bead the mismatch line, and the Refs line only while the anchored bead is open (sync folder). With a `pr` section it also adds the PR packet block (rule, branch, one line per slot); where the flow is required (kg-work recorded) the block is headed `## Work packet`, says `PR flow missing: run kg init` when there is no pr section and `no packet: open one before writing code (a branch, a bead, kg pr new)` on the target branch or a branch without a packet; with no anchored bead the packet's bead gives the `Refs:` line. With an anchored or packet bead it also prints `Files of <ref>: ...` (W2, from the commits whose `Refs:` names it, under `links.git_timeout_ms`) and `Full list: kg links <ref>`. With an anchor on a step bead it prints `Step <ref>: <T-id> <text> | serves ... | ready` or `| blocked by T-x (open)` (a local read of the packet's TODO.md, no daemon); with a full-mode packet on the branch and no step anchored, `Next ready step: <ref> <text> | anchor it: ...`. |
| `context` | Auto-query KG with user prompt (UserPromptSubmit hook); also re-injects the session goal when needed (first prompt, goal changed, context shrank or grew >= `KG_GOAL_REFRESH_TOKENS`=100k; `KG_GOAL_EVERY_TURN=1` = every prompt) |
| `promises [--json]` / `promises set <decision id> <bead ref>... \| none` | Open promises (decisions whose promised work is not done), read from the sync folder with no daemon; `set` gives a decision its work field through the daemon (`decision_set_work`; never starts one; needs a session id). Dispatched before the global parser, like `links`. See [Decision promises](#decision-promises) |
| `links <ref> \| --path P \| --commit SHA [--all] [--json] [--session ID]` | Related beads (links L2): the code kind by local git (blame of removed or changed lines, then rarity-weighted file history), the meaning kind, the stored links. `--path P` is different (consult-push R-1, `src/links/path-rank.ts`): one list per file of the beads whose non-sweep commits (at most `links.sweep_files` files) changed it (a `Refs:` trailer, or the ref in the message before `links.refs_only_since`; a step counts for its Epic; ticket keys unused), score = the bead's commits that changed the file / distinct files (after `links.ignore_paths`, written from the project folder) its non-sweep commits changed, printed with 3 decimals, ties by newer committer time then lower ref, no floor; works in a project in a subfolder of the repository, the path relative to the current folder or absolute; `no git history for <file>` / `no linked beads for <file>` when empty. Dispatched before the global parser; works without a daemon except the meaning kind |
| `links confirm <ref> <other> --relation fixes\|fixed_by\|related\|rejected [--by NAME] [--note TEXT] [--session ID]` | A person's link between two beads, terminal only (refused without a TTY), through a running daemon (`issue_relate`) |
| `session` | Machine-wide session dictionary: `list [--all]`/`show <id>`/`set <id> key=value...` (manual) + `audit` (PostToolUse hook) |
| `goal` | Per-session north star: `set`/`get`/`clear`/`list` (manual) + `bind`/`pre-edit`/`on-close`/`on-anchor` (hooks); `clear` archives |
| `pr <sub>` | Daemon-less PR-flow family (`src/pr/`, dispatched before the global argument parser): `setup [--check]` (writes the `pr` section and the ignore line; since U6 it copies no skill: `kg init` installs `kg-work`; `--check` verifies settings, launchers, the gate hook and the template set), `templates init\|check\|show [--json \| --short]` (`show --short` prints the short EPIC text without its title line, for the bead; the short pre-filled set is the folder named by the optional `set.json` key `short_dir`, one text per file, `<placeholders>` that P3 forces the agent to fill; `check` also reports T10, each short text passes the structure and id checks, and the T1 problems that made the loader drop the short texts: a broken short folder never makes the set unusable, it is one `info: short texts ignored` line), `epic check <ref> \| --file F`, `new <slug> --bead REF [--grounding used\|empty\|unavailable] [--short]` (refused with exit 2 on a branch equal to its target, D2; `rebind` likewise) (`--short` writes the short texts, title substituted, instead of skeletons; refused when the set has none) (when the set declares `account` it also writes `ACCOUNT.md` from the account text, title filled and one `<placeholder>` per section, not a skeleton, so P3 catches an unreplaced one) (`new` writes the session goal from the Epic, origin `epic`; there is no approval command, KG decision 07a5a90c: the person reviews EPIC + OUTPUT with the agent in chat; `--grounding` is what the generator skill found, spec 11.1), `feedback <file> [--mark KEYS] [--json] [--packet ID]` (reads a returned Validation file through the prompt's output roles, copies it to the packet's `validations/` with the hashes, lists the findings not yet marked with keys and ends with one ready `life_store` call each; exit 4 when it does not parse), `status`, `lint [--complete] [--packet ID] [--json]` (under `--complete` it also runs P2 and P3 on `ACCOUNT.md` when the set declares `account`, each line ending `fix: write the account in ACCOUNT.md (the written part of the PR body), then kg pr lint --complete`; plain lint never checks it; a packet without `ACCOUNT.md` gets it written from the template first, then reported unfilled; rules X1 and X2 read the Epic's `file:` and `test:` citations at the merge base of the change, at the head when the path is missing there, and the other packet files' at the head; the failure text ends with the revision it was read at), `gate [--packet ID \| --branch B] [--hook] [--json]` (`--packet-dir` is gone, knowle-xnzgw4r: a packet never leaves the developer's machine, so there is no folder for a CI to judge; the flag is an unknown option, exit 2), `stamp <SLOT>`, `rebind --branch B` (run as `kg pr rebind --branch B`: moves a packet to a renamed branch; there is no hotfix mode, so no `--full`/`--bypass`, and `kg pr new` has no `--hotfix`: every packet needs every file of the set, decision 311b346c; `effectiveModes` always returns `{ full }`, and a mode named in `set.json` or `pr.gate.modes` other than `full` is ignored with one `info: pr.gate.modes <mode> ignored` line shown by `kg pr templates check` and `kg pr setup --check`, never a template failure; an old `mode: 'hotfix'` packet opens as full with an info line), `export [--url URL] [--draft]` (records the change address, syncs the evidence file, runs the gate and records the hashes in `handed_over`; it writes no hand-over folder and no `ci/`: **a packet stays on the developer's machine**, knowle-xnzgw4r, so kg writes nothing for a packet outside `.knowledge-graph/state/pr/<id>/`, which `kg init` keeps out of git together with `.knowledge-graph/packets/` (the line `kg prime` checks with `git check-ignore`; the old tracked mirror, its restore and `pr.handover.dir` are gone, and a value left in a settings file gives one info line from `kg pr setup --check`); B5 does not judge a commit of KG data paths only; a ready export records the hand-over row in the session state, `state_set_context`, through a running daemon, else prints the call; U6b: it also renders the PR/MR body from the set's body file (`set.json` `pr_body`, `PR_BODY.md` + `PR_BODY.roles.json`: since set v3 the text is `{{account}}` (the account file without its title line), a `## Packet files` heading, `{{packet_files}}` and `{{files}}`; `{{bead}}`, `{{table}}`, `{{files_table}}` and `{{test_result}}` stay valid slots for a project set; the roles hold one `embeds` format per kind (image, video, text, link), `text_limit`, and for `packet_files` a `packet_block` (`{label}` `{fence}` `{content}`), a `packet_line` (`{label}` `{file}`), a `packet_labels` entry per file of the set (the Epic's may hold `{ref}`) and `github_limit` (65536)) into `state/pr/<id>/PR_BODY.md`, after writing the four packet copies into `state/pr/<id>/body/` (the Epic as the validation prompt reads it, OUTPUT and TODO as on disk, EVIDENCE with the test result limited to the records made at the current diff hash and each requirement cell cut to `[ID]` plus 60 characters), every part and copy cleaned of machine paths (`pathCleaner`: the git top folder -> `<repo>`, then the home folder -> `~`, then the temporary folder as given and resolved -> `$TMPDIR`, each only where a whole path starts, so `<home>2/x` stays); on GitHub and an unknown host each copy is one collapsed block (fence longer than any backtick run inside), on GitLab one list line and the `glab` command attaches the four copies; a GitHub or unknown-host body over `github_limit` prints `body: <n> characters, over the GitHub limit of 65536; largest part: <label> (<n> characters)` plus a fix line, no host command, exit 1 (the body file is still written; GitLab has no limit); a missing `ACCOUNT.md` is written first, with relative references `![<EV id> <label>](./evidence/<file>)` for images and videos, a collapsed `<details>` block for text (cut at `text_limit` characters, the sha256 of the full file shown, the fence longer than any backtick run inside) and a link for the rest, and prints `body: <path>` plus ONE host command taken from the pr remote URL (once packet.json holds a change address, from `--url`, it is the body-replacing command instead, with the address printed without URL credentials and no upload: `gh pr edit <url> --body-file`, `glab mr update <iid> --description-file`, both on an unknown host; knowle-jt539zw): github.com or a host in `pr.hosts.github` -> `gh pr create [--draft] --title .. --body-file .. --attach <image or video>...`; a gitlab host or `pr.hosts.gitlab` -> `glab mr create [--draft] --title .. --description-file .. --attach <the four copies> --attach <every file the body does not inline>...`; an unknown host -> both forms; all paths quoted, a warning for more than 50 files, an image over 10 MB or a video over 100 MB; the KG never calls the host (D12)), `diff-hash`, `evidence run\|manual\|attach\|retire\|sync` (`retire <record id> --reason TEXT` (knowle-jt539zw): a record of any kind (run, manual check, attached file) stops counting, with no undo (a wrong retire is fixed by a new proof); it is written to `retired/<id>.json` beside the run record, which is never changed (its id is a hash of its content, X3); `loadLedger` leaves it out of `records` and lists it in `retired`, so sync, row statuses, lint and the body ignore it and the test result shows `- retired:<id> by <who> at <when>: <reason>`; a missing reason, an unknown id and a second retire are refused with exit 2 and write nothing; lint rule P3 skips the indented output lines under a `- run:` line of the test result; lint prints `info: weak proof:` (never a violation, same exit code) for a direct row whose only current proofs are runs with empty captured output) (no `claim`: an old packet's claims get one info line from lint; U6b `attach --row IDS --steps "<replay steps>" [--packet ID] <file>`: any file (video, image, log, HAR, JSON, CSV, report), refused without `--row` or `--steps`, for a symlink, a folder or a missing file; the file is copied to the gitignored `state/pr/<id>/evidence/<sha8>-<name>` and a ledger record of kind `file` is written like a run (X3-hashed id, `file_name`, `file_kind` from the extension, `file_sha256`, `file_bytes`, `steps`, exit 0, the diff hash and dirty flag at attach time), so an attached file proves its rows exactly as a passing run does: W4 at `kg pr tick`, E2 and `evidence sync` count it, it is tied to the diff hash at attach time and goes stale with the next commit, a dirty tree records but never proves; X3 also checks the stored copy against its sha256 (a missing copy on another machine is an info line); the proof cell and the test-result line cite it as `attached:<id>` because `file:` is the citation syntax (X1); the evidence file's `## 2b. Evidence Files` section (role `evidence_files`, column roles `proof_row`, `file`, `kind`, `sha256`, `steps`) is a computed table `evidence sync` fills and E1 checks; an older project template without that section or without `pr_body` still works), `modules`, `validate [--packet ID] [--runner NAME] [--base REF] [--print-prompt FILE]` (runs the validation prompt through the runner, started by the per-machine launcher; writes `VALIDATION.md` and `verdict.json`), `todo sync [--packet ID] [--session ID]` (projects TODO.md into step beads through a running daemon, no approval needed; `lint` and `evidence sync` also run it, stderr only), `tick <T-id> [--undo] [--packet ID] [--session ID]` (flips one task checkbox under a per-packet lock, refused with exit 1 when W4 (a task serving an `evidence_required` item needs a passing, clean, current proof; staleness only at tick time and `--complete`) or W5 (a blocker, the lower phase or `(after T-x)`, is unticked) would fire; stores a snapshot `ticks[T-id] = {at, diff_hash, served}`; then syncs the steps and prints `ticked T-id`, no git command: the packet is never committed), `abandon [--packet ID] --reason TEXT [--session ID]` (drops the packet's steps and moves the folder to `state/pr-abandoned/`) and `abandon --epic REF --reason TEXT` (the way out when no `state/pr/<id>/` is on this machine: drops every open step of the Epic through `issue_steps_sync` with an empty list; the Epic-close refusal names it). Exit 0 ok, 1 rule violations, 2 usage / not adopted, 3 needs review, 4 template or tool failure. Nothing calls a git host, a model or the network |
| `settings show [--json]` | Layered settings (default, user, shared, local, `KG_SETTINGS`, flag) with the layer of each key; `set` / `unset` are deferred |
| `setup-hooks [--local]` | Install the KG hooks (requires `jq`): by default the shared form, `.claude/hooks/kg-*.sh` plus `kg-run.sh` and the registrations merged into the committed `.claude/settings.json`, with every KG registration moved out of `.claude/settings.local.json` (backup `.bak`); `--local` runs `scripts/setup-hooks.sh` as before into `.claude/settings.local.json` |
| `remove-hooks` | Remove KG enforcement hooks from current project (requires `jq`): cleans both settings files (wrapper registrations included) and deletes `kg-run.sh`; every remaining KG registration is removed and the hook and registration keys leave `installed.json`, so `kg doctor` says `missing` and `kg init` heals |
| `setup-skills` | Install the 9 KG skills flat at `.claude/skills/<name>/SKILL.md` (`kg-work` among them); a legacy nested copy `.claude/skills/knowledge-graph/<name>/SKILL.md` is removed when it equals a shipped version or one listed in `previous` in `artifacts.json` |
| `remove-skills` | Remove the KG skills from the current project |
| (PR gate hook) | `kg-pr-gate.sh` (PreToolUse, matcher Bash) is installed by `setup-hooks`, removed by `remove-hooks`, and counted by `kg doctor`; it is silent without a `pr` section unless the flow is required (`flowRequired`: installed.json records the kg-work skill), in which case a command that opens, readies, pushes or commits exits 2 with `PR flow missing: run kg init`; with the flow required it also judges `git commit` (U5c, owner ruling 2026-12-11, KG decision f647c429, replacing the S6 push block: pushes are no longer judged except by S3): the paths the commit would record (the staged ones; with `-a` also the tracked modified ones; with pathspecs only those unless `-i`; with `--amend` also HEAD's) are read with git, and a commit whose paths are all KG-owned passes on any branch (`KG_DATA_PATHS`, everything under `.knowledge-graph/`, the artifact targets of `artifacts.json` with the `kg-*` hooks, `.claude/settings.json` and `.gitignore`: `kgOwnedPath` in `src/pr/gate.ts`); any other commit needs a packet on the current branch (the working folder; an old tracked folder is never restored) whose bead's Epic, output contract and task file have no K2, P1, P2 or P3 violation, else it is blocked with `commit: <branch> has no packet | fix: load the kg-work skill (branch, bead, Epic reviewed by the person, kg pr new <slug> --bead <ref>) before committing code` or `commit: fill the Epic, output contract and task file first (<rule ids>) | fix: kg pr lint` plus the first five violations (a detached HEAD blocks code commits; so does the target branch, D2: a packet never lives on its own target branch, so right after the detached-HEAD check a code commit on `pr.target_branch` is blocked before any packet lookup, and a packet bound to a branch equal to its own target (an old one) blocks the same way, with `commit: <branch> is the target branch | fix: git switch -c <type>/<slug>, then load the kg-work skill (bead, Epic reviewed by the person, kg pr new), or move an existing packet with kg pr rebind --branch <that branch>`; `kg pr new` and `kg pr rebind` refuse such a branch up front with exit 2 and `kg pr new: <branch> is the target branch | fix: ...` / `kg pr rebind: <branch> is the target branch | fix: ...`, all four sites sharing `isTargetBranch` in `src/pr/packet-store.ts`: a target is the `pr.target_branch` setting or the packet's own (the given `--target`);  `KG_PR_GATE_SKIP="<reason>"` bypasses and is recorded like for the other actions; a commit after `git add`/`rm`/`mv`/`apply`/`stash`/`checkout` on the same line is judged on the work tree against HEAD plus untracked files, limited to the add's pathspecs; KG-data-only commits pass before the `PR flow missing` block; `--dry-run` is not judged and `--pathspec-from-file` counts like `-a`; the shell prefilter of `kg-pr-gate.sh` also starts kg for `git commit` (KG_FORMAT 5); a nested repository, an unreadable packet folder, a linked worktree whose branch has no packet (the main worktree's `state/pr` is looked at too), a 2 s read timeout and any git error open with a `not gated` line; an ambiguous branch still blocks; commits of adoption files (`.knowledge-graph/settings.json`, `installed.json`, `.claude/**`) on the target branch are blocked too, by design; known holes: `cherry-pick`, `revert`, `am` and git aliases are not judged, `merge` and `rebase --continue` are accepted; another repository, a non-git folder, an unreadable bead or any git error opens with a `not gated` line); exit 2 blocks, any other code lets the command run, an internal error fails open; `gh pr create --help` / `-h` and `glab mr create --help` (a standalone help word, not the value of another flag) are not an open |
| `import-memory-bank <path>` | Import a flat-file memory-bank (`decisionLog.md`) into the KG as `decision` chunks |

### CLI Options

| Option | Description |
|--------|-------------|
| `--storage <backend>` | Storage backend: `kuzu` or `surreal` (default: kuzu) |
| `--db-path <path>` | Override database path |
| `--ollama-url <url>` | Ollama API endpoint |
| `--ollama-model <name>` | Embedding model name |
| `--force, -f` | Allow `kg init` to create a nested project, or one in your home folder |
| `--overwrite` | `kg init`: replace locally modified KG artifacts (own flag, not implied by `--force`) |
| `--local` | `kg setup-hooks`: register in `.claude/settings.local.json` (not shared) |
| `--keep-data` | Keep database on uninstall |
| `--help, -h` | Print help text |
| `--version, -v` | Print version |

## Architecture

### Operating Mode

The server requires a `.knowledge-graph/` directory (created by `kg init`). A background daemon owns the database. The MCP client is a thin proxy that forwards tool calls over HTTP. If no project is found (the start folder or a parent up to the first `.git`, see `discoverProject` below), the server answers the MCP handshake with zero tools and one neutral line of instructions (`knowledge-graph: no KG project in <folder>; KG tools are off here.`; the `run kg init there to create one` hint goes to stderr only, so it never reaches the model) and stays up until the client closes stdin (`serveNoProject` in `src/client.ts`), because `install.sh` registers the server at user scope and Claude Code starts it in every repository.

```
Claude Code ←stdio MCP→ client.ts ←HTTP JSON-RPC→ daemon.ts ←→ KuzuDB/SurrealDB
                                                       ↕
                                                  Dashboard (HTTP + SSE)
```

### Component Overview

```
CLI (cli.ts) → discover project → ensureDaemon() → clientMain()
                                        ↓
  daemon-manager.ts  → ensures daemon is running, spawns if needed
  daemon.ts          → HTTP server, owns DB lock, hosts dashboard
  client.ts          → stdio MCP proxy, forwards tool calls to daemon; self-heals (respawn+retry) on daemon death
  http-utils.ts      → shared localhost CORS/origin checks, body reading, HTTP request errors
  version.ts         → reads runtime version from package.json
  rpc.ts             → JSON-RPC 2.0 request/response utilities
  core.ts            → creates and wires engine components (used by daemon)
  project.ts         → per-project .knowledge-graph/ management, discovery, registry
  engine/embedder.ts → Ollama bge-m3, SHA256-keyed LRU cache, retry-with-backoff on transient failures
  engine/retriever.ts → hybrid search: vector + keyword + graph + confidence boost
  engine/linker.ts    → auto-link by vector similarity, match suggested_relations
  engine/confidence.ts → confirmation/refutation formulas, temporal decay
  storage/interface.ts → IStorage abstraction + backend factory
  storage/kuzu.ts     → KuzuDB backend (HNSW vector index, cosine, 1024 dims)
  storage/surreal.ts  → SurrealDB backend (embedded mode via @surrealdb/node)
  tools/*.ts          → 8 tool handlers
  pr/*.ts             → PR flow (module M10): daemon-less `kg pr` / `kg settings`, no calls to a host or model
  dashboard/          → HTTP + SSE for real-time pipeline visualization
```

### Daemon Architecture (`daemon.ts`)

- Spawned by `daemon-manager.ts` via `child_process.fork()` with `detached: true`
- Requires 3 env vars: `KG_DAEMON_CONFIG` (JSON config), `KG_PROJECT_DIR` (`.knowledge-graph/` path), `KG_PROJECT_ID` (project identifier). Also reads `KG_IDLE_TIMEOUT_MS` (default 300000) and `KG_PORT_RANGE_START` (default 0 = auto-assign, or overridden by `kg serve:PORT`).
- Owns the database lock — only one daemon per project
- Serves JSON-RPC over HTTP on `127.0.0.1` (auto-assigned port)
- Applies localhost-only browser origin checks (`127.0.0.1`, `localhost`, `::1`) across daemon and dashboard HTTP routes
- Enforces a shared 1 MB POST body limit via `src/http-utils.ts`
- Writes port to `.knowledge-graph/daemon.port`, PID to `daemon.pid`
- **Startup sync delta import runs AFTER listen**, inside the RPC mutex (it used to run before listen and took 48-127s on ~3000 sync files, so clients hit the 15s spawn timeout). RPCs arriving meanwhile queue behind it; `/health` reports `startup_import: pending|running|done`
- **Shutdown drains**: `/health` reports `status: 'shutting_down'`, new/queued RPCs are refused with "Daemon is shutting down" (client revives + retries), and storage closes only after the in-flight RPC finishes (≤10s). The auto-exporter is flushed and destroyed AFTER that drain (`drainAndFlush`), never before: a handler finishing later would queue its export into a destroyed exporter and the next import would delete the chunk; `ensureDaemon()` never adopts a shutting-down daemon — it waits for the pid to exit, then spawns
- **Import gate ignores own exports**: `checkForNewerSyncFiles` (startup + the 30s-cooldown auto-import) skips files whose mtime matches the self-write ledger (`manifest.json` → `self_writes`, per machine, reset by every import; `src/sync/self-writes.ts`). Without it the AutoExporter's own writes triggered a full ~60s importAll on every restart. A pulled new/modified file, or a subdir mtime change (pulled deletion), still triggers. Every mutating RPC (`MUTATING_METHODS` in `src/daemon.ts`) runs `importPulled` first with no cooldown (R2), so a write never lands on a database that is behind the pulled files. `importAll` also keys a sync file with no `sync_id` field by its filename and recomputes `content_hash` from content (a hand-written file once produced 2783 duplicate chunks).
- **Import never treats "unreadable" or "not exported yet" as "deleted by a teammate"** (delete-by-absence is only for truly absent files): every `chunks/*.json` filename counts as present even if it fails to parse or has no content, and a file that fails to parse (git conflict markers, truncated write) skips the whole chunk delete pass. Every `importAll` in the daemon goes through `importAllFlushed` (flush pending exports first). The debounced AutoExporter flush runs under the RPC mutex. Before any export write the exporter calls `importIfNewer` (`beforeWrite` hook, gate ignoring the 30s cooldown; chunks about to be exported are protected from the delete pass) so files pulled by git but not yet imported are never overwritten, and the edge refresh never erases pulled edges. `knowledge_evolve` queues export of the archive chunk (`superseded_id`) and an edge refresh alongside the evolved chunk (`queueEvolveExports`). Tests: `scripts/sync-dataloss-test.ts`
- **Sync keeps both sides (team readiness 2)**: the import decides by content, never by time. A per-database base map (`<dbPath>.synced.json`, `src/sync/sync-base.ts`) holds, per `sync_id`, a hash of the chunk's projection (the sync file minus `updated_at`, `version` and the merge fields) as of the last import or export. `decide(db, file, base)`: equal -> in sync; file equals base -> local-only change, kept and re-exported by the import (covers a lost pending export); database equals base -> take the file (lifecycle travels like any field, R1); otherwise a conflict, which is held, never overwritten. `attachment_refs` merge by union, `blocked_by` three-way against the base, `bead_links` latest-wins; a merged value is re-exported when it differs from the file as a set (order is not content); the base records a chunk as synced only after its file holds it. `.knowledge-graph/sync/.conflicts.json` entries are `{sync_id, kind: edit|delete, fields, local_updated, remote_updated, detected_at}`; `kg sync resolve <exact-id-or-prefix-of-8+-chars> keep-local|accept-remote` runs `resolveConflict` (`src/sync/import.ts`). A file that vanishes under a local change is a `delete` conflict (an unchanged exported chunk whose file vanishes is deleted). One write helper, `exportChunkToFile` (`src/sync/export.ts`), never writes over git conflict markers (R4, listed in `.status.json` `git_conflict`), skips a write whose canonical content is unchanged (R5) and honours the format guard (R9); `syncEdgeFiles` writes only missing edge files and removes one only when an endpoint's chunk file is gone (R6); `kg sync export` imports what was pulled first and skips chunks held in `.conflicts.json`. A missing manifest means "never imported" (R7: `importPulled` imports before the first read or write). `kg_format` in the committed `config.json` and `KG_FORMAT` in `src/version.ts` (`src/sync/kg-format.ts`) stop an older kg from writing into a newer project (`export_refused` in `.status.json`; `kg init` refuses); fields a kg does not know travel in the `sync_extra` chunk column. `src/sync/status.ts` owns `.status.json` (deleted when it reports nothing; every field is filled: `git_conflict` and `export_refused` by the write helper, `export_failed` by the auto-exporter, `import_deferred` and `import_failed` by the importer; each writer replaces only its own fields; written via temp file + rename) and doctor's tracked-manifest line (`manifestTrackedLine`). Tests: `scripts/sync-rules-test.ts`, `scripts/sync-base-test.ts`, `scripts/sync-daemon-test.ts`, `scripts/team-sync-test.ts`
- **Sync problems are visible (team readiness 3)**: a chunk write that throws stays queued (no timer; retried by the next flush: a KG write, an import's flush, `kg sync import`, or `requeueFailed` at the next start) and is listed in `sync/.status.json` `export_failed` (`sync_id`, `error`, `since`, `attempts`) instead of being dropped; at shutdown `drainAndFlush` records what is still queued (not chunks held by `.conflicts.json` or `import_deferred`) and the next start re-queues it. R8: an embedding failure during an import (`embedOrDefer`) defers that chunk (not created, not updated, not deleted, not exported; after the first failure the rest of the run defers without calling Ollama), lists it in `import_deferred` and `ImportResult.deferred`, and the import still stamps `last_import_at`. `DeferredRetry` (`DEFERRED_RETRY_MS` = 30 s; a deferring import counts as an attempt) calls `retryDeferred`, which re-reads only the deferred files plus the edge files; before embedding anything it probes Ollama once (`ollamaProbe`: POST `<ollama url>/api/embed` with the configured model and the input `ping`, 5 s timeout, ok = HTTP 2xx with an `embeddings` array; injectable; `GET /api/tags` is not enough, an old server after a brew upgrade answers it while `/api/embed` hangs), and a failed probe skips the round (counts as an attempt, nothing embedded). The retry itself embeds with one attempt (`embed(text, {attempts: 1})`), so a hung Ollama costs at most ~5 s per interval under the RPC mutex, not 3 x 60 s. The retry runs only inside the import before a KG call (`autoImportIfStale`), so a deferred chunk is retried at the next KG call, at most every 30 s (`KG_DEFERRED_RETRY_MS` overrides the interval); a listed id whose file name differs from its `sync_id` is found by scanning `chunks/`. A local delete of a chunk whose sync_id is held (conflict or deferral) stays queued and leaves the pulled file alone. `resolveConflict` accept-remote does not defer (a person's command fails loudly). An import or retry that throws is recorded as `import_failed` and cleared by the next one that finishes. The prompt hook `kg-sync-conflict-check.sh` prints non-blocking "KG sync problem: ..." lines from the status file (no daemon call) and `kg sync status` prints the same facts, plus the chunks held in `sync/.conflicts.json` (`formatConflictLines`: sync_id prefix, kind, fields, the ready `kg sync resolve <id> keep-local|accept-remote` line). `readStatus` judges `git_conflict` when it reads: a listed file with no `<<<<<<<` marker line left (or gone) drops out at once, without waiting for an import (TR6 P5; the hook already greps the markers live). Tests: `scripts/sync-visible-test.ts`, `scripts/sync-defer-test.ts`, `scripts/team-sync-visible-test.ts`, `scripts/sync-visible-daemon-test.ts`
- **Chunk-id prefixes**: every RPC param that holds a chunk id (`tools/chunk-id.ts` `CHUNK_ID_PARAMS`) accepts a unique prefix of ≥8 hex chars, resolved to the full id before the handler runs; an ambiguous prefix is a `validation` error listing the candidates
- Hosts dashboard on same HTTP server (delegates non-RPC routes)
- Client tracking: `/rpc/connect` (`{session_id, pid}`) registers, `/rpc/disconnect` removes; a reaper (every 60s, `KG_SESSION_REAP_MS`) drops sessions whose pid is gone — clients usually die without a disconnect, which inflated `clients` and blocked idle shutdown. The client also disconnects on SIGHUP and stdin end/close, not only SIGTERM. **F6**: the MCP client sends `client_pid` on every proxied call; a call whose `client_session_id` the daemon does not track (the daemon restarted, so the client never reconnects) and that carries a live pid registers it and stops the idle timer, as `/rpc/connect` does; a call with no pid (CLI, hooks), a dead pid or an already tracked session registers nothing (a tracked one only updates `lastSeen`). Test: `scripts/daemon-integration-test.ts` Test 9b
- Idle timer starts immediately on startup (before any client connects); reset on `/rpc/connect`, restarted on `/rpc/disconnect` when no clients remain. **A fire is ignored while `startup_import` is not `done`** (a fresh clone's first import takes minutes; it used to shut the daemon down mid-import, "Storage is closing"), and the import's `finally` restarts the timer when no client is connected, so the normal rule applies once the import is done (TR6 P1). Test: `scripts/sync-idle-daemon-test.ts` (needs `npm run build`; stretches the import with `KG_TEST_STARTUP_IMPORT_DELAY_MS`)
- Auto-shutdown after idle timeout (default 300s, configurable per project via `daemon.idle_timeout_ms`)
- **Port Management**: When invoked with `kg serve:PORT`, the CLI automatically kills any existing process on that port using `lsof` before starting the daemon. This allows quick port reassignment without manual cleanup.
- Health endpoint: `GET /health` returns `{ status, project_id, clients, uptime_ms }`
- Graceful shutdown via `/rpc/shutdown` or SIGTERM/SIGINT. `/rpc/shutdown` takes an optional JSON body: while any client is registered and the body lacks `force: true` it answers HTTP 409 (`{ok:false, error, clients}`) and keeps running; `kg stop` sends `force: true` (F1 of the concurrency design: one session exiting must not kill the daemon the others share)

### Daemon Manager (`daemon-manager.ts`)

`ensureDaemon()` handles daemon lifecycle:
1. Check `daemon.port` file → health check existing daemon (verifies `status === 'ok'` AND `project_id` matches current project)
2. Check `daemon.pid` file → detect zombie processes
3. If no valid daemon → `fork()` new daemon, poll for `daemon.port` file (15s timeout)

### Client Proxy (`client.ts`)

- Speaks MCP protocol (stdio) to Claude Code
- Forwards all tool calls to daemon via HTTP `POST /rpc`
- **Self-healing**: `daemonUrl` is mutable. When an RPC's `fetch` fails at the transport layer (daemon dead from idle-timeout / `kg stop` / crash), `rpcCall` throws a `DaemonUnreachableError`; the `callWithRevive` wrapper then runs `ensureDaemon()` (respawn + rediscover), re-registers the session via `/rpc/connect`, and retries the RPC **once**. A well-formed JSON-RPC error (validation, unknown method) is a real caller failure and propagates immediately — it does NOT trigger a revive. This removes the old failure mode where a dead daemon forced a manual MCP reconnect. Re-registering on revive is essential: without it the fresh daemon would count `clients=0` and idle-shut-down again.
- On `SIGINT`, `SIGTERM`, `SIGHUP` or stdin end (Claude Code exit; it stops stdio MCP servers with SIGINT on every normal exit): disconnects via `/rpc/disconnect`, preserves the daemon for other sessions. The client never calls `/rpc/shutdown`; only `kg stop` does, with `force: true`

### Project System (`project.ts`)

Per-project knowledge graphs via `.knowledge-graph/` directories:

```
.knowledge-graph/
├── config.json        # Project ID, name, daemon settings
├── data/knowledge     # Database files (gitignored)
├── daemon.port        # Running daemon port (gitignored)
└── daemon.pid         # Running daemon PID (gitignored)
```

Shared artifacts, committed with the project (`kg init` writes them, `kg doctor` judges them):

- `.knowledge-graph/installed.json` — `{"artifacts": {"<target>": "<12 hex>"}}`, sorted keys, the first 12 hex of the sha256 of each installed target's content; rewritten only when a value changed.
- `.claude/rules/knowledge-graph.md` (the protocol rule, "kg protocol v1"), `.claude/skills/<the 9>/SKILL.md`, `.claude/hooks/kg-*.sh` with the `kg-run.sh` wrapper (extends `PATH`, `KG_RUN_EXTRA_PATH` overrides; tests set it empty). A KG hook that already sits in `.claude/settings.json` keeps its object (`timeout`, `async`, ...), a registration moved out of the local file keeps its extras, and a person's own `kg-*.sh` registration moves to the shared file as it is (backup `.bak`, or `.bak.<timestamp>` when one exists). The plan gate exits 0 with one stderr line (`kg not installed: KG gates skipped`) when kg is not on the `kg-run.sh` PATH, so a committed hook never blocks a teammate without kg, and the KG registrations in the committed `.claude/settings.json` (`"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh <args>`).
- The artifact list is `artifacts.json` in the package root of the running build (the folder above `dist/`; `KG_ARTIFACTS_DIR` overrides it, tests only), with the sources under `rules/`, `skills/` and `scripts/setup-hooks.sh`; each skill entry lists its earlier versions in `previous`. `src/artifacts.ts` is the installer. `ARTIFACTS_HASH` in `src/version.ts` pins the shipped set beside `KG_FORMAT`: change any artifact source and raise both (Part E2 of `scripts/team-onboarding-test.ts` fails otherwise).
- **Hook markers are keyed by actor** (concurrency C1): the generated hooks keep per-edit state in `$TMPDIR/claude-kg-hooks-<uid>/kg-<name>-<key>`, where `<key>` is `kg_marker_key` in the generated `kg-lib.sh`: `session_id`, plus `-<agent_id>` when the hook input carries an `agent_id` (an in-process subagent; the lead has none). A subagent's marks therefore never clear or open the lead's. `kg-session-end-cleanup.sh` runs on three events: `SubagentStop` removes that agent's markers, `SessionEnd` removes the session's and every actor's (`kg-*-<sid>-*`), `SessionStart` `startup|resume` does the same wipe (`clear` keeps theirs; `compact` removes only `kg-pushed-<sid>*`, the record of the KG block shown before an edit). A hook with no `session_id` or no `kg-lib.sh` fails open. The Stop nudge reads the lead's markers only. Activity-log lines carry no `agent_id`, so its research count still includes subagent calls. Test: `partActor` in `scripts/workflow-hooks-test.ts`. A sibling hook, `kg-tag-actor.sh` (PreToolUse on the nine actor-keyed KG tools, F3), puts the subagent's `agent_id` into the tool input so the anchor and focus trail are per actor (see Session-State Subsystem); it is also removed by `remove-hooks.sh`.
- A target with no record in `installed.json`: equal to the shipped content is `ok`; different is `stale` for hook scripts and registrations, `modified` for the rule and skills. The retired skill `kg-pr-flow` (replaced by `kg-work`, U6) is not listed: `kg init` removes `.claude/skills/kg-pr-flow/SKILL.md` when it equals a version that shipped (`RETIRED_PR_SKILL_VERSIONS` in `src/artifacts.ts`), else keeps it (`kept legacy`); `kg doctor` notes it.

- `discoverProject(startDir)`: walks up from `startDir` to the nearest folder holding `.knowledge-graph/config.json`; stops after the first folder holding `.git` (folder or file) or at `/`, so a repository never borrows another repository's KG; an unparseable config ends the walk with no project. `ProjectInfo.projectDir` is always the folder that holds `.knowledge-graph/`. **Linked worktree (worktree-shared KG, knowle-ftsge71)**: after the walk, `discoverProject` goes up from the project it found to the first `.git`; when that `.git` is a file `gitdir: <X>` and `<X>/commondir` exists (a linked worktree; a submodule has none) and the common git folder is named `.git` (a bare repository's is not), the main checkout is its parent, and when the main checkout holds a parseable `.knowledge-graph/config.json` at the same path relative to the repository top, THAT is the project (`projectDir`, `kgDir`, database, daemon files, settings, templates, packets, goals): one daemon, one database, nothing written into the worktree's own `.knowledge-graph/`. Files only, no git process; an unreadable `.git` file or `commondir`, or a main checkout with no project there, gives today's result (the worktree's own project). `ProjectInfo.workDir` is the project folder inside the checkout the command started in (equal to `projectDir` in the main checkout; `mainCheckout` is set when mapped) and EVERY git question uses it (branch, packet lookup by branch, diff hash and dirty check, lint, evidence runs, the commit gate, the no-packet nudge, `kg links --path`, the pre-edit KG push, bead files in `issue_show` and `kg prime`, the session record's branch); a file path is judged relative to `workDir`, so a file of the main checkout is outside a worktree session's work folder. A newer main `kg_format` refuses every command and `kg serve` in the worktree (`main checkout <path> holds kg_format N, this kg knows M | fix: re-run the installer`; an older one is raised in the main checkout as today), and `kg init`, `kg setup-hooks` and `kg setup-skills` there are refused with one line naming the main checkout (`src/cli.ts`, before the dispatch; `worktreeFormatRefusal`, `worktreeWriteRefusal` in `src/project.ts`). Tests: `scripts/project-root-test.ts` (worktree cases), `scripts/worktree-kg-test.ts` One rule everywhere: every CLI command, `kg serve` (the MCP server, which now starts from any subfolder of a project instead of failing with "Connection closed"), and the generated hooks' `kg_find_dir` (`.claude/hooks/kg-lib.sh`, written by `setup-hooks.sh`). CLI discovery starts at `$CLAUDE_PROJECT_DIR` when set (hook processes), else the current folder; shell hooks the same. Hooks, settings, skills and the session `project_dir` use the project root. Hooks registered in `.claude/settings*.json` still load only for sessions started at the project root (Claude Code's rule); `kg doctor` from a subfolder says so. Test: `scripts/project-root-test.ts`
- `initProject()`: creates `.knowledge-graph/` with config, data dir, appends to `.gitignore`
- `ensureGitignoreEntries()`: writes the per-machine paths (data, cache, logs, state, `daemon.*`, `activity.log*`, `audit.log`, `sync/manifest.json`, `sync/.conflicts.json`, `sync/.status.json`, `sync/.status.json.tmp`, `settings.local.json`, `packets/`: packets stay on the developer's machine, knowle-xnzgw4r) to the project's own `.gitignore` when the project is inside a git work tree, at `kg init` and at every `kg init` catch-up (missing lines only) — `.git` in the project folder or any parent, as a folder or a file (subfolder of a repo, submodule, linked worktree). Test: `scripts/init-gitignore-test.ts`
- Global registry at `~/.knowledge-graph/registry.json` tracks all known projects, **keyed by the resolved project folder** (F7; the id lives in the entry; `resolveProjectById` and `updateLastAccessed` search by id; an old file keyed by project id is re-keyed on read and rewritten on the next write; a missing or unparseable file reads as empty; an entry for a folder that no longer exists is kept). Every write is a read-modify-write under an exclusive lock file `registry.json.lock` (a stale one, over 10 s old, is taken over; a command never waits more than 5 s) and goes through a temp file named by pid plus a rename, so two kg processes leave it parseable with one entry per folder. Test: `scripts/registry-test.ts`
- Nested project prevention: `init` refuses a target inside another project of the same repository (`discoverProject` from the target's parent, so it stops at the first `.git`); a target holding its own `.git` (repository, submodule, worktree), or whose nearest project lies above its repository root, is allowed; `--force` overrides

### Critical Implementation Details

- **Never use `console.log`** — corrupts JSON-RPC stdio. Use `log()` from `types.ts` (writes to `console.error`).
- **No batch store** — all stores are single-chunk to ensure dedup feedback is processed per-chunk.
- **CLI auto-kills stale processes** during `reset-db` (checks via `ps`, only kills `node cli.js serve` processes). The `serve` and `serve-standalone` commands call `ensureDaemon()` from `cli.ts`; after the daemon URL is resolved, `client.ts` runs as the stdio proxy.
- **Storage abstraction** — All storage access goes through `IStorage` interface (`storage/interface.ts`). Backend is selected by `createStorage(backend, dbPath)` factory. Tool handlers and engine components are backend-agnostic.

### Response Envelope (unified, client-side)

Every tool response is wrapped in a **unified envelope** at a single chokepoint — `proxyTool` in `client.ts` — so the MCP consumer (Claude) reads one shape and can classify failures without string-matching:

```jsonc
// success — every tool
{ "ok": true, "data": <tool payload, unchanged; null if the tool returns void> }

// error — every tool
{ "ok": false, "error": { "code": "not_found", "message": "<original message>", "retryable": false, "hint": "<static, per-code>" } }
```

The envelope lives **only inside the MCP `text` content**. The daemon `/rpc` contract and all handlers are untouched — this is client-side, at the MCP boundary, and does NOT change the internal JSON-RPC shape (`body.result`) that CLI hooks and tests read. On the error path `isError: true` stays (MCP standard); the `{ok:false}` sits inside the text.

**Error codes** (`classifyError`, ordered — first match wins):

| code | retryable | when |
|---|---|---|
| `daemon_unreachable` | true | `DaemonUnreachableError` — transport hop failed, or the daemon answered "Daemon is shutting down" / "Storage is closing", or the revive itself failed ("Daemon startup timed out"); self-heal already retried once |
| `version_conflict` | true | optimistic-concurrency `expected_version` mismatch — re-read, then retry |
| `ollama_failed` | true | embedding backend down/5xx (checked **before** `not_found` — embedder throws "Model … not found. Run: ollama pull") |
| `not_found` | false | target id/ref does not exist |
| `validation` | false | caller-fixable precondition/arg error (Cannot promote/delete/link, requires …, across layers, ambiguous chunk-id prefix, …) |
| `internal` | false | anything unrecognized — do not blindly retry |

**Two boundary limits Claude must know** (cannot be fixed in code — they are architectural):

1. **Zod-validation errors bypass the envelope.** The MCP SDK validates tool params *before* the `proxyTool` callback runs, so a wrong-type argument yields an SDK error whose text does NOT parse as `{ok:...}`. Treat any `isError:true` whose text is not a `{ok:false}` envelope as a **validation** failure (fix the params) — do not over-trust a missing `retryable`.
2. **The envelope unifies only the outer wrapper.** `data` still differs per tool (bare array vs `{results,total}` vs `{latest,trail}`). The big win is on the error path; success shape is not unified. Also `ok:true` does NOT guarantee a mutation — `data.duplicate_of` (store dedup no-op) and `data.warnings` (advisory) still appear on success, so read them.

Do **not** register an `outputSchema` for these tools — it would force `structuredContent` onto every success path and break the text-only envelope. `classifyError`/`wrapSuccess`/`wrapError` are pure exported functions (tested by `scripts/envelope-test.ts` without a daemon).

### Session-State Subsystem

Alongside the durable knowledge graph, the daemon runs a **session-state subsystem** for volatile working memory — "what am I doing right now / where did I leave off". This is a third content boundary, distinct from both domain knowledge (`Chunk`) and operational learnings (`life:*` chunks): session state is transient per-work-session scratch, not a durable truth.

- **Storage** — a separate `SessionState` node table (KuzuDB) / `session_state` SCHEMAFULL table (SurrealDB). **No embedding, no vector index** — it is never semantically searched, so writes use cheap in-place `SET` instead of the delete+recreate workaround `Chunk` needs. It is **local-only**: not embedded, not surfaced in `knowledge_query`, and NOT included in the sync/export path (working memory does not sync between machines).
- **4-artifact taxonomy** (`artifact_type`): `active_context` (append-only focus trail), `plan` (immutable versioned clones of `.md` plan files), `task` (status ledger: pending/in_progress/blocked/done/deferred + `blocked_by`), and `event` (compaction summary snapshots). A **checkpoint** is *derived*, not stored — `state_checkpoint`/`state_resume` fold the live artifacts into a resume packet on demand.
- **Decisions live in `Chunk`, not here** — `decision_record` writes a durable, queryable `decision` chunk (dedup bypassed, optional `SUPERSEDES` lineage). Only the volatile artifacts above live in `SessionState`.
- **Session identity + registry** — the client mints a per-process `session_id` (UUID) on startup and threads it into every RPC (a caller-supplied `session_id` wins, e.g. `''` to span all project sessions). The daemon keeps an **in-memory** registry keyed on `session_id` (`connectedAt`/`lastSeen`), populated on `/rpc/connect` and reported by `state_sessions` and `GET /health`'s `sessions[]`. The registry is not persisted — a client restart is a new session.
- **Anchor and focus trail per actor (F3, C2)** — `state_set_context` rows are keyed by the ACTOR, not the root: `actorBase(session)` (`session-store.ts`: the session's own id when its dictionary record has `parent_id`, i.e. a pane teammate; else `resolveRoot`, so the lead and its `/clear` chain share one actor) plus `/<agent_id>` for an in-process subagent. The lead's actor equals its root, so legacy rows and an old client or the CLI (no `actor_id`) behave as before. The client sends `actor_id` (and `root_session_id`) on every proxied call; the daemon's actor is `params.actor_id || params.session_id`, the row keeps its root in the `root_id` column (guarded migration in both backends; local, never synced). `agent_id` reaches the tool only through the generated PreToolUse hook `kg-tag-actor.sh` (matcher: the nine actor tools, `ACTOR_TOOLS` in `client.ts`): it adds the subagent's `agent_id` via `hookSpecificOutput.updatedInput`, never a `permissionDecision` (that would auto-approve every KG call), and strips a forged `agent_id` from a caller that has none; the client declares `agent_id` in the schema of those nine tools only. The five anchor readers (`knowledge_store`, `life_store`, `decision_record`, `issue_close`, `issue_related`; `issue_create` is not one) use `resolveAnchor`: the actor's own marker, else the root's, unless the actor cleared its own (an explicit empty marker blocks the fallback). `issue_close` clears under the owner of the marker it matched. `state_get_context` defaults to the actor's trail and falls back to the root's when the actor has none; `state_checkpoint` reads the actor's context but the root's tasks and plans. Tasks, plans and the goal stay root-owned. `kg prime`'s `Refs:` line reads the session's actor base first, then the root. Test: `scripts/actor-state-test.ts`. A pane teammate ignores an `agent_id` on its call (its actor stays its own id), and `state_get_context` falls back to the root's trail only when the caller reads its own actor trail, never for an explicitly named foreign session. **Known limits**: (1) in Claude Code's auto permission mode a hook that returns `updatedInput` without a `permissionDecision` may get the call denied once ("a hook changed this call's input after auto mode reviewed it"); the subagent's retry then runs untagged and falls back to the root's anchor (today's behaviour). Do not add `permissionDecision` to fix it: it would auto-approve every KG call. (2) A pane teammate after `/clear` resolves to the lead's root (its successor record carries only `continues_id`, no `parent_id`), so it shares the lead's anchor until `parent_id` is set.
- **Board per actor (F4, C5)** — `state_projection` returns one entry per actor (`session_id` = actor key, plus `root_id`, `kind` lead|teammate|subagent, `anchor`), roots ordered by their newest activity, the lead first inside a root; the markdown has a `### <root8>` block per root, at most 5 subagents each (JSON keeps all). `edited_files` no longer lists `current_issue:` markers.
- **Resume via `kg prime`** — the `prime` CLI hook (SessionStart, including `source=compact`) surfaces the resume briefing so a fresh or post-compaction session can catch up. `state_resume` is project-scoped and works on a brand-new session id. (PreCompact is intentionally NOT wired — a PreCompact hook's output never reaches the model.)
- **Anti-orphaning** — `state_prune` (read-only) surfaces tasks/intentions untouched past a cutoff (default 7 days); `state_evict_orphans` clears them; `deferred` tasks are prime orphan candidates. Plans and pinned rows are never orphaned.
- **Compaction** — `state_compact` folds old `active_context` events into a summary snapshot to keep the stream bounded; pinned rows, plans, tasks, and the newest N events per session are never compacted. `state_set_context` also opportunistically compacts when a session runs far over the keep-recent window.

### Attachment Subsystem

Alongside the durable knowledge graph and the volatile session-state subsystem, the daemon runs an **attachment subsystem** for content-addressed **image evidence** — screenshots/photos/pdfs that visually prove a chunk or issue (e.g. 6 dialog screenshots documenting a bug). This is a **fifth content boundary**, orthogonal to the four routed by the `knowledge-graph-guide` skill (kg beads / session-state / knowledge chunks / life learnings): an attachment never stands alone — it always attaches to an already-existing chunk/issue. Images are NOT embedded (bge-m3 only embeds text), captions are display-only (NOT indexed for search).

- **Bytes storage** — the KG COPIES the source file's bytes into `.knowledge-graph/attachments/<sha256>.<ext>` (content-addressed → natural dedup; adding the same image twice = one file). This directory is git-committed (NOT gitignored), so it is simultaneously the working store and the synced store — the team gets the evidence via git, and the original source file can be deleted. Claude views an image by calling `Read` on the returned `rel_path`.
- **`Attachment` node table** — a separate node table (KuzuDB) / SCHEMAFULL table (SurrealDB), mirroring `SessionState`: **no embedding, no vector index**, cheap in-place `SET`. It is a pure **bytes index** (`sha256` PK, `filename`, `mime`, `size_bytes`, timestamps) used only for dedup + ref-count GC. It holds NO chunk linkage.
- **Linkage lives on the chunk, not the attachment** — the relationship + caption are stored as `attachment_refs: string[]` on the `Chunk`, each element `"<sha256>|<caption>"` (synced through the existing chunk sync file, exactly like kg beads' `blocked_by`). This is deliberate: (a) sha256 is stable while `chunk.id` is re-minted per machine on import; (b) two machines attaching the same image to two different chunks touch two different chunk sync files → no merge conflict; (c) same-chunk edits set-union `attachment_refs` on import (never last-writer-wins); (d) deleting a chunk drops its `attachment_refs`, so linkage never dangles — only orphaned bytes need GC. There is NO Chunk→Attachment graph edge (graph edges are Chunk→Chunk only and would not sync).
- **Sync path** — bytes are already git-committed; only per-sha bytes-metadata JSON (`sync/attachments/<sha256>.json`, no caption/linkage) is exported. `checkForNewerSyncFiles` also stats `sync/attachments/` so an attachment-only pull triggers import. `importAttachments` rebuilds rows and does delete-by-absence (a row whose sync JSON is gone → row + bytes removed). Orphaned bytes are GC'd by ref-count on chunk delete, import-delete, and `attachment_gc`.
- **Query** — "images of chunk X" = read `X.attachment_refs`; `attachment_list` and `issue_show` parse them and join the `Attachment` row for filename/size.

### Goal Subsystem

Alongside the durable graph, session-state, and attachments, the daemon+CLI support a **per-session GOAL** — a short anti-drift "north star" that is auto-injected into context so Claude does not drift from what the session set out to do. It is a **sixth content boundary**, distinct from all the above: transient, per-session, file-backed, never embedded, never synced.

- **Storage** — a flat JSON file at `<kgDir>/state/goals/<session_id>.json` (`goal-store.ts`). Under the already-gitignored `state/` dir, so it is volatile and per-machine (like session-state). Chosen over a DB row because the per-prompt injection path (`kg context`) must be a fast local read with no daemon dependency.
- **Keyed by the ROOT session id** (see [Session Dictionary](#session-dictionary)). The hook `session_id` and the MCP process agree because the MCP process inherits `CLAUDE_CODE_SESSION_ID` (verified, CC 2.1.311 — an earlier revision of this doc wrongly said no env var exists). Hooks resolve their `session_id` to its root via the dictionary (`rootOf`), so a subagent/teammate/`/clear` successor shares the root's goal. Two unrelated sessions keep isolated goals. `/clear` does NOT drop the goal: the successor chains to the same root, and the root's goal is shared with teammates, so `kg prime source=clear` re-injects it. Drop a goal explicitly with `kg goal clear`.
- **Set = tool + hook bridge** — Claude calls `goal_set` (validate-and-echo only); the `kg goal bind` **PostToolUse** hook, which receives `session_id` + `tool_input` on stdin, does the authoritative write keyed by the CC session id. This bridges the "a tool can't know its session" gap. A goal records its origin, and no origin is written from an agent's claim about a person: `agent` (every `goal_set`; every injection shows "Source: set by agent, unverified (goal_set)"), `manual` (`kg goal set` typed at a terminal: stdin is a TTY; without one it writes `agent`), `epic` (written only by the harness, `src/pr/epic-goal.ts`: `kg pr new --bead` for the root of `CLAUDE_CODE_SESSION_ID`, refused for a teammate session; goal = bead title plus ref, `done_criteria` = the packet's scoped acceptance criteria, `non_goals` = the first 300 characters of `out_of_scope`; it replaces an `agent` or `manual` goal for the same bead (archived as `replaced by the Epic`; the old text `replaced by the approved Epic` still counts as a replacement) and keeps a goal for another bead with a `Goal kept:` line). Anchoring a bead (`state_set_context {current_issue}`) with no goal prints the ready call `goal_set {goal: "<title> (<ref>)", issue_ref: "<ref>"}` (hook `kg goal on-anchor`), and the agent makes it without asking.
- **Step refs fold to their epic (U2)** — an anchor on a step bead (`<epic>/<packet>/<T-id>`) is not a goal mismatch: `kg prime`, `kg goal on-anchor` and `decideEpicGoal` compare `beadFamily(ref)` (`epicOfStep(ref) ?? ref`); `on-close` stays exact (closing a step is not closing the epic). `kg goal on-anchor` also writes `state/steps/<session>[-<agent_id>].json` `{ref, at}` for every caller (and removes markers older than 7 days by mtime: no hook cleans them) when `current_issue` is a step ref (any other value deletes it; a call without `current_issue` leaves it), and warns `<T-id> is blocked by T-x (open): finish it or untick it first` for a blocked step, never refusing. `kg goal pre-edit` reads that marker and the packet's `state/pr/<packet>/TODO.md` (TODO roles only: no `openPacket`, no template-set check, no git, no daemon) and appends the `Step ...` line, with or without a goal.
- **Teammate goal (BR-4)** — a pane teammate (dictionary `parent_id`) that runs `kg pr new` gets the Epic goal under its OWN session id (`applyEpicGoal`, `src/pr/epic-goal.ts`); the lead's goal file is never written or archived by a teammate. `goalKeyFor(kgDir, sessionId, root)` (`src/goal-store.ts`) gives the key every reader uses: the caller's own goal file when it has one, else its root's (`kg prime`, `kg context`, `kg goal pre-edit`, `kg goal on-close`, the stale check, `kg goal get`); a teammate with no goal of its own reads the lead's as before. The goal ends when its bead closes or when `kg pr abandon` drops its packet (`endPacketGoals`: a teammate ends only its own, the lead ends every Epic goal written for that packet, reason `packet <id> abandoned`). A teammate's `/clear` successor has no goal file of its own and reads the lead's. Tests: `scripts/goal-epic-test.ts`, `scripts/goal-test.ts` Part T.
- **Root only** — only the root session sets, replaces or clears its goal (`goal_set`, `goal_clear` and `kg goal set` stay root only; the teammate's Epic goal above is written by the harness, origin `epic`). A hook input with `agent_id` (an in-process subagent, whose hooks carry the lead's `session_id`) or a session whose dictionary record has `parent_id` (a pane teammate) is refused by `kg goal bind` with the visible line "Goal not changed: the session goal belongs to the lead session; ask the lead to call goal_set or goal_clear."; its anchor changes no goal (the anchor itself is per actor since F3, so a subagent's anchor no longer moves the lead's). Re-anchoring onto another bead never ends a goal: it prints a mismatch line.
- **Ends** — a goal ends only by `goal_clear {reason}` / `kg goal clear [--reason]` from the root, by the close of ITS bead (`issue_ref`; hook `kg goal on-close`, acting only on an `ok: true` envelope), or by a new `goal_set` from the root, or an Epic for the same bead (W3). It is archived, never deleted: `state/goals/.archive/<root>-<time>.json` with `ended_at` and `end_reason`; `kg prime` says `Last goal ended: <reason>` once.
- **Stale checks** — `kg goal pre-edit` re-reads the goal's bead from `sync/chunks` (local, no daemon) at most once per 10 minutes (`KG_GOAL_BEAD_CHECK_MS`, timestamp in `state/goals/.checked/<root>.json`) and `kg prime` on every start; a closed or absent bead archives the goal (`bead <ref> closed` / `not found`). An unreadable sync folder means "unknown": the goal stays.
- **Get = PUSH, not PULL** — there is deliberately NO `goal_get` MCP tool (it would hit the same session-id gap). The goal is injected: **at session start** by `kg prime`, **mid-session** by `kg context` only when its injection ledger says so (`<kgDir>/state/goals/.injected/<session_id>.json`, keyed by the session's own id: first prompt, goal hash changed, context shrank, or context grew >= `KG_GOAL_REFRESH_TOKENS` (default 100k) since the last injection; fail-open when the transcript size is unreadable; `KG_GOAL_EVERY_TURN=1` restores every prompt — re-injecting an unchanged goal every prompt once put 130 identical copies into one session), **before every file edit** by the `kg goal pre-edit` PreToolUse hook with an anti-drift reminder, then the KG block for the file (see **KG push** below); when the flow is required (`flowRequired`) and the current branch has no packet (working folder only, in a linked worktree also the main worktree's) or is a target branch, pre-edit appends one line `No packet on <branch>: a work request goes through kg-work first (branch, bead, the person reviews the Epic and output contract) before any code edit.` (D5, `noPacketNudge` in `src/pr/gate.ts`: at most two git calls (branch, worktree paths) each cut off after 500 ms, no daemon, silent for a KG-owned file, a file outside the project, outside a git repo and on any error, with or without a goal), and **after compaction** by `kg prime` (`source=compact`). For a rare explicit read, `kg prime` also emits a `Session: <id>` handle so Claude can `kg goal get --session <id>`.
- **Refresh after planning** — the `ExitPlanMode` PostToolUse nudge (`kg-nudge-plan-capture.sh`) returns `additionalContext` (the model sees it) with the ready calls `state_save_plan {source_path}`, `decision_record`, `state_task_upsert` (outside a PR packet) and `goal_set` to refresh done criteria.
- **KG push (consult-push R-2..R-4)** — after the goal block, the step line and the no-packet line, `kg goal pre-edit` adds `KG for <repository-relative path>:` (`src/consult-push.ts`, `consultPush`): at most 3 beads of the file (the `kg links --path` ranking; title from the daemon's `issue_show`, else the sync folder), under each at most 3 chunks of category decision or rule joined by an edge, not refuted and not archived (`issue_show` `linked` carries `lifecycle` and `tags` for this; newest `created_at` first, 8-character id and summary), and at most 3 search hits whose cosine similarity (`knowledge_query` returns `similarity` next to `score` for a vector hit; a graph-expansion or keyword-fallback hit has none) is at least `links.meaning_floor` (0.55), best first, leaving out chunks already shown. The search text is the path plus the shown bead titles; each push search counts as a query (access count). Nothing is added for an exempt path, a file outside the project or outside a git repository, a file with no bead and no hit, or an identical block already shown to the same agent (record `kg-pushed-<session_id>[-<agent_id>]` in the hook marks folder: a hash of the block per file and the last failure reason; removed at SubagentStop, SessionEnd, startup and resume, and at compact (only this record)). The lookup (git, daemon, search) has 2000 ms in total (`KG_PUSH_BUDGET_MS` overrides it; consult-push-test gives its content cases 15 s so a loaded machine cannot time them out), kept as a deadline (`timeLeft` in `src/links/git-history.ts`): every git call and every batch of 200 commits gets the time left, and a timed-out `rev-parse --show-prefix` is a timeout, never an empty prefix; the hook reads `daemon.port`, makes one `/health` call within the budget and uses the daemon only when its `project_id` is this project's (a dead port or another project's daemon is `no KG daemon running`, its hits never shown), never starts a daemon, and always exits 0. The git ranking of a file is cached in the hook marks folder (`kg-rank-<hash of the project folder>`, at most 200 files) under a key of the ref tips (`git for-each-ref`), the ranking settings and the bead refs, so a lookup after the first costs the `for-each-ref` call, not a history walk; a ranking cut short by a timeout or made on a shallow clone is never cached, and the cache file is replaced by a rename. The push search uses the default limit (25), so a strong-similarity hit is not cut by combined score first. A budget used up before `/health` reads `lookup timed out`. The `issue_show` call is one try per bead: a bead the daemon does not know keeps its sync-folder title and the others still show their decisions. The hook marks folder is created with mode 0700. A failed part gives one line `KG push: <reason>` (`git timed out`, `git failed`, `no KG daemon running`, `KG daemon failed`, `KG search failed`, `KG search fell back to keywords (Ollama down?)`, `lookup timed out`), the beads found before the failure are still shown, and the same reason is not repeated to the same agent until a lookup succeeds again. The consult gate (the four `kg-require-consult-before-edit` / `kg-mark-consulted` / `kg-mark-consulted-bash` / `kg-clear-consulted-after-edit` hook scripts and the Bash failure registration of `kg-tool-failure.sh`) is gone; `kg init` retires it from an existing project (registrations removed from both settings files and never moved, under ANY event matcher and in any command form (bare path, `"$CLAUDE_PROJECT_DIR"/...`, absolute path, through `kg-run.sh`; `isRetiredGateRegistration` in `src/artifacts.ts`), except that the Bash failure registration of `kg-tool-failure.sh` goes by event, matcher and command while its MCP registration stays; each script deleted when it equals the version in `installed.json` or any shipped version (`RETIRED_GATE_VERSIONS`, so a `--local` project with no `installed.json` is covered; `--local` never creates one, checks the `kg_format` refusal before writing anything and raises `kg_format` like `kg init`), else kept with `kept: locally modified ... (kg init --overwrite deletes it)`, its `installed.json` entries dropped). `kg setup-hooks --local` runs the same retirement after `setup-hooks.sh` (`retireConsultGateInProject`), and `setup-hooks.sh` itself removes the gate registrations in its legacy-cleanup jq block, so a hand-run script is covered too. Tests: `scripts/consult-push-test.ts`.
- **Optional** — a session may have no goal; every injector is silent when no goal file exists. The AI decides whether to set one. The source line's age (`set 3 days ago`) is shown at prime and pre-edit only; `kg context` hashes the block without it.

### Session Dictionary

A **machine-wide** registry (all projects, local only, never git-synced) that attributes every KG tool call to a **root (parent) session**. Seventh content boundary: not durable knowledge, not per-project state.

- **Storage** — `~/.knowledge-graph/sessions/<id>.json` (override dir with `KG_SESSIONS_DIR`; tests do). Only `id` is required; unknown fields are preserved; writes are tmp + rename. `root_id` is **computed on read, never stored**. Fields used: `name`, `parent_id`, `continues_id`, `project_dir`, `branch`, `started_at`, `last_seen` (written at most once per 60 s), `status` (`active|archived`), `note`.
- **Identity (strict)** — `client.ts` uses `CLAUDE_CODE_SESSION_ID`; there is **no fallback**: if it is missing the server still starts but every tool call returns a `validation` error. It injects the **resolved root id** as `session_id` plus `client_session_id` (the caller's real id). The daemon **rejects any tool RPC without a non-blank `client_session_id`** (`validation`); `session_id` alone is a filter, never identity. Hooks without a stdin `session_id` and manual CLI commands without `--session`/`CLAUDE_CODE_SESSION_ID` print an error and exit 1. Full audit table: the spec's "Session id enforcement" section. `state_*` rows and goals therefore key by root. Legacy random-UUID rows become orphans handled by `state_prune`.
- **Roll-up** — in-process subagents share the parent's MCP process (same id). Pane teammates: on client start the parent process (`process.ppid`, the Claude process) argv is read via `ps`; only if it carries `--agent-id <name>@<team>` is this a teammate — `parent_id` = `leadSessionId` from `~/.claude/teams/<team>/config.json` and `agent_id` is stored (fill-empty-only). No flag = never a teammate. TMUX_PANE matching was dropped: pane ids are reused, so a stale team config falsely adopted a main session. `/clear`: `kg prime` records every session in a per-Claude-process pointer `sessions/.proc/<key>` (key = PID from `CLAUDE_CODE_MESSAGING_SOCKET`, else `TMUX_PANE`, else no chaining) and, **only for `source=clear`**, sets `continues_id` to the previous session's **root** (chains stay one hop deep). `/resume` reuses the original session id, so it updates the pointer but never chains. `claude -p`/ccs/codex: adopt manually (`kg session set <id> parent_id=<root>`).
- **Rules** — auto-detection fills **empty fields only**; `resolveRoot` follows `parent_id ?? continues_id`, max 1024 hops (`MAX_ROOT_HOPS`), visited set; a cycle or dangling link makes the current node root and logs a warning; cycle-creating edits are allowed with a warning. **Dictionary internals fail open** (corrupt file, dangling link, cycle never fail a call). A **missing session id is an error**, never a fallback: the client returns `validation` for every tool, the daemon rejects tool RPCs without `client_session_id`, hooks without a stdin `session_id` exit 1, manual CLI needs `--session <id>` or `CLAUDE_CODE_SESSION_ID`.
- **Audit** — `kg session audit` (PostToolUse, matcher `mcp__knowledge-graph__.*`, registered by `setup-hooks.sh`) appends one line (`ts, session_id, root_id, agent_id, agent_type, tool, ok, refs`; <4 KB, `refs` truncated) to `sessions/<root>.audit.jsonl`. Attribution lives here, not on chunks (session ids are meaningless on other machines).
- **Tools/CLI** — `session_list`, `session_update` (client-side); `kg session list|show|set|repair|audit` (`set <id> key=` with an empty value, or `key=null`, deletes the field — the repair path for bad links; `repair [--dry-run]` rewrites every `parent_id`/`continues_id` to its resolved root, atomically, skipping cyclic records, and prints each change).

### Stored links between beads (`bead_links`, links L2)

A `Chunk` column on bead chunks only: `string[]` of `"<other ref>|<relation>|<by>|<at>|<note>"`, relations `fixes fixed_by related rejected`; the note may hold `|`. A pair lives on the bead whose ref sorts first (the relation flipped when stored on the other side), one element per other ref. Written only by the daemon method `issue_relate` (version raised, export queued; an agent's `by` = `agent:<session>` is a proposal that never replaces a person's element). Synced in the chunk sync file and merged **latest-wins per other ref** on import (`mergeBeadLinks`, `src/links/bead-links.ts`), never set-unioned; an import whose merge changed the list rewrites that sync file (`ImportResult.reexported_chunks`). Everything else about related beads (code, meaning) is derived at query time; nothing is stored for it.

### Graph Schema

**Node Tables**: `Chunk` (all durable knowledge — chunks with metadata + learning fields) and `SessionState` (volatile working memory, no embedding — see [Session-State Subsystem](#session-state-subsystem)). KuzuDB uses node tables; SurrealDB uses SCHEMAFULL tables with the same fields.

**Chunk Fields**: Each chunk has a `layer` field (`core-knowledge`, `learning`, `procedural`, or custom). Auto-inferred from category if not provided.

**Learning Fields** (per chunk):

| Field | Type | Default | Purpose |
|---|---|---|---|
| `confidence` | DOUBLE | 0.5 | Trust score 0.0–1.0 |
| `validation_count` | INT64 | 0 | Times confirmed |
| `refutation_count` | INT64 | 0 | Times refuted |
| `last_validated_at` | STRING | '' | ISO timestamp of last validation |
| `lifecycle` | STRING | 'active' | hypothesis/validated/promoted/canonical/refuted/active |
| `access_count` | INT64 | 0 | Times retrieved via query |

### Categories (6)

| Category | Meaning | Example | Size Target | Initial Lifecycle | Initial Confidence |
|---|---|---|---|---|---|
| `fact` | A verified domain truth or business statement | "Geo-blocked users can still see the app but cannot place bets — this is a legal requirement in AU" | 500 chars | `active` | 0.5 |
| `rule` | A business constraint or domain guideline | "Betslip odds must be re-validated within 3 seconds of submission because WebSocket odds can drift" | 800 chars | `active` | 0.5 |
| `insight` | A business pattern Claude inferred from code (needs user confirmation) | "It seems withdrawal limits are tiered by verification level — unverified: $500, basic: $5000, full: unlimited" | 600 chars | `hypothesis` | 0.3 |
| `question` | An open business question to ask the user | "Why does the product soft-delete flow skip the confirmation dialog for admin users?" | 400 chars | `hypothesis` | 0.3 |
| `workflow` | A business process or user journey with rationale | "User onboarding: signup → email verify → ID upload → manual review (24h SLA) → account activated" | 800 chars | `active` | 0.5 |
| `decision` | A durable architectural/design decision with rationale (via `decision_record`) | "Switched session state off the Chunk table into a separate SessionState table so volatile working memory never pollutes semantic search" | 800 chars | `active` | 0.5 |

**Why categories matter**: Layer auto-inference, content size warnings, predictable filtering. Categories do NOT affect search scoring, auto-linking, or deduplication. Note that `insight` and `question` start as hypotheses — Claude should interview the user to confirm before these can be promoted.

### Edges

Chunk→Chunk only (12 relation types, focused on domain/business relationships):

| Relation | Purpose | Example |
|---|---|---|
| `RELATES_TO` | General association (auto-linking) | "KYC policy relates to withdrawal limits" |
| `DEPENDS_ON` | A requires B to function | "Bet placement depends on odds validation" |
| `CONTRADICTS` | A conflicts with B | "Old refund policy contradicts new compliance rule" |
| `SUPERSEDES` | A replaces B (system-managed by evolve) | "Updated withdrawal rule supersedes legacy rule" |
| `TRIGGERS` | A causes B to happen | "Failed verification triggers account review" |
| `REQUIRES` | A needs B as prerequisite | "Withdrawal requires completed KYC" |
| `PRODUCES` | A creates/outputs B | "Signup flow produces user profile + wallet" |
| `IS_PART_OF` | A is a component of B | "Email verify is part of onboarding workflow" |
| `CONSTRAINS` | A limits/restricts B | "Geo-blocking constrains bet placement" |
| `PRECEDES` | A happens before B | "ID upload precedes manual review in KYC" |
| `TRANSITIONS_TO` | A changes state to B | "Pending bet transitions to settled after match" |
| `GOVERNED_BY` | A is controlled by B | "Withdrawal limits governed by compliance regulation" |

Properties: `RELATES_TO` has `auto_created`. `DEPENDS_ON`, `CONTRADICTS` have `auto_created`. `SUPERSEDES` has `reason`. All others have `description` + `auto_created`.

All 12 relations are available via `knowledge_link`. However, `suggested_relations` in metadata accepts only 11 — `supersedes` is excluded because it is system-managed (created automatically by `knowledge_evolve` when archiving old versions; never for beads, which `knowledge_evolve` refuses).

Relation mappings defined in `types.ts`: `RELATION_TABLE_MAP`.

## Continuous Learning System

### Lifecycle State Machine

```
  hypothesis ──[confirm x3 + conf≥0.85]──> validated ──[promote]──> promoted ──[conf≥0.9]──> canonical
       │                                                                │                        │
       └────[refute + conf<0.2]─────────> refuted <─────────────────────┘────[refute + conf<0.2]─┘
                                             │
                                             └──[confirm + conf≥0.2]──> hypothesis

  active ──[promote]──> promoted   (direct path for fact/rule/workflow chunks)
```

- `active` = default for `fact`, `rule`, `workflow` chunks. Can be promoted directly to `promoted` via `knowledge_promote`.
- `hypothesis` = auto-set for `insight` and `question` chunks (confidence starts at 0.3)
- `refuted` = chunks hidden from search by default (unless `lifecycle: 'refuted'` filter is explicit)

### Validation Policy (Golden Evidence)

Promotion from `validated` → `promoted` requires verification against **all 4 golden evidence sources**. This is a behavioral policy — Claude follows these rules when deciding whether to call `knowledge_promote`.

**Evidence Tiers**:

| Tier | Source | What It Proves | Effect |
|------|--------|---------------|--------|
| Golden | Documentation (`docs/`, `CLAUDE.md`) | Knowledge is documented | Required for promotion |
| Golden | Code (`src/`, `lib/`) | Knowledge matches implementation | Required for promotion |
| Golden | Tests (`test/`, `scripts/`) | Knowledge is verified by tests | Required for promotion |
| Golden | Task tracking (Jira/beads issue) | Knowledge is tracked and reviewed | Required for promotion |
| Weak | User prompt/answer | User believes it's true | Confirm/refute only |
| Weak | LLM inference | Claude believes it's true | Confirm/refute only |
| Weak | Other sources | Unverified origin | Confirm/refute only |

**When to validate** (`knowledge_validate`):
- **Confirm** with `evidence` citing the source (e.g., `"Confirmed in src/config.ts:42"`)
- **Refute** with `evidence` explaining why it's wrong
- Weak evidence adjusts confidence via confirm/refute but cannot trigger promotion

**When to promote** (`knowledge_promote`):
- ALL 4 golden sources must be verified before calling `knowledge_promote`
- If any golden source is missing, ask the user to create it (e.g., "This knowledge has no test coverage — should I write a test?")
- Use the `reason` field to cite all 4 sources:
  ```
  Golden Evidence: [docs:docs/architecture.md] [code:src/engine/retriever.ts:55] [tests:scripts/regression-test.ts] [task:KG-42]
  ```

**Updated lifecycle with golden evidence gate**:

```
  hypothesis ──[confirm x3 + conf≥0.85]──> validated ──[golden evidence]──> promoted ──[conf≥0.9]──> canonical
       │                                                     │                   │                        │
       │                                        ALL 4 sources verified:          │                        │
       │                                        docs + code + tests + task       │                        │
       │                                                                         │                        │
       └────[refute + conf<0.2]─────────> refuted <──────────────────────────────┘────[refute + conf<0.2]─┘

  active ──[promote]──> promoted   (direct path for fact/rule/workflow chunks)
```

### Confidence Scoring (`engine/confidence.ts`)

**On confirmation** (diminishing returns):
```
decay_factor = 1 / (1 + 0.3 * validation_count)
new_confidence = min(1.0, old + boost * decay_factor)
```
Where `validation_count` is the count **before** the current action. With `boost: 0.25`: 1st confirm +0.25, 5th +0.11, 10th +0.07.

**On refutation** (amplifying impact):
```
amplify_factor = 1 + 0.1 * refutation_count
new_confidence = max(0.0, old - penalty * amplify_factor)
```

**Temporal decay** (computed at query/list time, NOT stored):
```
months_since = (now - last_validated_at) / 30_days
effective_confidence = confidence * decay_rate^months_since
```
Only applied when `last_validated_at` is set. Per-category decay rates:
- `fact`, `rule`: 1.0 (no decay)
- `insight`: 0.95/month
- `question`: 0.90/month
- `workflow`: 0.98/month

### Proactive Surfacing

When storing a new chunk (after dedup check, before chunk creation), the system searches top 5 candidates (hardcoded) via `vectorSearchUnfiltered(embedding, 5)` for similar validated/canonical/promoted chunks (similarity 0.6 to < dedup threshold, default 0.88) and returns them as `related_knowledge` with a `relation_hint` of `similar` (≥0.75) or `loosely_related` (<0.75).

### Access Tracking

Every query increments `access_count` for all returned chunks. This is tracked but not currently used in scoring — available for future utility-weighted ranking.

## Search Pipeline (Retriever — `engine/retriever.ts`)

1. Embed query → 2. Vector search (HNSW, 50 candidates, applies filters on raw confidence) → 3. Extract terms → 4. Graph expansion (depth 1 from top 3 hits) → 5. Merge & score (vector 0.55 + keyword 0.2 + graph 0.2/0.15 + confidence boost) → 6. Sort, filter refuted + post-filters (min_confidence on effective/decayed confidence) → 7. cap to top-N (`filters.limit`, default 25) → track access. The cap is applied AFTER sort+filter so it always keeps the highest-scoring chunks. Falls back to keyword-only if embedding fails (fallback honors `limit` too).

**Archived versions are hidden** (`isArchived` in `types.ts`: tag `archived`, which `knowledge_evolve` puts on its snapshot; ids are re-minted per machine, so never the `archive-` id prefix): the retriever (vector hits, graph-expansion candidates, keyword fallback), store dedup and proactive surfacing, life_store dedup, the linker (auto-link and suggested-relation match), the issue backward scan and bead meaning hints, and ingest all skip them. `knowledge_list` still lists them.

**Superseded decisions are hidden** (knowle-jt539zw): a chunk named by another chunk's `SUPERSEDES` edge (`decision_record` `supersedes_id`) is left out of `knowledge_query` (so `kg query` and `kg context`): vector hits, graph-expansion candidates, the keyword fallback and `governing_rules`, through `IStorage.getSupersessionEdges(ids)` (both backends; `Retriever.supersession`). A returned successor carries `supersedes: [<id>]` in its hit (evolve archives left out, they are hidden by tag; absent when it supersedes nothing). `knowledge_list` and the edges are unchanged; `issue_show` marks such a linked chunk `superseded: true` and the consult-push block (`src/consult-push.ts`) does not show it. Test: `scripts/governing-rules-test.ts` Part E, `scripts/consult-push-test.ts` EV-10.

**Governing rules**: `knowledge_query` returns `{ chunks, total, governing_rules }`. `governing_rules` are chunks of category `rule` or `decision`, not refuted, not archived, joined by a `CONSTRAINS` or `GOVERNED_BY` edge (either direction, `IStorage.getGoverningNeighbors`) to a chunk in the post-limit result and not already in it; at most 3, by confidence then `updated_at` desc; outside `filters.limit`, always an array. `kg query` prints them in a "Governing rules:" block; `kg context` (a different printer) does not. Test: `scripts/governing-rules-test.ts`.

**Score Weights**: vector 0.55 + keyword 0.2 + graph 0.2 (in vector results) or 0.15 (graph-only) + confidence boost (configurable, default weight 0.1).

**Confidence boost formula**: `(effective_confidence - 0.5) * confidenceSearchWeight`. Range: -0.05 (refuted) to +0.05 (canonical).

**Pipeline Parameters**:

| Parameter | Value | Location |
|---|---|---|
| Vector candidate pool (HNSW) | 50 | `retriever.ts` |
| Graph expansion sources | top 3 vector hits | `retriever.ts` |
| Graph traversal depth | 1 hop | `retriever.ts` |
| Score: vector weight | 0.55 | `retriever.ts` |
| Score: keyword weight | 0.2 | `retriever.ts` |
| Score: graph weight | 0.2 (in vector results), 0.15 (graph-only) | `retriever.ts` |
| Score: confidence weight | 0.1 | `config.ts` → `learning.confidenceSearchWeight` |

**Keyword Scoring** (`computeKeywordScore`):
- Exact match in keywords/entities/tags/domain: +0.3 per term
- Partial match (substring): +0.1 per term
- Capped at `Math.min(score, 1.0)`

### Auto-Linking (Linker — `engine/linker.ts`)

On store: creates `RELATES_TO` edges tagged `auto_created: 'true'` for chunks above similarity threshold. A bead never gets an automatic edge to another bead (`autoLink` / `relinkChunk` `excludeBeads`, passed by `handleStore` for a bead and by the import's relink); the backward scan of `issue_create` returns other beads as `related_beads` (>= `links.meaning_floor`, top 5), hints only. On evolve: deletes only auto-created edges, preserves manual links, re-runs auto-linking. An evolve archive (tag `archived`) is never an auto-link source (`autoLink` returns no links for it, so `relinkChunk` and the import's relink leave it with its SUPERSEDES edge only) and never a target.

| Parameter | Value | Location |
|---|---|---|
| Auto-link similarity threshold | 0.82 | `config.ts` → `search.similarityThreshold` |
| Max auto-links per chunk | 5 | `config.ts` → `search.autoLinkTopK` |
| Suggested relation match threshold | 0.50 | `linker.ts` |

### Deduplication (`tools/store.ts`)

Before storing, the system checks for semantic duplicates:

| Parameter | Value | Location |
|---|---|---|
| Dedup similarity threshold | 0.88 | `config.ts` → `dedup.similarityThreshold` |

When a duplicate is detected (similarity >= 0.88), the store returns the existing chunk ID with `duplicate_of`, `similarity`, `existing_content`, `existing_summary`, and `action_hint` fields. No new chunk is created. The hint suggests using `knowledge_evolve` to merge new information into the existing chunk.

## Tools (48 total)

### Domain-Knowledge Tools

| Tool | Purpose |
|------|---------|
| `knowledge_store` | Store chunk with learning-aware defaults + proactive surfacing |
| `knowledge_query` | Confidence-boosted semantic search with lifecycle filters |
| `knowledge_list` | Browse with lifecycle/confidence/time filters, effective confidence |
| `knowledge_link` | Create chunk→chunk relationships |
| `knowledge_evolve` | Update content with confidence preservation (refuses beads, i.e. chunks with an `issue_ref`: use `issue_update`) |
| `knowledge_delete` | Delete chunk (lifecycle guard: validated/promoted/canonical require reason) |
| `knowledge_validate` | Confirm or refute knowledge (drives lifecycle) |
| `knowledge_promote` | Graduate knowledge to higher lifecycle status |
| `knowledge_briefing` | Domain overview briefing (summaries, open questions, stale knowledge) |
| `knowledge_export` | Export graph as markdown/JSON grouped by domain/category/lifecycle |
| `knowledge_ingest` | Chunk raw text into review candidates (does NOT auto-store) |

### Operational-Learning Tools

| Tool | Purpose |
|------|---------|
| `life_store` | Store an operational learning (coding gotcha/pattern/workaround); requires a `life:*` tag; links to the anchored bead (local edge, life chunks never sync) and returns `anchored_issue`. `issue_close` returns `anchor_cleared` and, for linked rule/fact/workflow chunks, a `next_step` with ready `knowledge_validate` calls |
| `life_feedback` | Report success/failure after applying a learning (adjusts score) |
| `life_draft_skill` | Draft a Claude skill from high-score learnings in a domain |

### Session Dictionary Tools

`session_list` / `session_update` are handled **client-side** in `client.ts` (machine-wide data in `~/.knowledge-graph/sessions/`, not the per-project daemon). They use the standard `wrapSuccess`/`wrapError` envelope. See [Session Dictionary](#session-dictionary).

| Tool | Purpose |
|------|---------|
| `session_list` | List dictionary sessions (newest first) with computed `root_id`; `id` reads one; `include_archived`; returns `this_session`/`this_root` |
| `session_update` | `{id, fields}` merge arbitrary fields (null deletes); cycle-creating links allowed with a `warning` |

### Goal Tools

`goal_set` records THIS session's anti-drift **north star** (see [Goal Subsystem](#goal-subsystem)). It is a validate-and-echo trigger; the authoritative per-session write is done by the `kg goal bind` PostToolUse hook.

| Tool | Purpose |
|------|---------|
| `goal_set` | Set this session's goal (+ optional `done_criteria`/`non_goals`/`issue_ref`); stored as "set by agent, unverified"; ends when its bead closes or by `goal_clear`; root only. Latest call wins. |
| `goal_clear` | End this session's goal with a reason (archived); root only; validate-and-echo, the `kg goal bind` hook archives |

### Decision & Session-State Tools

`decision_record` writes a **durable** decision into the Chunk table (category `decision`). The `state_*` tools operate on **volatile** working memory in the separate SessionState table (see [Session-State Subsystem](#session-state-subsystem)).

| Tool | Purpose |
|------|---------|
| `decision_record` | Record a durable design decision into the Chunk table (category `decision`, dedup bypassed so iterative decisions each persist; optional `supersedes_id` forms lineage). Needs `work`: bead refs that will do the work it promises, or `["none"]` (see [Decision promises](#decision-promises)); optional `open_bead {title, description, priority}` creates that bead in the same call |
| `state_set_context` | Append current focus / next step / touched refs to the session's working context (append-only) |
| `state_get_context` | Read back latest focus + recent trail (own session by default; empty `session_id` spans all project sessions) |
| `state_save_plan` | Clone a `.md` plan file into local state as an immutable, versioned snapshot (v1 = original) |
| `state_get_plan` | Retrieve a saved plan (active version by default, or a specific version); project-scoped |
| `state_task_upsert` | Create/update a task with status (pending/in_progress/blocked/done/deferred) + `blocked_by`; optimistic `expected_version` |
| `state_task_list` | List tasks filtered by status/session |
| `state_checkpoint` | Fold current context + active plan + open tasks + recent decisions into one snapshot |
| `state_resume` | Full project-scoped resume briefing (context, plan, open/blocked tasks, decisions, orphaned) — the "catch me up" tool |
| `state_sessions` | List currently-connected sessions for this project (from the daemon registry) |
| `state_projection` | Merged cross-session focus/task board across all live sessions |
| `state_prune` | READ-ONLY: report orphaned tasks/intentions untouched for N days |
| `state_evict_orphans` | DESTRUCTIVE: soft-evict the orphans state_prune surfaces |
| `state_compact` | Fold old active-context events into a summary snapshot to keep the stream bounded |

### Links Tools (L2)

`issue_related` and `issue_relate` are handled in `client.ts` over the daemon RPC methods of the same names. Git (the code kind) runs in the MCP client, never under the daemon's RPC mutex.

| Tool | Purpose |
|------|---------|
| `issue_related` | Read: beads related to a bead (`issue_ref`) or to files (`paths`): code (local git), meaning (embedding, >= `links.meaning_floor`), stored links; computed in the client from the daemon's stored and meaning kinds plus the local git code kind |
| `issue_relate` | Propose a link between two beads (`fixes`, `fixed_by`, `related`, `rejected` with a note); `by` = `agent:<session>` set by the client; never confirmed, never hides a pair, cannot replace a person's link; a person confirms with `kg links confirm` |

`issue_create` also returns `related_beads` (meaning hints, never linked) and a `next_step` sentence; `issue_show` returns `files` (W2: files of the commits whose `Refs:` trailer names the bead, with commit counts) and, U6b, an `evidence` section when a packet of the bead is on this machine (`withBeadEvidence` in `client.ts`, read from `state/pr/<id>/` by `src/pr/evidence-view.ts`, never the daemon): per packet `{packet, branch, files: [{rows, file, kind, sha256 (short), bytes, steps, on_disk}]}`, one entry per distinct file; no `evidence` key (and no failure) without a packet. `issue_relate` and `issue_related` are also daemon RPC methods.

### Decision promises

A decision says which bead does the work it promises (Epic knowle-n53hs7h). The **work field** is a set of tags on the decision chunk: `work:<bead ref>` per bead, or `work:none`; it travels in the decision's sync file, no schema or sync format change. `decision_record` requires it (`work: ["<bead ref>", ...]` or `["none"]`; `none` stands alone; an unknown ref or a step ref is refused; all checks run before any write; with `open_bead` the bead is created first, joins `work` and is returned as `opened_bead`; a bead created before a failing decision write is kept and named in the error). `src/tools/decision-work.ts` holds the checks; the daemon method `decision_set_work` (in `MUTATING_METHODS`, chunk-id prefix resolved) replaces the work tags of an existing decision in place (no archive version, export queued), reached by `kg promises set <decision id> <bead ref>... | none`.

An **open promise** is an active decision (category decision; not refuted, not archived, not the target of a `SUPERSEDES` edge) with no work tag, or none of whose named beads is **done**. A done bead is closed, has step beads, at least one step not dropped, every step not dropped closed, and was not closed with `closed-no-packet`. `work:none` is never open. `src/promises.ts` reads `sync/chunks` and `sync/edges` only (no daemon). `kg promises [--json]` and the client-side MCP tool `decision_promises` (the 48th tool) list them with id, date, summary and the reason; `kg prime` on startup, clear and resume prints `Open promises: N | list: kg promises` when N > 0.

**Close gate.** `issue_close` and `issue_update` to closed on a non-step bead need proof. The client (`src/close-gate.ts`) looks for a packet of the bead on this machine and runs the complete lint: a failure refuses the close (a `no_packet_reason` does not bypass it), a pass sends the internal flag `packet_lint_passed`, the packet id and the git `user.name`; with no packet here the close is refused unless `no_packet_reason` is given (the packet may live on another machine). The daemon refuses a close carrying neither the flag nor a reason (also a raw RPC), keeps refusing while a step is open, and appends `Closed by <name> on <date>: packet <id> passed the complete lint` or `Closed by <name> on <date> without a packet: <reason>` plus the tag `closed-no-packet` to the bead text (the tag is dropped on reopen or a proven close). Step beads still close only through `kg pr tick`. **Tick rule.** `kg pr tick` refuses a task that serves no evidence item, and lint rule C7 reports it at plan time (the short template's tasks all serve `EV-1`).

### Attachment Tools

`attachment_*` tools attach content-addressed **image evidence** to an existing chunk or issue. Bytes are copied into the KG (never a bare path), keyed by sha256, and git-synced. `attachment_add` refuses a file that is neither an image nor a PDF and names the `Refs:` trailer through which a document reaches its bead (W2). Linkage + caption live on the chunk (`attachment_refs`), not on the attachment row. See [Attachment Subsystem](#attachment-subsystem).

| Tool | Purpose |
|------|---------|
| `attachment_add` | Copy an image/pdf into the KG (content-addressed by sha256, deduped) and attach it to a chunk/issue with a display-only caption; returns `rel_path` to `Read` |
| `attachment_list` | List images attached to a chunk/issue (`sha256`, `rel_path`, `filename`, `caption`, `mime`, `size`); missing bytes skipped with a warning |
| `attachment_remove` | Detach an image (by sha256) from a chunk/issue; ref-count GC removes the row + bytes when no chunk references it anymore |
| `attachment_gc` | Report (and optionally `evict`) orphaned attachments: rows with zero refs + on-disk bytes with no row (read-only by default) |


### knowledge_validate

```typescript
// Input
{ id: string, action: 'confirm' | 'refute', evidence?: string, context?: string }
// Output (note: action returns past tense 'confirmed' | 'refuted')
{ id, action: 'confirmed' | 'refuted', confidence, validation_count, refutation_count, lifecycle, auto_promoted, promotion_details? }
```

Auto-promotes hypothesis → validated when `validation_count >= 3` AND `confidence >= 0.85`. Refuted when `confidence < 0.2`. Revives refuted → hypothesis when confirmed and `confidence >= 0.2`.

**Golden evidence**: Always include `evidence` citing the specific source. Weak evidence (user prompt, LLM inference) adjusts confidence but cannot trigger promotion. See [Validation Policy](#validation-policy-golden-evidence).

### knowledge_promote

```typescript
// Input
{ id: string, reason: string, new_category?: ChunkCategory, new_importance?: Importance }
// Output
{ id, previous_category, new_category, previous_lifecycle, new_lifecycle, confidence, reason }
```

Lifecycle transitions: hypothesis → validated → promoted → canonical (requires conf ≥ 0.9). Also supports `active` → `promoted` directly. Guards: cannot promote chunks with confidence < 0.2 (typically refuted), cannot promote low-confidence chunks (confidence < 0.5), cannot promote already-canonical chunks. Note: The promote handler has no case for `refuted` lifecycle. In practice, `knowledge_validate` always revives refuted chunks to `hypothesis` before confidence can reach the 0.5 promotion threshold.

**Golden evidence**: Caller should verify ALL 4 golden evidence sources before calling. This is a behavioral policy documented in CLAUDE.md, not a runtime check enforced by the handler. Use `reason` format: `Golden Evidence: [docs:path] [code:path:line] [tests:path] [task:issue-id]`. See [Validation Policy](#validation-policy-golden-evidence).

### knowledge_list (enhanced)

Returns `sync_id`, `issue_ref` (empty unless an issue), `confidence`, `effective_confidence` (with temporal decay), `lifecycle`, `validation_count`, `access_count`, `last_validated_at`, `layer`. The `min_confidence` filter applies to **effective** (decayed) confidence, not raw stored value. Note: unlike `knowledge_query`, `knowledge_list` does NOT filter out refuted chunks by default.

### knowledge_evolve (enhanced)

Preserves confidence, validation_count, lifecycle, and other learning fields on content evolution. Always returns a `note` suggesting re-validation (unconditional). Archive chunks also copy all learning fields (confidence, validation_count, refutation_count, last_validated_at, lifecycle, access_count). Metadata provided to evolve is normalized using the same rules as store (domain→kebab-case, keywords→lowercased+deduplicated, tags→kebab-case+deduplicated, entities→deduplicated+filtered to 2+ chars). When category changes and no explicit layer is provided, the layer is automatically re-inferred from the new category. Zod constraints for evolve match store: domain max 50 chars, keywords 1–15 items with min 2 chars each, entities each min 2 chars. `source` is NOT available in evolve metadata. Order: re-embedding and metadata/entity resolution run before the first write; only then the archive chunk, the SUPERSEDES edge and `updateChunk` (a failed embedding leaves the database untouched).

### knowledge_delete (lifecycle guard)

```typescript
// Input
{ id: string, reason?: string }
// Output
{ deleted: true, id, snapshot: { domain, category, lifecycle, confidence, summary }, reason? }
```

**Lifecycle guard**: Chunks with lifecycle `validated`, `promoted`, or `canonical` require a `reason` field. Attempting to delete without reason returns an error: "Cannot delete {lifecycle} chunk without a reason." Chunks with lifecycle `hypothesis`, `active`, or `refuted` can be deleted without reason (low blast radius). The `snapshot` field in the result captures the chunk's metadata before deletion, enabling audit trail even after the chunk is removed.

## Metadata Schema

### Required Fields

| Field | Constraint | Purpose |
|---|---|---|
| `summary` | 1–200 chars | One-sentence description |
| `keywords` | 1–15 items, each 2+ chars | Search terms |
| `domain` | max 50 chars, free-form | Topic area (e.g., `"state-management"`) |
| `category` | `fact` \| `rule` \| `insight` \| `question` \| `workflow` | Drives layer inference + content size targets |
| `importance` | `critical` \| `high` \| `medium` \| `low` | Priority signal for retrieval |

### Optional Fields

| Field | Constraint | Purpose |
|---|---|---|
| `layer` | string, auto-inferred if omitted | `core-knowledge`, `learning`, `procedural`, or custom |
| `entities` | strings, filtered to 2+ chars, deduplicated | Named things (class names, tools) |
| `tags` | strings, normalized to kebab-case, deduplicated | Free-form labels |
| `source` | string, trimmed | Origin of the knowledge |
| `suggested_relations` | `{concept, relation}[]` | Hints for the linker — matched via domain (0.9), keyword (0.7), or embedding similarity (≥0.5), tried in order |

### Layer Auto-Inference

When `layer` is omitted, inferred from `category` in `store.ts:inferLayer()`:

- `fact`, `rule`, `decision` → `core-knowledge`
- `insight`, `question` → `learning`
- `workflow` → `procedural`

### Normalization on Store

- **domain** → kebab-case (`"State Management"` → `"state-management"`, `"DI"` → `"di"`)
- **keywords** → lowercased + deduplicated
- **tags** → kebab-case (`My Tag` → `my-tag`) + deduplicated
- **entities** → deduplicated + filtered to length >= 2
- **source** → trimmed

### Domain Reuse Policy

Before storing a new chunk, Claude MUST check existing domains to avoid fragmentation:

1. Call `knowledge_list` (no filters, or filter by relevant category) to see existing domains
2. Reuse an existing domain if one matches the topic — do NOT invent a synonym (e.g., use `"dependency-injection"` if it already exists, not `"di"` or `"injection"`)
3. Only create a new domain when no existing domain covers the topic

Normalization catches case/format variants automatically (`"DI"` → `"di"`), but cannot catch semantic synonyms (`"di"` vs `"dependency-injection"`). That requires Claude's judgment.

### What's NOT Constrained

- **`domain`** — free-form string after kebab-case normalization. No controlled vocabulary. Semantic synonyms like `"di"` and `"dependency-injection"` are distinct — follow the Domain Reuse Policy above to prevent fragmentation.
- **`entities`** — not lowercased (unlike keywords), so `"ProductCubit"` and `"productcubit"` are distinct.
- **`suggested_relations.concept`** — free-text matched against existing chunks via domain match (0.9), keyword match (0.7), or embedding similarity (≥0.5), tried in order. Not exact match.

## Query Philosophy: Network, Not RAG

This is a knowledge network, not a RAG system. When Claude queries a topic, the goal is to return the neighborhood of related knowledge — not just the single closest match. The graph decides what's related through vector similarity, keyword matching, graph traversal, and confidence scoring. The connected chunks come back sorted by relevance, capped at the top `limit` (default 25, override via `filters.limit`) so the payload stays bounded — the full-neighborhood return previously ran ~40-70 full-content chunks (~80KB) per query, enough to crowd out the caller's own context. Claude gets context, not snippets, but no longer the entire graph in one call.

## Content Philosophy: Domain Knowledge, Not Code Index

Each node should capture **one business rule, domain fact, or workflow rationale** — expressed in natural language. Think "domain expert's notebook", not "code documentation". Content must be plain natural language — no markdown formatting, no code snippets, no class names as primary content.

**Litmus test**: If you can answer "is this true?" by reading a single source file — it does NOT belong in the knowledge graph. If you need to reason across multiple files, user context, and domain knowledge to understand it — it belongs here.

The server warns when content exceeds category-specific size targets (fact: 500, rule: 800, insight: 600, question: 400, workflow: 800 chars). The Zod hard limit is 5000 chars (enforced in client.ts). Smaller nodes produce richer graphs with more edges and better search results.

### Interview-First Approach

When Claude encounters code that implies a business rule but the "why" is unclear, Claude MUST:
1. **Hypothesize** — form a natural language inference about the business logic
2. **Ask the user** — propose the hypothesis and let the user confirm, correct, or expand
3. **Store the confirmed answer** — only after user confirmation, store as `fact` or `rule`

If the user says "I don't know", store as `question` (hypothesis lifecycle, confidence 0.3) for future investigation.

## Configuration (`config.ts`)

File: `~/.knowledge-graph/knowledge.json` (created by `knowledge-graph setup`)

**Resolution priority** (highest wins): CLI flags → env vars → `knowledge.json` → hard defaults.

### Defaults

| Setting | Default | Env Override |
|---|---|---|
| Storage backend | `kuzu` | `KNOWLEDGE_STORAGE_BACKEND` |
| DB path | `~/.knowledge-graph/data/knowledge` | `KNOWLEDGE_DB_PATH` |
| Ollama URL | `http://localhost:11434` | `OLLAMA_URL` |
| Ollama model | `bge-m3` | `OLLAMA_MODEL` |
| Embedding cache size | `10,000` entries | — |
| Auto-link similarity threshold | `0.82` | — |
| Auto-link top-K | `5` | — |
| Dedup similarity threshold | `0.88` | — |

### Learning Configuration

| Setting | Default | Purpose |
|---|---|---|
| `autoPromoteConfidence` | 0.85 | Min confidence for auto-promotion |
| `autoPromoteValidations` | 3 | Min validations for auto-promotion |
| `confirmationBoost` | 0.25 | Base boost per confirmation (diminishing) |
| `refutationPenalty` | 0.15 | Base penalty per refutation (amplifying) |
| `confidenceSearchWeight` | 0.1 | Weight of confidence in search scoring |
| `hypothesisInitialConfidence` | 0.3 | Starting confidence for insights/questions |
| `decayRates.default` | 0.95 | Monthly decay rate (default) |
| `decayRates.fact` | 1.0 | No decay for facts |
| `decayRates.rule` | 1.0 | No decay for rules |
| `decayRates.insight` | 0.95 | 5% monthly decay |
| `decayRates.question` | 0.90 | 10% monthly decay |
| `decayRates.workflow` | 0.98 | 2% monthly decay |
| `decayRates.decision` | 1.0 | No decay for decisions |

### Project Configuration (`.knowledge-graph/config.json`)

| Setting | Default | Purpose |
|---|---|---|
| `daemon.port_range_start` | 0 (auto) | Starting port for daemon (0 = OS auto-assign) |
| `daemon.idle_timeout_ms` | 300000 (5 min) | Auto-shutdown when no clients connected |

### Links settings (`links.*`)

Read from the layered settings (`links` section, `src/pr/settings.ts`); defaults in `src/links/config.ts`: `ticket_pattern`, `ignore_paths`, `sweep_files` (50), `code_min_score` (3), `code_relative_floor` (0.5), `refs_only_since` (2026-12-10), `meaning_floor` (0.55), `git_timeout_ms` (2000). The git reader keeps a commit-size cache in `.knowledge-graph/cache/commit-sizes.json`.

## All System Constraints (Quick Reference)

| Constraint | Value | Source |
|---|---|---|
| Max content | 1–5000 chars (Zod hard limit in `client.ts`); per-category size warnings in `store.ts` | `client.ts` / `store.ts` |
| Max summary | 200 chars | `client.ts` zod |
| Keywords per chunk | 1–15, each 2+ chars | `client.ts` zod |
| Domain max length | 50 chars (no min — empty string passes) | `client.ts` zod |
| Embedding dimensions | 1024, fixed | `types.ts` |
| Proactive surfacing candidates | 5 (hardcoded) | `store.ts` |
| Dedup threshold | 0.88 | `config.ts` |
| Auto-link threshold | 0.82 | `config.ts` |
| Auto-link max per chunk | 5 | `config.ts` |
| issue_create backward-scan floor | 0.5 | `tools/issue.ts` (`BACKSCAN_FLOOR`) |
| issue_create backward-scan per-band cap | 20 | `tools/issue.ts` (`BACKSCAN_LIMIT`) |
| Suggested relation threshold | 0.50 | `linker.ts` |
| Vector search candidates | 50 | `retriever.ts` |
| Graph expansion sources | top 3 hits | `retriever.ts` |
| Graph traversal depth | 1 hop | `retriever.ts` |
| Score: vector weight | 0.55 | `retriever.ts` |
| Score: keyword weight | 0.2 | `retriever.ts` |
| Score: graph weight | 0.2 (in vector results), 0.15 (graph-only) | `retriever.ts` |
| Score: confidence weight | 0.1 | `config.ts` |
| Keyword exact match boost | +0.3 | `retriever.ts` |
| Keyword partial match boost | +0.1 | `retriever.ts` |
| Keyword score cap | 1.0 | `retriever.ts` |
| Term min length (extraction) | 3 chars | `retriever.ts` |
| Keyword-only fallback terms | first 5 | `retriever.ts` |
| Embedding cache | 10,000 LRU | `config.ts` |
| List default limit | 50 | `daemon.ts` |
| Query default limit | 25 (override via `filters.limit`) | `retriever.ts` |

| Chunk→Chunk relation types | 12 | `types.ts` |
| Confirmation boost | 0.25 (diminishing) | `config.ts` |
| Refutation penalty | 0.15 (amplifying) | `config.ts` |
| Auto-promote threshold | conf ≥ 0.85, validations ≥ 3 | `config.ts` |
| Refuted threshold | conf < 0.2 | hardcoded |
| Hypothesis initial confidence | 0.3 | `config.ts` |
| Daemon idle timeout | 300s (5 min) | `project.ts` default |
| Daemon startup timeout | 15s | `daemon-manager.ts` |
| Deferred-import retry (R8) | 30 s (`DEFERRED_RETRY_MS`); Ollama probe 5 s (`OLLAMA_PROBE_TIMEOUT_MS`) | `sync/import.ts` |
| MCP tools exposed | 48 | `client.ts` |
| Goal size | no hard cap (only `goal` required/non-empty; keep short — re-injected at start, before edits and periodically) | `goal-store.ts` |
| Chunk categories | 7 (`fact` `rule` `insight` `question` `workflow` `decision` `issue`) | `types.ts` |
| Issue tools (kg beads) | 9 (`issue_create` `issue_update` `issue_close` `issue_list` `issue_ready` `issue_show` `issue_link` `issue_orphans` `issue_stale`); `issue_create` takes `source`; `issue_show` also returns `source`; `issue_show` / `issue_list` no longer return `approval`, and the daemon method `issue_approve` is gone (KG decision 07a5a90c) | `tools/issue.ts` |
| Max issue description | 20,000 chars (`ISSUE_DESCRIPTION_MAX`, `issue_create` and `issue_update`) | `client.ts` |
| `MAX_EMBED_CHARS` | 5,000: only the first 5,000 characters of a text are embedded | `engine/embedder.ts` |
| `issue_approval` chunk column | JSON `{by, at, content_sha256}`, `''` when none; synced in the chunk sync file, imported by the metadata-only path; legacy: never written (KG decision 07a5a90c: no approval command), kept so old values still sync | `types.ts`, `storage/*`, `sync/*` |
| Session-state artifact types | 4 (`active_context` `task` `event` `plan`) | `types.ts` |
| Task statuses | 5 (pending/in_progress/blocked/done/deferred) | `client.ts` zod |
| State compaction keep-recent | 50 events/session | `daemon.ts` |
| Orphan age cutoff | 7 days (default) | `state-prune.ts` / `state-checkpoint.ts` |
| Checkpoint recent-decisions limit | 10 | `state-checkpoint.ts` |

### Storage Backends

Both backends implement the `IStorage` interface (`storage/interface.ts`). Backend selection: `--storage <kuzu|surreal>` or `KNOWLEDGE_STORAGE_BACKEND` env var or `storage.backend` in config.

#### KuzuDB (`storage/kuzu.ts`) — Default

- **Embedding dimensions**: fixed at 1024 (`EMBEDDING_DIMENSIONS` in `types.ts`). Cast as `DOUBLE[1024]` in all create operations. Changing requires full DB migration.
- **Vector index**: HNSW with cosine metric.
- **Cannot SET vector-indexed columns**: `updateChunk()` works around this by saving relations → deleting node → re-creating with new embedding → restoring all relations.
- **Primary keys**: `Chunk.id` (STRING) — must be unique.
- **Chunk defaults**: `layer` defaults to `'core-knowledge'`, `version` starts at 1, timestamps auto-set.
- **Learning columns**: Added via ALTER TABLE migrations — `confidence`, `validation_count`, `refutation_count`, `last_validated_at`, `lifecycle`, `access_count`.
- **SessionState table**: separate node table for volatile working memory. **No embedding, no vector index** → `updateSessionState()` uses cheap in-place `SET` (no delete+recreate workaround). Not synced.

#### SurrealDB (`storage/surreal.ts`) — Opt-in

- **Embedded mode**: Uses `@surrealdb/node` with `surrealkv://` protocol. No external server needed.
- **Namespace/database**: `knowledge` / `graph`.
- **Schema**: SCHEMAFULL `chunk` table with all 24 fields. `embedding` field is `array<float>`.
- **Vector index**: HNSW with COSINE distance, 1024 dimensions (same as KuzuDB).
- **No vector-indexed column limitation**: `updateChunk()` uses direct `UPDATE` — no workaround needed.
- **Record IDs**: SurrealDB returns `RecordId` objects (`chunk:uuid`). `extractId()` helper strips the table prefix.
- **Reserved words**: `REQUIRES` is reserved in SurrealDB — mapped to `requires_rel` table internally.
- **Relation tables**: 15 TYPE RELATION tables (FROM chunk TO chunk), mapped via `SURREAL_REL_TABLE`.
- **KNN syntax**: `embedding <|K, COSINE|> $vec` with `vector::distance::knn()` for distance.
- **SessionState table**: SCHEMAFULL `session_state` table for volatile working memory — no embedding, no vector index, direct `UPDATE`. Defined with `DEFINE ... IF NOT EXISTS`. Not synced.

## Key Files

| File | Purpose |
|------|---------|
| `src/cli.ts` | CLI entry point — command dispatch, config resolution, project detection |
| `src/core.ts` | Creates and wires all engine components (used by daemon) |
| `src/daemon.ts` | Daemon process — HTTP server, DB lock owner, dashboard host |
| `src/daemon-manager.ts` | Ensures daemon is running, spawns new one if needed |
| `src/client.ts` | MCP stdio-to-HTTP proxy (forwards tool calls to daemon) |
| `src/http-utils.ts` | Shared localhost CORS/origin checks, request body reader, HTTP request error helpers |
| `src/version.ts` | Runtime version lookup from `package.json` |
| `src/project.ts` | Per-project `.knowledge-graph/` management, discovery, registry |
| `src/rpc.ts` | JSON-RPC 2.0 request/response utilities |
| `src/types.ts` | All shared types, relation maps, constants |
| `src/config.ts` | Config loading, defaults, env/CLI override resolution |
| `src/storage/interface.ts` | IStorage abstraction + `createStorage()` backend factory |
| `src/storage/kuzu.ts` | KuzuDB storage backend — CRUD, vector search, schema migrations |
| `src/storage/surreal.ts` | SurrealDB storage backend — embedded mode, SCHEMAFULL tables |
| `src/engine/embedder.ts` | Ollama embeddings with SHA256-keyed LRU cache |
| `src/engine/retriever.ts` | Hybrid search pipeline: vector + keyword + graph + confidence |
| `src/engine/linker.ts` | Auto-linking + suggested relation matching |
| `src/engine/confidence.ts` | Confidence scoring formulas + temporal decay |
| `src/engine/projection.ts` | Cross-session focus/task board projection (`state_projection`) |
| `src/tools/store.ts` | Store handler — dedup, learning defaults, proactive surfacing |
| `src/tools/query.ts` | Query handler — delegates to retriever |
| `src/tools/list.ts` | List handler — effective confidence with decay |
| `src/tools/evolve.ts` | Evolve handler — content update with confidence preservation |
| `src/tools/validate.ts` | Validate handler — confirm/refute lifecycle state machine |
| `src/tools/promote.ts` | Promote handler — lifecycle graduation |
| `src/tools/link.ts` | Link handler — create chunk→chunk edges |
| `src/tools/delete.ts` | Delete handler — remove chunk + all edges |
| `src/sync/self-writes.ts` | Self-write ledger (mtimes of sync files this daemon wrote) so the import gate ignores its own exports |
| `src/sync/sync-base.ts` | Per-database base map `<dbPath>.synced.json` (projection hashes, bead `blocked_by`), `decide`, `diffFields`, `chunkFromSyncFile`, `loadSyncBase` |
| `src/sync/status.ts` | `sync/.status.json` (`git_conflict`, `export_refused`, `export_failed`, `import_deferred`, `import_failed`; atomic write, deleted when clear), `deferredIds`, `formatStatusLines` (`kg sync status`), doctor's tracked-manifest line |
| `scripts/sync-visible-test.ts` | Team readiness 3 parts A, B, D: status helpers, exporter failure map + shutdown record + deferred hold, hook "KG sync problem" lines and `kg sync status` (source, temp KuzuDB) |
| `scripts/sync-defer-test.ts` | Team readiness 3 R8: deferral per chunk, `retryDeferred`, `DeferredRetry` + Ollama probe, `import_failed` (parts A-D, P; source, fake embedders) |
| `scripts/team-sync-visible-test.ts` | Team readiness 3 two-machine cases T-8 (failed export) and T-9 (no Ollama on B); same fixture as `team-sync-test.ts` |
| `scripts/sync-visible-daemon-test.ts` | Team readiness 3 daemon end to end: forced export failure shown by hook and CLI, shutdown record, re-queue at start (temp daemon + fake Ollama; needs `npm run build`) |
| `src/sync/kg-format.ts` | `kg_format` in `config.json` vs `KG_FORMAT`: read, raise, refusal text, write guard, `kg init` refusal |
| `scripts/issue-ghost-test.ts` | Ghost-issue fix: evolve refuses beads (a no-ref issue-category chunk still evolves), `issue_update` title/description edit in place + sync file, read side ignores empty `issue_ref`, cleanup script dry run/apply (Part B needs `npm run build` + Ollama) |
| `scripts/cleanup-ghost-issues.ts` | One-off: lists (default / `--dry-run`) or deletes (`--apply`) archive ghosts through the daemon's `knowledge_delete` RPC so their sync files go too |
| `scripts/sync-dataloss-test.ts` | Sync data-loss regressions: unparseable file never deletes, shutdown ordering, pre-export import, evolve archive export |
| `scripts/sync-gate-test.ts` | Import gate vs own exports / pulled add-modify-delete; sync file without sync_id imports once |
| `scripts/sync-rules-test.ts` | Team readiness 2 parts A-D: stable stringify, canonical file, `mergeBlockedBy`, base map and `decide`, write helper (R4/R5/R6/R9), import rules R0-R3, delete conflicts, `resolveConflict` |
| `scripts/sync-base-test.ts` | Team readiness 2 parts A, B, C, E: `sync_extra` column and `dbPath`, status file and `kg_format`, auto-exporter rules, `kg init` / doctor / `kg sync` output |
| `scripts/sync-daemon-test.ts` | Team readiness 2 daemon wiring: import before every mutating call, format raise, write guard, `sync_resolve` (temp daemon, needs `npm run build`) |
| `scripts/team-sync-test.ts` | Team readiness 2 two-machine test T-0..T-7, T-10..T-13 on a bare git remote; fixture `scripts/fixtures/team-sync.ts` |
| `scripts/init-gitignore-test.ts` | `kg init` .gitignore entries: project at a repo root, in a subfolder of a repo, under a submodule (`.git` file); idempotent. Pure (temp folders + `git`), `npx tsx scripts/init-gitignore-test.ts` |
| `scripts/worktree-kg-test.ts` | Worktree-shared KG end to end: a temp repo with a real `git worktree add`, a temp daemon in the main checkout and a fake Ollama; commands, `kg serve` and `kg_find_dir` reach the main project with no second daemon; `kg pr new` for a bead only the main KG holds, gate, todo sync, tick and evidence run from the worktree; worktree `git status` clean; `kg init` / `setup-hooks` / `setup-skills` refused; the format refusal (needs `npm run build`) |
| `scripts/registry-test.ts` | F7: concurrent writer processes, folder keys, the old id-keyed file, an unparseable file, a missing folder, a stale lock (needs `npm run build`) |
| `scripts/project-root-test.ts` | One project rule: `discoverProject` walk-up and `.git` stop, `kg init` nested check, `kg_find_dir` (kg-lib.sh) parity with the built `discoverProject` (linked-worktree cases: main with and without a project, bare common folder, relative gitdir, no commondir), CLI from a subfolder (Part B/C need `npm run build`) |
| `src/pr/cli.ts` | `kg pr` / `kg settings` argument parsing and dispatch; the only `src/pr` file that prints |
| `src/pr/config.ts`, `src/pr/settings.ts`, `src/pr/setup.ts` | Setting defaults and key policies; layered settings with F1-F4 (F4: a `ccs` launcher for the codex or gemini family); `kg pr setup` (settings, ignore line; `kg init` now writes the pr section too, `kg pr setup` stays as repair), `setup --check` (also launchers and runners); `flowRequired(projectDir)` (`.knowledge-graph/installed.json` records `.claude/skills/kg-work/SKILL.md`); `kg pr remove` was cut; a pr section with `enabled: false` counts as missing |
| `src/pr/diff-hash.ts`, `src/pr/modules.ts`, `src/pr/bead.ts` | Canonical JSON, diff hash and dirty check (ignores the KG data paths and the KG-owned `config.json` / `installed.json`); the target ref is `<remote>/<target>`, or the local `<target>` when it exists and the remote ref is its ancestor or missing (a branch stacked on an unpushed local branch measures only its own commits; `--base` wins; BR-7); architecture-module map and the one glob matcher; bead read (daemon when healthy, else sync folder); it carries no approval |
| `src/pr/templates.ts`, `src/pr/roles-parse.ts`, `src/pr/render.ts` | Template set loader (short texts from `short_dir`, dropped with a kept T1 when broken; the TODO roles hold an optional `## Problems` section: role `problems`, bullet items `PB-n`, serves nothing, none-text `None.`, no rule uses it until U7), checks T1-T5, T7 (prompt slots used = declared), T8, K1 lookup, roles hash; text-to-items parser; skeleton and row rendering |
| `src/pr/pr-body.ts`, `src/pr/evidence-view.ts`, `assets/pr/templates/PR_BODY.*` | U6b: `writePrBody` (the PR/MR body from the set's body file into `state/pr/<id>/`), `hostCommand` / `detectHost` (the one `gh` / `glab` line `kg pr export` prints), `beadEvidence` (the `evidence` section of `issue_show`); the body file is declared by `set.json` `pr_body`, is not a packet slot, and T7 checks its slots, embed formats and, when the text uses `packet_files`, the `packet_block`, `packet_line` and a `packet_labels` entry per file of the set; `writeBodyCopies`, `pathCleaner` and `cutRequirement` build the `body/` copies; the account file is declared by `set.json` `account` (set v3, `ACCOUNT.md` + `ACCOUNT.roles.json`, seven required sections), is not a packet slot (outside the roles hash), and `ensureAccountFile` in `src/pr/packet-store.ts` writes it; tests: `pr-export`, `pr-evidence`, `pr-templates`, `pr-lint`, `pr-steps`, `pr-skill` |
| `src/pr/packet-store.ts`, `src/pr/evidence.ts` | Packet folder under `state/pr/<id>/`, lookup, `openPacket` (K2) and the parsed model; run ledger, manual checks, claims, row statuses, `evidence sync` |
| `src/pr/lint.ts`, `src/pr/status.ts` | The deterministic linter (K2, P, I, C, B (B5 `Refs:` trailers), G, X, E rules, T6; P3 takes its placeholder tokens from the full and the short text; T10 = `shortCheckProblems`, `templates check` only, never a K1), `kg pr epic check`, `kg pr status` (prime block) |
| `src/pr/gate.ts` | The local completeness gate `kg pr gate`: S0, V1-V3, the packet hash, the hook decision S2/S3 and the bypass |
| `src/pr/gate-hook.ts`, `src/pr/hook-commands.ts` | Neutral shell-command splitter (segments, env words, heredocs); the PR trigger words: recognise a change being opened, made ready or pushed |
| `src/pr/stamp.ts` | `kg pr stamp`: provenance of a slot's file, "edited since stamped" (P4); also the provenance of a validation |
| `src/tools/step-ref.ts`, `src/tools/issue-steps.ts` | Step beads (decision 6c0e065f): pure ref form `<epic>/<packet>/<T-id>`, tags `pr-step` / `pr-step-dropped`, placeholder embedding (SHA-256 chain, no model call) and sync plan; the daemon method `issue_steps_sync` (daemon `/rpc` only, never an MCP tool, so "MCP tools exposed" stays 48). `issue_list` / `issue_ready` hide steps unless `include_steps`, `issue_show` lists them (`steps`), `issue_close` on an Epic is refused while a step is open, meaning hints skip them, the import gives a step its placeholder vector and never relinks it |
| `src/pr/steps.ts` | `kg pr todo sync` / `kg pr tick` / `kg pr abandon`: TODO.md to step specs (with `(after T-x)` blockers), `tickTask` (per-packet `.tick.lock`, W4/W5 refusal, the tick snapshot in `packet.json` `ticks`), the call to `issue_steps_sync` (never starts a daemon), packet abandon |
| `src/pr/runner.ts`, `src/pr/verdict.ts`, `src/pr/validate.ts` | The runner seam (built-in `claude` runner, per-machine launcher, the only place that starts a process from runner settings), the Validation parser and status tightening, `kg pr validate` (prompt assembly, retry, timeout, `VALIDATION.md` + `verdict.json`) |
| `scripts/fixtures/fake-runner.mjs`, `scripts/fixtures/validation-answer.ts` | A fake runner program (answers from `FAKE_RUNNER_ANSWERS`) and a well-formed Validation answer for the runner / validate tests |
| `src/pr/export.ts` | `kg pr export`: the hashes in `handed_over`, the PR body in local state, the W4 hand-over row (`state_set_context`); `renderEpicFile` (the Epic text the validation prompt reads) |
| `src/pr/epic-goal.ts` | W3: the session goal written from the Epic (roles acceptance_criteria and out_of_scope), root only, origin epic |
| `scripts/goal-epic-test.ts` | W3: decideEpicGoal, epicGoalInput / applyEpicGoal, kg pr new and kg prime |
| `src/pr/feedback.ts` | `kg pr feedback`: findings keyed by a hash of their text, the copy in validations/, ready life_store calls (W4) |
| `skills/kg-work/SKILL.md` | The one general work skill (U6, spec W5.4): flow, invariants, ten blocks, if-then and classification tables, three examples, under 150 lines; installed by kg init like the other skills |
| `scripts/pr-feedback-test.ts` | kg pr feedback: findings, copy, marks, JSON, CLI, the learning loop through a temp daemon |
| `scripts/pr-skill-test.ts` | --grounding, the kg-work skill's shape, line budget and the names it uses |
| `assets/pr/templates/` | The shipped template set (data, copied into `dist/` by the build) |
| `scripts/fixtures/pr-git.ts`, `scripts/fixtures/pr-fixture.ts`, `scripts/fixtures/pr-daemon.ts` | Scratch git repos; a project that adopted the PR flow and a lint-clean packet (`makeGoodPacket`); a temp daemon |
| `scripts/issue-approval-test.ts` | Legacy approval column, sync file, `issue_create` source, the 20,000 cap, `MAX_EMBED_CHARS`, no `issue_approve` (temp KuzuDB, fake embedder) |
| `scripts/pr-*-test.ts` | One test per PR-flow area: cli, diff-hash, settings, bead, modules, templates, parse, no-literal (principle PR5), packet, evidence, lint (one mutation per rule), change-table (spec 6.8), gate, hook, stamp, export, setup, prime |
| `src/tools/chunk-id.ts` | Chunk-id prefix resolution (unique ≥8-hex-char prefix → full id) applied to every chunk-id RPC param |
| `src/activity-log.ts` | `.knowledge-graph/activity.log` append + size-based rotation (5 MB, `KG_ACTIVITY_LOG_MAX_BYTES`, keeps one `.1`) |
| `scripts/chunk-id-test.ts` | Prefix-resolution tests: storage + resolver (temp KuzuDB), daemon RPC end-to-end |
| `scripts/activity-log-test.ts` | activity.log rotation + hook `turn_stop` event tests |
| `src/session-store.ts` | Machine-wide session dictionary (`~/.knowledge-graph/sessions/<id>.json`): read/write/fill-empty/resolveRoot/audit/teammate+continuation detection — shared by client, CLI, hooks |
| `scripts/session-test.ts` | Session dictionary tests: Part A pure store, Part B built-CLI (set/list/show, audit hook, prime clear chaining) |
| `src/goal-store.ts` | Per-session goal file store (read/write/archive/list/format; origin, issue_ref, source/mismatch/goal_set lines, bead status from sync/chunks, re-check throttle, `decideEpicGoal`, the replaced reason) — shared by handler, hooks, injectors |
| `src/tools/goal.ts` | `goal_set` / `goal_clear` handlers — validate-and-echo (the `kg goal bind` hook writes or archives) |
| `src/tools/decision.ts` | Decision-record handler — durable `decision` chunk, dedup bypassed |
| `src/tools/state-context.ts` | `state_set_context` / `state_get_context` handlers |
| `src/tools/state-plan.ts` | `state_save_plan` / `state_get_plan` handlers (immutable versioned clones) |
| `src/tools/state-task.ts` | `state_task_upsert` / `state_task_list` handlers |
| `src/tools/state-checkpoint.ts` | `state_checkpoint` / `state_resume` handlers (fold + resume briefing) |
| `src/tools/state-prune.ts` | `state_prune` (surface) + `state_evict_orphans` (evict) handlers — anti-orphaning |
| `src/tools/state-compact.ts` | `state_compact` handler — fold old active-context events |
| `src/tools/import-memory-bank.ts` | `parseDecisionLog()` — flat-file memory-bank → `decision` chunks (CLI) |

| `src/dashboard/server.ts` | Dashboard HTTP server + SSE event streaming |
| `src/dashboard/events.ts` | EventBus for pipeline step events |
| `src/dashboard/api.ts` | Dashboard REST API (stats, chunk-node graph, chunk detail, search) |
| `src/dashboard/index.html` | Dashboard SPA (graph viz, event timeline, detail panel) |
| `src/kuzu.d.ts` | Type declarations for the kuzu npm package |
| `scripts/regression-test.ts` | Regression suite covering all tool features |
| `scripts/daemon-integration-test.ts` | Verifies daemon startup, health/connect/disconnect/shutdown against built `dist/` |
| `scripts/build-artifact-test.ts` | Verifies `dist/` contains expected compiled outputs and copied assets |
| `scripts/envelope-test.ts` | Verifies `classifyError`/`wrapSuccess`/`wrapError` map real handler messages to the right code+retryable (pure, no daemon) |
| `scripts/goal-test.ts` | Verifies the per-session goal store + CLI goal hooks/injectors (bind, set/clear, on-close, on-anchor, pre-edit, context, prime); Part A pure, Part B/W against dist/ (no daemon), Part S (U2 step lines, markers per actor, epic fold; no daemon, PATH without git), Part C temp daemon + fake Ollama |
| `scripts/workflow-hooks-test.ts` | W1 hook generator test: nudges reach the model, subagent nudge, Stop guard, no consult-gate script written and a failed Bash command prints nothing, registrations, removal, doctor (bash + jq, temp project; needs `npm run build`) |
| `scripts/fake-ollama.ts` | Deterministic fake Ollama (`/api/tags`, `/api/embed`) for tests that start a temp daemon |
| `src/links/format.ts` | Output shapes of KG links; L1 holds the `kg prime` `Refs:` line (`refsPrimeLine`); L2 adds the text block of `kg links` and the prime `Files of` / `Full list` lines |
| `src/links/bead-links.ts` | `bead_links` element model: parse/format, latest-wins merge, both-sides view, footer line, sync-folder bead read |
| `src/links/config.ts` | `links.*` settings and their defaults |
| `src/links/git-history.ts` | The only git reader of links: `runGit`, commits naming a bead, blame, file history, commit-size cache |
| `src/links/related.ts` | The code kind, the assembled lookup (`computeRelated`), a bead's files (`beadFiles`, W2) |
| `src/consult-push.ts` | consult-push R-2..R-4: `buildPush` (beads, chunks, hits under one 2000 ms budget, never throws), `consultPush` (the per-agent record `kg-pushed-<key>` and the `KG push:` reason line), `markerDir` / `pushedFile` |
| `src/links/path-rank.ts` | consult-push R-1: `rankBeadsForFile` (file, beads, settings, optional `deadline` in epoch ms, turned into the time left before every git call and batch; a timeout keeps the beads found so far, sorted -> ranked `{ref, score, newest, commits, files}`, prints nothing; the pre-edit hook reuses it) and `relToRoot` |
| `scripts/links-path-test.ts` | consult-push R-1 / EV-1 cases: root and subfolder project, relative and absolute path, empty lines, sweep, tie, 3 decimals, ignore_paths, time budget |
| `src/tools/decision-work.ts` | The work field of a decision (tags `work:<ref>` / `work:none`): `recordDecisionWithWork` (validate before any write, `open_bead`), `handleDecisionSetWork`, `workOf` |
| `src/promises.ts`, `src/promises-cli.ts` | `openPromises` (sync folder only, the done-bead rule), `kg promises`, `kg promises set` |
| `src/close-gate.ts` | `closeParams`: the client's packet lint before a close, sends `packet_lint_passed` / `packet_id` / `closed_by` or refuses |
| `scripts/decision-work-test.ts`, `scripts/promises-test.ts`, `scripts/close-gate-test.ts` | Decision promises: work field and `decision_set_work` (temp KuzuDB); the reader, `kg promises` and the prime line (fixture sync folders, needs `npm run build`); the client close gate and a raw-RPC refusal (needs `npm run build`) |
| `src/links/cli.ts` | `kg links` and `kg links confirm` (the only file under `src/links` that prints) |
| `scripts/links-anchor-test.ts` | Links L1: anchor edge is manual/synced/relink-proof, backfill dry-run selection + guards (source, temp KuzuDB, no Ollama) |
| `scripts/links-format-test.ts` | Links L1: prime `Refs:` line; Part A pure, Part B temp daemon + `kg prime` (needs `npm run build`); L2: the text block |
| `scripts/links-git-test.ts` | Links L2: the git reader and the code kind on scratch repositories |
| `scripts/links-sync-test.ts` | Links L2: `bead_links` column, element model, sync merge and re-export, `issue_relate`, the issue_related base |
| `scripts/links-related-test.ts` | Links L2: no bead-to-bead auto edge; the assembled lookup |
| `scripts/links-cli-test.ts` | Links L2: `kg links`, `kg links confirm`, MCP `issue_related` / `issue_relate` (Part B needs `npm run build`) |
| `scripts/bead-files-test.ts` | W2: `issue_show.files`, prime `Files of`, `attachment_add` refusal (Part B needs `npm run build`) |
| `scripts/backfill-bead-edges.ts` | One-time backfill of lost anchor edges: dry run on a COPY of a database by default; `--apply` is owner only |
| `scripts/setup-hooks.sh` | Installs KG enforcement hooks into `.claude/hooks/` (also generates `kg-run.sh`); the TypeScript installer runs it in a temp folder and writes the shared registrations itself, `kg setup-hooks --local` runs it in place |
| `src/artifacts.ts` | The installer (TR4): artifact list reader, content versions, ok/stale/modified/missing states, hook generation, shared-settings merge, `installed.json`, legacy cleanup, `installArtifacts`, `inspectProject` |
| `artifacts.json` | The shipped artifact list (rule, 9 skills with their `previous` hashes, hooks), read from the package root of the running build |
| `rules/knowledge-graph.md` | The protocol rule "kg protocol v1": which KG call at which moment, which skill to load when; installed to `.claude/rules/` |
| `scripts/artifacts-test.ts` | Installer tests: Part A pure helpers, Part B install, states, legacy cleanup, format refusal (source, temp folders, bash + jq) |
| `scripts/team-onboarding-test.ts` | TR4 end to end: kg init / setup-hooks / setup-skills / doctor, a clone with no `kg` on PATH, `ARTIFACTS_HASH` (parts H, A, F, C, E1, B, E2; needs `npm run build`) |
| `scripts/install-test.ts` | TR5 Part D (D5: KG_REF and the install record): `install.sh` end to end (no jq, `curl \| bash` from a `file://` URL in a KG project, the local form, the update path, D4 hardening: rsync, normalised KG_HOME, foreign kg kept, failed-upgrade build, changed KG_REPO_URL); temp HOME/KG_HOME/KG_BIN_DIR, hermetic PATH, fake claude/brew/npm, real builds in temp folders (several minutes) |
| `scripts/serve-noproject-test.ts` | TR5 Part G: `kg serve` with no project (one instructions line, zero tools, exit 0 on stdin end, `CLAUDE_PROJECT_DIR` start folder) and `kg setup`'s `claude mcp add` line (needs `npm run build`) |
| `scripts/protocol-test.ts` | W0: the rule and `artifacts.json` (R), the 9 skills (S), the reader and `previous` (L), `kg prime` with and without the rule (P; needs `npm run build`) |
| `src/install-source.ts` | Release channel: reads `.install-source.json` (written by install.sh in the package folder; `KG_INSTALL_SOURCE_FILE` overrides the path, tests only), formats doctor's `Installed from:` line (ok for a remote install, warn for a local folder or no record), and `checkUpdate`: for a remote install of a branch, `git ls-remote <repo> refs/heads/<ref>` within 3 s; a different commit gives the warning `Update available: <ref> is at <short>, installed <short> | fix: re-run the installer`; a tag, a commit, a local install, a failure or a timeout is silent (warnings never fail `kg doctor`) |
| `scripts/release.sh` | Release channel: `release.sh dev\|live [<commit>] [--dry-run]` (remote `origin`, `KG_RELEASE_REMOTE` overrides): `dev` moves `env/dev` to `origin/main`, `live` moves `env/live` to `origin/env/dev` and creates the annotated tag `live-<UTC YYYY.MM.DD>-r<N>` (N = 1 + the highest of that date on the remote), one `git push --atomic`, never forced; refuses a target not contained in its source branch or a move that is not a fast-forward, prints `env/<env> already at <short>` and pushes nothing when there already; a live release only on the owner's word |
| `scripts/install-source-test.ts` | Release channel EV-2: the record reader, every `Installed from:` form, the update check against a temp bare repo (up to date, outdated, tag, unreachable, a hanging fake git answered within 3.5 s) and the built `kg doctor` still ending with `All checks passed!` |
| `scripts/release-test.ts` | Release channel EV-3: `release.sh` on scratch repos with a bare remote (dev, live, second live, already at, dry run, outside the source, backwards, sideways, a refused tag push leaving the branch in place) |
| `scripts/remove-hooks.sh` | Removes KG enforcement hooks from `.claude/hooks/` |
| `docs/architecture.md` | 4-layer architecture overview, data flows, config, limitations |
| `docs/mcp-server.md` | Layer 1: CLI, transport, startup, shutdown lifecycle |
| `docs/tool-handlers.md` | Layer 2: Each tool handler's internal flow and parameters |
| `docs/engine.md` | Layer 3: Embedder, Retriever, Linker pipeline details |
| `docs/storage.md` | Layer 4: KuzuDB/SurrealDB schema, CRUD, vector index |
| `docs/tools.md` | MCP tool reference (user-facing parameter tables, return types) |
| `docs/metadata.md` | Metadata schema reference (field constraints, normalization) |
| `docs/claude-interaction.md` | ASCII diagrams of all system flows |

## Documentation Consistency

After any code change, run the `sync-docs` skill (`.claude/skills/sync-docs/SKILL.md`) to keep `CLAUDE.md`, `docs/`, and code in sync. The skill defines what to check and which files to update for each type of change. See `.claude/skills/sync-docs/references/doc-map.md` for the full change-to-file matrix.
