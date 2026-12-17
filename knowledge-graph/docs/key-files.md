# Key files

Moved word for word from the package CLAUDE.md.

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
| `src/import-progress.ts` | Pure helpers of "importing N of M": `LONG_IMPORT_MIN_CHUNKS`, `importingLine`, `startupAnswer`, `isImportingMessage` (daemon, client and `kg prime` share the wording) |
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
| `scripts/import-relink-note-test.ts` | The import relink note (stopped import, next import relinks, dropped id, broken note, unwritable folder) and the removal check past 10,000 chunks (Part B, about 4 minutes) |
| `scripts/settings-source-line-test.ts` | The settings line of `kg change status` and `kg doctor` in a linked worktree (temp git repository; needs `npm run build`) |
| `scripts/issue-show-cli-test.ts` | `kg issue show <ref>` against a temp daemon with the fake Ollama (needs `npm run build`) |
| `scripts/prompt-goal-cut-test.ts` | The prompt hook cuts Done when and Not in scope to 300 characters; session start and `kg goal get` stay full (needs `npm run build`) |
| `scripts/import-progress-test.ts` | "importing N of M", in-process: the line, `importAll` count and `onProgress`, the `importing` envelope |
| `scripts/import-progress-daemon-test.ts` | Same bead on temp daemons: calls answered during a long import, queued call, short import, `kg prime`, stop and restart, Ollama failing |
| `scripts/team-sync-visible-test.ts` | Team readiness 3 two-machine cases T-8 (failed export) and T-9 (no Ollama on B); same fixture as `team-sync-test.ts` |
| `scripts/sync-visible-daemon-test.ts` | Team readiness 3 daemon end to end: forced export failure shown by hook and CLI, shutdown record, re-queue at start (temp daemon + fake Ollama; needs `npm run build`) |
| `src/sync/kg-format.ts` | `kg_format` in `config.json` vs `KG_FORMAT`: read, raise, refusal text, write guard, `kg init` refusal |
| `scripts/issue-ghost-test.ts` | Ghost-issue fix: evolve refuses beads (a no-ref issue-category chunk still evolves), `issue_update` title/description edit in place + sync file, read side ignores empty `issue_ref`, cleanup script dry run/apply (Part B needs `npm run build` + Ollama) |
| `scripts/cleanup-ghost-issues.ts` | One-off: lists (default / `--dry-run`) or deletes (`--apply`) archive ghosts through the daemon's `knowledge_delete` RPC so their sync files go too |
| `scripts/sync-self-write-race-test.ts` | Self-write ledger race: a pull between a chunk write and the end of a flush or a full export stays visible to the import gate; the stamp rules |
| `scripts/sync-dataloss-test.ts` | Sync data-loss regressions: unparseable file never deletes, shutdown ordering, pre-export import, evolve archive export |
| `scripts/sync-gate-test.ts` | Import gate vs own exports / pulled add-modify-delete; sync file without sync_id imports once |
| `scripts/sync-rules-test.ts` | Team readiness 2 parts A-D: stable stringify, canonical file, `mergeBlockedBy`, base map and `decide`, write helper (R4/R5/R6/R9), import rules R0-R3, delete conflicts, `resolveConflict` |
| `scripts/sync-base-test.ts` | Team readiness 2 parts A, B, C, E: `sync_extra` column and `dbPath`, status file and `kg_format`, auto-exporter rules, `kg init` / doctor / `kg sync` output |
| `scripts/sync-daemon-test.ts` | Team readiness 2 daemon wiring: import before every mutating call, format raise, write guard, `sync_resolve` (temp daemon, needs `npm run build`) |
| `scripts/team-sync-test.ts` | Team readiness 2 two-machine test T-0..T-7, T-10..T-13 on a bare git remote; fixture `scripts/fixtures/team-sync.ts` |
| `scripts/init-gitignore-test.ts` | `kg init` .gitignore entries: project at a repo root, in a subfolder of a repo, under a submodule (`.git` file); idempotent. Pure (temp folders + `git`), `npx tsx scripts/init-gitignore-test.ts` |
| `scripts/worktree-kg-test.ts` | Worktree-shared KG end to end: a temp repo with a real `git worktree add`, a temp daemon in the main checkout and a fake Ollama; commands, `kg serve` and `kg_find_dir` reach the main project with no second daemon; `kg change new` for a bead only the main KG holds, gate, todo sync, tick and evidence run from the worktree; worktree `git status` clean; `kg init` / `setup-hooks` / `setup-skills` refused; the format refusal (needs `npm run build`) |
| `scripts/worktree-hook-test.ts` | Epic knowle-rh8cloq: `kg goal pre-edit` and `kg prime` with `CLAUDE_PROJECT_DIR` = the main checkout and the input `cwd` / `file_path` in a real linked worktree under `.claude/worktrees/` (no-packet line, consult push beads, no file, another repository, a session started inside the worktree); knowle-el5whql: the same for a submodule and separate-git-dir repositories, and `editFolder` through symbolic links |
| `scripts/registry-test.ts` | F7: concurrent writer processes, folder keys, the old id-keyed file, an unparseable file, a missing folder, a stale lock (needs `npm run build`) |
| `scripts/project-root-test.ts` | One project rule: `discoverProject` walk-up and `.git` stop, `kg init` nested check, `kg_find_dir` (kg-lib.sh) parity with the built `discoverProject` (linked-worktree cases: main with and without a project, bare common folder, relative gitdir, no commondir; submodule and separate-git-dir worktrees through `core.worktree`: every accepted and refused config form, untrusted targets, symbolic links, no git process), CLI from a subfolder (Part B/C need `npm run build`) |
| `src/pr/cli.ts` | `kg change` / `kg settings` argument parsing and dispatch; the only `src/pr` file that prints |
| `src/pr/agent-review.ts` | Agent review of the Epic and the output contract (`runReview`, review records bound to the text hash under `.knowledge-graph/state/reviews/`, `currentRecord`, `currentEpicRecord` (the newest record of the Epic by text hash of the whole text or of the description alone, or by `epic_key`), `splitEpicTitle`, `epicKey`, the isolated working folder); `src/pr/review-converge.ts` holds its pure re-review rules (changed lines, quoted-passage placement, the P-numbers of `--answer`, the Converged line); `src/pr/validation-rules.ts` holds `packetHash` and rules V1 to V5, run by the gate and by `lint --complete` |
| `src/pr/person-prompt.ts`, `src/pr/review.ts` | Urgent work: the hook's record of the person's prompts (`kg-person-<root>.d/`, one file per record, in the hook marks folder; `declaresUrgent`, `latestUrgent`, `latestAfter`); `kg change review --person` (`recordReview`, bound to the packet and diff hashes; gate rules U1, U2 live in `gate.ts`) |
| `src/pr/settings-write.ts`, `src/pr/pr-list.ts` | `kg settings set` / `unset` (write or remove one key of the local, shared or user file; refuses the F findings the change adds, a locked key outside shared, a stricter-only key turned off outside shared); `kg change list` rows (id, branch, target, bead, slot states; read only) |
| `src/pr/config.ts`, `src/pr/settings.ts`, `src/pr/setup.ts` | Setting defaults and key policies; layered settings with F1-F4 (F4: a `ccs` launcher for the codex or gemini family; `fatalFindings` is the check the writer reuses); `kg change setup` (settings, ignore line, the change-flow block in `AGENTS.md` and `GEMINI.md` between `kg-pr-flow` markers: `instructionBlock`, `setupInstructionFiles`, `instructionCheck`; `kg init` now writes the pr section too, `kg change setup` stays as repair), `setup --check` (also launchers and runners); `flowRequired(projectDir)` (`.knowledge-graph/installed.json` records `.claude/skills/kg-work/SKILL.md`); `kg change remove` was cut; a pr section with `enabled: false` counts as missing |
| `src/pr/diff-hash.ts`, `src/pr/modules.ts`, `src/pr/bead.ts` | Canonical JSON, diff hash and dirty check (ignores the KG data paths and the KG-owned `config.json` / `installed.json`); the target ref is `<remote>/<target>`, or the local `<target>` when it exists and the remote ref is its ancestor or missing (a branch stacked on an unpushed local branch measures only its own commits; `--base` wins; BR-7); architecture-module map and the one glob matcher; bead read (daemon when healthy, else sync folder); it carries no approval |
| `src/pr/templates.ts`, `src/pr/roles-parse.ts`, `src/pr/render.ts` | Template set loader (short texts from `short_dir`, dropped with a kept T1 when broken; the TODO roles hold an optional `## Problems` section: role `problems`, bullet items `PB-n`, serves nothing, none-text `None.`, no rule uses it until U7), checks T1-T5, T7 (prompt slots used = declared), T8, K1 lookup, roles hash; text-to-items parser; skeleton and row rendering |
| `src/pr/pr-body.ts`, `src/pr/evidence-view.ts`, `assets/pr/templates/PR_BODY.*` | U6b: `writePrBody` (the change body from the set's body file into `state/pr/<id>/`), `hostCommand` / `detectHost` (the one `gh` / `glab` line `kg change export` prints), `beadEvidence` (the `evidence` section of `issue_show`); the body file is declared by `set.json` `pr_body`, is not a packet slot, and T7 checks its slots, embed formats and, when the text uses `packet_files`, the `packet_block`, `packet_line` and a `packet_labels` entry per file of the set; `writeBodyCopies`, `pathCleaner` and `cutRequirement` build the `body/` copies; the account file is declared by `set.json` `account` (set v3, `ACCOUNT.md` + `ACCOUNT.roles.json`, seven required sections), is not a packet slot (outside the roles hash), and `ensureAccountFile` in `src/pr/packet-store.ts` writes it; tests: `pr-export`, `pr-evidence`, `pr-templates`, `pr-lint`, `pr-steps`, `pr-skill` |
| `src/pr/packet-store.ts`, `src/pr/evidence.ts` | Packet folder under `state/pr/<id>/`, lookup, `openPacket` (K2) and the parsed model; run ledger, manual checks, claims, row statuses, `evidence sync` |
| `src/pr/epic-quality.ts` | P5 (name not in the terms section) and P6 (number without a source) over one parsed file, read from `EPIC.roles.json` (`terms` role, `sourced` sections, `sources` form); called by `checkStructure` in `src/pr/lint.ts`; test `scripts/pr-epic-quality-test.ts` |
| `src/pr/trailer-check.ts` | Epic knowle-jlzmnf7: `refsCase(body, refsTrailer, ref)` (ok / missing / not-last / shares text-above, text-below, subject; decided from git's parsed Refs value), `describeCase` (reason and editor-free fix: amend for the newest commit, `GIT_SEQUENCE_EDITOR` rebase form for an older one), `localTrailerChecks` (the `kg goal post-shell` Check lines, at most 3 plus `and N more`); shared by lint B5 and the hook |
| `src/pr/lint.ts`, `src/pr/status.ts` | The deterministic linter (K2, P, I, C, B (B5 `Refs:` trailers judged by `refsCase` of `src/pr/trailer-check.ts`: a `Refs:` line git does not read as a trailer gets its own message and the fix of its case), G, X, E rules, T6; P3 takes its placeholder tokens from the full and the short text; T10 = `shortCheckProblems`, `templates check` only, never a K1), `kg change epic check`, `kg change status` (prime block) |
| `src/pr/gate.ts` | The local completeness gate `kg change gate`: S0, V1-V3, the packet hash, the hook decision S2/S3 and the bypass |
| `src/pr/gate-target.ts` | The one resolver of what a hooked command acts on: `resolveFolder` (repository by `--git-common-dir`, branch checked out), `lookupChange` (the packet that recorded a change number or address), `withBranchCheckout` (the gate reads the judged branch) |
| `src/pr/gate-hook.ts`, `src/pr/hook-commands.ts` | Neutral shell-command splitter (segments, env words, heredocs); the change trigger words: recognise a change being opened, made ready or pushed |
| `src/pr/stamp.ts` | `kg change stamp`: provenance of a slot's file, "edited since stamped" (P4); also the provenance of a validation |
| `src/tools/step-ref.ts`, `src/tools/issue-steps.ts` | Step beads (decision 6c0e065f): pure ref form `<epic>/<packet>/<T-id>`, tags `pr-step` / `pr-step-dropped`, placeholder embedding (SHA-256 chain, no model call) and sync plan; the daemon method `issue_steps_sync` (daemon `/rpc` only, never an MCP tool, so "MCP tools exposed" stays 48). `issue_list` / `issue_ready` hide steps unless `include_steps`, `issue_show` lists them (`steps`), `issue_close` on an Epic is refused while a step is open, meaning hints skip them, the import gives a step its placeholder vector and never relinks it |
| `src/pr/resume.ts` | `kg change status --resume` (Epic knowle-zs1ifqo): `resumeList` lists the ticked tasks whose served item changed or is gone (tick snapshot hash), whose W4 proof is stale, or that were ticked by hand; `resumeLine` ends each with the untick command; pure, writes nothing |
| `src/pr/consent.ts` | Close consent (Epic knowle-z2lrhvq): pure; `words`, the close/drop/filler/yes word lists, `parseQuestion` (the consent question line), `consentFor(records, ref, beadNames, now)` (command and yes forms, the newest record that names the bead decides, 30 minute window), `PERSON_ASKED_AT_SHAPE` |
| `src/pr/steps.ts` | `kg change todo sync` / `kg change tick` / `kg change abandon`: TODO.md to step specs (with `(after T-x)` blockers), `tickTask` (per-packet `.tick.lock`, W4/W5 refusal, the tick snapshot in `packet.json` `ticks`), the call to `issue_steps_sync` (never starts a daemon), packet abandon |
| `src/pr/runner.ts`, `src/pr/verdict.ts`, `src/pr/validate.ts` | The runner seam (built-in `claude` and `codex` runners (`claude-bare` and `gemini` wait for a smoke run: bead knowle-3iiunv4), per-machine launcher (refused for the sealed validate and Epic review steps, `sealedRunnerRefusal`), the only place that starts a process from runner settings), the Validation parser and status tightening, `kg change validate` (prompt assembly, retry, timeout, `VALIDATION.md` + `verdict.json`; runs the runner in the sealed copy, signal handling, exit 130) |
| `src/pr/sealed-copy.ts` | The sealed copy of a commit (`makeSealedCopy`, `removeSealedCopy`, leave-out names), the clean-tracked check (`assertCleanTracked`), `readHead` (Epic knowle-um4mc6z) |
| `scripts/pr-sealed-validate-test.ts`, `scripts/fixtures/validate-harness.ts`, `scripts/fixtures/golden/`, `scripts/probes/sealed-probe.ts` | The sealed-validation tests (parts A to E), the child process of the signal tests, golden copies of the validation question, and the real-claude probe script (not in the suite) |
| `scripts/person-race-test.ts`, `scripts/person-records-test.ts`, `scripts/fixtures/person-writer.ts` | The person record store: two windows of one root saving at once (child window stopped by a FIFO handshake), and names, cleanup, reader and failure edges; the helper is the child window |
| `scripts/fixtures/fake-runner.mjs`, `scripts/fixtures/validation-answer.ts` | A fake runner program (answers from `FAKE_RUNNER_ANSWERS`) and a well-formed Validation answer for the runner / validate tests |
| `src/pr/uploads.ts` | GitLab evidence uploads: `parseAnswers` (the answers file of `glab api .../uploads`), `matchAnswers`, `needUpload`; read by `kg change export --uploads <file>` |
| `src/pr/export.ts` | `kg change export [--url A] [--draft] [--uploads F]`: the hashes in `handed_over`, the change body in local state, the W4 hand-over row (`state_set_context`); `renderEpicFile` (the Epic text the validation prompt reads) |
| `src/pr/epic-goal.ts` | W3: the session goal written from the Epic (roles acceptance_criteria and out_of_scope), root only, origin epic |
| `scripts/goal-epic-test.ts` | W3: decideEpicGoal, epicGoalInput / applyEpicGoal, kg change new and kg prime |
| `src/issue-cap.ts`, `src/pr/bead-write.ts` | The description cap (30,000, `descriptionCapLine`, `assertDescriptionCap`) shared by the MCP schema and the daemon handlers; `kg change bead write` (file read, UTF-8 and byte-order-mark handling, title split by `splitEpicTitle`, cap check, `ensureDaemon`, `issue_create` / `issue_update` over `/rpc`) |
| `scripts/bead-write-test.ts`, `scripts/bead-write-docs-test.ts` | `kg change bead write` against a temp daemon (create, update, faults, cap, refusals, review kept); the docs and skills name the command and the cap and no raw daemon call |
| `scripts/bead-refresh-test.ts` | `kg change bead refresh`: criterion lines, citations, older packets, refusals, goal cases |
| `src/pr/feedback.ts` | `kg change feedback`: findings keyed by a hash of their text, the copy in validations/, ready life_store calls (W4) |
| `skills/kg-work/SKILL.md` | The one general work skill (U6, spec W5.4): flow, invariants, ten blocks, if-then and classification tables, three examples, under 150 lines; installed by kg init like the other skills |
| `scripts/pr-feedback-test.ts` | kg change feedback: findings, copy, marks, JSON, CLI, the learning loop through a temp daemon |
| `scripts/pr-skill-test.ts` | --grounding, the kg-work skill's shape, line budget and the names it uses |
| `scripts/settings-roles-docs-test.ts` | The checker settings by role: no old key outside the old-name tables, the kg-work skill, docs/cli.md, this repository's settings file and KG_FORMAT 26 |
| `assets/pr/templates/` | The shipped template set (data, copied into `dist/` by the build) |
| `scripts/fixtures/pr-git.ts`, `scripts/fixtures/pr-fixture.ts`, `scripts/fixtures/pr-daemon.ts` | Scratch git repos; a project that adopted the change flow and a lint-clean packet (`makeGoodPacket`, a fresh build; `makeGoodPacketCopy`, a copy of a golden build made once per test file and options key, which the `scripts/pr-*` tests use); a temp daemon |
| `scripts/pr-fixture-copy-test.ts`, `scripts/fixtures/pr-fixture-copy-child.ts` | The built-once sample packet: a copy shares no file, git history, remote or KG folder with the golden copy or another copy; options keys; golden copies removed after a throw or `process.exit` (the child file is the process it spawns) |
| `scripts/issue-approval-test.ts` | Legacy approval column, sync file, `issue_create` source, the 30,000 cap in the schema and the daemon handlers, `MAX_EMBED_CHARS`, no `issue_approve` (temp KuzuDB, fake embedder) |
| `scripts/change-name-test.ts`, `scripts/change-flow-words-test.ts`, `scripts/fixtures/change-words.ts` | The rename to the change flow (Epic knowle-nxvw46h): `kg change` and its old name `pr` print equal text and exit codes over every command in two copies of one fixture, the lint JSON keys and rule ids equal main's, MCP errors through a temp daemon, a packet written with main's roles hash opens under both names; the words test reads the string literals of `src` (TypeScript compiler API) and the text files and allows only the kept names K1 to K5 |
| `scripts/fixtures/change-flow-main/`, `scripts/fixtures/kg-pr-gate-ee11d80481c4.sh` | The artifact texts of main 1d42b1e and the gate hook upcoz-mobile has installed, for the upgrade cases of `scripts/artifacts-test.ts` Part C and `scripts/pr-hook-test.ts` Part I |
| `scripts/pr-*-test.ts` | One test per change-flow area (`scripts/pr-review-converge-test.ts`: the re-review, `--answer` and the Converged line; `scripts/review-converge-sample.ts` is its live measurement, not a test): cli, diff-hash, settings, bead, modules, templates, parse, no-literal (principle PR5), packet, evidence, lint (one mutation per rule), change-table (spec 6.8), gate, hook, stamp, export, setup, prime; `pr-settings-write-test.ts` (settings set/unset) and `pr-list-test.ts` (kg change list) and `pr-urgent-test.ts` (urgent packets: the person record, `new --urgent`, `review --person`, U1/U2, the status line) and `pr-agent-review-test.ts` (agent review: records, `epic review`, `output review`, commit gate, autonomy V4/V5) |
| `src/tools/chunk-id.ts` | Chunk-id prefix resolution (unique ≥8-hex-char prefix → full id) applied to every chunk-id RPC param |
| `src/activity-log.ts` | `.knowledge-graph/activity.log` append + size-based rotation (5 MB, `KG_ACTIVITY_LOG_MAX_BYTES`, keeps one `.1`) |
| `scripts/chunk-id-test.ts` | Prefix-resolution tests: storage + resolver (temp KuzuDB), daemon RPC end-to-end |
| `scripts/activity-log-test.ts` | activity.log rotation + hook `turn_stop` event tests |
| `src/session-store.ts` | Machine-wide session dictionary (`~/.knowledge-graph/sessions/<id>.json`): read/write/fill-empty/resolveRoot/audit/teammate+continuation detection — shared by client, CLI, hooks |
| `scripts/session-test.ts` | Session dictionary tests: Part A pure store, Part B built-CLI (set/list/show, audit hook, prime clear chaining) |
| `src/goal-store.ts` | Per-session goal file store (read/write/archive/list; goal item builders, rules, named beads, stale line; origin, issue_ref, source/mismatch/goal_set lines, bead status from sync/chunks, re-check throttle, `decideEpicGoal`, the replaced reason) — shared by handler, hooks, injectors |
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
| `scripts/fake-ollama.ts` | Deterministic fake Ollama (`/api/tags`, `/api/embed`) for tests that start a temp daemon; `delayEmbedMs` answers each embed late (a test that blocks its own event loop then times the daemon out) |
| `src/links/format.ts` | Output shapes of KG links; L1 holds the `kg prime` `Refs:` line (`refsPrimeLine`); L2 adds the text block of `kg links` and the prime `Files of` / `Full list` lines |
| `src/links/bead-links.ts` | `bead_links` element model: parse/format, latest-wins merge, both-sides view, footer line, sync-folder bead read |
| `src/links/config.ts` | `links.*` settings and their defaults |
| `src/links/git-history.ts` | The only git reader of links: `runGit`, `runGitBefore` (no git is started once a deadline has passed), commits naming a bead, blame, file history, commit-size cache |
| `scripts/fixtures/hook-clock.cjs`, `scripts/fixtures/hook-clock.ts`, `scripts/hook-clock-test.ts` | Test-only clock preload, its helper (`HOOK_KILL_MS`, `preloadEnv`, `judgeClock`) and its test: the timed hook checks measure the hook's own clock |
| `scripts/fixtures/slow-machine.sh`, `scripts/fixtures/slow-start.cjs`, `scripts/slow-machine-test.ts`, `scripts/fixtures/suite-load-run.sh` | Test-only helper that runs a command under forced slowness (`--git-delay`, `--start-delay` with `--start-match`, `--runner-delay`) to replay the red and green runs of a timed test, its start-delay preload, its test and `suite-load-run.sh FILE...` (the suite runner three times under twelve busy processes; fails on a `FLAKY` or `REAL` line) (timed-tests-2); nothing under src/ or dist/ loads them |
| `src/links/related.ts` | The code kind, the assembled lookup (`computeRelated`), a bead's files (`beadFiles`, W2) |
| `src/consult-push.ts` | consult-push R-2..R-4: `buildPush` (beads, chunks, hits under one 2000 ms budget counted from the hook's start through `spentMs`, never throws), `consultPush` (the per-agent record `kg-pushed-<key>` and the reason line of the `Push:` item), `markerDir` / `pushedFile` |
| `src/hook-block.ts` | `hookBlock(name, items)`: the one shape of every hook injection (`<kg hook="NAME">`, labelled lines in a fixed order, list lines, `</kg>`), `cutBytes`, `cutChars`, `cutAtWord` (a whole-word cut with `…`, shared by the Epic goal and the prompt goal cut), `oneLine`, `blockSafe` |
| `scripts/hook-block-test.ts`, `scripts/session-pointer-test.ts`, `scripts/hook-robust-test.ts`, `scripts/hook-size-test.ts`, `scripts/fixtures/hook-size/` | Hook injections (knowle-qkylt3j): pure pieces, the pointer guard, never-blocks, and the byte budgets with the recorded daemon answers |
| `src/post-shell.ts` | Epic knowle-p4knd8w AC-5: `changedTrackedFiles(workDir)` (tracked files that differ from HEAD, newest first) and `shellEditBlocks`: `consultPush` for each (at most 5, once per agent and file); behind `kg goal post-shell` |
| `scripts/fixtures/exe.ts` | `writeExe(path, text)`: write, chmod 755 and run once with `--version` (the first exec of a new file can wait seconds on the macOS scan); every test that writes an executable uses it (`scripts/exe-helper-test.ts` scans for hand-written ones) |
| `src/module-awareness.ts` | Module awareness: `moduleLines` (the card, scope line and offer of `kg goal pre-edit`), `moduleIndex` (cached by mtimes), `seenFile`, `preEditMode` (`modules.pre_edit`), `primeModulesLine` |
| `src/bead-modules.ts` | A bead's modules as tags `module:<ID>`: `normalizeModuleId`, `modulesOfTags`, `parseModuleIds`, `withModuleTags`, `widenLine` |
| `src/edit-folder.ts` | Epic knowle-rh8cloq: `editFolder(project, {filePath, cwd})` moves the session project's `workDir` to the checkout that holds the edited file (else the hook input `cwd`); files only, no git process; unchanged outside a linked worktree, for another repository or on any unreadable folder. Used by `kg goal pre-edit` and `kg prime`. `readCheckoutFiles(dir, env)` reads the branch and the main checkout of a linked worktree from `.git`, `HEAD`, `gitdir:` and `commondir`, or says `ask` for the layouts files cannot answer (used by `noPacketNudge`) |
| `src/links/path-rank.ts` | consult-push R-1: `rankBeadsForFile` (file, beads, settings, optional `deadline` in epoch ms, turned into the time left before every git call and batch; a timeout keeps the beads found so far, sorted -> ranked `{ref, score, newest, commits, files}`, prints nothing; the pre-edit hook reuses it) and `relToRoot` |
| `scripts/links-path-test.ts` | consult-push R-1 / EV-1 cases: root and subfolder project, relative and absolute path, empty lines, sweep, tie, 3 decimals, ignore_paths, time budget |
| `scripts/module-awareness-test.ts` | Module awareness EV-2: the hook's module lines on a fixture docs folder, the index cache, the seen-record cleanup |
| `scripts/module-prime-test.ts` | Module awareness EV-3: the `Module:` line of `kg prime` |
| `scripts/issue-modules-test.ts` | Module awareness EV-1: `modules` and `modules_reason` on the issue tools |
| `src/tools/decision-work.ts` | The work field of a decision (tags `work:<ref>` / `work:none`): `recordDecisionWithWork` (validate before any write, `open_bead`), `handleDecisionSetWork`, `workOf` |
| `src/promises.ts`, `src/promises-cli.ts` | `openPromises` (sync folder only, the done-bead rule), `kg promises`, `kg promises set` |
| `src/project-missing.ts`, `src/projects-cli.ts` | `classifyFolder` (present, not found or disk not attached; read only, shared by the board and the prune) and `kg projects prune` (`pruneMissingProjects` in `src/project.ts` does the locked, strict read-drop-write) |
| `src/board/reader.ts` | `readBoard`: project list, named missing projects, per-project faults, stages (Building from ticks, `runs/` files, step markers, closed steps), parts, links, recent and older questions, blocked, packet choice, waiting rows, verdicts, panel fields and the git step (remote, `merge-base --is-ancestor`, 2000 ms budget per project, at most 2 projects at a time); read only |
| `src/board/server.ts`, `src/board/cli.ts` | `startBoard` (127.0.0.1, GET only, Host/Origin checks, page CSP) and `kg board [--port N]` |
| `src/board/board.html` | The board page: inline CSS and JS, no external address; pure `renderBoard`/`renderPanel`/`esc`/`poller`/`projectHash`/`projectFromHash`; project picker and six columns of cards |
| `scripts/board-reader-test.ts`, `scripts/board-git-test.ts`, `scripts/board-server-test.ts`, `scripts/board-page-test.ts`, `scripts/projects-prune-test.ts` | Board tests (fixture HOME, real git repos, `KG_GIT` wrapper; the server test needs `npm run build`; the page test runs the script in `vm`) |
| `src/close-capture.ts` | `closeCapture` / `captureLine`: decisions, learnings (`life:` tag) and rules linked to a closed bead or its steps, and the one-line result with a ready `life_store` call when none (information only) |
| `src/close-gate.ts` | `closeParams`: the client's packet lint before a close, sends `packet_lint_passed` / `packet_id` / `closed_by` or refuses; with no packet, `merged_change` (form and own-repository check) or `no_packet_reason` |
| `src/merged-change.ts` | `parseMergedChange`, `badMergedChange`: the address of a change merged in another repository (a change on a code hosting site), shared by the client and the daemon |
| `scripts/decision-work-test.ts`, `scripts/promises-test.ts`, `scripts/close-gate-test.ts` | Decision promises: work field and `decision_set_work` (temp KuzuDB); the reader, `kg promises` and the prime line (fixture sync folders, needs `npm run build`); the client close gate (also after a merge, Part D) and a raw-RPC refusal (needs `npm run build`) |
| `src/links/knowledge.ts` | The knowledge kind (links 4.2): `buildKnowledgeIndex`, `knowledgeHits` (ln(B / k), hub, floor, steps folded), `beadsOfChunk` |
| `src/links/text-kind.ts` | The code part of a text lookup: `translationKeys`, `textCode` |
| `src/links/show-related.ts` | `issue_show`'s `related` (`showRelated`) and `mergeCode` |
| `src/links/cache.ts` | The prime cache `state/links/<ref>.json` and the `## Related beads` block |
| `src/links/cli.ts` | `kg links` and `kg links confirm` (the only file under `src/links` that prints) |
| `scripts/close-capture-test.ts` | issue_close capture count over an in-memory storage fake (no daemon, no Ollama) |
| `scripts/links-anchor-test.ts` | Links L1: anchor edge is manual/synced/relink-proof, backfill dry-run selection + guards (source, temp KuzuDB, no Ollama) |
| `scripts/links-format-test.ts` | Links L1: prime `Refs:` line; Part A pure, Part B temp daemon + `kg prime` (needs `npm run build`); L2: the text block |
| `scripts/links-git-test.ts` | Links L2: the git reader and the code kind on scratch repositories |
| `scripts/links-sync-test.ts` | Links L2: `bead_links` column, element model, sync merge and re-export, `issue_relate`, the issue_related base |
| `scripts/links-related-test.ts` | Links L2: no bead-to-bead auto edge; the assembled lookup; L3 Part C: the knowledge kind |
| `scripts/links-chunk-test.ts` | Links L3: a chunk as the subject (id, prefix, relatives, errors) |
| `scripts/links-text-test.ts` | Links L3: a text as the subject (translation key, `git log -S`, meaning and chunks by search) |
| `scripts/links-show-test.ts` | Links L3: `issue_show` `related` and chunks-only `linked`, `with_code` merge |
| `scripts/links-prime-related-test.ts` | Links L3: the prime cache and the `## Related beads` block |
| `scripts/links-cli-test.ts` | Links L2, L3: `kg links` (bead, `--text`, chunk id), `kg links confirm`, MCP `issue_related` / `issue_relate` (Part B needs `npm run build`) |
| `scripts/bead-files-test.ts` | W2: `issue_show.files`, prime `Files of`, `attachment_add` refusal (Part B needs `npm run build`) |
| `scripts/backfill-bead-edges.ts` | One-time backfill of lost anchor edges: dry run on a COPY of a database by default; `--apply` is owner only |
| `scripts/setup-hooks.sh` | Installs KG enforcement hooks into `.claude/hooks/` (also generates `kg-run.sh`); the TypeScript installer runs it in a temp folder and writes the shared registrations itself, `kg setup-hooks --local` runs it in place |
| `src/artifacts.ts` | The installer (TR4): artifact list reader, content versions, ok/stale/modified/missing states, hook generation, shared-settings merge, `installed.json`, legacy cleanup, `installArtifacts`, `inspectProject` |
| `artifacts.json` | The shipped artifact list (rule, 9 skills with their `previous` hashes, hooks), read from the package root of the running build |
| `rules/knowledge-graph.md` | The protocol rule "kg protocol v1": which KG call at which moment, which skill to load when; installed to `.claude/rules/` |
| `scripts/artifacts-test.ts` | Installer tests: Part A pure helpers, Part B install, states, legacy cleanup, format refusal (source, temp folders, bash + jq) |
| `scripts/quickstart-docs-test.ts` | Quick start guard (Epic knowle-0xlvmyk): every `kg` command on `docs/QUICKSTART.md` and the owner rollout list is in `dist/cli.js --help` / `kg change` (backtick spans and code blocks only), the README link sits after the install command and before the next heading, the quick start has at most 150 lines, no machine path, the fixed headings and texts; the rollout list has Step 0 to 8, a doer and a `Proof:` line each; needs `npm run build` |
| `scripts/quickstart-full-suite.sh` | Proof row EV-12 of the quick start change (Epic knowle-0xlvmyk): runs `run-suite-parallel.sh` and fails on a `FLAKY` or `REAL` line or when `quickstart-docs-test.ts` did not pass; one command for the evidence runner, which refuses shell code. |
| `docs/QUICKSTART.md` | The teammate's one page: install, `kg doctor`, first start, the four stops of a change, update, new project, trouble; every command on it was run on a scratch copy |
| `docs/superpowers/acceptance/owner-rollout-upcoz.md` | The owner's ordered list that rolls the KG out to upcoz-mobile (steps 0 to 8, doer and proof row per step); replaces `owner-checklist-2026-12-10.md` |
| `scripts/team-onboarding-test.ts` | TR4 end to end: kg init / setup-hooks / setup-skills / doctor, a clone with no `kg` on PATH, `ARTIFACTS_HASH` (parts H, A, F, C, E1, B, E2; needs `npm run build`) |
| `scripts/install-test.ts` | TR5 Part D (D5: KG_REF and the install record): `install.sh` end to end (no jq, `curl \| bash` from a `file://` URL in a KG project, the local form, the update path, D4 hardening: rsync, normalised KG_HOME, foreign kg kept, failed-upgrade build, changed KG_REPO_URL); temp HOME/KG_HOME/KG_BIN_DIR, hermetic PATH, fake claude/brew/npm, real builds in temp folders (several minutes) |
| `scripts/serve-noproject-test.ts` | TR5 Part G: `kg serve` with no project (one instructions line, zero tools, exit 0 on stdin end, `CLAUDE_PROJECT_DIR` start folder) and `kg setup`'s `claude mcp add` line (needs `npm run build`) |
| `scripts/protocol-test.ts` | W0: the rule and `artifacts.json` (R), the 9 skills (S), the reader and `previous` (L), `kg prime` with and without the rule (P; needs `npm run build`) |
| `src/install-source.ts` | Release channel: reads `.install-source.json` (written by install.sh in the package folder; `KG_INSTALL_SOURCE_FILE` overrides the path, tests only), formats doctor's `Installed from:` line (ok for a remote install, warn for a local folder or no record), and `checkUpdate`: for a remote install of a branch, `git ls-remote <repo> refs/heads/<ref>` within 3 s; a different commit gives the warning `Update available: <ref> is at <short>, installed <short> | fix: re-run the installer`; a tag, a commit, a local install, a failure or a timeout is silent (warnings never fail `kg doctor`) |
| `src/stale-client.ts` | Stale client notice: `buildId` (the commit of the install record, plus `installed_at` for a dirty local install), `createStaleNotice` (the id the client started on; `next()` returns the restart line once per installed build, null otherwise) and `withNotice` (adds the line as a second text block); used by the three tool wrappers of `src/client.ts` |
| `scripts/stale-client-test.ts` | Stale client notice: A the notice state (ids, once per build, unreadable records), B a real `kg serve` process through a build change, a repeat, a second change, a proxied tool and a broken record; needs `npm run build` |
| `src/git-bin.ts` | The git binary kg starts: on macOS the real binary behind the `/usr/bin/git` Xcode shim (`DEVELOPER_DIR`, else the `xcode_select_link` target or the Xcode / command line tools folder; plain `git` when none or when a fake or Homebrew git comes first on PATH; `KG_GIT` overrides), no process start, memoised per PATH; used by the five git call sites. Test: `scripts/git-binary-test.ts` |
| `src/git-cache.ts` | `withGitCache`: a per-run (AsyncLocalStorage) cache of read-only git answers; scopes are `runLint`, `runGate`, `runExport`, `captureRun`, `syncEvidence`; never status, ls-files, check-ignore, writers or a call with a timeout; nothing shared between runs. Test: `scripts/git-binary-test.ts` |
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
