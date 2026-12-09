# AI PR flow: detailed design (2026-12-09)

Status: APPROVED by the owner on 2026-12-09, after three review rounds, including the v1 scope cut of 16.2. Sub-project 1 (8.7) exists in
the working tree, uncommitted; nothing of sub-projects 2 to 5 exists.

Inputs: `docs/superpowers/specs/2026-12-09-ai-pr-flow-architecture.md` (owner decisions D1-D20, fixed; D12
overrides D6, D7 and the host components), `~/Downloads/Meeting Notes - Dec 9.md`,
`~/Downloads/All Templates.md`. Section 18 lists what was checked against the real code and how; section 17
lists where the architecture file and the real code disagree; section 19 points to the separate design of
links between beads (D20).

Words used here. **Change** = one merge request or pull request. **Bead** = a KG issue: a chunk with a
non-empty `issue_ref` (a category-`issue` chunk without one is ordinary knowledge, 8.7). **Packet** = the
files of one change: Epic (a bead), Output, TODO, Evidence, and optionally Validation. **Runner** = an agent
command line program (claude, codex, gemini, a ccs profile) the optional local validation starts.

## 1. The design in brief

- The KG never calls a git host and knows nothing about CI, pipelines, host tokens or the host's reviewer
  (D12, D14). Its job ends with a folder of files that are true, consistent and complete.
- One new command family, `kg pr`. Reading commands work without the daemon; only approving an Epic writes
  through it.
- **The Epic is a bead** (D13). Its description follows the Epic template, a person approves it, and an
  edit after approval voids the approval. One bead can have several packets, one per branch. **Every packet
  belongs to a bead**, a hotfix's too; a hotfix's bead holds a title, a description and a source link, with
  no Epic sections and no approval (8.1).
- Output, TODO and Evidence are files in a local packet folder. Templates are data in one folder; code
  reads ROLES declared next to each template, never a heading, a column name or a status word (D10).
- Every list item carries an id and names the item it serves, so a deterministic linter proves coverage,
  checks that cited files, tests and commands exist, and checks that Evidence was captured by the tool for
  the current content of the change (D9). The **diff hash** names that content: one line of context,
  against the remote-tracking target, leaving out the KG's own data folders; it survives a rebase (7.5).
- **The local gate** (`kg pr gate`, and a Claude Code hook in front of the commands that open or ready a
  change, and of a push that changes a change handed over as ready) blocks unless the four slots exist and the
  linter passes (D11). It looks at a local verdict only when the team requires Validation (D15).
- **Hand-over** (D14): `kg pr export` writes the files for the change to a folder, plus the packet manifest
  and the run ledger for a project's own CI; the agent that opened the change attaches the files with
  `glab` or `gh`, following the skill. `kg pr gate --packet-dir` checks a hand-over folder against a diff
  with nothing from the author's machine; running it in CI is the project's choice (9.5; 16.2 proposes to
  build it in sub-project 6, once a project has a CI job).
- **Local marks stop mistakes, not cheats.** Everything the local gate reads is a file the agent can write;
  a hard gate lives off the author's machine (9.6).
- **Optional local validation**: `kg pr validate` runs the company's validation prompt through a runner and
  writes a Validation file in the company format. It blocks nothing unless the team turns on
  `gate.require_validation`.
- A Validation file that comes back from the host is read with `kg pr feedback <file>`; its findings become
  operational learnings for the next packet.
- **Settings** come in three layers, as in Claude Code: a user file for the machine, a shared file the team
  commits, a local file that git ignores; local wins except for the team's gate keys (5, D19).
- **The launcher** (how an agent program is started, e.g. `ccs claude` instead of `claude`) is a per-machine
  setting, resolved in one place for every runner the KG starts (5.2, D18).
- A CLI agent learns the rule from three places: the `kg prime` block at session start, `kg pr status` and
  `kg pr gate`, and the hook. Blocks for other agents' instruction files are deferred (4.3).

## 1A. Workflow by phase

One main path, phases 0 to 7. "Today" names what the KG already has; "New" is this design.

| Phase | The person | The CLI agent | KG today | New in this design | Leaves the phase when |
|---|---|---|---|---|---|
| **0 Ticket received** | hands over a ticket or a prompt | reads it; proposes a session goal. A hotfix: creates its bead (title, description, source link), anchors the session on it, and creates the evidence-only packet | `goal_set`, `kg prime` at session start; for a hotfix `issue_create` and `state_set_context {current_issue}` | the prime block showing the branch's packet; `source` on `issue_create`; `kg pr new --hotfix --bead`; the goal set from the anchored bead and the Epic goal after approval (workflow-tools design 5.2) | the ticket is understood (a hotfix: its bead and its evidence-only packet exist on the hotfix branch) |
| **1 Epic** | answers the agent's questions; reads the Epic; **approves it at a terminal** | drafts the Epic in the template's shape from the ticket and the KG; asks about every hypothesis; checks the draft; creates the bead with its source link; anchors the session on it | `knowledge_query`, `knowledge_list`, `knowledge_briefing`, stored decisions (`decision_record` chunks), `issue_create` (its backward scan returns related chunks to link), `state_set_context {current_issue}` (later chunks link to the bead), `issue_update`, `issue_show` | `kg pr epic check --file`; `source` on `issue_create`; text edits in `issue_update`; `kg pr approve`; rules P2, I1, B1-B2 | the bead is approved (B2 holds) |
| **2 Output** | **approves the plan** | `kg pr new --bead`; writes requirements, edge cases (with an adversarial subagent, as the template's workflow asks) and required evidence, each with ids and sources | `knowledge_query` for rules, decisions and `life:*` learnings; `state_save_plan` | skeleton from the template; `kg pr modules`; `sources.json`; rules P, I, C1-C4, G2-G3 | `kg pr lint` is clean for the Output and the plan is approved |
| **3 TODO** | - | writes phases and tasks that name what they serve | `state_task_upsert`, `state_get_plan` | rules C5, I2 | `kg pr lint` is clean for the TODO |
| **4 Implementation** | - | writes code, ticks tasks, records decisions and gotchas | the consult-before-edit hook, the goal reminder before edits (`kg goal pre-edit`), `kg context` on each prompt, `decision_record`, `life_store`, `state_task_upsert` | `kg pr status`; provenance of each file | every task is ticked (a hotfix has none) and the work is committed |
| **5 Evidence** | does the manual checks a command cannot do | runs each test through the tool; writes a hotfix's claims; syncs the evidence file | `attachment_add` for a screenshot kept on the bead | `kg pr evidence run / manual / claim / sync`; diff hash; rules X, E | `kg pr lint --complete` is clean |
| **6 Gate and hand-over** | - | optionally validates; pushes; opens the change; exports; attaches the files with `glab` or `gh` | the hook installer (`kg setup-hooks`) | optional `kg pr validate` (before the gate) and rules V1-V3; `kg pr gate`, the hook, `kg pr export --url`; `kg pr rebind` when a hotfix returns on another branch; `kg pr gate --packet-dir` for a project's CI | the files are attached to the change |
| **7 Review returns** | saves the returned Validation file, or lets the agent do it | reads it; stores learnings; fixes, captures again, exports again before the push (the push gate, 9.4); confirms rules; closes the bead | `life_store`, `life_feedback`, `knowledge_store`, `knowledge_validate`, `issue_link`, `issue_close` (its hook ends the session goal of that bead, workflow-tools design 5.3) | `kg pr feedback <file>`; the push gate | the change merged and the bead's last packet is done |

Decision points, each with its guard:

| After | Guard | Yes | No |
|---|---|---|---|
| 0 | [hotfix branch, cut from a target that matches `hotfix.target_patterns`] | a hotfix bead (title, description, source link; no Epic sections, no approval) and `kg pr new --hotfix --bead`: an evidence-only packet, no Output or TODO; go to 4, then 5, 6, 7 like any change | go to 1 |
| 1 | [Epic passes the role check and the person approves] | go to 2 | stay in 1 |
| 2 | [lint clean and plan approved] | go to 3 | stay in 2 |
| 5 | [every row has captured proof for the current diff, or is not_proven with its reason in the notes, above the floor of at least one pass row per requirement, a hotfix's at least one in the packet (E7)] | go to 6 | back to 4 (fix) or stay in 5 (capture) |
| 6 | [opened as draft] | the change opens ungated; return to 6 when it is marked ready | run the gate |
| 6 | [gate passes] | open, export, attach | back to the phase the fix line names |
| 7 | [the returned Validation has findings] | store learnings, back to 4 | merge, close the bead |

## 1B. The KG as a harness (D17)

The PR flow is the first workflow of a harness around a CLI agent. It is built concretely; no workflow
engine is designed, because one workflow exists.

**Layers the KG already has** (each checked in the code and `docs/architect`):

| Layer | What exists |
|---|---|
| Context injection | `kg prime` at session start and after compaction; `kg context` on every prompt (M09) |
| Gates | hooks that block a tool call: consult the KG before an edit, a source for an insight, evidence before validate or promote (`scripts/setup-hooks.sh`) |
| Memory | session state (`state_*`, M05), the per-session goal and its reminder before edits, the session dictionary (M09) |
| Knowledge | chunks, decisions, operational learnings with scores (M03, M04) |

**What this design adds:** a workflow with phases (1A), artifacts with roles and ids, a completeness gate,
runners mapped to steps, and provenance of every artifact.

**Three seams stay general** (D17): they are separate modules with neutral names and neutral config keys,
all under the one tree `src/pr/` (3.1). There is no separate neutral folder and no import test: the
neutral modules still know PR concepts today (the template check names `evidence_table`, `set.json` names
the bead and the validation file, `render.ts` renders the Epic from a bead), and a folder boundary would
promise a purity they do not have. The names mark where a second workflow cuts; when one arrives, these
modules move to their own folder and their PR knowledge moves out.

| Seam | Neutrally named modules (in `src/pr/`) | PR-specific parts |
|---|---|---|
| Templates with role declarations | `templates.ts` (load a set folder, the declaration vocabulary, the T rules), `roles-parse.ts`, `render.ts` | the shipped set `assets/pr/templates/`, the named roles the PR rules need, `.knowledge-graph/pr-templates/` |
| Runners mapped to steps | `runner.ts` with `runStep(step, ...)`; config keys `runners`, `steps`, `agents.launchers` | the `validate` step: prompt assembly, verdict parsing and tightening |
| Gates: a daemon-less check plus a hook that calls it | `gate-hook.ts` (read the hook JSON, find the project, split the command, the block / open outcomes, record a bypass) | `gate.ts` and `lint.ts` (the rule list), the trigger words, `.claude/hooks/kg-pr-gate.sh` |
| (shared by all three) | `settings.ts` (the layers of section 5) | the `pr` section |

**What a second workflow would supply:** its template set with roles, its rule list, its trigger words for
the hook, and its skill. **Out until one exists:** a workflow registry, a generic `kg flow` command, a
generic phase engine, a shared manifest schema, and per-workflow config namespaces.

## 2. Scope

In scope: templates as data; ids, linter and captured evidence; the Epic as a bead with an approved mark;
the local gate, the hook and the prime block; the hand-over folder; the optional local validator with its
runner config; the generator skill, knowledge extraction and feedback from a returned Validation file.

Out of the KG by D12 and D14: host adapters, a bot, publishing or pulling through a host, pipeline jobs,
runner images, pipeline secrets, the host reviewer's model, what a host does with a verdict.

Deliberately left out (each can be added later without changing a file format):

| Left out | Why |
|---|---|
| New MCP tools for packets | The packet commands are a command line any agent can run; the skill uses the existing MCP tools for beads and knowledge. |
| A provider SDK, cost accounting | D4: the runner is an existing command line program. |
| Running the project's tests inside the validator | The validator reads code, tests and captured runs. |
| A git pre-push hook | It cannot tell opening a ready change from an ordinary push (9.4). The Claude Code hook gates a `git push` only for a branch whose packet was handed over. |
| Blocks in other agents' instruction files (`AGENTS.md`, `GEMINI.md`) | Deferred: the owner runs Claude Code (`ccs claude`), which the prime block and the hook reach (4.3). |
| A rule that every Epic item has a recorded source | Cut: with an empty KG the approver would be recorded as the source of every item, so the rule proves nothing. `sources.json` and G3 stay (D9 needs a checkable record of what rests on KG knowledge). |
| Per-rule switches for the linter | No adopter has asked. A rule whose roles are absent is skipped and reported. |
| Validating a stack of chained changes as one | Each packet is validated against its own diff; related changes are listed (8.5). |
| Re-rendering a packet for a changed template set (`kg pr migrate`, a copy of the role files in each packet, a leftovers file) | Template changes are rare; K2 stops the packet and names the manual fix (6.7). |
| Listing a bead's packets and its unscoped items (`kg pr list --bead`) | Packets are local and the owner works alone; `scope` and `related` carry what the gate needs. |
| Importing a Validation answer produced elsewhere (`kg pr validate --from`) | A returned Validation file is read by `kg pr feedback`; the gate accepts only the local run's verdict. |
| A variable choosing the runner (`KG_PR_RUNNER`) and a separate user runner file | `--runner` and the settings layers (5) cover both; credentials are named by `credential_env`. |
| The KG's own readiness for a team | Found by the cross-review, independent of this design: onboarding is several manual steps (Ollama and bge-m3, `install.sh` from a local path, `kg init`, `setup-hooks`, `setup-skills`), hooks land in uncommitted `.claude/settings.local.json`, export errors reach only the daemon log, and concurrent edits of `sync/chunks` by several people were never tried. |

## 3. Where the code lives

### 3.1 One new architecture module

`docs/architect` gates O1 and O2 require every `src/**/*.ts` file to belong to exactly one module. One new
module is enough now that nothing talks to a host: **M10 PR packet**, in the existing container `hook_cli`
(the `kg` command line process). Lifecycle in its `contract.yaml`: packet `drafting` -> `complete` (gate
passes) -> `handed_over`; `stale` when the diff, a file or the bead changes after hand-over. It does not
call a git host, decide a merge, or write a bead's text (M05 does). M10 owns all of `src/pr/`, the neutrally
named seam modules included (1B); their split into a module of their own is due when a second workflow
arrives. M09 (hooks, goal and sessions) and M10 are to be read together as the harness part of the system;
M10's `module.yaml` says so, and no existing module is renamed.

| File (all M10) | Content |
|---|---|
| `src/pr/settings.ts` | the settings layers, merge, locked and stricter-only keys, rules F1-F4, `kg settings` (5) |
| `src/pr/config.ts` | the `pr` section: defaults, which keys are locked or stricter-only |
| `src/pr/project-root.ts` | find the project from any folder: walk up to the git top level (9.4) |
| `src/pr/templates.ts` | find the template set, load roles, template check rules |
| `src/pr/render.ts` | roles + items -> text (skeletons, evidence sections, the Epic from a bead) |
| `src/pr/roles-parse.ts` | text + roles -> items with ids, references, table rows |
| `src/pr/packet-store.ts` | packet folder, manifest, lookup by branch and by bead, rebind |
| `src/pr/bead.ts` | read a bead (through a healthy daemon, else the sync folder; from a hand-over folder's Epic file with `--packet-dir`), approval check, the approve call |
| `src/pr/diff-hash.ts` | diff hash, packet hash, the KG data paths left out of both (7.5) |
| `src/pr/lint.ts`, `src/pr/gate.ts` | linter rules; the gate, `--packet-dir`, and the hook's command recognition |
| `src/pr/evidence.ts` | captured runs, manual checks, hotfix claims, evidence sync |
| `src/pr/modules.ts` | map changed paths to architecture-doc modules |
| `src/pr/export.ts` | hand-over folder; `kg pr feedback` (parses with `verdict.ts`) |
| `src/pr/runner.ts`, `src/pr/gate-hook.ts` | runners, steps and the launcher resolver `resolveRunnerCommand` (5.2); the neutral half of a gate hook (1B) |
| `src/pr/verdict.ts`, `src/pr/validate.ts` | parse and tighten a Validation file (used by `validate` and `feedback`); the optional local validator |
| `src/pr/status.ts` | `kg pr status` and the `kg prime` block |
| `src/pr/setup.ts`, `src/pr/cli.ts` | adoption and removal; argument parsing and dispatch |

Not TypeScript, so not under O1/O2: `assets/pr/templates/` (the default template set; the build copies it to
`dist/pr/assets/templates/` next to the dashboard page it copies today), `skills/kg-pr-flow/SKILL.md`,
`scripts/pr-*-test.ts`.

### 3.2 Changes in existing modules

| Module | File | Change |
|---|---|---|
| M03 | `src/tools/evolve.ts`, `src/tools/list.ts` | evolve refuses a bead (non-empty `issue_ref`); list returns `sync_id` and `issue_ref` (8.7) |
| M05 | `src/tools/issue.ts` | `listAllIssues` keeps only chunks with a non-empty `issue_ref`; `issue_create` takes `source`; `issue_update` takes `title` and `description` (edit in place, re-embed only when the text changes, no archive); new handler `issue_approve`; `issue_show` and `issue_list` return the approval (8.2) |
| M07 | `src/types.ts`, `src/storage/interface.ts`, `src/storage/kuzu.ts`, `src/storage/surreal.ts` | one new chunk column `issue_approval`: schema, `ALTER TABLE` migration, create, update (including the delete-and-recreate path of a re-embed), and every row mapper, wherever `blocked_by` appears today; `createChunk`'s signature in `interface.ts` names each issue field |
| M06 | `src/sync/format.ts`, `export.ts`, `import.ts` | the new column in the sync file, like `blocked_by`: in all three import paths (new, updated, metadata-only) AND in `hasMetadataChanged`, or an approval made on another machine (content unchanged) is never imported |
| none (not TypeScript) | `package.json` | the `build` script also runs `mkdir -p dist/pr/assets && cp -r assets/pr/templates dist/pr/assets/templates` (today it copies only `src/dashboard/index.html`) |
| none (test) | `scripts/build-artifact-test.ts` | its expected set lists every copied template file beside `dashboard/index.html`, and its count check (`ts * 4 + 1`) adds their number; without this the new files fail "No orphaned files remain in dist" |
| M02 | `src/daemon.ts` | routes `issue_approve`; passes the embedder to `issue_update` |
| M02 | `src/project.ts` | the `.gitignore` block of `initProject` becomes a function `ensureGitignoreEntries`, which `kg init` and `kg pr setup` call; its list gains `.knowledge-graph/settings.local.json` |
| M04 | `src/engine/embedder.ts` | `embed` and `embedBatch` cut their input to `MAX_EMBED_CHARS` = 5,000 (8.3) |
| M01 | `src/client.ts` | the new parameters of `issue_create` and `issue_update`; their `description` cap rises to 20,000 (8.3); `issue_approve` is NOT registered as a tool |
| M09 | `src/cli.ts`, `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh` | `pr` and `settings` are dispatched BEFORE the global `parseArgs` (`src/cli.ts:86`, called at `:2979`), which reads any positional argument holding `:` as `serve:PORT` and exits with "Invalid port number": `kg pr export --url https://...`, `kg settings set k '{"a":1}'` and `kg pr evidence run -- cmd a:b` would all die there. `goal` and `session` move to the same early dispatch, which fixes the existing bug (`kg goal get "fix a:b"` exits with that error today). `kg doctor` reports settings by layer and launchers (5, 5.2), and its hook lists (`expectedHooks`, `src/cli.ts:398`; `expectedCliHooks`, `:475`) gain the gate hook; the prime block (4.3); the gate hook (9.4) |

Architecture-doc work: the `M10-pr-packet/` folder from `_template`, with its diagrams rendered to PNG
(`docs/architect/arch-kit.yaml` sets `png: required`); `stages.yaml` gains `6. SHIP A CHANGE` and its PNG;
`_system/system.yaml` gains the external element `agent_cli`; M05's example schema `issue.schema.yaml`
gains `issue_approval` (the M06 and M07 example schemas list no issue field today and stay as they are);
`guidebook/principles.yaml` gains `PR5` "no template literal in code", enforced by the test of 14.2;
`CLAUDE.md` and `docs/` through the `sync-docs` skill.

## 4. Commands, adoption and agent awareness

### 4.1 Commands

| Command | Does | Daemon |
|---|---|---|
| `kg pr setup [--check]`, `kg pr remove [--purge]` | adopt, verify, remove (4.2) | no |
| `kg pr templates init\|check [--dir D]\|show [--json]` | copy defaults into the project, check (the active set, or the folder `--dir` names as it is), print the active set (`init --force`: deferred, 16.2) | no |
| `kg pr epic check <ref> \| --file F` | template-role check of a bead's description, or of a draft file before the bead exists (8.3) | no |
| `kg pr approve <ref> [--by NAME]` | record a person's approval on the bead (terminal only, 8.4) | **yes** |
| `kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix]` | create a packet with skeleton files; every packet names its bead, a hotfix's too (8.1); `--hotfix` gives hotfix mode only when the branch matches `hotfix.branch_patterns` and the target matches `hotfix.target_patterns` (5.0), otherwise the packet is created in full mode and the command says why | no |
| `kg pr list`, `kg pr status [--packet ID] [--json]` | packets (`kg pr list`: deferred, 16.2); one packet's state slot by slot | no |
| `kg pr rebind --branch B [--target T] [--packet ID] [--full \| --bypass REASON]` | move a packet to another branch (a hotfix returning to the default branch, 12.2). A hotfix packet keeps its mode only when the new branch's diff hash equals one captured on its origin branch; otherwise the command refuses unless `--full` (switch to full mode) or `--bypass` (keep hotfix mode, recorded as a bypass of kind `rebind`) | no |
| `kg pr modules [--diff \| --paths P...] [--json]` | architecture-doc modules the paths belong to | no |
| `kg pr diff-hash [--base REF] [--head REF]` | print the diff hash (7.5) | no |
| `kg pr lint [--packet ID \| --packet-dir DIR] [--complete] [--json]` | linter (9.1) | no |
| `kg pr gate [--packet ID \| --branch B] [--hook] [--json]` | local completeness gate (9.4) | no |
| `kg pr gate --packet-dir DIR [--base REF] [--head REF] [--json]` | the same gate on a hand-over folder against a diff, with nothing from the author's machine; for a project's CI (9.5; built in sub-project 6) | no |
| `kg pr evidence run [--row IDS] [--allow-dirty] -- CMD...`, `kg pr evidence manual --row IDS`, `kg pr evidence claim "<text>"`, `kg pr evidence sync` | capture a run, record a manual check (terminal only), add a hotfix claim and print its id `H-n` (12.2), rewrite the computed parts of the evidence file | no |
| `kg pr stamp <SLOT> [--producer person] [--model M]` | record who wrote a slot's file, or the bead for the bead's slot (5.3) | no |
| `kg pr export [--url URL] [--out DIR] [--draft]` | write the hand-over folder (7.8; its `ci/` part and `pr.handover.dir`: 16.1) | no |
| `kg pr validate [--packet ID \| --packet-dir DIR] [--runner NAME] [--base REF] [--print-prompt FILE]` | optional local validation (section 10) | no (a runner) |
| `kg pr feedback <file> [--mark KEYS] [--json]` | read a returned Validation file (11.3) | no |
| `kg settings set <key> <JSON> [--local\|--shared\|--user]`, `kg settings unset <key>`, `kg settings show [--json]` | set, remove and show settings by layer (5); `set` and `unset` deferred by 16.2 (the JSON files are edited by hand; `show` and F1-F3 stay) | no |
| `kg doctor` (existing, extended) | also: each effective setting and its layer, each launcher and whether its program is on `PATH` (5.2) | no |

Bead text is written by the skill through the existing MCP tools `issue_create`, `issue_update`,
`issue_show` and `issue_link` (daemon). Reading a bead needs no daemon: every issue mutation queues an
export of its chunk (`daemon.ts`, `queueChunkExport` after `issue_create` / `issue_update` / `issue_close`),
so `bead.ts` can read `.knowledge-graph/sync/chunks/` and find the file whose non-empty `issue_ref` equals
the ref (a full scan of upcoz-mobile's 3,102 files takes about 0.2 s). The file is NOT written at once: the
flush runs 250 ms after the last queued change (`DEBOUNCE_MS`), waits for the daemon's RPC mutex, first
imports any pulled files, and on an error only logs. Worse, when that pre-write import fails, the exporter
puts the work back and returns (`src/sync/auto-export.ts:145-152`), and nothing schedules another flush
until a new change is queued, so the file can lag the database indefinitely. Therefore:

- When a daemon answers `/health` with `status: ok` for this project and a session id is known
  (`CLAUDE_CODE_SESSION_ID`, or the hook input's `session_id`), `bead.ts` reads the bead through it
  (`issue_show`); it never starts a daemon.
- Otherwise it reads the sync folder, and the gate prints `info: bead read from the sync folder; an edit not
  yet exported is not seen`.
- `kg pr approve` reports success only after the bead's sync file shows the new approval (it polls for up
  to 30 s, then says the export is still pending), so the team's copy carries it.

That keeps the gate, the hook and the prime block fast and independent of whether a daemon runs.

`kg pr approve` follows the existing rule for manual daemon commands: `--session <id>` or
`CLAUDE_CODE_SESSION_ID`, and it does not start a daemon. A person outside Claude Code therefore needs a
session id: `kg pr status` prints the ready-to-copy line `kg pr approve <ref> --session <id>`, with the
id of the project's most recent session from the session dictionary.

Exit codes: **0** success, complete, or verdict pass; **1** a negative result (lint violations, incomplete,
verdict fail); **2** usage or config error, or the project has not adopted the flow; **3** verdict
needs-review; **4** no result because a template or a tool failed.

Every `kg pr` and `kg settings` command finds the project from the folder it runs in by walking up to the
git top level and taking the nearest folder that holds `.knowledge-graph/config.json`
(`src/pr/project-root.ts`). `discoverProject` checks only the exact folder (`src/project.ts:57-60`), so a
command run from a subfolder would otherwise read "not adopted".

### 4.2 `kg pr setup` and `kg pr remove`

Run once in the project root after `kg init`. Idempotent.

1. Write the `pr` section of the shared `.knowledge-graph/settings.json` with the defaults of section 5
   when it has none, and add `.knowledge-graph/settings.local.json` to `.gitignore` through
   `ensureGitignoreEntries` (written once; no local file is created until a local key is set).
2. Copy `~/.knowledge-graph/skills/kg-pr-flow/SKILL.md` to `.claude/skills/kg-pr-flow/SKILL.md` (flat,
   the only layout Claude Code discovers; installed through the team-readiness installer, its 7.1; not
   `.claude/skills/knowledge-graph/kg-pr-flow/`, workflow-tools design 3A.3)
   (the mechanism of `kg setup-skills`; the skill is not added to `EXPECTED_SKILLS`, so projects that do not
   adopt the flow never receive it).
3. Tell the author to run `kg setup-hooks`, which installs the gate hook. The hook and the prime block do
   nothing in a project whose shared settings have no `pr` section, so the one installer serves every
   project. The hook is registered in `.claude/settings.local.json`, which git does not carry, so every
   teammate runs `kg setup-hooks` on their own machine.

`kg pr setup --check` verifies without writing: settings parse and pass F1, F3 and F4 (F2 printed), each
runner named in `steps` resolves to a launcher on `PATH` (5.2), skill present and current, hook registered,
the ignore line present, template set valid and git-tracked (6.1). `kg pr remove` deletes the skill folder;
it keeps the settings, `.knowledge-graph/pr-templates/` and local packets unless `--purge`.

### 4.3 How a CLI agent learns that the four files are required

| | Where | For which agent | Content |
|---|---|---|---|
| a | `kg prime` (session start, and after compaction or clear) | Claude Code | the rule and the current branch's packet, slot by slot |
| b | `kg pr status`, `kg pr gate` | any agent, any person | the same state on demand; the gate's fix lines |
| c | the project's agent instruction file | codex, gemini | deferred (below) |
| d | the hook before a Bash command that opens or readies a change, or pushes one handed over as ready | Claude Code | blocks an incomplete packet (9.4) |

**(a) The prime block.** Built by `status.ts`, without the daemon, only when the shared settings have a `pr` section. At most
about ten lines, added after the short KG rules:

```
## PR packet (needed before a ready MR/PR)
Rule: 4 slots: Epic (an approved KG bead), Output, TODO, Evidence. Hotfix: a bead and Evidence.
Branch feat/ft-1149-racing-type-deeplink -> packet ft-1149-racing-deeplink, bead upcozm-a3f9k2x
  1 Epic      ok, approved by Kiet 2026-12-09
  2 Output    ok
  3 TODO      2 problems
  4 Evidence  missing
Next: kg pr gate (lists each problem with its fix). Skill: kg-pr-flow.
```
The slot names are the file names of the template set, not text in code. A branch without a packet gets
the rule and `Branch <name> has no packet. Start with the kg-pr-flow skill.` The default branch gets the
rule line only.

**(c) Instruction files: deferred.** The owner runs Claude Code (`ccs claude`), which (a) and (d) reach.
Writing a rule block into `AGENTS.md` (read by the codex binary, whose strings name the file) and
`GEMINI.md` (gemini's bundle sets `DEFAULT_CONTEXT_FILENAME = "GEMINI.md"`) is left for when a team works
with those agents; it adds a step to `kg pr setup` and changes no file format. Until then codex and gemini
learn the rule only from (b), and nothing blocks them: they have no hook of ours.

## 5. Settings: shared, local and user layers (D19)

The KG reads its settings in layers, as Claude Code reads `.claude/settings.json`, `.claude/settings.local.json`
and `~/.claude/settings.json`. This is a KG mechanism (`src/pr/settings.ts`, a neutrally named module, D17); the PR
flow is its first user, in a `pr` section. A second workflow adds its own section.

| Layer | File | In git | Holds |
|---|---|---|---|
| user | `~/.knowledge-graph/knowledge.json`, keys `agents` and `pr` | no (machine) | one person's defaults for every project |
| shared | `.knowledge-graph/settings.json` | committed | what the team agrees on |
| local | `.knowledge-graph/settings.local.json` | ignored | one person's overrides in this project |

**Precedence:** built-in default < user < shared < local < `KG_SETTINGS` (environment, a JSON object of the
same shape) < a command's own flag (`--runner`), except that a locked team key (5.0) always takes the
shared value (or its built-in default). `--target` of `kg pr new` and `kg pr rebind` is not a setting: it
sets the packet's own `target` (7.1); `target_branch` is only the default a new packet takes. **Merge:** objects merge key by key; arrays and scalars are replaced whole (a local
`accepted_status` replaces the list, it does not add to it).

**File names.** One neutral pair, `settings.json` and `settings.local.json`, with a section per workflow,
because the KG is a harness and a second workflow must not add a file pair of its own. The user layer is
the existing machine file: its other keys (storage, Ollama, search) are read by `src/config.ts` as today and
ignored by the settings loader, which reads only `agents` and `pr`. `.knowledge-graph/config.json` is left
alone: it is the project's identity record (id, name) that `kg init` writes and project discovery reads
before anything else, plus daemon settings, all already shared and machine-neutral; folding it in would
need a migration of every adopted project and gives nothing now.

**Adoption** is a `pr` section in the shared file. Without it every `kg pr` command except `setup` exits 2,
and the hook and the prime block stay silent.

The shared file `kg pr setup` writes (the `pr` keys are named without their prefix in the rest of this
spec: `gate.require_validation` is `pr.gate.require_validation`):

```json
{
  "pr": {
    "version": 1,
    "target_branch": "main",
    "hotfix": { "branch_patterns": ["hotfix/*"], "target_patterns": [] },
    "steps": { "validate": { "runner": "claude" } },
    "validator": { "timeout_seconds": 1500, "max_diff_bytes": 400000 },
    "gate": { "require_validation": false, "accepted_status": ["pass"] },
    "remote": "origin",
    "evidence": { "tail_lines": 20 },
    "grounding": { "min_confidence": 0.5, "architect_docs": [] },
    "runners": {}
  }
}
```

The owner's local file, after `kg settings set pr.gate.require_validation true` (Validation for himself
only):

```json
{ "pr": { "gate": { "require_validation": true } } }
```

### 5.0 Which key lives where

| Key | Default | Layer | Other layers | Meaning |
|---|---|---|---|---|
| `gate.modes` | the template set's `set.json` `modes` (6.4) | shared | locked | the slots the gate requires per mode (D15); every mode must include the evidence file (T8 is applied to the effective value) |
| `target_branch` | `main` | shared | locked | the target a new packet takes unless `--target` names another |
| `remote` | `origin` | shared | locked | the remote whose tracking branch of the target is the diff's base (7.5) |
| `hotfix.branch_patterns` | `["hotfix/*"]` | shared | locked | a packet may be in hotfix mode only when it was CREATED on a branch that matches (`origin_branch`); on any other branch only with a diff hash captured there, or a recorded rebind bypass (rule S1, `kg pr rebind`) |
| `hotfix.target_patterns` | empty | shared | locked | a packet may be in hotfix mode only when its target at creation (`origin_target`), written `<remote>/<target>`, matches one of these globs; checked by `kg pr new` and S1. Empty: no packet is created in hotfix mode until the team names the branches hotfixes are cut from (upcoz-mobile: `["origin/env/*"]`). A branch name alone is not enough: a feature on a branch named `hotfix/x` against `main` gets a full packet |
| `gate.require_validation` | `false` | shared | stricter only: may turn it on, never off | `true` adds rules V1-V3 to the gate (9.4) |
| `gate.accepted_status` | `["pass"]` | shared | locked | verdict statuses the gate accepts when Validation is required |
| `gate.require_bead_ref` | `true` (links spec, owner decision 16.3) | shared | locked | rule B5: every commit of the branch names the packet's bead in a `Refs:` trailer |
| `grounding.min_confidence` | 0.5 | shared | locked | section 11.1 (rule G3) |
| `grounding.architect_docs` | empty | shared | locked | folders holding architect-docs; empty = every folder under `docs/` that has an `arch-kit.yaml` |
| `steps.<step>.runner` | `validate`: `claude` | shared | may override | which runner does a step (5.3). Steps: `epic`, `output`, `todo`, `evidence`, `validate`; only `validate` is wired in the first build |
| `runners` | empty | shared | may add or replace a runner by name (a model preference: `runners.claude.model`) | adds to or replaces the built-in runners (5.1) |
| `validator.timeout_seconds` | 1500 | shared | may override | the runner is killed after this |
| `validator.max_diff_bytes` | 400000 | shared | may override | a larger diff is not inlined; the prompt lists the files and tells the runner to read them |
| `evidence.tail_lines` | 20 | shared | may override | lines of output copied into the evidence file per run (0 = none) |
| `handover.dir` | empty (the packet's `handover/` folder) | shared | locked | the folder, under `.knowledge-graph/reports/`, into which `kg pr export` writes `<packet id>/`, so the hand-over can be committed in the change and a CI job finds it in its checkout (16.1) |
| `agents.launchers.<family>` | `[<family>]` | user or local, NEVER shared | - | the command line that starts an agent (5.2) |

A locked key in any layer but shared, or a stricter-only key moved the looser way, is ignored and
reported; a launcher in the shared file is an error; a secret is refused everywhere:

| Rule | Checks | Result |
|---|---|---|
| F1 | the shared file holds no `agents.launchers` | exit 2: `F1 .knowledge-graph/settings.json: agents.launchers is a per-machine setting \| fix: kg settings unset agents.launchers --shared, then kg settings set agents.launchers.claude '["ccs","claude"]' --user` |
| F2 | no layer but shared sets a locked key, and none loosens a stricter-only one. Also listed, though used: every `runners`, `steps` or `agents.launchers` value that comes from a layer other than shared, and a `--runner` flag | a locked or loosening value: the shared value is used, with a warning on stderr: `F2 .knowledge-graph/settings.local.json: pr.gate.accepted_status ["pass","needs_review"] differs from the team's ["pass"]; ignored \| fix: kg settings unset pr.gate.accepted_status`. A listed override: `F2 .knowledge-graph/settings.local.json: pr.steps.validate.runner = "my-runner" (not the team's "claude"); used, and recorded in the verdict` |
| F3 | no value in any layer looks like a secret: a string starting with a known token prefix (`sk-`, `ghp_`, `github_pat_`, `glpat-`, `xoxb-`, `AKIA`, `AIza`, `eyJ`), or a key one of whose words (split at `_`, `-` and case changes) is exactly `key`, `token`, `secret` or `password` (`api_token` matches, `max_tokens` does not); `credential_env` must be a variable name (`^[A-Z][A-Z0-9_]*$`) | exit 2: `F3 .knowledge-graph/settings.local.json: pr.runners.x.args[3] looks like a secret; settings name environment variables, never hold keys \| fix: put it in an environment variable and name it in credential_env` |
| F4 (16.2: deferred to sub-project 4, with the codex and gemini runners) | `agents.launchers.codex` and `agents.launchers.gemini` do not start with `ccs`: `ccs codex` and `ccs gemini` start Claude Code on another model (`ccs --help` 8.11.1), not the codex or gemini program (5.1) | exit 2: `F4 ~/.knowledge-graph/knowledge.json: agents.launchers.codex starts ccs, which runs Claude Code \| fix: kg settings unset agents.launchers.codex --user; add a runner with "command": ["ccs","codex"] and the claude runner's args` |

F1, F3 and F4 are checked by every command that loads settings, and `kg settings set` refuses to write
them; F2 is printed by every `kg pr` command, `kg doctor` and `kg pr setup --check`, so a relaxed local
file or a personal runner is visible, never silently effective. A verdict records the overrides F2 listed
(7.7).

**Setting a key.** `kg settings set <key> <JSON value> [--local | --shared | --user]` (default `--local`),
`kg settings unset <key> [layer]`, `kg settings show [--json]`: each effective key, its value and the
layer it came from. `kg doctor` prints the same. The local file is created only when the first local key is
set. (16.2 defers `set` and `unset`: until they exist the files are edited by hand, and every command that
loads them applies F1-F3.)

### 5.1 Runner config (D4)

The built-in claude runner is read-only: no `git grep` (Grep covers search), `git diff` forms with `--output` are denied through `--disallowedTools`, and the child's environment drops `CLAUDE_CODE_*`, `CLAUDECODE` and `TMUX_PANE` (every other variable stays: the launcher may need its own credentials).

One runner = one name, WHO it starts and WHAT flags the KG adds. Who it starts is either an agent family
(`agent`: `claude`, `codex` or `gemini`), whose command line comes from the launcher setting (5.2),
or a fixed `command` the project owns (a script reaching a provider with an API key). The project config
names runners and steps and never holds one person's launcher. The runner of a step is `--runner`, else
`steps.<step>.runner`.

```json
{ "runners": {
  "claude-bare": {
    "agent": "claude",
    "args": ["-p", "--bare", "--model", "{model}", "--output-format", "text",
             "--permission-mode", "dontAsk",
             "--allowedTools", "Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *)",
             "--no-session-persistence", "--max-budget-usd", "{budget_usd}"],
    "model": "opus", "budget_usd": 5, "prompt": "stdin", "result": "stdout",
    "credential_env": "ANTHROPIC_API_KEY"
  },
  "review-script": {
    "command": ["./tools/review-with-api.sh"],
    "args": ["--model", "{model}", "--out", "{result_file}"],
    "model": "some-model", "prompt": "stdin", "result": "file",
    "credential_env": "PROVIDER_API_KEY"
  }
} }
```

| Key | Meaning |
|---|---|
| `agent` | `claude`, `codex` or `gemini`: the program and its leading arguments come from the launcher (5.2). Exactly one of `agent` and `command` |
| `command` | a fixed program and leading arguments, an array (no shell): a script or binary the project owns |
| `args` | the flags the KG appends after the launcher or command, an array. Placeholders: `{model}`, `{budget_usd}`, `{workdir}`, `{prompt_file}`, `{result_file}` |
| `model` | recorded in the verdict and substituted for `{model}`. Optional: when it is unset, a `{model}` argument and the flag right before it are left out, so the program uses its own default (the verdict records `model: "unknown"`) |
| `prompt` | `stdin` (the prompt is piped) or `file` (the command reads `{prompt_file}`) |
| `result` | `stdout` or `file` (the command writes `{result_file}`) |
| `budget_usd` | substituted for `{budget_usd}`; unused when the command has no such flag |
| `credential_env` | the NAME of the environment variable that holds the credential the command uses (`ANTHROPIC_API_KEY`); never the secret. Unset at run time: a setup error, exit 2, before the command starts |

Built-in runners. Every flag below was read from that program's `--help` on this machine (claude 2.1.340,
codex-cli 0.145.0, gemini 0.36.0); none was run against a model, so sub-project 4 ends with one real smoke
run per runner it ships (section 15). Under 16.2 sub-project 4 ships the `claude` runner only; the rows
`claude-bare`, `codex` and `gemini` are deferred until a person asks for one (a project can still name any
of them as its own runner in `runners`).

| Name | `agent` | `args` | prompt / result | Note |
|---|---|---|---|---|
| `claude` | `claude` | as `claude-bare` without `--bare` | stdin / stdout | uses the developer's own login; reads the project's `CLAUDE.md` |
| `claude-bare` | `claude` | above | stdin / stdout | `--bare`: no hooks, no `CLAUDE.md`, credential is `ANTHROPIC_API_KEY` only (stated in `claude --help`), so the reviewer starts from a clean context |
| `codex` | `codex` | `["exec","--sandbox","read-only","--ephemeral","--color","never","-m","{model}","-C","{workdir}","-o","{result_file}","-"]` | stdin / file | `-` = read the prompt from stdin; `-o` = last message to a file; no `model` is set, so `-m {model}` is left out until a project sets one |
| `gemini` | `gemini` | `["-m","{model}","--approval-mode","plan","-o","text","-p","Follow the instructions given on standard input."]` | stdin / stdout | `--approval-mode plan` is its read-only mode; `-p` text is appended to stdin; no `model` is set, as for `codex` |

A ccs launcher belongs to the `claude` family only. Every ccs profile, `ccs glm`, `ccs kimi` and also
`ccs codex` and `ccs gemini`, starts Claude Code with another model behind it (`ccs <profile>
[claude-args...]`; `ccs codex` is "OpenAI Codex via CLIProxy OAuth", `ccs --help` 8.11.1), so it takes the
`claude` runner's arguments, not the codex or gemini program's. Such a profile is a project runner with
`"command": ["ccs","glm"]` and the `claude` runner's `args`; F4 refuses it as the launcher of `codex` or
`gemini`.

Two things the help texts do not settle and the smoke run must: whether `--bare` keeps the subagent tool,
and the exact spelling of that tool in `--allowedTools`. If subagents are unavailable the run still works;
rule 8 of the prompt is then carried out by the main agent alone.

### 5.2 The launcher: which command line starts an agent (D18)

The command line that starts an agent is a per-machine setting: the owner runs Claude Code as `ccs claude`,
a teammate as `claude`. It is the settings key `agents.launchers.<family>` (5.0), one entry per agent family
(`claude`, `codex`, `gemini`), built-in default `["<family>"]`. Its usual place is the user layer (every
project on the machine), a project's local file may override it, and the shared file may never hold it
(F1): the team's file names runners and steps, never how one person starts a program.

For the owner, once:

```
kg settings set agents.launchers.claude '["ccs","claude"]' --user
```

which adds to `~/.knowledge-graph/knowledge.json`, beside its existing keys:

```json
{ "agents": { "launchers": { "claude": ["ccs", "claude"] } } }
```

and the validate step's default runner `claude` then starts:

```
ccs claude -p --model opus --output-format text --permission-mode dontAsk --allowedTools "Read Grep Glob Agent Bash(git diff *) Bash(git log *) Bash(git show *)" --disallowedTools "Bash(git diff *--output*) Bash(git diff --output*)" --no-session-persistence --max-budget-usd 5
```

**One resolver.** `resolveRunnerCommand(runnerName, settings)` in
`src/pr/runner.ts` returns `{argv, launcher_program, launcher_layer}`: the launcher (or `command`)
followed by `args` with the placeholders filled. `runStep` is the only code that starts a runner and it
always calls the resolver; `validate.ts` calls `runStep`, and so will any later step (D16). A test fails
when any other file under `src/pr/` starts a process from runner config.

**Checking it.** `kg doctor` prints, per family, the launcher, its layer and whether its program is on
`PATH`; inside a project that adopted the flow, also what each runner named in `steps` resolves to. `kg pr
setup --check` prints the same for the project's runners. A launcher whose program is not found is a setup
error, never a failed validation: `kg pr validate` exits 2 before building the prompt, writes no verdict,
and prints `launcher "ccs" for claude is not on PATH | fix: kg settings set agents.launchers.claude
'["<program>", ...]' --user, or install it`.

**Provenance.** A verdict and a runner-written file record `launcher`: the program's base name only (`ccs`,
`claude`), never its arguments, which could hold a profile or a key.

### 5.3 Steps, generic runners and provenance (D16)

A runner is not about validation. It is a named command that receives a prompt and returns a result; what
the prompt asks for is the step's business. A provider reached with an API key and no agent program is
still a runner: a command (a script the project owns) with `credential_env` naming its key. No provider
SDK enters the KG.

`steps` maps a step to a runner. In the first build only `validate` is read; Epic, Output, TODO and
Evidence are written by the session's agent through the skill. Wiring another step later is an addition,
not a redesign, but it is not config alone: a `steps.output.runner` entry and a prompt template for that
step in the template set (`STEP_OUTPUT.md`, named in `set.json` `step_prompts`, which T1 accepts) are data;
the call `runStep("output", packet)` at the point of the flow where the step runs is code, because today
`runStep` has one caller (`validate.ts`). Headless generation of the four files is not designed here.

**Provenance.** `packet.json` `provenance` holds, per slot (the bead's slot included), `{producer, runner,
launcher, model, model_source, session_id, at, sha256}` (`launcher` only when a runner wrote the file, 5.2).
`producer` is `session` (an agent in a CLI session), `runner` (a runner started by the KG) or `person`. It
is written by `kg pr stamp <SLOT>`, which the skill runs after writing a file or the bead (for the bead's
slot `sha256` is the bead's content hash), and by the KG itself for what a runner wrote. Rule P4 (9.1)
requires an entry per slot under `--complete`, so D16(a) is checked, not only advised. (16.2 proposes P4 as
an `info:` line instead: the stamp still records who wrote each file, a missing one no longer blocks.)

What a command can know inside a Claude Code session, checked in a Bash tool call on this machine:
`CLAUDE_CODE_SESSION_ID` is in the environment, and the session's transcript
(`~/.claude/projects/<project>/<session id>.jsonl`) names the model on every assistant row. So the model is
taken, in this order, from the runner's config (`model_source: "runner"`), from the last assistant row of
the transcript (`"transcript"`, best effort: the transcript is Claude Code's private format and any read
failure falls through), from `--model` given by the agent (`"self-reported"`), and otherwise recorded as
`unknown`, which is a valid value. It is never guessed; the `ANTHROPIC_MODEL` variable is a configured default, not what
wrote the file, and is not used. Without a session id the producer is `person`. A file edited after its
stamp shows as "edited since stamped" in `kg pr status`.

## 6. Templates as data (D10)

### 6.1 One folder, one lookup, one copy command

- Shipped defaults: `assets/pr/templates/` in the KG source, built to `dist/pr/assets/templates/`.
- A project's own set: `.knowledge-graph/pr-templates/`, committed, so every teammate reads the same one.
- Lookup: when the project folder exists and every file in it is tracked by git and unmodified
  (`git ls-files` lists each, `git status --porcelain` lists none), it IS the set and must be complete;
  when no project folder exists the shipped defaults are the set. A folder that exists but is untracked,
  partly tracked or edited is not used, and the defaults do not silently replace it: the set is unusable,
  rule K1 fires with a warning that names the folder (`K1 template: .knowledge-graph/pr-templates/EPIC.md
  has uncommitted edits | fix: commit or revert the template edit`). K1 is the team's set, not the
  author's packet, so the hook opens on it (9.4); falling back to the defaults would instead stop every open
  packet with K2, which blocks. So a set hidden from git (an ignore rule, or `.git/info/exclude`) cannot
  relax the gate unseen, and a committed set shows in the change's diff (7.5).
  `kg pr templates check --dir .knowledge-graph/pr-templates` checks a folder as it is, for the person
  editing it. There is no per-file fallback. The architecture file says a project "overrides any of them";
  this design narrows that to "a project that overrides, holds the whole set and edits any file in it",
  because a half-overridden set would silently change when the KG is upgraded.
- `kg pr templates init` copies the shipped defaults into the project folder for editing (refuses when the
  folder exists; `--force` overwrites, deferred by 16.2). `kg pr templates show` prints which set is active
  and from where.

### 6.2 The role declaration: a sibling JSON file per template

Each template `NAME.md` has `NAME.roles.json` beside it, and the folder has one `set.json` for facts that
belong to no single template (which files exist, which a mode requires, which one is the bead).

Sibling file, not front matter, because: front matter would be YAML and the KG has no YAML parser among its
dependencies, while `JSON.parse` is built in; front matter would have to be stripped every time the
template text is shown to a model or copied; and the template text stays the document the company wrote,
which a reviewer can compare with the company's copy.

A template's text is the exemplar the generator follows and the text `kg pr templates check` tests the
declaration against. The roles are what code reads.

### 6.3 Declaration vocabulary

`NAME.roles.json`:

| Key | Meaning |
|---|---|
| `title.line` | pattern of the title line; `{name}` is the packet title |
| `section_order` | `declared` (sections must appear in the order of `sections`) or `any` |
| `sections[]` | each `{role, heading, required}`; `heading` includes its `#` marks. `role: "section"` is a plain prose section and takes a free `key`; any other role is one of the named roles below |
| `sections[].list` | the section holds a list: `marker` (`bullet` or `checkbox`), `id_prefix`, `serves` (roles whose items an item may reference), `id_scope: "phase"` for ids numbered inside a repeating section |
| `sections[].repeat`, `min` | the heading is a pattern (`{n}`, `{title}`) that repeats |
| `sections[].parts[]` | lines or lists inside the section: `{role, line_prefix, required}` or `{role, list}` |
| `sections[].table` | `columns[]` each `{role, header}`; `status_words` (canonical key -> word); `rows_for` (roles whose items each get one row); `claim_id_prefix` (row ids when no `rows_for` role exists in the mode) |
| `sections[].none_text` | the exact text that means "nothing to report" |
| `slots` | prompt template only: canonical slot -> the token in the text |
| `output` | prompt template only: the format of the Validation file the prompt asks for |

Named roles (the complete list the code knows): `business_rules`, `acceptance_criteria`, `requirements`,
`edge_cases`, `evidence_required`, `phases`, `phase_goal`, `tasks`, `definition_of_done`, `summary`,
`change_ref`, `commit_ref`, `related`, `evidence_table`, `test_result`, `reproduce_failure`, `notes`; table column
roles `requirement`, `evidence`, `status`, `result`, `reason`, `text` (a free column no rule reads); field
roles of a Validation issue `evidence`, `expected`, `actual`;
canonical status keys `pass`, `fail`, `not_proven`; verdict keys `pass`, `fail`, `needs_review`.

Fixed in code, not declared (they are this tool's convention, not the company's structure): an item's id is
written `[AC-1]` at the start of the item text; the items it serves are written in parentheses at its end,
`(AC-1, BR-2)`; a proof is written `run:<id>`, `manual:<id>`, `test:<path>::<name>`, `file:<path>[:line]`;
the lines the tool computes outside the template's structure (`Diff hash:` and `Bead:` in the test result
section, `- Gate bypassed` in the notes, the Epic file's footer, 8.6, 9.2) are written in a fixed form.


### 6.4 The full declaration of the company's five current templates

The shipped template texts are the company's, with two kinds of addition, both visible in the text: every
example list item carries an id and its references, and the evidence summary has one more bullet,
`- Related:`. The validation prompt is verbatim except that the sample branch and repository of its "GitHub
PR" line (`aaaa`, `@render-crm-base-1395`) become the slots `{{branch}}` and `{{repo}}`.

`set.json`
```json
{
  "name": "company-2026-12",
  "version": 1,
  "files": ["EPIC", "OUTPUT", "TODO", "EVIDENCE"],
  "step_prompts": { "validate": "VALIDATION_PROMPT" },
  "validation_file": "VALIDATION",
  "modes": { "full": ["EPIC", "OUTPUT", "TODO", "EVIDENCE"], "hotfix": ["EVIDENCE"] },
  "bead": "EPIC"
}
```
`bead` names the template whose text lives in a KG bead instead of a packet file (section 8); in hotfix
mode the packet still names a bead, but that bead is not parsed with these roles (8.1). `step_prompts` maps
a step (5.3) to its prompt template; the first build has `validate` only. `modes` is the default of the
locked shared setting `gate.modes` (5.0): the team changes which authored files a mode needs with that
setting, without forking the set (D15).

`EPIC.roles.json`
```json
{
  "file": "EPIC",
  "title": { "line": "EPIC: {name}" },
  "section_order": "declared",
  "sections": [
    { "role": "section", "key": "problem", "heading": "# Problem", "required": true },
    { "role": "section", "key": "goal", "heading": "# Goal", "required": true },
    { "role": "section", "key": "users", "heading": "# Users", "required": true },
    { "role": "section", "key": "user_journey", "heading": "# User journey", "required": true },
    { "role": "business_rules", "heading": "# Business rules", "required": true,
      "list": { "marker": "bullet", "id_prefix": "BR" } },
    { "role": "section", "key": "assumptions_constraints", "heading": "# Assumptions & Constraints", "required": true },
    { "role": "section", "key": "out_of_scope", "heading": "# Out of scope", "required": true },
    { "role": "acceptance_criteria", "heading": "# Acceptance criteria", "required": true,
      "list": { "marker": "bullet", "id_prefix": "AC" } }
  ]
}
```

`OUTPUT.roles.json`
```json
{
  "file": "OUTPUT",
  "title": { "line": "# Output" },
  "section_order": "declared",
  "sections": [
    { "role": "section", "key": "expected_behavior", "heading": "## Expected Behavior", "required": true },
    { "role": "section", "key": "development_workflow", "heading": "## Expected Development Workflow", "required": true },
    { "role": "requirements", "heading": "## Acceptance Criteria", "required": true,
      "list": { "marker": "checkbox", "id_prefix": "R", "serves": ["acceptance_criteria", "business_rules"] } },
    { "role": "edge_cases", "heading": "## Edge Cases / Failure Cases", "required": true,
      "list": { "marker": "bullet", "id_prefix": "E", "serves": ["requirements"] } },
    { "role": "evidence_required", "heading": "## Evidence Required", "required": true,
      "list": { "marker": "checkbox", "id_prefix": "EV", "serves": ["requirements", "edge_cases"] } }
  ]
}
```

`TODO.roles.json`
```json
{
  "file": "TODO",
  "title": { "line": "# TODO: {name}" },
  "section_order": "declared",
  "sections": [
    { "role": "phases", "heading": "## Phase {n}: {title}", "repeat": true, "min": 1, "required": true,
      "parts": [
        { "role": "phase_goal", "line_prefix": "Goal:", "required": true },
        { "role": "tasks", "required": true,
          "list": { "marker": "checkbox", "id_prefix": "T", "id_scope": "phase",
                    "serves": ["requirements", "edge_cases", "evidence_required"] } },
        { "role": "definition_of_done", "line_prefix": "**Definition of Done:**", "required": true }
      ] }
  ]
}
```

`EVIDENCE.roles.json`
```json
{
  "file": "EVIDENCE",
  "title": { "line": "# Evidence" },
  "section_order": "declared",
  "sections": [
    { "role": "summary", "heading": "## 1. Summary", "required": true,
      "parts": [
        { "role": "change_ref", "line_prefix": "- PR:", "required": true },
        { "role": "commit_ref", "line_prefix": "- Commit:", "required": true },
        { "role": "related", "line_prefix": "- Related:", "required": false }
      ] },
    { "role": "evidence_table", "heading": "## 2. Output Validation", "required": true,
      "table": {
        "columns": [
          { "role": "requirement", "header": "Requirement" },
          { "role": "evidence", "header": "Evidence" },
          { "role": "status", "header": "Status" }
        ],
        "status_words": { "pass": "PASS", "fail": "FAIL", "not_proven": "NOT_PROVEN" },
        "rows_for": ["requirements", "evidence_required"],
        "claim_id_prefix": "H"
      } },
    { "role": "test_result", "heading": "## 3. Test Result", "required": true },
    { "role": "reproduce_failure", "heading": "## 4. Reproduce Failure", "required": true, "none_text": "None." },
    { "role": "notes", "heading": "## 5. Notes", "required": true, "none_text": "None." }
  ]
}
```

`VALIDATION_PROMPT.roles.json`
```json
{
  "file": "VALIDATION_PROMPT",
  "slots": { "branch": "{{branch}}", "repo": "{{repo}}" },
  "output": {
    "verdict": { "heading": "### Validation Result", "line_prefix": "Status:",
                 "words": { "pass": "PASS", "fail": "FAIL", "needs_review": "NEEDS_REVIEW" } },
    "requirement_table": {
      "heading": "### Requirement Validation",
      "columns": [
        { "role": "requirement", "header": "Requirement" },
        { "role": "result", "header": "Result" },
        { "role": "reason", "header": "Evidence / Reason" }
      ],
      "result_words": { "pass": "PASS", "fail": "FAIL", "not_proven": "NOT_PROVEN" } },
    "issues": {
      "heading": "### Issues Found",
      "severities": [
        { "key": "blocker", "word": "BLOCKER", "blocking": true },
        { "key": "high", "word": "HIGH", "blocking": true },
        { "key": "medium", "word": "MEDIUM", "blocking": false },
        { "key": "low", "word": "LOW", "blocking": false }
      ],
      "fields": [
        { "role": "evidence", "line_prefix": "* Evidence:" },
        { "role": "expected", "line_prefix": "* Expected:" },
        { "role": "actual", "line_prefix": "* Actual:" }
      ],
      "none_text": "None." },
    "missing_evidence": { "heading": "### Missing Evidence", "none_text": "None." },
    "summary": { "heading": "### Final Summary" }
  }
}
```


### 6.5 Every consumer reads roles

| Consumer | Reads |
|---|---|
| `kg pr new` | `title`, `sections` -> a skeleton with the headings, the table header and no example text |
| Generator skill | the template text as the exemplar and `kg pr templates show --json` for the roles; the skill's own text names no heading |
| `roles-parse`, `kg pr epic check` | `sections`, `list`, `parts`, `table` -> items keyed by role |
| Linter, gate | items by role; `serves`, `rows_for`, the effective `gate.modes`, `bead`, `none_text`, `status_words` |
| `kg pr evidence sync` | `evidence_table` columns and status words, `test_result`, `change_ref`, `commit_ref`, `related`, `notes` |
| `kg pr export`, `kg pr status`, the prime block | `files`, the effective `gate.modes`, `bead`, `title` |
| `kg pr validate`, `kg pr feedback` | the prompt text, `slots`, and `output` to parse a Validation; `severities[].blocking` and the canonical keys to tighten the status |

The verdict and the run ledger store canonical keys (`pass`, `not_proven`, `blocker`), never the words, so
changing a word never changes a stored record.

Test that keeps it true (`scripts/pr-no-literal-test.ts`): it loads the shipped set, collects every declared
heading (with and without its `#` marks), line prefix, column header, status word, verdict word, severity
word, none-text and file name, then scans `src/pr/**/*.ts` and `skills/kg-pr-flow/SKILL.md`. It fails when
one of them appears inside a string literal or a regular expression of the source, and prints the file and
line. Canonical keys are lower-case and the words upper-case, so the two cannot be confused.

### 6.6 `kg pr templates check`

Deterministic, no model. Runs by hand, at the start of `kg pr new`, `lint`, `gate`, `validate` and `export`, and in
`kg pr setup --check`. A failure is exit 4 and is reported as a template error, never as a finding against
a change. Output line: `<RULE> <file>: <reason>`.

| Rule | Checks | Message |
|---|---|---|
| T1 | `set.json` parses; every name in `files` and every value of `step_prompts` has `NAME.md` and `NAME.roles.json`; no other file in the folder | `T1 set.json: OUTPUT.roles.json is missing` |
| T2 | every declared heading, line prefix and table header occurs in the template text, at the declared level, exactly once (a repeating heading: at least `min` times), in the declared order when `section_order` is `declared` | `T2 EPIC.md: heading "# Out of scope" is declared but not in the text` |
| T3 | every role key is a known one; no named role is declared twice in the set; `evidence_table` is declared | `T3 OUTPUT.roles.json: role "requirments" is unknown` |
| T4 | id prefixes are unique in the set; every role in `serves`, `rows_for`, `modes`, `bead` is declared or is a file of the set | `T4 TODO.roles.json: tasks.serves names "requirements", declared nowhere` |
| T5 | every word set (status words, verdict words, result words, severities) holds all its canonical keys, with non-empty words that are distinct inside the set | `T5 EVIDENCE.roles.json: status_words has no word for not_proven` |
| T6 | the template's own example text parses under its roles and passes linter rules P2, I1 and I2: the declaration matches the text | `T6 TODO.md: example item "- [ ] Define ..." has no id of prefix T` |
| T7 (16.2: deferred to sub-project 4, where a step prompt is first read) | every `{{...}}` token in a step prompt's text is a declared slot and every declared slot occurs in it | `T7 VALIDATION_PROMPT.md: slot {{repo}} is declared but absent` |
| T8 | every mode includes the file that declares `evidence_table`; checked on `set.json` `modes` and on the effective `gate.modes` setting | `T8 set.json: mode "hotfix" has no evidence file` |

It also prints, as `info:` lines, each linter rule that will not run because a role it needs is declared
nowhere in a mode's files. Dropping a role is therefore visible, never silent.


### 6.7 Template version and open packets

`set.json` carries a human `version`. What code compares is the **roles hash** of a packet: SHA-256 of the
canonical JSON (the form of 7.4) of the `NAME.roles.json` of each file the packet's mode required when it was created
(`template.files`, in that order). Only the mode's files: renaming a heading of the Epic does not stop a
hotfix packet, which has no Epic file. The prompt and the template texts are not in it: rewording them
changes how a file is written or judged, not how it is parsed. A later change of `gate.modes` does not
change it either: a newly required file is reported by P1 and parsed with the active roles.

A packet records `template: {name, version, files, roles_hash}` in `packet.json` when it is created.

When the active set's roles hash differs from the packet's, every command that parses the packet stops
with exit 4, rule `K2`. Nothing is parsed with the wrong roles and nothing is guessed. The fix is by hand,
and the K2 line names it: bring the packet's files (and, when the Epic template changed, the bead's
description through `issue_update`, which voids the approval) to the active templates, then replace
`template` in `packet.json` with the value `kg pr templates show --json` prints. The linter then checks the
edited files under the new roles, so a wrong hand edit is caught by the P and I rules, not hidden. Template
changes are rare and open packets few; an automatic re-render is left out (section 2).

### 6.8 Worked change table

"Template files" means files in the template folder only. No row needs a source change.

| Edit | Files that change | Open packets |
|---|---|---|
| Rename a heading (`# Out of scope` -> `# Non-goals`) | `EPIC.md`, `EPIC.roles.json` (`heading`) | full-mode packets: K2, manual fix (6.7); hotfix packets: none |
| Reorder sections | the template text, the order of `sections` in its roles file | K2, manual fix |
| Add a new required section to the Epic (`# Risks`) | `EPIC.md`, `EPIC.roles.json` (one more `{"role":"section","key":"risks",...,"required":true}`) | K2, manual fix; P2 names the section until it is filled |
| Add a column to the evidence table | `EVIDENCE.md`, `EVIDENCE.roles.json` (a column with role `text`) | K2, manual fix (add the column; its cells may stay empty) |
| Change the status words (`NOT_PROVEN` -> `UNVERIFIED`) | `EVIDENCE.md` and `EVIDENCE.roles.json` (`status_words`); `VALIDATION_PROMPT.md` and `VALIDATION_PROMPT.roles.json` (`result_words`) | K2, manual fix (replace the word); stored verdicts and ledgers hold `not_proven` and are untouched |
| Change the wording of the validation prompt | `VALIDATION_PROMPT.md` | none: the roles hash is unchanged. T2 fails the edit if it removed a heading the `output` block declares |
| Require Validation at the local gate (D15) | none in the template folder: `.knowledge-graph/settings.json`, `pr.gate.require_validation: true` (9.4); for oneself only, the same key in `settings.local.json` | none; the next gate run asks for a current verdict |
| Change which files a mode requires (add TODO to `hotfix`, or drop it from `full`) | none in the template folder: `.knowledge-graph/settings.json`, `pr.gate.modes` (locked, 5.0) | none by K2; a newly required file is P1 until written; rules that need a dropped file's roles are skipped and reported |

Where "template and role declaration only" does not hold:

- A new column whose cells the tool must COMPUTE (a run date, a duration) needs a new column role in
  `render.ts` and `evidence.ts`. A `text` column is data; a computed one is code.
- A new section whose items must be CHECKED (every risk must be served by a requirement) needs a new named
  role and a linter rule.
- A changed id or proof notation (`[AC-1]`, `run:<id>`) is code, by the choice stated in 6.3.

Four edits that look ordinary and still need code:

1. A separate ID column in the evidence table: the id is fixed in code as the `[R-1]` tag at the start of
   the requirement cell (6.3).
2. Ids on numbered-list items (`1. [AC-1] ...`): a list `marker` is `bullet` or `checkbox` only.
3. A fourth status word (`PARTIAL`): the canonical keys `pass`, `fail`, `not_proven` and the rules that
   read them are code.
4. A sixth linked file (a `RISKS` file whose items others serve): its roles would be unknown to T3, whose
   role list is closed.

### 6.9 The limit

Structure is data: headings, order, required sections, lists and which list plays which role, table
columns, words, which files a mode needs, which file needs approval, the prompt's wording. Meaning is code:
a file whose parts play no existing role, a new kind of check, a new kind of proof, a new computed value.


## 7. File formats

### 7.1 The packet on disk

`.knowledge-graph/state/pr/<packet id>/`. `state/` is already git-ignored by `kg init`, so the packet is
local only, like session state and goals, and never reaches `sync/` (D3). Files, not rows of the
session-state table: the documents are edited with ordinary tools by people and agents, the gate must read
them when no daemon runs, and session-state rows are keyed by session and pruned after seven days while a
packet lives as long as its branch.

```
packet.json                  manifest
OUTPUT.md TODO.md EVIDENCE.md      one file per name in the set's `files`, except the bead's
sources.json                 where each grounded item came from (7.3)
runs/<run id>.json, .log     one captured run or manual check (7.4) and its full output
VALIDATION.md verdict.json   the latest local validation, when one was run
validations/                 Validation files that came back from the host (11.3)
handover/                    what `kg pr export` wrote last (7.8)
```

`packet.json`:
```json
{
  "schema": "kg-pr-packet/1",
  "id": "ft-1149-racing-deeplink",
  "title": "Racing type deeplink",
  "mode": "full",
  "branch": "feat/ft-1149-racing-type-deeplink",
  "origin_branch": "feat/ft-1149-racing-type-deeplink",
  "origin_diff_hashes": [],
  "origin_target": "main",
  "target": "main",
  "bead": { "ref": "upcozm-a3f9k2x", "version": 4, "content_sha256": "..." },
  "scope": ["AC-1", "AC-2", "BR-1"],
  "related": [ { "ref": "!212", "relation": "depends_on", "carries": [] },
               { "ref": "feat/ft-1149-racing-filter", "relation": "follows", "carries": ["AC-3", "BR-2"] } ],
  "claims": [],
  "template": { "name": "company-2026-12", "version": 1, "files": ["EPIC", "OUTPUT", "TODO", "EVIDENCE"], "roles_hash": "sha256:..." },
  "grounding": { "kg": "used", "architect_docs": ["docs/architect"] },
  "provenance": { "OUTPUT": { "producer": "session", "runner": "", "model": "claude-fable-5-2", "model_source": "transcript", "session_id": "...", "at": "2026-12-09T03:40:00Z", "sha256": "..." } },
  "change": { "url": "", "opened_at": "" },
  "handed_over": { "at": "", "diff_hash": "", "packet_hash": "", "draft": false,
                   "ready": { "at": "", "diff_hash": "", "packet_hash": "" } },
  "rebinds": [],
  "feedback_marked": [],
  "gate_bypass": [],
  "created_at": "2026-12-09T02:00:00Z",
  "updated_at": "2026-12-09T05:00:00Z"
}
```
`id` is a slug. `mode` is `full` or `hotfix`. `branch` and `target` are where the packet is now (`target`
is a branch name; the diff's base is its remote-tracking branch, 7.5); `origin_branch` is the branch it was
created on and `origin_target` the target it had then; neither ever changes (`kg pr rebind` changes only
`branch` and `target` and appends to `rebinds`). `origin_diff_hashes` lists every diff hash a run captured
while the packet sat on its origin branch (S1 reads it in hotfix mode). `bead` is present in both modes (8.1). `scope` lists the Epic items this packet
delivers (empty = all, 8.5). `relation` is `depends_on`, `follows` or `related`; `carries` lists the Epic
items outside this packet's scope that the related change delivers (B4). `claims` holds a hotfix's claims,
`{id, text}`, written by `kg pr evidence claim` (12.2). `grounding.kg` is `used`, `empty` or `unavailable`.
`rebinds` holds `{at, from, to, target, diff_hash, matched}`. `gate_bypass` holds `{at, kind, reason,
command, diff_hash}` (9.4); `kind` is `hook` (the hook let a command through) or `rebind` (`kg pr rebind
--bypass` kept hotfix mode, the only bypass that keeps a mode, S1, S4). `handed_over` describes the latest
export, draft or not (`draft` says which); `handed_over.ready` describes the latest export without
`--draft` and is never overwritten by a draft export; it is empty until the first ready export (7.8, S3).

A packet is found by `--packet ID`, else by the current branch. `kg pr new` refuses a second packet for a
branch that has one. A git worktree has its own `.knowledge-graph/state/`, so a packet is local to the
worktree it was created in.

### 7.2 Ids and links inside the company's format

| Role | Id | Written | References allowed |
|---|---|---|---|
| business rule | `BR-n` | `- [BR-2] Maximum 500 invoices per export.` | none |
| acceptance criterion | `AC-n` | `- [AC-1] A customer can export selected invoices ...` | none |
| requirement | `R-n` | `- [ ] [R-1] User can export up to 500 invoices. (AC-2, BR-2)` | AC, BR |
| edge case | `E-n` | `- [E-1] More than 500 invoices -> request is rejected. (R-1)` | R |
| evidence required | `EV-n` | `- [ ] [EV-3] 500-invoice boundary test (R-1, E-1)` | R, E |
| task | `T-p.n` | `- [x] [T-2.1] Enforce the 500-invoice maximum per export. (R-1, E-1)` | R, E, EV |
| evidence row | the id of an R or EV item | `\| [R-1] User can export up to 500 invoices. \| EV-1, EV-3 \| PASS \|` | - |
| hotfix claim | `H-n` | `\| [H-1] Login no longer crashes on an expired token \| run:r-7f3a2c91 \| PASS \|` | - |

Ids are assigned once and never renumbered; a removed item's id is not reused (the linter does not require
gaps to be filled). A reader who has never seen the tool sees the company's template with a short tag in
front of each item.

### 7.3 `sources.json`

Kept beside the files, not inside them, so the files stay in the company's shape. Local; not handed over.

```json
{
  "BR-2": [ { "kind": "kg", "id": "3f2a9c1b", "category": "rule", "lifecycle": "promoted",
              "confidence": 0.82, "summary": "Bulk operations are capped at 500 items" } ],
  "AC-1": [ { "kind": "ticket", "url": "https://tracker.example/FT-1149" } ],
  "E-4":  [ { "kind": "arch", "path": "docs/architect/M05-work-tracking/contract.yaml", "anchor": "lifecycle.transitions" },
            { "kind": "life", "id": "9d01aa27", "summary": "Boundary at exactly the limit was untested" } ],
  "BR-5": [ { "kind": "human", "by": "Kiet", "at": "2026-12-09T03:10:00Z" } ]
}
```
`kind` is `kg` (a chunk, with the lifecycle and effective confidence read at generation time), `life` (an
operational learning), `arch` (a file of the architecture docs), `ticket`, or `human` (stated or confirmed by
a named person).

### 7.4 A captured run

`runs/<run id>.json`; `<run id>` is `r-` plus the first 8 hex digits of the SHA-256 of the canonical JSON
of the whole record without its `id` field. X3 recomputes it, so a record edited by hand (an exit code, a
diff hash) no longer matches its id. **Canonical JSON** (here and for the roles hash, 6.7): object keys
sorted by code point at every level, no whitespace outside strings, UTF-8, strings escaped as
`JSON.stringify` escapes them, numbers as written (a run record holds integers only). That is tamper evidence against a careless edit, not protection: whoever
edits the record can recompute the id (9.6).

```json
{
  "schema": "kg-pr-run/1",
  "id": "r-7f3a2c91",
  "kind": "run",
  "rows": ["EV-1", "EV-3"],
  "command": "make gate",
  "exit_code": 0,
  "started_at": "2026-12-09T04:31:02Z",
  "duration_ms": 662000,
  "output_sha256": "...",
  "output_bytes": 184223,
  "tail": "All tests passed!",
  "diff_hash": "sha256:...",
  "head_sha": "...",
  "dirty": false,
  "kg_version": "1.1.0"
}
```
`kind` is `run` or `manual`. A manual check has `steps`, `observed` and `by` instead of `command`,
`output_*` and `tail`, and `exit_code` 0 (it held) or 1 (it did not).

### 7.5 The diff hash

Definition.

- `T` is the remote-tracking branch of the packet's target: `<remote>/<target>` (`remote` setting, default
  `origin`, 5.0), never the local branch of that name. A stale local `main` must not change the hash: in
  the scratch repository a stale local `main` gave a different hash, `origin/main` the same one (section 18).
- `H` is the head whose content the change shows. Locally it is `HEAD`; the gate's rule S2 requires that the
  branch's pushed ref equals `HEAD` when a change is opened or marked ready (9.4). In CI it is the change's
  head commit (`--head`, 9.5).
- `B` is the merge base of `H` and `T`.
- The **KG data paths** are left out: `.knowledge-graph/sync/`, `.knowledge-graph/attachments/`,
  `.knowledge-graph/reports/` and `.knowledge-graph/state/`. KG tools rewrite tracked files there during the
  work itself (`issue_update`, `kg pr approve`, `decision_record` and the exporter write `sync/`;
  upcoz-mobile's git tracks 1,485 files under `sync/`, 46 under `attachments/`, 81 under `reports/`), so
  counting them would make every captured run stale the moment the KG records something. The committed
  policy files are NOT left out: `.knowledge-graph/settings.json` and `.knowledge-graph/pr-templates/` are
  part of the change, so a change that loosens the team's gate shows in the hash and in the validator's
  diff. The same exclusion applies to the dirty check (9.2), X0 (9.1), the validator's diff and file list
  (section 10) and `kg pr modules --diff` (11.1).

1. Run `git -C <project root> -c core.quotepath=off diff --no-color --no-ext-diff --no-textconv --no-renames
   --diff-algorithm=myers --unified=1 --full-index --src-prefix=a/ --dst-prefix=b/ --no-relative --inter-hunk-context=0 -O/dev/null B H -- . ':(exclude).knowledge-graph/sync'
   ':(exclude).knowledge-graph/attachments' ':(exclude).knowledge-graph/reports'
   ':(exclude).knowledge-graph/state'`. `<project root>` is the folder found by 4.1 (the one that holds
   `.knowledge-graph/`), and every pathspec is relative to it. Every git command of this design that takes
   these pathspecs (the diff hash, the dirty check of 9.2, X0, the validator's diff and file list, `kg pr
   modules --diff`, the hook's S2 and S3) runs with `-C <project root>`: pathspecs are relative to git's
   working folder, and a reviewer measured that the same commands run from `lib/` silently dropped a
   `settings.json` change from the hash (`c102481f4c7f` instead of `c7878fd4692a`).
   The command fixes its diff options (`--src-prefix`, `--dst-prefix`, `--no-relative`, `--inter-hunk-context=0`, an empty order file), so no per-user git config (`diff.noprefix`, `diff.mnemonicPrefix`, `diff.relative`, `diff.interHunkContext`, `diff.orderFile`) can change the hash.
2. Rewrite the output line by line: keep `diff --git` lines; drop each `index` line, except that for a
   binary file (the next line starts with `Binary files`) the pair is replaced by `binary <new blob id>`;
   replace every hunk header (`@@ -a,b +c,d @@ ...`) by `@@`; keep every other line (file mode lines, `---`
   and `+++`, context lines, added and removed lines, the no-newline marker).
3. The diff hash is `sha256:` plus the SHA-256 of that text in hex. Tools show the first 12 digits.

Why one line of context: with zero context the text holds only the lines removed and added, so the same
line added in two places of a file gives the same hash (measured: `x()` added after `a()` and after `c()`
gave one hash with `--unified=0`, two with `--unified=1`). One line of context pins the position and still
survives a server-side rebase: line numbers and blob ids, which a rebase changes, are gone, and a context
line changes only when the target changed the line right next to a hunk, which git reports as a conflict
anyway. Why it still pins content: any change to an added, removed or neighbouring line, a file's name or
mode, or a binary file's content changes it. Checked in a scratch repository with git 2.50.1 (section 18):
equal before and after a rebase over a target that changed a line 15 lines and a line 2 lines from the
hunk, while the commit id changed; different for the two positions; a text edit, a binary edit, a rename
and a mode change each changed it; a commit of a sync file left it equal; a commit of `settings.json`
changed it.

`git patch-id --stable` gave the same stability in that test, but its treatment of binary files has changed
between git versions and it yields SHA-1, so the definition above does not depend on it.

Known limits, accepted by the architecture's constraint that a verdict follows content: a rebase with a
conflict that someone resolves gives a new hash (correct: the content changed); a change that is textually
identical but behaves differently on a newer target keeps its hash, and the project's own test job, which
runs again after every rebase, is what covers that.

An empty diff (after the exclusion) has the hash of the empty text; the linter rejects it (X0).

### 7.6 The packet hash

For each name of the mode, in the set's order, one line. For a packet file: `<NAME> <SHA-256 of the file>`,
the file read with CRLF turned into LF, trailing blank lines removed, and the lines of the roles
`change_ref` and `commit_ref` and the bypass lines of the notes left out (they change when the change is
opened, at every commit, and when a bypass is recorded, none of which is a change of content). For the set's `bead` name (full mode only): `<NAME> <SHA-256 of the bead's
content>`, the same content hash the approval records (8.4). The packet hash is `sha256:` plus the SHA-256
of those lines.

### 7.7 The verdict and the Validation file

`kg pr validate` writes `VALIDATION.md`, which is exactly the "Required Output" of the company's prompt, and
`verdict.json`:

```json
{
  "schema": "kg-pr-verdict/1",
  "status": "pass",
  "model_status": "pass",
  "mode": "full",
  "diff_hash": "sha256:...",
  "packet_hash": "sha256:...",
  "producer": "runner",
  "runner": "claude",
  "launcher": "ccs",
  "model": "opus",
  "overrides": [ { "key": "agents.launchers.claude", "layer": "user" } ],
  "kg_version": "1.1.0",
  "prompt_sha256": "...",
  "started_at": "2026-12-09T05:02:11Z",
  "finished_at": "2026-12-09T05:10:40Z",
  "requirements": [ { "id": "R-1", "result": "pass", "reason": "boundary test at 500 and 501 exists and the run passed" } ],
  "issues": [ { "severity": "medium", "title": "...", "evidence": "...", "expected": "...", "actual": "..." } ],
  "missing_evidence": [],
  "error": null
}
```
`status` is `pass`, `fail`, `needs_review` or `error` (`error.code`: `runner_timeout`, `runner_failed`,
`malformed_output`). A runner or launcher that cannot start is a setup error (exit 2, no verdict, 5.2).
`producer` is `runner`; `launcher` is the program's base name (5.2). `overrides` lists every runner, step or
launcher value that did not come from the shared file, with its layer (`--runner` is layer `flag`), as F2
reported it (5.0): a reader of the verdict sees that a personal runner produced it. The Validation text maps
to it through the `output` block of the prompt's role file:

| Part of the company format (found by role) | Verdict field |
|---|---|
| verdict heading and its status line | `model_status` |
| requirement table: requirement cell (its leading id), result cell, reason cell | `requirements[]` |
| issues list: severity tag and text, then the evidence / expected / actual lines | `issues[]` |
| missing-evidence list, or its none-text | `missing_evidence[]` |
| final summary | not stored; read by people |

**Tightening**, so the status can be recomputed from the text: `fail` if the model said fail, or any row is
fail, or any issue has a severity declared `blocking`; else `needs_review` if the model said so, or any row
is not_proven, or the missing-evidence list is not empty; else `pass`. The tool never loosens. When the
tightened `status` differs from `model_status`, `VALIDATION.md` (the model's text, whose status line says
`model_status`) disagrees with the verdict; `kg pr status` shows both, and `kg pr export` does not hand that
file over (7.8).

**Stale.** A local verdict describes the change only while its `diff_hash`, `packet_hash` and `mode` equal
the current ones. A captured run supports a row only while its `diff_hash` is the current one. An approval
holds only while the bead's content hash is the approved one.

### 7.8 The hand-over folder (D14)

`kg pr export [--url URL] [--out DIR] [--draft]`, default folder `<packet>/handover/`, or `<pr.handover.dir>/<packet id>/` when the team set that key (16.1), emptied first:

1. With `--url`, record the change's address in `packet.json`.
2. `kg pr evidence sync`: the change line holds the address, or the branch name while none is recorded;
   the commit line holds the current head commit (read from git); the test result section and the notes
   carry the computed lines of 9.2 (the diff hash, every run and manual check written out, every recorded
   bypass).
3. Run the gate. A violation stops the export with exit 1, unless `--draft`, which writes what exists and
   says so in its output.
4. Write one Markdown file per slot: the Epic rendered from the bead (8.6; in hotfix mode there is no Epic
   slot, and the bead's ref is in the evidence file's test result section), the other files copied, and
   `VALIDATION.md` only when a local verdict exists, is not stale, and its `status` equals its
   `model_status` (7.7).
5. Write `ci/` beside them, for a project's own CI gate (9.5): `ci/packet.json`, `ci/runs/<id>.json` for
   every run and manual check of the ledger (not the `.log` files), and `ci/verdict.json` when
   `gate.require_validation` is on. Written after step 6, so that `ci/packet.json` carries `handed_over`.
6. Print the folder and the file names, and record the hashes in `handed_over` with `draft` set as the
   command was run. An export without `--draft` also records them in `handed_over.ready`; an export with
   `--draft` never touches `handed_over.ready`, so a draft export cannot reset what S3 compares against.

What the hand-over says without the author's machine, so a reviewer, a bot or a CI job can judge it alone:

| Fact | Where |
|---|---|
| the content it describes | the diff hash, base and head lines of the evidence file's test result section; `handed_over` in `ci/packet.json` |
| the packet's scope and which related change carries the rest | the Epic file's footer (8.6) and the evidence file's related line |
| each manual check | written out in the test result section: steps, what was seen, who, when, held or not |
| each bypass of the gate | one line per bypass in the evidence file's notes, and `gate_bypass` (with its `kind`) in `ci/packet.json` |
| why a row is not proven | the notes entry E7 requires |
| the run records behind each row | `ci/runs/` |

The KG stops here. The skill tells the agent to attach each printed Markdown file to the change with the
host tool on the machine: `gh pr comment <number> --body-file <file>` on GitHub, `glab mr note create <id> <
<file>` on GitLab (glab 1.122.0 reads the note body from standard input; both read from the installed
tools' help). How `ci/` reaches a CI job is the project's choice (D12); the default is the repository itself (16.1). When the content of a change handed over as
ready changes afterwards, the agent captures again, runs the export again BEFORE pushing (the push gate,
S3), pushes, and replaces what it attached. A draft's pushes are not gated: S3 applies only once a ready
hand-over exists.

**The address and the commit with no host call.** The evidence template asks for both. The commit is local.
The address does not exist until the change is opened, and the gate runs before that, so the order is:
gate passes with the branch name in the change line -> the agent opens the change and gets its address from
the host tool's output -> `kg pr export --url <address>` -> the agent attaches the files. Rule E6 accepts
the branch name only while no address is recorded.

A ready export also records the hand-over in the session state (workflow-tools design 7, W4).

## 8. The Epic is a bead (D13)

### 8.1 Shape

The bead's title is the Epic's name. Its description is the Epic template's sections, with ids on the
business rules and acceptance criteria (7.2). Its `source` field (an existing chunk column, synced) holds
where it came from: a ticket address, or `prompt`. The bead syncs to the team like any bead; it is the
ticket the company rule speaks of.

Whatever the origin (D2), the Epic becomes a bead the same way, in this order everywhere (1A, 12.1, the
sequence diagram): the skill gathers the text (a prompt, or the project's tracker through whatever tool it
has for it; upcoz-mobile: the DOPS tracker's `get_item`), writes it in the template's shape, runs
`kg pr epic check --file <draft>`, then `issue_create {title, description, source, domain}`, anchors the
session on the new ref (`state_set_context {current_issue}`), and only then shows it to the person, who
approves it (`kg pr approve`, which runs the check again). Edits go through `issue_update {issue_ref, title,
description, expected_version}`.

**A hotfix's bead.** Every packet belongs to a bead, a hotfix's too, so the work is findable from the bead
later (section 19, D20). A hotfix's bead is an ordinary bead: a title, a free description of what broke, and
`source` (the incident or ticket address, or `prompt`). It has no Epic sections, is not checked against the
Epic roles and needs no approval: in hotfix mode only B1 of the bead rules applies (9.1). The skill creates
it with `issue_create` in phase 0, then `kg pr new <slug> --hotfix --bead <ref>`.

### 8.2 What changes in the bead tools

| Tool | Today | Needed |
|---|---|---|
| `issue_create` | `title`, `description` (at most 5,000 characters; raised to 20,000, 8.3), `priority`, `blocked_by`, `domain`, `keywords` | plus `source` |
| `issue_update` | status, priority, `blocked_by` only; the text cannot be edited | plus `title`, `description`: replaces the content, embeds it again only when the text changed, raises the version, writes NO archive chunk (the sync file's git history is the history) |
| `issue_show`, `issue_list` | no approval | return `approval: {by, at, valid}` |
| `issue_approve` (new daemon method) | - | stores the approval (8.4). Deliberately not an MCP tool |
| `issue_link` | attaches a chunk to an issue | reused as is: rules extracted from the Epic are linked to the bead (11.2) |
| `knowledge_evolve` | accepts a bead and leaves an archive ghost (8.7) | refuses a bead (non-empty `issue_ref`) and names `issue_update` |

### 8.3 The template-role check on a bead description

`kg pr epic check <ref>` reads the bead (4.1), takes the title as the template's title and parses the
description with the Epic roles. It applies the same rules as for a file (P2 required sections and order,
P3 no placeholder left, I1 ids well-formed and unique) plus the bead rules B1-B4 (9.1). The linter and the
gate run the same check. On the author's machine the Epic is read from the bead (4.1), never from a
rendered copy; only `--packet-dir`, which has no bead to read, takes the handed-over Epic file and its
footer (8.6, 9.5).

**Long Epics.** An Epic of any realistic length is accepted: `issue_create` and `issue_update` take a
`description` of up to 20,000 characters, and the chunk's content is the title, a blank line and the
description, stored whole. Where the old 5,000 came from: only the zod schema of these two tools in
`src/client.ts`. Storage columns are unbounded strings, a sync file is JSON with no size limit, and the
2,000-character size target for `issue` in `src/tools/store.ts` is a warning only. What is embedded:
bge-m3 takes up to 8,192 tokens (`ollama show bge-m3`), but `src/engine/embedder.ts` sends whatever it is
given. So `embed` and `embedBatch` cut their input to the first 5,000 characters (`MAX_EMBED_CHARS`). That
changes nothing for any chunk today (all other content is capped at 5,000), and it is the one point every
path passes (store, the backward scan of `issue_create`, query, re-embedding on sync import on another
machine), so no path embeds differently. A long Epic is found by its title and first 5,000 characters; the
rest is stored, synced, shown and checked, but not vector-searched. The cap of 20,000 is only a guard
against a pasted document (about 18 times the company's example of about 1,100 characters); raising it is
one number. The Epic stays in the bead (D13).

### 8.4 The approved mark

One new chunk column, `issue_approval`, holding `{by, at, content_sha256}` as JSON, empty when not
approved. It is in the sync file like `blocked_by`, so the team sees it.

- Written only by the daemon method `issue_approve {issue_ref, by, expected_version}`, which stores the
  time and the SHA-256 of the bead's current content. The method is not registered as an MCP tool.
- Reached through `kg pr approve <ref> [--by NAME]`: it refuses when standard input is not a terminal, runs
  the role check first (an Epic that fails it cannot be approved), shows the Epic and asks the person to
  confirm, then calls the method, then waits for the bead's sync file to carry the approval (4.1). The
  terminal check stops an agent that runs the command by mistake from a Bash tool call (whose standard
  input is not a terminal); it does not stop one that means to: a pseudo-terminal (`script -q /dev/null kg
  pr approve ...`) passes it, the daemon's `/rpc` accepts `issue_approve` from any caller with a non-blank
  `client_session_id` (`src/daemon.ts:481`), and the sync file is a plain file (9.6).
- **Valid only while `content_sha256` equals the hash of the bead's current content.** Any edit of title or
  description, by any tool, on any machine, voids it with no code having to remember to clear it.
- Shown by `issue_show`, `issue_list`, `kg pr status` and the prime block as "approved by <name> <date>" or
  "approval void: edited after approval".

Rejected: an "approved by" line inside the description (anything that edits text could write it); a tag (cannot carry who, when and what).

### 8.5 One bead, several packets

A packet belongs to exactly one bead (`packet.json` `bead.ref`); a bead may have a packet per branch, which
is how the company's chained changes look here. Two consequences:

- **Scope.** A packet that delivers part of an Epic lists the acceptance criteria and business rules it
  delivers in `scope` (`kg pr new --scope AC-1,AC-2,BR-1`); empty means all. The coverage rules C1 and C3
  apply to the scoped items only. Without this, D9's "every Epic criterion is covered by an Output
  requirement" could never hold for the first of two chained changes.
- **Who carries the rest.** With a scope, every Epic criterion and business rule outside it must be named
  in the `carries` list of a `related` entry: the change (an address, or the branch name before it is
  opened) that delivers it (rule B4). An unscoped item that no change carries is therefore visible, not
  forgotten. In v1 `carries` is an unchecked promise: packets are local, so nothing verifies that the named
  change exists or delivers the items (`{"ref": "later", "carries": ["AC-3"]}` passes B4).
- **Siblings.** Chained changes name each other in `related`, which `kg pr evidence sync` writes into the
  evidence summary's related line. Packets are local, so a teammate's packet is not seen.
- **Said in the hand-over.** The scope and what each related change carries are written in the Epic
  file's footer (8.6) and in the local validator's preamble (section 10). A reviewer that reads only the
  handed-over files then knows that the missing criteria are another change's, instead of failing this
  change for them.

The packet records the bead's version and content hash when it is created. When the bead changes later,
`kg pr status` and the gate print `info: bead is v6, the packet was written against v4`; removed ids are
caught by I2, and in full mode a changed bead has lost its approval, so B2 stops the gate until a person
approves the new text.

### 8.6 Rendering the Epic for the change

`kg pr export` writes the Epic file from the bead: the template's title line with the bead's title, the
description unchanged, then a rule and a short footer: bead ref, source, approval (name, date and the
approved content hash), bead version; when the packet has a scope, `This change delivers: AC-1, AC-2,
BR-1` and one line per related change that carries the rest (`AC-3, BR-2: feat/ft-1149-racing-filter
(follows)`); when the bead has links a person confirmed or an agent proposed (links spec 6.2), one line
`Related beads: upcozm-sjjzeuf (fixes, confirmed by Kiet), upcozm-rp9f5e1 (related, proposed by agent)`.
The file is a copy for readers of the change; the bead stays the source. `--packet-dir` reads the footer
back (9.5).

The exact layout, which 9.5 parses back: line 1 is the template's `title.line` with `{name}` replaced by
the bead's title; line 2 is empty; then the description exactly as the bead stores it; then one empty line,
a line that is exactly `---`, and the footer, one fact per line, each line starting with its fixed key
(`Bead:`, `Source:`, `Approved:`, `Version:`, `This change delivers:`, `Related beads:`; a carried line has
the form `<ids>: <change> (<relation>)`; the
keys are this tool's fixed form, 6.3). The footer starts at the LAST line that is exactly `---`. A footer
line with an unknown key fails B1 with `--packet-dir`, so a hand-added line is not silently read.

### 8.7 Bead edits and archive ghosts (prerequisite)

`src/tools/evolve.ts` archives the old version of any chunk as a new chunk with `category:
existing.category`, the `archived` tag, a summary starting `[ARCHIVED v<n>]` and no issue fields. Evolving a
bead therefore leaves a second chunk of category `issue` with an empty `issue_ref`, which `listAllIssues`
(`listChunks({category: 'issue'})`) returned, so `issue_list` showed a ghost. A chunk of category `issue`
with an empty `issue_ref` is not always such a ghost: `knowledge_store` accepts category `issue` (the
category enum of `src/client.ts`), and upcoz-mobile holds 27 such chunks that are real findings stored that
way, none of them an archive (section 18). Stopping `knowledge_store` from accepting category `issue` is a
possible later tightening, not part of this design.

Fix, first in the build order because D13 makes bead edits routine:

1. `knowledge_evolve` refuses a real bead (a chunk with a non-empty `issue_ref`), with a message that names
   `issue_update`. A category-`issue` chunk without a ref is ordinary knowledge and still evolves.
2. `issue_update` takes `title` and `description`, edits in place, re-embeds only when the text changes,
   and writes no archive chunk (8.2).
3. `listAllIssues` ignores chunks with an empty `issue_ref`, so every issue tool shows beads only.
4. `knowledge_list` also returns `sync_id` and `issue_ref`.
5. `scripts/cleanup-ghost-issues.ts` removes only true archive ghosts (category `issue`, empty ref, the
   `archived` tag, a summary starting `[ARCHIVED v`), through the running daemon's `knowledge_delete` RPC
   (only that path removes the sync file, `daemon.ts`, `queueChunkRemoval`); dry run by default. On
   upcoz-mobile it finds none, so no synced data is deleted.

## 9. Linter, captured evidence and the local gate

### 9.1 `kg pr lint`

Deterministic, no model, no daemon. Input: a packet folder and a checkout. It runs the template
check first, then the rules below. Output, one line per violation, in the style of the architecture gates:
`<RULE> <file>[:<line>] [<item id>]: <reason> | fix: <command or action>`; `info:` lines on stderr name
checks that were skipped and are not passes. The `fix:` part is fixed per rule (examples in 9.4). Exit 0 (no violation), 1 (violations), 4 (K rules: the template, not the packet, is wrong).

Without `--complete` it checks what exists so far (an author with only an Epic gets Epic rules). With
`--complete`, used by `kg pr gate`, `kg pr export` and `kg pr validate`, every file of the mode must exist
and the E rules apply in full.
A rule runs only when every role it needs is declared in the mode's files; otherwise it is skipped with an
`info:` line (so the hotfix mode, which has only the evidence file, runs K, P, X and E rules, B1 and B5).
With `--packet-dir DIR` the input is a hand-over folder (7.8) instead of a packet: the Markdown files, the
manifest and the ledger come from `DIR` and `DIR/ci/`, and the Epic from `DIR`'s Epic file and its footer
(8.6). G2 and G3 are skipped there with an `info:` line: `sources.json` stays local (7.3).

| Rule | Needs roles | Checks | Failure message (example) |
|---|---|---|---|
| K1 | - | the active template set passes `kg pr templates check` | `K1 template: T2 EPIC.md: heading ... is declared but not in the text` |
| K2 | - | the packet's roles hash equals the active set's | `K2 packet.json: written with roles 3fa91c22d0b1, the active set is 77b0e4c1a9d2 \| fix: edit the files to the active templates, then set template to the output of kg pr templates show --json` |
| P1 | - | every file the mode requires exists and is not empty (`--complete`) | `P1 TODO.md: missing (mode full requires EPIC, OUTPUT, TODO, EVIDENCE)` |
| P2 | - | every required section and part is present at its level and not empty (or equals its none-text), in the declared order | `P2 EPIC.md: required section (key out_of_scope) is empty` |
| P3 | - | no placeholder of the template text (`<...>` tokens that occur in the template) is left | `P3 EVIDENCE.md:4: placeholder <commit SHA> was not replaced` |
| P4 (16.2 proposes: `info:` only) | - | every slot of the mode has a provenance entry (5.3) (`--complete`); a file whose content no longer matches its entry's `sha256` gets an `info:` line, not a violation | `P4 TODO.md: nobody is recorded as its writer \| fix: kg pr stamp TODO` |
| I1 | any list with ids | every item starts with a well-formed id of its role's prefix; ids are unique in the packet | `I1 OUTPUT.md:14: item has no id (expected prefix R)` |
| I2 | any list with `serves` | every reference names an existing item of a role the list may serve | `I2 TODO.md:9 T-1.2: serves R-9, which does not exist` |
| C1 | acceptance_criteria, requirements | every acceptance criterion is served by at least one requirement | `C1 EPIC.md AC-2: no requirement serves it` |
| C2 | any list with `serves` | every item of that list serves at least one item (requirement -> criterion or rule; edge case -> requirement; evidence item -> requirement or edge case; task -> requirement, edge case or evidence item) | `C2 OUTPUT.md R-4: serves nothing` |
| C3 | business_rules, requirements | every business rule is served by a requirement (an edge case serves only requirements, so it reaches a rule through its requirement) | `C3 EPIC.md BR-3: nothing implements it` |
| C4 | requirements, evidence_required | every requirement is proven by at least one evidence item, directly or through one of its edge cases; every edge case is served by an evidence item | `C4 OUTPUT.md E-2: no evidence item covers it` |
| C5 | tasks, requirements | every requirement and every evidence item is served by at least one task | `C5 OUTPUT.md EV-4: no task produces it` |
| C6 | evidence_table | the table has exactly one row per item of its `rows_for` roles (hotfix: one per claim) and no other row | `C6 EVIDENCE.md: row R-7 matches no requirement` |
| G2 | - | every source entry is well-formed; an `arch` source's path exists in the checkout | `G2 sources.json E-4: docs/architect/M05-work-tracking/contract.yaml does not exist` |
| G3 | business_rules or requirements | no rule or requirement rests on a `kg` source recorded as `hypothesis` or `refuted`, or below `grounding.min_confidence`, unless a `human` source confirms the same item | `G3 EPIC.md BR-6: source 3f2a9c1b is a hypothesis (confidence 0.30) and no person confirmed it` |
| X0 | - | the diff, without the KG data paths (7.5), is not empty | `X0 change: no difference between the merge base and the head` |
| X1 | - | every `file:<path>[:line]` exists at the head (and has that line) | `X1 EVIDENCE.md EV-2: lib/export/job.dart does not exist` |
| X2 | - | every `test:<path>::<name>`: the file exists and the name occurs in it | `X2 EVIDENCE.md EV-1: no test named "rejects 501 invoices" in test/export_test.dart` |
| X3 | evidence_table | every `run:` and `manual:` id exists in the ledger, and every ledger record's id equals the hash of its record (7.4) | `X3 EVIDENCE.md EV-1: run r-0c11d2aa is not in the ledger`; `X3 runs/r-7f3a2c91.json: the record does not match its id (edited after capture)` |
| X4 | evidence_table | the command of every cited run resolves in the checkout where that can be decided: a `make` target exists in the Makefile, a package script exists in `package.json`, a script path exists | `X4 EVIDENCE.md r-7f3a2c91: Makefile has no target "gate"` |
| X5 | evidence_table | info only, never a violation: a row that cites `test:<path>::<name>` and whose proving runs never name `<path>` in their command gets an `info:` line, so a reader sees that the run may not have exercised the cited test (a suite command, or `true`) | `info: X5 EVIDENCE.md EV-1: cites test/export_test.dart, but its runs (make gate) do not name it` |
| E1 | evidence_table | the computed parts of the evidence file (table, test result section, related line, the bypass lines of the notes) equal what `kg pr evidence sync` renders from the ledger and `packet.json` | `E1 EVIDENCE.md: table differs from the ledger; run kg pr evidence sync` |
| E2 | evidence_table | every proof behind a row with status pass has exit code 0, a clean tree and the current diff hash, and there is at least one | `E2 EVIDENCE.md EV-1: run r-7f3a2c91 was captured for diff 19b4d88030a6, the change is now 5e02c7719b3f` |
| E3 | evidence_table, reproduce_failure | every row with status fail is named by an entry of the reproduce section; with no such row the section equals its none-text | `E3 EVIDENCE.md EV-3: status is fail and no reproduction is given` |
| E4 | tasks, evidence_table | no ticked task serves an item whose row is not_proven, unless the notes explain that row (E7) | `E4 TODO.md T-2.1: ticked, but R-1 has no captured proof` |
| E5 | tasks | no task is unticked (`--complete`) | `E5 TODO.md T-4.3: not done; keep the change a draft until it is` |
| E6 | summary | the change line holds the change's address once one is recorded, and the branch name before; the related line equals `packet.json` | `E6 EVIDENCE.md: related line lists !212, packet.json lists !212 and !215` |
| E7 | evidence_table, notes | under `--complete`, in both modes, every row with status not_proven is named by an entry of the notes section that starts with its id tag and gives the reason (`- [EV-4] not proven: needs a real device`); not_proven is allowed only so, never silently (9.3). Floor, which no reason replaces: in full mode every requirement has at least one pass row (its own, or a row of an evidence item that serves it directly or through its edge cases); in hotfix mode the packet has at least one pass row | `E7 EVIDENCE.md EV-4: not proven, and the notes do not say why \| fix: capture a proof, or add "- [EV-4] not proven: <reason>" to the notes`; `E7 EVIDENCE.md R-2: no pass row proves it \| fix: kg pr evidence run --row <EV id> -- <command>` |

X4 says `info:` for a command it cannot decide (`fvm flutter test ...`): it never guesses.

"Coverage both ways" is C1 with C3 (downwards: nothing in the Epic is left unimplemented) and C2
(upwards: nothing below exists without a reason). "Orphans" are C2, C3 and C6. "Cited paths, test names and
commands exist" is X1, X2, X4. "Ticked task without evidence" is E4. "Stamped for the current diff hash" is
E2. "Epic approved" is B2. "Not proven only with a reason, and never all of it" is E7.

The notes section is the author's except for its E7 entries, which the author writes, and the bypass lines,
which `kg pr evidence sync` writes (9.2).

Rules for the bead (B1 and B5 in both modes; B2-B4 in full mode, where the bead is slot 1):

| Rule | Checks | Failure message (example) |
|---|---|---|
| B1 | the packet names a bead and the bead exists. With `--packet-dir`: in full mode the Epic file's footer names it (8.6); in hotfix mode, which hands over no Epic file, the `Bead:` line of the evidence file's test result section (9.2) names it; either way the ref equals `bead.ref` of `ci/packet.json`, and when the bead's sync file is in the checkout it must exist there | `B1 packet.json: bead upcozm-a3f9k2x not found \| fix: create it with issue_create, or kg pr new --bead <ref>` |
| B2 | the bead is approved and the approval matches its current content | `B2 bead upcozm-a3f9k2x: edited after Kiet approved it on 2026-12-09 \| fix: kg pr approve upcozm-a3f9k2x` |
| B3 | every id in the packet's `scope` exists in the bead | `B3 packet.json: scope names AC-7, which the bead does not have` |
| B4 | with a non-empty `scope`, every acceptance criterion and business rule of the bead outside it is in the `carries` list of a `related` entry (8.5); the entry itself is not checked (an unchecked promise in v1) | `B4 packet.json: AC-3 is outside the scope and no related change carries it \| fix: add it to a related entry's carries, or to the scope` |
| B5 | defined in the links spec (`2026-12-09-kg-links-design.md` 6.1, section 19): every non-merge commit in `<merge base>..HEAD` carries a `Refs:` trailer that names the packet's bead. Switched by the locked shared key `pr.gate.require_bead_ref`; whether it blocks by default is a links-spec owner decision (16.3) | `B5 commit 9f1c2ab: no Refs: trailer names upcozm-a3f9k2x \| fix: the rebase command of the links spec 6.1, then a force push` |

C1 and C3 apply to the items in the packet's `scope` (8.5).

### 9.2 Captured evidence

`kg pr evidence run [--row IDS] [--allow-dirty] -- <command...>`

1. Refuses when the working tree has uncommitted changes to tracked files or untracked files that are not
   ignored, outside the KG data paths (7.5): what would run is then not the content the diff hash
   describes. Changes under `.knowledge-graph/sync/`, `attachments/`, `reports/` and `state/` do not count,
   because KG tools write there during the work. `--allow-dirty` runs anyway and marks the run
   `dirty: true`; such a run never supports a pass.
2. Computes the diff hash, runs the command with the terminal's own stdout and stderr copied to
   `runs/<id>.log`, and waits for it.
3. Writes `runs/<id>.json` (7.4): command, exit code, SHA-256 and size of the output, the last
   `evidence.tail_lines` lines, diff hash, head commit, dirty flag. While the packet sits on its origin
   branch, the diff hash is also added to `origin_diff_hashes` (S1).
4. Exits with the command's own exit code, so it can replace the bare command in any script.

`--row` names the evidence items (or hotfix claims) the run is proof for. A run with no `--row` is in the
ledger and in the test result section but proves no row.

`kg pr evidence manual --row IDS` records a check a person did by hand (a screen compared with a design).
It asks for the steps, what was seen and whether it held. It refuses when standard input is not a
terminal. That stops an agent from recording one by mistake through a Bash tool call; it does not make the
record a person's: a pseudo-terminal passes the check, and the record is a plain file (9.6).

`kg pr evidence claim "<text>"` adds a hotfix claim to `packet.json` `claims` with the next `H-n` id and
prints it; the claim's text has its source there, and sync renders the row from it.

`kg pr evidence sync` rewrites the computed parts of the evidence file and nothing else:

- the table: one row per `rows_for` item (hotfix: per claim); requirement cell = id and the item's text,
  with `|` written `\|`; evidence cell; status;
- the test result section: first the lines `Diff hash: sha256:<hash> (base <remote>/<target> <sha>, head
  <sha>)` and, in hotfix mode, `Bead: <ref>`; then each run's command, exit code and tail, and each manual
  check written out (its steps, what was seen, by whom, when, held or not);
- the related line;
- at the end of the notes section, one line per recorded bypass: `- Gate bypassed <at>: <reason>
  (<command>)`.

The summary's free text, the reproduction entries, the author's notes (the E7 entries included) and the
cells of any `text` column (kept per row id) belong to the author; E1 does not compare them.

**What counts as proof.**

| For | Proof | Status |
|---|---|---|
| an evidence item (`EV-n`) or hotfix claim (`H-n`) | the latest captured run or manual check per command that names it in `--row` | **pass**: at least one, and every one has exit code 0, a clean tree and the current diff hash. **fail**: one of them, for the current diff hash, has a non-zero exit code. **not_proven**: anything else (no proof, only stale proof, only dirty runs) |
| a requirement (`R-n`) | the evidence items that serve it, directly or through its edge cases | **pass**: all of them pass. **fail**: one fails. **not_proven**: otherwise, including a requirement with no evidence item |

`test:` and `file:` citations point a reader at the place; they are never proof by themselves. The evidence
cell of an `EV` row lists its proofs (`run:r-7f3a2c91 make gate, exit 0`); the cell of an `R` row lists the
ids of its evidence items. Because the status column is computed (E1 fails a hand edit), neither a person
nor a model types a result.


### 9.3 What grounding and linting can not do

The linter checks that references are TRUE: the item exists, the file exists, the run happened, for this
content. It does not check that a requirement is the right one, that a test really exercises it, or that a
sentence is fair. That is a validator's job, the optional local one or the host's. A complete, well-linked
packet around wrong code still fails validation, and that is intended. No rule, template or skill
instruction may be used to make a gap harder to see: a requirement without proof is written as not_proven
with its reason in the notes (E7, the one rule for both modes), and learnings from past findings describe
what to cover, never how to phrase. A run that proves a row is a record that a command exited 0 for this
content; whether the command exercised what the row claims is shown (X5) but not proven.

### 9.4 The local completeness gate (D11)

It asks "is the packet complete and consistent?", needs no model and no host, and takes seconds. It looks
at a local verdict only when the team requires Validation (V1-V3, below).

**The check: `kg pr gate [--packet ID | --branch B] [--hook] [--json]`**

1. Find the project (4.1) and the packet of the branch (given, or the current one). None: rule `S0`.
2. Template check, then `kg pr lint --complete` in the packet's mode. The slots are the files the mode
   requires (`gate.modes`, 5.0; by default `full`: Epic, Output, TODO, Evidence; `hotfix`: Evidence).
   Slot 1 of full mode is the bead (B1-B4); the other slots are files (P1). A hotfix packet's bead is
   checked by B1 only.
3. The S rules below.
4. Print one line per problem, each ending with the command that fixes it.

Exit codes: **0** complete; **1** incomplete; **2** usage error, the project has not adopted the flow, or
this branch's packet cannot be read (its `packet.json` does not parse, or two packets claim the branch);
**4** the template set is broken (K1) or the packet was written with other roles (K2).

```
S0 packet: branch feat/ft-1149-racing-deeplink has no packet | fix: kg pr new ft-1149-racing-deeplink --bead <ref>
B2 slot 1 bead upcozm-a3f9k2x: not approved | fix: kg pr approve upcozm-a3f9k2x
P1 slot 3 TODO.md: missing | fix: write it with the kg-pr-flow skill, then kg pr lint
P1 slot 4 EVIDENCE.md: missing | fix: kg pr evidence run --row EV-1 -- <test command>, then kg pr evidence sync
C1 bead AC-2: no requirement serves it | fix: add a requirement ending with (AC-2), or take AC-2 out of the packet's scope
E2 EVIDENCE.md EV-1: run r-7f3a2c91 was captured for an older diff | fix: kg pr evidence run --row EV-1 -- make gate
```

| Rule | Checks | Message |
|---|---|---|
| S0 | the branch has a packet | above |
| S1 | a packet in hotfix mode was created on a branch that matches `hotfix.branch_patterns` (its `origin_branch`) against a target that matches `hotfix.target_patterns` (its `origin_target`, 5.0); and when it sits on another branch now, the current diff hash is one of `origin_diff_hashes` (captured on the origin branch) or of a recorded bypass of kind `rebind`. So a throwaway hotfix packet cannot be rebound onto a feature branch, a feature cannot take hotfix mode by its branch name alone (its diff against the release target never matches on return), and nothing can be added on the return branch after the rebind, without a recorded rebind bypass | `S1 packet: mode is hotfix on fix/x, whose diff 5e02c7719b3f was never captured on hotfix/x \| fix: kg pr rebind --branch fix/x --full, or --bypass "<reason>"` |
| S2 | hook only, when a change is opened or marked ready: the creating command pushes itself (`glab mr create --push`, and `--fill` / `-f`, which glab's help says also sets push), or a `git push` of that branch comes earlier in the same command line, or the branch's pushed ref (`@{push}`) equals `HEAD`. A branch with no `@{push}` (never pushed: `git rev-parse @{push}` fails) and no push in the line fails with "push first". The comparison is of commit ids, not content: after a local rebase the branch must be pushed (a force push) before the command that opens or readies the change, even when its content is unchanged. Otherwise the change would show other content than the evidence describes | `S2 branch feat/x: HEAD 9f1c2ab is not pushed; the change would show 41d07e3 \| fix: git push, then run the command again`; `S2 branch feat/x: never pushed \| fix: push first (git push -u <remote> feat/x), then run the command again` |
| S3 | hook only, on `git push` of a branch whose packet was handed over as ready (`handed_over.ready.at` set; a draft export never sets it, 7.8): the diff hash of the commit the push sends, the source of each refspec for that branch (`HEAD` for `git push`, `other` for `git push origin other:feat`, the named commit for `<sha>:feat`), equals `handed_over.ready.diff_hash`. A push with `--all`, `--mirror` or `--tags`, or a delete refspec (`:feat`, `--delete`), is passed with one stderr line saying it was not judged. While no ready hand-over exists S3 does not apply, so a draft's work-in-progress pushes are free. After a ready hand-over the attached Evidence describes that hash; a push that changes the content would leave it stale on the change, and a project's auto-merge (upcoz-mobile's `auto-rebase` bot arms merge-when-pipeline-succeeds on every non-draft change) could merge it so | `S3 push: feat/x was handed over for diff 19b4d88030a6, this push makes it 5e02c7719b3f \| fix: kg pr evidence run ..., kg pr evidence sync, kg pr export --url <address>, then push and replace the attached files` |
| S4 | `--packet-dir` only (9.5): no mode-keeping bypass is recorded in the hand-over, that is no `gate_bypass` entry of kind `rebind` (`kg pr rebind --bypass` kept hotfix mode, S1). A bypass of kind `hook` (the hook misread a command) is an `info:` line: CI has just run the full gate on the handed-over files, which is the judgement the hook bypass skipped | `S4 packet.json: hotfix mode was kept by a bypass on 2026-12-09 ("squash merge conflicted") \| fix: none in CI; rebind with --full and capture again, or the project decides whether such a change may merge`; `info: S4 packet.json: the hook was bypassed on 2026-12-09 ("hook misread a heredoc"); the full gate above judged the change` |

A branch with no packet is blocked: the company rule has no exempt kind of change. The smallest packet is
a hotfix's: a bead with a title, a description and a source link, and one evidence file:
`kg pr new <slug> --hotfix --bead <ref>`. Before the change exists the gate requires everything except the
change's address (7.8).

**Requiring Validation (D15).** Which slots a mode requires is the locked shared setting `gate.modes` (5.0).
Requiring the local Validation as well is one edit of the shared `.knowledge-graph/settings.json` (for the
team), or `gate.require_validation` in `settings.local.json` (for oneself; a local file may turn it on,
never off, 5.0):

```json
{ "pr": { "gate": { "require_validation": true, "accepted_status": ["pass"] } } }
```

The rules exist from the first build and run only with that setting:

| Rule | Checks | Failure line |
|---|---|---|
| V1 | `VALIDATION.md` and `verdict.json` exist | `V1 packet: no local validation \| fix: kg pr validate` |
| V2 | the verdict's diff hash, packet hash and mode are the current ones | `V2 verdict.json: made for diff 19b4d88030a6 / packet 7ac1e2209f3b, the change is now 5e02c7719b3f / 7ac1e2209f3b \| fix: kg pr validate` |
| V3 | its status is in `gate.accepted_status` (locked) | `V3 verdict.json: status is needs_review, accepted: pass \| fix: answer the findings in VALIDATION.md, then kg pr validate` |

What it costs the author when on: one model run before each ready change and one more after every change
of content (a new commit that changes the diff, or an edited file), about 5 to 15 minutes each (cost: section
10). Opening the change does not make the verdict stale, because the packet hash leaves out the change and
commit lines and the bypass lines (7.6). A stale verdict is reported by V2 with both pairs of hashes.
`kg pr validate` arrives in sub-project 4; until then the setting must stay off.

**Where the gate intercepts.**

| Point | First build | What it does |
|---|---|---|
| a. `kg pr export` | yes | runs the check and writes nothing for a ready change that fails it |
| b. Claude Code hook before a Bash command that opens or readies a change, or pushes one handed over as ready | yes | below. Pattern taken from `scripts/setup-hooks.sh`: hooks are `.claude/hooks/kg-*.sh` registered in `.claude/settings.local.json` by `add_hook EVENT MATCHER COMMAND`; a gate blocks by writing to stderr and exiting 2; a Bash hook reads `.tool_input.command` from the JSON on stdin |
| c. git pre-push hook | no | git tells a pre-push hook which refs are pushed and nothing about a change, so it could only warn that a pushed branch has an incomplete packet, which is normal for a draft or a backup push; and upcoz-mobile already owns the one `pre-push` file of its shared hooks folder. A project that wants the warning adds `kg pr gate \|\| true` to its own hook. The push case that matters, a change handed over as ready, is S3 in (b) |
| d. the project's CI | the command only | `kg pr gate --packet-dir` (9.5); the job is the project's (D12) |

**The hook (b).** Installed and removed by the existing `kg setup-hooks` / `kg remove-hooks`:
`.claude/hooks/kg-pr-gate.sh`, registered with `add_hook "PreToolUse" "Bash" ".claude/hooks/kg-pr-gate.sh"`.

- The script reads the JSON from stdin and tests the raw text with a shell `case`. No trigger word
  (`mr create`, `mr update`, `pr create`, `pr new`, `pr ready`, `merge_request`, `merge_requests`, `/pulls`,
  `git push`): exit 0 without starting Node. That still costs about 40-50 ms per Bash call on the owner's
  machine, about half of it the shell start any command hook pays (measured twice: 20 calls in 0.78 s, and
  5 x 50 calls through `sh -c` at 40-51 ms each, against 21-29 ms for a bare `sh -c true`; running `jq` as
  well costs more). Otherwise it pipes the JSON to `kg pr gate --hook`.
- `kg pr gate --hook` needs no session id (it identifies the packet by branch). It finds the project by
  walking up from the hook input's `cwd` to the git top level (4.1), so a Bash call made from a subfolder
  is gated like one from the root; every git command it runs takes `-C <project root>` (7.5), never the
  hook's `cwd`. It splits the command into segments at `&&`, `||`, `;`, `|` and line
  ends, outside quotes and outside heredoc bodies (a commit message that mentions `gh pr ready` is text,
  not a command), follows a `cd <dir>` or `git -C <dir>` earlier in the line, and recognises:

| Command | Means | Draft when | Branch |
|---|---|---|---|
| `glab mr create` | opens | `--draft`, `--wip`, or a title (`--title` / `-t`) starting with a draft prefix | `--source-branch` / `-s`, else the current branch |
| `gh pr create`, `gh pr new` | opens | `--draft` / `-d` | `--head` / `-H`, else the current branch |
| `git push` with `-o merge_request.create` or `--push-option=merge_request.create` | opens | a `merge_request.title=` option starting with a draft prefix, or `merge_request.draft` | the source of the pushed refspec, else the current branch |
| `glab api` with a POST to a path ending `/merge_requests`; `gh api` with a POST to a path ending `/pulls` | opens | a `title` field starting with a draft prefix, or `draft=true` | the `source_branch` / `head` field, else the current branch |
| `glab mr update [<id>] --ready` / `-r` | marks ready | never | no id: the current branch; an id: see below |
| `gh pr ready [<number> \| <url> \| <branch>]` | marks ready; with `--undo` it converts to draft and is not gated | never | none: the current branch; a branch: that branch; a number or address: see below |
| any other `git push` | pushes | - | the destination branch of each pushed refspec, else the current branch; gated only by S3, which hashes each refspec's source commit; `--all`, `--mirror`, `--tags` and delete refspecs are not judged (one stderr line) |

  Draft prefixes are `Draft:`, `[Draft]`, `(Draft)` and `WIP:`, the ones GitLab 13.12 and upcoz-mobile's own
  hygiene check use.
- Outcomes (ruling of the cross-review: block what is the author's own gap, open what the hook cannot judge):

| Outcome | When | Result |
|---|---|---|
| **block** | the packet is incomplete (any gate rule, S0 to S3 included); K2 (the packet was written with other roles); this branch's `packet.json` does not parse, or two packets claim the branch | the problem lines on stderr, exit 2: Claude Code does not run the command and shows the lines to the agent |
| **open, with one stderr line** | the project has no `pr` section, or no `.knowledge-graph/` up to the git top level; not a git repository; K1 (the team's template set is broken or has uncommitted edits, not the author's packet, 6.1); a `git push` with `--all`, `--mirror`, `--tags` or a delete refspec (S3); an internal error of the hook; the command aims at another repository (`--repo` / `-R` naming a repository other than the `remote`'s, `GH_REPO` set to one, or a `cd` / `-C` that leaves this repository); an explicit change number or address other than the one recorded in this branch's packet (`change.url`), or any number while none is recorded | exit 0; the line says why the command was not gated (`kg-pr-gate: not gated: !23 is not recorded for feat/x; record it with kg pr export --draft --url <address>`) |
| **pass** | no trigger; a draft is opened; the packet is complete; a push of a branch never handed over as ready (a draft's pushes included), or with an unchanged diff hash | exit 0, silent |

  The skill records a draft's address as soon as the draft is opened (`kg pr export --draft --url
  <address>`), so that marking it ready by number is gated.

**Drafts.** A draft may be opened with an incomplete packet, or none: the company rule is to open
unfinished work as a draft. The gate tells a draft from a ready change by the flag or title of the creating
command. Marking a draft ready is a second interception (`glab mr update --ready`, `gh pr ready`).

**Hotfix.** The packet's mode decides which slots are required (Evidence, and a bead that exists); S1 ties
the mode to the branch the hotfix started on and to the content captured there. A hotfix still goes
through phases 4 to 7: the fix is written and committed, its evidence is captured, and the change that
carries it to the default branch is gated like any other. When the project brings the fix back on a new
branch (a squash merge, 12.2), `kg pr rebind` moves the packet there; it keeps hotfix mode only when the new
branch's diff hash is one captured on the origin branch, and otherwise refuses unless `--full` (the packet
becomes a full one, which needs an approved Epic bead and the other files) or `--bypass "<reason>"` (hotfix
mode kept, the bypass recorded like the hook's, below, with kind `rebind`). The hook then gates that
branch's change.

**Bypass.** One exists, because the hook recognises commands by pattern and must never trap a person in a
case it misreads: prefix the command with `KG_PR_GATE_SKIP="<reason>"`. The hook lets a command with a
non-empty reason through and records it twice: `{at, kind: "hook", reason, command, diff_hash}` in the
packet's `gate_bypass`, which `kg pr status` shows and `kg pr evidence sync` writes into the evidence file's
notes (9.2), so the bypass is handed over with the change; and one `pr_gate_bypass` line in
`.knowledge-graph/activity.log`. The skill tells the agent never to use it unless the user asked for it in
that conversation. A project's CI gate reports a hook bypass as `info:` and judges the change with its own
full gate; it fails only a bypass that kept hotfix mode (kind `rebind`, S4). So a hook that misread a
command costs one note, not a change that can never pass CI.

**Known holes of the local gate.** A change opened or marked ready in the host's web UI; a creating command
hidden in a script, an alias or a variable; an agent or a person outside Claude Code who does not run
`kg pr gate`; a bypass; a hook removed from `.claude/settings.local.json`. Nothing on the author's machine
covers these; a project's CI running 9.5 covers the first four, within the limits of 9.6, provided its job
fails a change that has no hand-over at all (a change opened in the web UI has none, 9.5).

### 9.5 The gate on a hand-over folder: `kg pr gate --packet-dir <dir>`

A check of the handed-over files against a diff, using nothing from the author's machine, for a project's
own CI. The KG ships the command; it ships no CI job, holds no host token and calls no host (D12, D14).
Input: a folder as `kg pr export` wrote it (7.8: the Markdown files and `ci/`), a checkout of the change,
`--base REF` (default `<remote>/<target>` of `ci/packet.json`; CI passes the change's target) and `--head
REF` (default `HEAD`; CI passes the change's head commit). No daemon, no sync folder needed, no settings but
the checkout's shared file.

Built in sub-project 6 (16.2), with the `ci/` part of the export and the transport of 16.1.

**Prerequisites of the job** (the project writes the job, D12; these are what the command needs):

- **Full history.** The merge base of head and target needs both histories; a shallow clone (GitLab's
  default fetch depth) makes it fail. The job sets `GIT_DEPTH: 0`, or fetches the target branch with enough
  depth before the command.
- **An install with no Ollama.** `install.sh` is not for CI: its step 7 installs Ollama and exits with an
  error when that fails (`install.sh:162-174`), then starts the server and pulls bge-m3. The job instead
  builds the KG from its source (`npm ci && npm run build`) and runs `node <kg source>/dist/cli.js pr gate
  --packet-dir ...`. That is enough because the command reaches neither the daemon, the database nor the
  embedder: the static imports of `src/cli.ts` (lines 3-57) load no storage backend and no embedder (the
  daemon is started only through `ensureDaemon`, which `--packet-dir` never calls). Sub-project 6 keeps it so
  with a test that runs `--packet-dir` with Ollama's URL pointing at a closed port.
- **A hand-over to read.** The job must fail when the change has no hand-over folder (a change opened in the
  host's web UI has none); `kg pr gate --packet-dir DIR` on a folder without `ci/packet.json` exits 1 with
  S0. How the folder reaches the job: 16.1 (by default the change's own commit carries it).

1. Read `ci/packet.json`, `ci/runs/*.json` and the Markdown files. The template set is the checkout's
   (6.1), so a change that edits the committed set is checked with the edited set, and the edit is in the
   diff.
2. Compute the diff hash of base and head (7.5). It must equal the diff-hash line of the evidence file and
   the diff hash of every run that proves a row (E2): Evidence left stale by a push after hand-over fails
   here.
3. Run the lint rules of `--complete` in the packet's mode, the Epic read from the Epic file (full mode):
   B1 needs its footer (in hotfix mode, which hands over no Epic file, B1 reads the `Bead:` line of the
   evidence file instead, 9.1); B3 and B4 read the footer's scope and carries; B2 rebuilds the approved
   content from the file and compares hashes:
   1. Turn CRLF into LF. Line 1 is the title line: remove the fixed text of the template's `title.line`
      around `{name}`, and what remains is the title.
   2. The footer starts at the last line that is exactly `---` (8.6). The description is every line after
      line 2 (the empty line under the title) and before the empty line that precedes that `---`, joined
      with LF, trimmed of leading and trailing whitespace.
   3. The content is the title, two LFs and the description, or the title alone when the description is
      empty: the form `issue_create` and `issue_update` store (`src/tools/issue.ts:261-262`, `:335-338`).
   4. Its SHA-256 (UTF-8, hex) must equal the `Approved:` line's content hash, and, when the bead's sync file
      is in the checkout, that file's `issue_approval.content_sha256`.
4. S1 on the recorded `origin_branch`, `origin_target`, `origin_diff_hashes` and rebind bypasses (a hotfix
   packet laundered onto a feature fails it), and S4.
5. V1-V3 when the checkout's shared settings require Validation and `ci/verdict.json` is present. Here V3
   also fails a verdict whose `overrides` (7.7) list a `runners.*` or `steps.*` value, or a `--runner` flag:
   in CI only a runner and step the team's shared file names count. A launcher entry
   (`agents.launchers.*`) is printed as `info:`, not failed: a launcher is per machine and never in the
   shared file (D18, F1), so requiring a shared one would fail every verdict.

Skipped, and printed as `info:` lines: the dirty state (taken from the run records, not observed), S2 and
S3 (they need the author's push), G2 and G3 (`sources.json` stays on the author's machine, 7.3), and
whether the approval or a manual check was made by a person.

Details fixed by the build (sub-project 6):

- The settings are the checkout's shared file and the built-in defaults; a user file, a local file and
  `KG_SETTINGS` are not read.
- B2 against the sync file: a sync file whose approval hash differs from the `Approved:` line fails B2; a
  sync file that holds no approval yet (the author has not committed it since approving) is an `info:`
  line, and the Epic file's approval is judged alone.
- V1 also fires when the team requires Validation and the hand-over carries no `ci/verdict.json`.
- X1 and X2 read the cited files at the head commit (`--head`), not at the checkout's `HEAD`.
- Every problem the folder itself causes (footer, `Bead:` line, approval) has the fix "on the author's
  machine: kg pr export --url <address>, then commit the hand-over folder".
- A GitLab merged-results pipeline checks out a merge commit; the job passes the change's source commit
  as `--head`, so the diff is the change's own.

What it stops: a local gate skipped or never installed, a change opened in the web UI or through an alias
(when the job fails on a missing hand-over), a hotfix packet moved onto a feature, Evidence that no longer
matches the change after later pushes, a bypass that kept hotfix mode, a verdict from a personal runner.
What it cannot stop: the agent can edit the CI file in the same change (the edit is in the diff,
for a reviewer to see), and it can hand-write files and records that lint clean; CI sees the records of
runs, never the runs. A project that wants the runs themselves runs its tests in CI, as upcoz-mobile's
`gate` job already does.

### 9.6 What the local gate can and cannot guarantee

**Local marks stop mistakes, not cheats.** Everything the local gate reads is on the author's machine,
under the same operating-system user as the agent: the packet files, the run ledger, `verdict.json`, the
bead's sync file, the settings, and the hook's registration. An agent that sets out to pass the gate can
write any of them.

| Mark | Stops | Does not stop |
|---|---|---|
| `kg pr approve`, `kg pr evidence manual` (terminal only) | an agent that runs them by mistake from a Bash tool call | a pseudo-terminal (`script -q /dev/null ...`), a direct `/rpc` call (the daemon checks only for a non-blank `client_session_id`, `src/daemon.ts:481`), an edit of the sync file or of the run record |
| the run ledger | a typed result (E1), a run for older content (E2), a record edited without recomputing its id (X3) | a record written with a recomputed id |
| the hook | an agent that forgets the packet before opening, readying or pushing a change handed over as ready | the holes of 9.4 |
| locked settings (F2) | a relaxed local file or a personal runner going unnoticed | an edit of the shared file, which is part of the change's diff |

Tamper-evident, not tamper-proof: a run id is a hash of its whole record (X3); an approval holds the hash of
the content it approved (B2); `handed_over` holds the diff hash and packet hash; committed policy
(`settings.json`, `pr-templates/`) is part of the diff hash and the validator's diff.

A hard gate must live where the author's agent cannot write:

1. **The project's CI** running `kg pr gate --packet-dir` (9.5) on the handed-over files against the
   change's diff. The best value for its cost, within the limits stated there. It is the project's job,
   and it needs the handed-over `ci/` files in the job: by default the change's own commit carries them (16.1).
2. **The host's approval rule "the author cannot approve"**: a second person. A solo owner has no second
   person; for a solo owner the CI gate is the strongest check available, and it does not stop an agent
   that edits the CI file unseen by anyone.

Not hard, and therefore not designed: a signing key for approvals or the ledger (the same user's agent
reads the key or calls the signer; it would be hard only behind user presence such as Touch ID at approval,
a native helper of several days' work); a host label as the approval (the agent holds the owner's `glab` /
`gh` token, and it would replace D13's bead approval with something outside the KG).

### 9.7 Rule index

Every rule id of this design, where it is defined and which sub-project builds it (15). 53 rules, plus B5,
which the links spec defines and its sub-project L1 builds into this module.

| Family | Ids | Defined in | Sub-project |
|---|---|---|---|
| Settings | F1, F2, F3, F4 | 5.0 | 2 (16.2: F4 in 4) |
| Template check | T1, T2, T3, T4, T5, T6, T7, T8 | 6.6 | 2 (16.2: T7 in 4) |
| Template use | K1, K2 | 9.1 | 2 |
| Presence | P1, P2, P3, P4 | 9.1 | 2 (16.2: P4 informational) |
| Ids | I1, I2 | 9.1 | 2 |
| Coverage | C1, C2, C3, C4, C5, C6 | 9.1 | 2 |
| Grounding | G2, G3 | 9.1 | 2 |
| Checkout | X0, X1, X2, X3, X4, X5 (X5 informational) | 9.1 | 2 |
| Evidence | E1, E2, E3, E4, E5, E6, E7 | 9.1 | 2 |
| Bead | B1, B3, B4; B2; B5 | 9.1; B5 in the links spec 6.1 | 2; 3; links L1 |
| Gate state | S0, S1, S2, S3, S4 | 9.4 | 3 (16.2: S4 in 6) |
| Validation | V1, V2, V3 | 9.4 | 3 (off by default) |

## 10. Optional local validation

`kg pr validate` gives the author the company's validation before anyone else runs it. It is a preview:
no command of the KG reads its result to allow or refuse anything, unless the team turns on
`gate.require_validation` (V1-V3, 9.4). In the flow it runs before the gate and the export (12.1).

1. Template check; lint with `--complete`, and go on when it fails (the violations are shown to the model).
2. Compute the diff hash and the packet hash.
3. Build the prompt, in this order: (a) a short preamble of facts: repository, branches, base and head
   commit, diff hash, mode, the changed files with line counts, the lint result, the run ledger (id,
   command, exit code, whether it is for the current diff, manual or not), the packet's scope and, per
   related change, the Epic items it carries (8.5), and three instructions about the answer's form: start
   each requirement row with the item's id, read only and change nothing, answer in the required format
   and nothing after it; (b) the company's validation prompt (`step_prompts.validate`) from the template
   set with its slots filled; (c) the Epic rendered from the bead and the content of each packet file; (d)
   the diff without the KG data paths (7.5), or above `validator.max_diff_bytes` its file list and the
   instruction to read with git. Hotfix mode says in (a) that there is no Output and the contract is the
   evidence file's claims. The preamble states facts and the answer's form; it gives no instruction on how
   to judge, so the company's prompt is unchanged in meaning (17.7).
4. Start the runner (5.1) in the checkout; kill it after `validator.timeout_seconds`.
5. Parse the answer through the prompt's `output` roles (7.7). It is malformed when the status line is
   missing, repeated or holds an unknown word, a declared heading is missing, a table row has an unknown
   result, or (full mode) a requirement of the Output has no row. Malformed: one more run with the problems
   appended; malformed again: `error`.
6. Tighten the status, write `VALIDATION.md` and `verdict.json` (with the `overrides` F2 listed, 7.7),
   exit 0 / 1 / 3 / 4.

`--print-prompt FILE` writes the prompt and stops, for a person who wants to run it in another tool. Rule 8 of the company prompt
(adversarial subagents) is passed to the runner as written: a runner with subagents uses them, one without
does the pass itself.

Rough cost of one run, for the author's own budget: about 160 thousand tokens written to the prompt cache,
2.1 million read from it, 25 thousand output; at first-party prices (Claude API reference shipped with
Claude Code, cached 2026-11-03) about $1.70 on Opus 5.5 and $0.85 on Sonnet 5.5, more for a large diff.
`--max-budget-usd` in the runner's command caps one run.

## 11. The generator skill, knowledge extraction and feedback

### 11.1 Skill `kg-pr-flow`

It writes the Epic bead and the three files, in order, from what the KG and the architecture docs know,
through `kg pr` commands and the MCP tools `knowledge_query`, `knowledge_list`, `state_get_plan`,
`issue_create`, `issue_update`, `issue_show`, `issue_link`.

Order and human points: Epic draft -> `kg pr epic check --file` -> Epic bead (`issue_create`) -> a person
approves it (`kg pr approve`) -> `kg pr new --bead` -> Output, with an adversarial subagent asked for the
edge cases (the Output template's own workflow: "Spawn adversarial subagent to find edge cases") -> plan
approved by a person (the project's existing rule) -> TODO -> implementation, ticking tasks -> Evidence ->
optional `kg pr validate` -> `kg pr gate` -> push, open the change -> `kg pr export --url` -> attach. After
each step: `kg pr lint`. A hotfix: its bead -> `kg pr new --hotfix --bead` -> fix -> claims and Evidence ->
gate, open, export, attach (12.2).

**Grounded generation: what feeds each file.**

| File | Knowledge-graph calls | Architecture docs | Other |
|---|---|---|---|
| Epic | `knowledge_query {query: <feature in one sentence>, filters: {min_confidence: 0.5, limit: 25}}` for rules, facts and workflows of the domain; the same query with `filters.category: "decision"`; `knowledge_list {filters: {domain: <domain>, lifecycle: "hypothesis"}}` for open hypotheses and questions | none (the Epic is business level) | the ticket text or the prompt (D2); `issue_create` returns chunks that already relate to it (`auto_linked_chunks`, `candidate_orphans`) |
| Output | per acceptance criterion: `knowledge_query` for rules that constrain it; `filters.category: "decision"`; learnings: `knowledge_query {query, filters: {layer: "operational", tags: ["life:gotcha"]}}`, likewise `life:anti-pattern` and `life:tool-limitation`; past review findings: `filters: {layer: "operational", tags: ["pr-finding"]}` | for each touched module: `contract.yaml` `states` and `lifecycle.transitions` (every transition the change touches gives an edge case: the forbidden move, the final state), its `inputs` / `outputs` formats (a requirement that the contract still holds), `module.yaml` `does_not` (a requirement that the boundary is kept), `decisions/*.yaml` with status DECIDED (constraints) | the approved Epic |
| TODO | `state_get_plan` when a plan was saved; `knowledge_query {filters: {layer: "operational", tags: ["life:pattern"]}}` for the domain | one phase per touched module, in the order of the modules' `uses`; when a contract or an `owns` list must change, a task for it (on the KG repo itself: a new source file needs a module, gate O2) | the Output |
| Evidence | none | none | the run ledger and the Output's ids; `kg pr evidence sync` writes the computed parts |

**Finding the touched modules.** `kg pr modules --diff` (after code exists: the paths of
`git diff --name-only <merge base> HEAD`) or `kg pr modules --paths <p...>` (before: the paths the plan
names). It reads every `M*/module.yaml` under each architecture-docs folder, takes `id`, `name` and the
`owns` list in the block-list form the architect-docs generator writes, and matches each path (exact, or
`*` / `**`). It prints, per module, the paths of `module.yaml`, `contract.yaml` and `decisions/`, plus the
paths no module owns. The skill reads those files itself.

**Recording the source.** Every item the skill takes from a source gets an entry in `sources.json` (7.3)
when it is written. G2 and G3 check the entries; no rule requires an entry for every item (section 2).

**Learnings need the layer filter.** `life_store` writes chunks in layer `operational`, and the retriever
drops that layer unless the query asks for it (`filters.layer === "operational"`, `src/engine/retriever.ts:138-143`),
so every query for `life:*` or `pr-finding` above passes `layer: "operational"`; without it they return
nothing.

**The trust rule.** A chunk may be written as a rule or a requirement only when its category is `fact`,
`rule`, `workflow` or `decision`, its lifecycle is `active`, `validated`, `promoted` or `canonical`, and its
effective confidence is at least `grounding.min_confidence` (0.5, the value a confirmed fact starts with).
Everything else is put to the person as a question while the Epic is drafted. A yes adds a `human` source
and a `knowledge_validate` confirm; a no drops it. A draft rule that contradicts a trusted stored rule is
shown to the person with both texts before the Epic can be approved. A learning (`life:*`) is never a
business rule: it may only become an edge case or a task.

**With no architecture docs or an empty KG.** `kg pr modules` prints nothing and that column is skipped.
With an empty or unreachable KG the sources are `ticket` and `human` only. `packet.json` records
`grounding.kg: "empty"` or `"unavailable"`, printed by the linter as `info:`.

### 11.2 Knowledge extraction

Right after the Epic is approved, and again after the Output's plan is approved (D3: rules confirmed in
Epic or Output): for each business rule and acceptance criterion, and each requirement that states a
business rule rather than an implementation step, without a `kg` source, the skill asks which to keep as
knowledge (the existing interview protocol: no store without a yes). For each
yes: reuse an existing domain (`knowledge_list`), `knowledge_store` as `rule` or `fact` (a reported
duplicate is merged with `knowledge_evolve`), then `issue_link` attaches the chunk to the bead, and the id
is written back to `sources.json`.

### 11.3 A Validation file that comes back

The host's reviewer, a bot or a person, returns a Validation file. The agent or the person saves it and
runs `kg pr feedback <file>`:

1. Parse it through the prompt's `output` roles. A file that does not parse: exit 4 with the problems.
2. Copy it to `validations/` in the packet, with the packet's hashes at that moment.
3. Show status, the rows that are not pass, the issues and the missing evidence.
4. Print, as JSON with `--json`, every finding not yet marked, each with a key (a hash of its text).
5. The text output ends with one ready life_store call per unmarked finding, in the shape given below
   (workflow-tools design 7, W4).

For each finding the skill stores one learning: `life_store {content: <the gap, as a class of thing to
cover next time>, metadata: {summary, keywords, domain, category: "insight", importance, tags:
["life:gotcha", "pr-finding"], source: code-review:<the change's address, or packet:<id> before an export recorded one>}}` (the KG source rule wants a `code-review:` prefix on an insight), then `kg pr feedback <file> --mark <keys>`.
The Output step of the next packet queries the `pr-finding` tag (with `layer: "operational"`, 11.1). When a
later change passes on the point a learning named, the skill reports `life_feedback` success.

These learnings are local-only: the exporter skips layer `operational` (`EXCLUDED_LAYERS`,
`src/sync/auto-export.ts:35`), so they never reach `.knowledge-graph/sync/` and a teammate's machine does
not see them. That is consistent with D3, which syncs only confirmed business rules; a finding that is a
business rule goes through 11.2 instead.

A Validation file from the host carries no KG preamble, so its requirement rows may have no ids. `kg pr
feedback` reads the rows as they are and never requires a row per requirement or an id per row; that check
belongs to the local validator's own answer (section 10, step 5).

A learning states what was missing ("no test at exactly the limit"). It never states how to word a file.

## 12. Data flow

### 12.1 A normal change

1. The skill drafts the Epic from the ticket or prompt and the KG, checks it (`kg pr epic check --file`),
   creates the bead with `issue_create` and its source link, and anchors the session on it.
2. The person reads it and runs `kg pr approve <ref>` (which checks it again). The skill offers the new
   rules for storage (11.2).
3. `kg pr new ft-1149-racing-deeplink --bead <ref> --branch feat/ft-1149-racing-type-deeplink`.
4. The skill writes the Output (grounded, edge cases with an adversarial subagent), lints; the person
   approves the plan; the skill writes the TODO.
5. Implementation. Tasks are ticked. Commit.
6. `kg pr evidence run --row EV-1,EV-3 -- make gate`, further runs, a manual check where a screen must be
   compared; `kg pr evidence sync`; `kg pr lint --complete` is clean.
7. Optional: `kg pr validate`, before the gate and the export (required when the team turned on
   `gate.require_validation`).
8. Push, then `glab mr create --fill`. The hook runs `kg pr gate`: complete and pushed (S2), so the command
   runs. (An incomplete packet would be refused with the fix lines; `--draft` would pass.)
9. `kg pr export --url <address>`; the agent attaches the listed Markdown files to the change; `ci/` goes
   wherever the project's CI reads it, if it has such a job (9.5).
10. Whatever reviews the change on the host does its work. That is outside the KG.
11. If a Validation file comes back with findings: `kg pr feedback <file>`, learnings stored, the code or the
    evidence fixed. A new commit changes the diff hash, so E2 marks the old runs stale: capture again, sync,
    export again, and only then push; a push of the new content before the export is blocked by S3. Then
    replace the attached files.
12. After the merge the skill confirms the KG rules behind the requirements (`knowledge_validate`) and
    closes the bead when its last packet is done (`issue_close`).

### 12.2 A hotfix

A hotfix skips only the Epic sections, the approval, the Output and the TODO. It has a bead, and it is
written, committed, proven and gated like any change (phases 4 to 7), with an evidence-only packet. The KG
fits the project's own hotfix procedure; it changes no branch name and no step of it.

1. On the hotfix branch (it matches `hotfix.branch_patterns`): the bead (`issue_create {title,
   description, source}`, 8.1), then `kg pr new <slug> --hotfix --bead <ref> [--target <the branch the
   hotfix was cut from>]`. The packet records this branch as `origin_branch` and the target as
   `origin_target`; the target must match `hotfix.target_patterns`, or the packet is created in full mode
   (5.0).
2. Phase 4: the fix is written and committed.
3. Phase 5: the author writes each claim with `kg pr evidence claim "Login no longer crashes on an expired
   token"` (it prints `H-1`); `kg pr evidence run --row H-1 -- <test command>`; `kg pr evidence sync`. The
   evidence is captured here, on the hotfix branch, before anything ships, and each run's diff hash is
   added to `origin_diff_hashes`.
4. When the hotfix itself is opened as a change, phase 6 runs on this branch as for any change. When the
   project ships it some other way (below), no change is opened yet and no gate fires.
5. When the fix returns to the default branch on a new branch: `kg pr rebind --branch <new branch>
   [--target <default branch>]` in the worktree that holds the packet. It keeps hotfix mode because the
   new branch's diff hash equals one captured in step 3; then phase 6: the hook gates the opening of that
   change with the evidence-only packet; `kg pr export --url`; attach.

Why the evidence survives step 5 with no re-run: the diff hash (7.5) keeps only the files touched, the
lines removed and added and one line of context around them. Measured in a scratch repository with
`--unified=1` (section 18): the hotfix branch against the branch it was cut from, and the squash merge of
it into a default branch that had moved on (another file, a line 10 lines away and a line 2 lines away
from the fix), had the same diff hash (`9a2e5809cf0e` both). When the default branch had changed the line
next to the fix, the squash merge conflicted; its resolution is new content, so the hash changes: `kg pr
rebind` then refuses hotfix mode, and the author either rebinds with `--full` or with `--bypass
"<reason>"` (recorded with kind `rebind`, handed over in the notes, and failed by a project's CI gate, S4),
and captures the
evidence again on the new branch. Without that check a throwaway hotfix packet could be rebound onto a
whole feature and pass on Evidence alone. A packet's folder lives in one worktree (7.1); to continue in
another, copy the folder into that worktree's `.knowledge-graph/state/pr/` before `rebind`.

Worked example, upcoz-mobile (`docs/git-workflow/CONVENTIONS.md`, "Hotfix"): step 2 cuts `hotfix/<slug>`
from `origin/env/prod` in its own worktree, so the packet is `kg pr new <slug> --hotfix --bead <ref>
--target env/prod` there (the diff's base is then `origin/env/prod`, 7.5); step 4 "fix, commit, gate" is
phases 4 and 5 above; step 6 `make release_tag ENV=prod ... URGENT=true` ships the hotfix from a tag and
opens no merge request, so no KG gate fires there (D12: the release path is the project's; a project that
wants evidence enforced before a hotfix ships can call `kg pr gate` from its own release command, which is
its choice and not part of this design); step 7 `git switch -c fix/<slug> main && git merge --squash
hotfix/<slug>` is followed by `kg pr rebind --branch fix/<slug> --target main`, and the merge request into
main is gated by the hook with the same packet. The default branch pattern `hotfix/*` already matches;
upcoz-mobile needs one config entry, `hotfix.target_patterns: ["origin/env/*"]` in its shared settings,
and no new branch name.

## 13. Failure handling

| Failure | What happens | Exit |
|---|---|---|
| Runner name not in the settings, launcher or command program not on `PATH`, or `credential_env` unset | a setup error before the prompt is built: no verdict, the line names the fix (5.2) | 2 |
| Settings: a launcher in the shared file (F1), a secret-looking value (F3), a ccs launcher for codex or gemini (F4), a file that does not parse | refused with the file, key and fix | 2 |
| Settings: a local, user or environment value that loosens a team key (F2) | ignored; the shared value is used; a warning names it. A personal runner, step or launcher: used, listed by F2 and recorded in the verdict | - |
| Runner exceeds the timeout, exits non-zero or prints nothing | killed if needed; no retry (only a malformed answer is retried, section 10); the last lines of its stderr are shown | 4 |
| Malformed validator output | one more run with the problems appended; then the raw answer is kept beside `verdict.json` | 4 |
| A git host is unreachable | not a KG failure: the KG makes no host call. Attaching the files is the agent's step with the host tool, and a failed attach is repeated by running the tool again | - |
| Packet incomplete | `kg pr gate`, the hook and `kg pr export` name the slot or rule and the fix | 1 (hook: 2) |
| Two packets claim one branch, or this branch's `packet.json` does not parse | `kg pr new` and `kg pr rebind` refuse to create the second; if manifests were edited by hand, every lookup by branch stops and lists both (or names the parse error), and the author passes `--packet ID` or fixes or deletes a folder. The hook blocks | 2 (hook: 2) |
| A push changes a change handed over as ready (S3) | the hook blocks the push until the evidence is captured again and the export redone; a draft's pushes pass | hook: 2 |
| A change opened or readied from an unpushed `HEAD`, or from a branch never pushed (S2) | the hook blocks it until the branch is pushed | hook: 2 |
| `kg pr rebind` of a hotfix packet whose new diff hash was never captured on its origin branch | refused, unless `--full` or `--bypass "<reason>"` | 1 |
| Bead not found | B1. Read from the sync folder; if the daemon just wrote it, a second try a moment later finds it | 1 |
| Bead edited after approval | B2; the person approves again | 1 |
| `kg pr approve` with no daemon, no session id, or not at a terminal | refused with the reason; nothing is written | 2 |
| Template set broken, or the packet was written with other roles | K1 / K2, reported as a template error; K2 names the manual fix (6.7). The hook opens on K1 (the team's set, not the author's packet) and blocks on K2 | 4 |
| A project template folder that is untracked, partly tracked or edited | not used, and not replaced by the shipped set: K1 names the folder; the hook opens (6.1) | 4 (hook: 0) |
| A returned Validation file does not parse | `kg pr feedback` lists what is missing by role; nothing is stored | 4 |
| Evidence run in a dirty tree | refused; with `--allow-dirty` recorded as dirty and never counted as proof | - |
| The hook cannot judge a command (another repository, an unrecorded change number, no `pr` section, not a git repository, K1, its own error) | it opens, with one stderr line that says why (9.4) | hook: 0 |
| The hook misreads a command | a wrong block is passed with the recorded bypass (kind `hook`), which is handed over in the notes; a project's CI reports it as `info:` (S4) | - |
| `kg pr new --hotfix` on a branch or target that does not match the hotfix patterns | the packet is created in full mode; the command says which pattern did not match (5.0) | 0 |
| A daemon runs but its sync export lags | the bead is read through the daemon when a session id is known, else from the sync folder with an `info:` line (4.1) | - |
| Empty diff | X0 | 1 |

## 14. Test plan

Style: the repository's `scripts/*-test.ts`, run with `npx tsx`, using temporary folders and scratch git
repositories. **No test calls a model or a git host.** One test double: a **fake runner**
(`scripts/fixtures/pr-fake-runner.mjs`, selected through the runner config; an environment variable tells it
to print a canned pass, fail, needs-review or malformed answer, to sleep, or to exit 1). Each test is
written first, seen to fail for the stated reason, then made to pass.

### 14.1 Bead edits and archive ghosts (`scripts/issue-ghost-test.ts`, temporary database)

`knowledge_evolve` on a bead is refused and creates no chunk; on a category-`issue` chunk without a ref it
succeeds. `issue_update` with `title` or `description` edits in place, raises the version, creates no
archive chunk, and re-embeds only when the text changed. A database seeded with an archive ghost and with a
no-ref `issue` chunk that is not an archive: neither appears in `issue_list`, `issue_ready` or
`issue_stale`; the cleanup script's dry run lists the archive ghost only, and the real run deletes only it.
`knowledge_list` returns `sync_id` and `issue_ref`. Fails first: evolve of a bead succeeds and `issue_list`
returns two rows.

### 14.2 Templates (`scripts/pr-templates-test.ts`, `scripts/pr-no-literal-test.ts`)

The shipped set passes T1-T8; one broken copy per rule makes exactly that rule fire. After `npm run
build`, `scripts/build-artifact-test.ts` passes with the copied template files in `dist/pr/assets/templates/`. **Change-table tests**:
for each row of 6.8, copy the shipped set to a scratch project folder, make only the edit the row names,
and run the linter suite against a packet written for the edited set: everything passes with no source
change. A packet written before the edit gives K2, and passes after the manual fix of 6.7. **No-literal test**
(6.5): fails as soon as a declared heading, prefix, column header, word, none-text or file name is typed
into `src/pr` or the skill. A change of `gate.modes` in the shared settings (adding TODO to `hotfix`) gives
P1 for the new file and no K2; renaming an Epic heading gives K2 for a full packet and nothing for a hotfix
packet. A project template folder that is untracked, or tracked with an uncommitted edit, is not used and
gives K1 naming the folder (not K2 against the shipped set); the hook opens on it.

### 14.3 Parser, linter, evidence, diff hash (`scripts/pr-lint-test.ts`, `pr-evidence-test.ts`, `pr-diff-hash-test.ts`)

One good packet fixture generated from the shipped set, and one mutation per rule of 9.1 (B2 is tested in
14.4): each produces that rule's id and no other. Scope: with `scope` set, an unscoped criterion without a requirement is not a
violation; a scoped one is, and an unscoped one that no related entry carries is B4. Evidence: `true` and
`false` are recorded with exit codes 0 and 1; a dirty tree is refused, and a change only under
`.knowledge-graph/sync/` is not dirty; a commit after the run makes the row not_proven and E2 fire; a
not_proven row without a notes entry is E7, with one it passes, in both modes; a full packet whose every
row is not_proven with a reason is E7 (the floor), and so is a requirement none of whose rows passes; a
hotfix packet whose every claim is not_proven with a reason is E7; a run record whose exit
code is edited by hand is X3, and its id is the same whatever the key order or spacing of the file
(canonical JSON, 7.4); a row citing a test that no proving run names gives the X5 `info:` line and
no violation; `manual` with stdin not a terminal is refused; `claim` adds `H-1`, `H-2` and sync renders
their rows; `sync` twice changes nothing; a hand-edited status cell makes E1 fire; a requirement text with
`|` renders one cell; the test result section holds the diff-hash line and each manual check written out.
Diff hash: equal before and after a real rebase over a target that changed a line 2 lines from the hunk;
equal for a branch and its clean squash merge into a target that moved on; equal with a stale local
target branch (the base is the remote-tracking one); different for the same line added in two places;
different after a text, binary, rename or mode edit; unchanged by a commit under `.knowledge-graph/sync/`,
`attachments/` or `reports/`; changed by a commit of `.knowledge-graph/settings.json` or of a file under
`.knowledge-graph/pr-templates/`; the same when computed from a subfolder (`lib/`) as from the project root
(`-C <project root>`).

### 14.4 Bead as Epic (`scripts/pr-bead-test.ts`, temporary database and sync folder)

`issue_create` with `source` stores it; `issue_update` with `description` replaces the content, raises the
version and creates no archive chunk; `issue_approve` stores name, time and hash, and `issue_show` reports
it valid; an edit of the description makes it report void, with no call that clears it; the approval is in
the sync file and survives an import on a second database. `kg pr epic check` on a good bead passes without
a daemon (sync folder only); a missing section gives P2; a 12,000-character description is stored whole, its sync file round-trips to a second database, the embedder receives exactly the first 5,000 characters (a recording embedder), and a query on words of that first part finds it; the tool schemas refuse 20,001 characters;
`kg pr approve` with stdin not a terminal is refused and writes nothing. Two packets on one bead with
disjoint scopes, each carrying the other's items, both lint clean. A hotfix packet on a bead with a free
description and no approval lints clean (B1 only); a hotfix packet whose bead does not exist is B1. With a
daemon running and a session id set, a bead edited in the database whose sync file was not yet written is
read through the daemon; with no daemon it is read from the folder and the `info:` line is printed.

### 14.5 Gate, hook, prime block, export (`scripts/pr-gate-test.ts`)

| Point | Test |
|---|---|
| the check | no packet -> exit 1 with S0 and its fix line; unapproved bead -> B2; one file missing -> P1 with the slot number; complete -> 0; hotfix packet created on a hotfix branch against a target matching `hotfix.target_patterns` -> 0, created on another branch -> S1; `kg pr new --hotfix` on `hotfix/x` against `main` (not in `target_patterns`) creates a full packet and says so; a hotfix packet rebound to a squash-merge branch with a clean merge -> 0 with no new run; `rebind` after a conflicting merge is refused, with `--bypass` it keeps hotfix mode and records the bypass, with `--full` the packet needs an approved bead; `rebind` of a throwaway hotfix packet onto a feature branch is refused; a commit added after the rebind -> S1; `rebind` to a branch that has a packet is refused; the gate run from a subfolder of the project finds the packet; with `gate.require_validation`: no verdict -> V1, a commit after the verdict -> V2 with both hash pairs, status needs_review -> V3, and opening the change (`export --url`) does not make it stale; `kg pr stamp` inside a fake session folder records the transcript's model, and `unknown` without one |
| a. export | incomplete -> exit 1 and an empty folder; `--draft` writes what exists; complete without `--url` -> the change line holds the branch name; with `--url` -> the address, and E6 then rejects the branch name; a stale local verdict is not exported, a current one is, and one whose status differs from its model status is not; `ci/` holds `packet.json` and one record per ledger entry; a recorded bypass appears in the notes; a scoped packet's Epic file names the scope and what each related change carries; `--draft` after a ready export leaves `handed_over.ready` unchanged, and a draft export alone leaves it empty |
| b. hook | the script is run with the JSON a Bash tool call produces. `glab mr create --fill` with an incomplete packet -> exit 2 and the fix lines on stderr; with `--draft` -> 0; complete -> 0; `gh pr create`, the push option and the two `api` forms likewise; short flags (`-t`, `-s`, `-H`, `-d`) read like long ones; `glab mr update --ready` and `-r` incomplete -> 2; `gh pr ready --undo` -> 0; `glab mr update 23 --ready` with `!23` recorded for the branch -> gated, with nothing or another number recorded -> 0 and the note; `--repo` / `-R` naming another repository -> 0 and the note, naming this one -> gated; `cd ../other && gh pr create` -> 0 and the note; `git commit -m "... gh pr ready ..."` -> 0; K2 -> 2; an unparsable `packet.json` -> 2; K1 -> 0 and the note; a hook `cwd` in a subfolder -> gated like the root; an unpushed `HEAD` at `gh pr create` -> S2, after `git push && gh pr create` -> gated normally; a branch never pushed at `gh pr create` -> S2 "push first", the same at `glab mr create --fill` or `-f` -> gated normally (it pushes); `git push` of a branch handed over as ready with a new diff hash -> S3, after the export redone -> 0; `git push origin other:feat` hashes `other`, not `HEAD`; `git push --all`, `--tags` and `git push origin :feat` -> 0 with one note; `git push` of a branch never handed over, or handed over only as a draft (`kg pr export --draft`) -> 0; `git status` -> 0 and Node was not started (a fake `kg` first on `PATH` records calls); `KG_PR_GATE_SKIP="reason"` -> 0 with the bypass in `packet.json` and `activity.log`; no `pr` section -> 0; the installer run twice registers the hook once; `kg doctor` lists the hook; `kg remove-hooks` removes script and registration |
| d. `--packet-dir` (sub-project 6) | a hand-over folder of a complete packet against its own diff -> 0 with no daemon, no `state/` and Ollama's URL pointing at a closed port; a folder without `ci/packet.json` -> 1 with S0; a commit pushed after the hand-over -> E2 with both hashes; a recorded hook bypass on a complete packet -> 0 with the S4 `info:` line; a hotfix packet rebound onto a feature with a rebind bypass -> S4; the Epic file rebuilt as 9.5 step 3 gives the approved hash for an unedited bead, and a footer approval hash that does not match the Epic text -> B2; a hotfix folder (no Epic file) reads the bead from the `Bead:` line, and a `Bead:` line that differs from `ci/packet.json` -> B1; a verdict whose `overrides` list a local `runners.claude` -> V3, one that lists only a user-layer launcher -> an `info:` line; G2 and G3 print `info:` skipped; a scoped packet without carries -> B4; the hand-over committed in the change (amended into its one commit, or as a separate commit, which B5 does not judge) passes in a fresh clone, and an evidence commit line naming the pre-amend commit changes nothing |
| prime block | with a `pr` section and a packet, `kg prime` output holds the rule and one line per slot with its state; without one it holds nothing of this; it is produced with no daemon running |
| setup | writes config and skill, and the ignore line once (a second run changes nothing); `--check` passes, and fails after the skill is edited or when the template folder is untracked; `remove` deletes the skill folder and keeps the settings |
| command line | `kg pr export --url https://host/x/-/merge_requests/1`, `kg settings set pr.runners.x '{"a":1}'` and `kg goal get "fix a:b"` run their command instead of exiting with "Invalid port number" |

### 14.6 Validator and feedback (`scripts/pr-validate-test.ts`, `pr-feedback-test.ts`), with the fake runner

Canned pass -> status pass, exit 0, `VALIDATION.md` equals the answer; pass with a failed row -> fail
(tightening); a blocking-severity issue -> fail; a not_proven row -> needs_review, exit 3; malformed twice
-> exit 4 and the runner was started exactly twice; timeout -> killed; unknown runner -> exit 2 before any
start; the prompt holds the template's prompt with its slots filled, the Epic, the files and the diff in
that order. `kg pr feedback` on a canned Validation file lists its fail and not_proven findings with
stable keys, `--mark` removes them from the next listing, and a file with a missing heading exits 4.

### 14.7 What needs a model, and is a manual acceptance step

One real run per shipped runner (sub-project 4), and the skill's output quality (sub-project 5), judged by
the linter passing and by a person reading the files.

### 14.8 Settings and launcher (`scripts/pr-settings-test.ts`, temporary home, project and `PATH`)

**Settings** (sub-project 2): the same key set in user, shared, local, `KG_SETTINGS` and a flag resolves
to each higher layer in turn, and objects merge while arrays are replaced; `kg settings show --json`
names the layer of every key. A locked key in the local, user or environment layer is ignored with F2;
`require_validation: true` locally is used, `false` locally under a shared `true` is ignored with F2;
any local `accepted_status` is ignored with F2 (locked), and so is a local `gate.modes`. A local
`steps.validate.runner` or `runners.claude` is used and listed by F2. A launcher in the shared file gives
F1 and exit 2; `agents.launchers.codex = ["ccs","codex"]` gives F4. A value `sk-test...`, `AIza...` or
`eyJ...`, or a key named `api_token`, in any layer gives F3, exit 2, and `kg settings set` refuses to write
it; a key named `max_tokens` does not. `kg pr setup` run twice writes the ignore line once and creates no
local file; `kg settings set` creates it.

**Launcher** (sub-project 4): with no setting `resolveRunnerCommand("claude")` starts with `claude`; a
user-layer `["ccs","claude"]` yields exactly `ccs claude -p --model opus ...` (the argv of 5.2); a local
value beats the user value. `kg doctor` with a fake `PATH` lacking `ccs` reports the launcher as missing
with its fix line, and `kg pr validate` then exits 2 with no verdict written. A launcher with a second
argument `--secret-profile` leaves only `ccs` in `verdict.json` and in `packet.json` provenance; a
user-layer launcher appears in the verdict's `overrides`. The built-in `codex` runner with no `model` set
starts without `-m`. A test fails when a file under `src/pr/` other than `runner.ts` starts a process from
runner settings.

Not verified until the real run of sub-project 4: that `ccs claude -p` behaves like `claude -p` for every
flag the validator passes (`--bare`, `--permission-mode`, `--allowedTools`, `--max-budget-usd`).

Measured on the owner's machine (2026-12-09, ccs 8.11.1, from an empty folder):
`ccs claude -p "Reply with the single word OK" --output-format text` exits 0 and answers, so the launcher
works headless. Its STANDARD OUTPUT is not only the model's answer: ccs printed the line
`[i] Joined existing CLIProxy on port 8317 (http)` on stdout before `OK` (its other notices went to stderr).
So the verdict parser must never assume the result starts at the first byte of stdout: it locates the
Validation by the template's roles (the verdict line and the declared headings) and ignores text before the
first of them. A test feeds a result with launcher lines in front and expects the same verdict.

## 15. Build order

Five sub-projects, each usable alone, and a sixth proposed by 16.2. Every one that adds a TypeScript file
adds it to M10's `owns` and updates `CLAUDE.md` and `docs/`. Parts marked "(16.2)" below are moved by the
v1 scope cut, which the owner approved on 2026-12-09: build them where their "(16.2)" note says.

**1. Bead edits and archive ghosts.** 8.7. *Done when:* tests 14.1 are green and the cleanup script's dry
run on upcoz-mobile lists no chunk that is not an archive ghost. (Written, uncommitted, in the working
tree.)

**2. Settings, templates, linter, evidence capture, bead read path.** The early dispatch of `pr`,
`settings`, `goal` and `session` before `parseArgs` (3.2); `project-root.ts`; `settings.ts`, `config.ts`,
`ensureGitignoreEntries`, `kg settings` (16.2: `show` only; F4 moves to 4); `templates.ts` (16.2: T7
moves to 4), `roles-parse.ts`, `render.ts`;
`packet-store.ts`, `diff-hash.ts`, `lint.ts` (with B1, B3 and B4 but not B2, which needs the approval
column of 3), `evidence.ts`, `modules.ts`; the read path of `bead.ts` (a bead's description, version and
content hash, through a healthy daemon or the sync folder: the linter takes the Epic's criteria and rules
from the bead, never from a rendered copy, 8.3, and `kg pr new --bead` records its version and hash); the
shipped template set, the `package.json` build copy and the `build-artifact-test.ts` update; `kg pr
templates` (16.2: without `init --force`), `new`, `list` (16.2: deferred), `status`, `lint`, `diff-hash`,
`evidence`, `modules`; the M10 module folder with
its PNGs. *Done when:* tests 14.2, 14.3 and the settings part of 14.8 are green; a person can create a bead
with today's `issue_create`, write Output, TODO and Evidence for a real past change by hand, and get them
through `kg pr lint` (B2 not yet checked).

**3. Bead as Epic, gate, hook, prime block, hand-over.** The bead tool changes of 8.2, the `issue_approval`
column and its example schema, the 20,000-character cap and `MAX_EMBED_CHARS` in `embedder.ts`; the rest
of `bead.ts` (approval check, approve call) and B2; `gate.ts` (S0 to S4, `--packet-dir`, V1-V3 off by
default; 16.2: S4 and `--packet-dir` move to 6), `gate-hook.ts`; `kg pr approve`, `stamp`, `rebind`;
`export.ts` (hand-over and `ci/`; 16.2: `ci/` moves to 6); `setup.ts`; the prime block; the hook in
`scripts/setup-hooks.sh` and `remove-hooks.sh` and `kg doctor`'s hook lists. *Done when:* tests 14.4 and
14.5 are green; in a real project an agent's `glab mr create` on a branch with an incomplete packet is
refused with the fix lines, the same command with `--draft` runs, a push that changes a change handed over
as ready is refused, `kg pr gate --packet-dir` passes on the exported folder in a fresh clone (16.2: in 6),
and a new session's prime output shows the packet slot by slot.

**4. Validator core, runner config and launcher.** `runner.ts` with `resolveRunnerCommand`, `verdict.ts`,
`validate.ts`, the launcher report of `kg doctor` (16.2: the `claude` runner only, plus F4 and T7 from 2;
the built-in `claude-bare`, `codex` and `gemini` runners deferred until asked for). *Done when:* tests 14.6
and the launcher part of 14.8 are green; one real run per shipped runner is recorded (launcher, command,
runner version, whether subagents were used, duration), including one through `ccs claude`, and the
built-in `args` of any runner that needed a change are corrected.

**5. Generator skill, knowledge extraction, feedback.** `skills/kg-pr-flow/SKILL.md`, `kg pr feedback`.
*Done when:* for one real feature the skill produces the bead and the three files, each item taken from the
KG has a source, the gate passes without hand edits to ids or links, a person approved the Epic through the
command, at least one confirmed rule was stored and linked to the bead, and a finding from a returned
Validation file became a learning that a second packet's Output step retrieved (a query with `layer:
"operational"`, 11.1).

**6. CI hand-over (16.2; after 3, when a project CI job exists).** 9.5 (`kg pr gate --packet-dir` and its
prerequisites), S4, the `ci/` part of `kg pr export` (7.8 step 5). *Done when:* test 14.5 row d is green and
`kg pr gate --packet-dir` passes on an exported folder in a fresh clone with no Ollama installed. The transport is 16.1. Tests: `scripts/pr-handover-test.ts`.

2 needs nothing from 1 and can start beside it. 3 needs 1 (bead text edits) and 2. 4 needs 2 and 3: the
validator's prompt holds the Epic rendered with its approval footer (8.6) and the gate's V rules are in 3.
5 needs 3 and 4 (`kg pr feedback` parses with `verdict.ts`). 6 needs 3, and a project's decision on how
`ci/` reaches its job (16.1). Rule B5 of the links spec is built by its sub-project L1 into `lint.ts` and
`gate.ts`, so that part lands on top of 2 (lint) and 3 (gate, hook).

## 16. Decisions for the owner

Only decisions that are the owner's or the adopting project's. Rulings of the cross-reviews are applied in
the text above; engineering defaults are stated where they are used (`remote` in 5.0, an unmatched change
number in 9.4, the KG's team readiness in section 2).

### 16.1 How the hand-over's `ci/` files reach a CI job (decided 2026-12-09, KG decision 05566306)

`kg pr gate --packet-dir` (9.5) is the only hard gate (9.6), and it needs the handed-over `ci/` files in
the CI job. The KG stays transport-agnostic: the command takes any folder, and the KG never calls a host,
holds no token and writes no CI file (D12, D14). The default a project is told to use is the repository
itself:

1. The team sets the shared, locked key `pr.handover.dir` (5.0), for example `.knowledge-graph/reports/pr`.
   `kg pr export` then writes the hand-over (the Markdown files and `ci/`) into
   `<pr.handover.dir>/<packet id>/` instead of `<packet>/handover/`. A value outside
   `.knowledge-graph/reports/` is refused (exit 2): only that tracked area is left out of the diff hash (7.5).
2. The author commits that folder on the change's branch and pushes. Committing it changes no diff hash, so
   the Evidence stays current and S3 lets the push through. A project with a one-commit-per-change rule
   (upcoz-mobile: "one MR = one commit") amends it into that commit (`git add <folder> && git commit
   --amend --no-edit`, then a force push); another project may add a separate commit, which rule B5 does
   not judge because it changes only KG data paths (links spec 6.1).
3. The CI job finds the folder in its own checkout: the hand-over folders the change's diff touches
   (`git diff --name-only <merge base> <head> -- <pr.handover.dir>`), and runs `kg pr gate --packet-dir
   <folder> --base <target ref> --head <head commit>` on each. None found means the change has no
   hand-over: the job runs the command on a missing folder, which fails with S0. The job is the project's;
   `docs/pr-ci-gate.md` of the KG repository holds a host-neutral script and GitLab and GitHub examples, as
   documentation only.

What it costs, and how that is handled:

- The evidence file's commit line is written before the hand-over is committed, and an amend gives the
  commit a new id, so the line may name a commit the branch no longer holds. Nothing judges a hand-over by
  commit id: the evidence, the runs and `handed_over` carry the diff hash, and every rule compares diff
  hashes (7.5).
- The folder grows by one small subfolder per change and reaches the default branch with the change; a
  prune command can come when the size matters.
- `ci/runs/*.json` keeps each run's command and output tail, so they reach the default branch too. The
  records are not stripped (X3 hashes them); `kg pr export` prints a `warning:` line naming each run whose
  command or tail looks like a secret, and the author captures again before committing. The job must also
  be a required check (not `allow_failure`, no skipping) and the KG checkout it builds is pinned to a tag or
  commit (`docs/pr-ci-gate.md`). `kg pr gate --packet-dir` needs `--base`, and rule S5 fails a hand-over that
  is a draft or whose diff or files differ from what the export recorded as ready.
- A change opened in the host's web UI has no folder; the job fails it with S0.

Rejected: a note or an upload the job reads through the host's API (it needs a project token in CI and is
host-specific), and a job artifact (the author's machine cannot publish one without the host's API). A
project may still choose either: it passes the folder it fetched to `--packet-dir`. For upcoz-mobile this
is a recommendation; its CI job is the project's to write (D12).

### 16.2 The v1 scope cut (approved by the owner, 2026-12-09)

Proposed by a reviewer of round 3 for a solo first build and approved by the owner on 2026-12-09, with
one change: sub-project 6 is scheduled right after 3 (it is the only hard gate), not left until asked for.
Each part below is marked "(16.2)" where it is
designed, and its design text stays.

- 9.5, S4 and the `ci/` part of the export move to a new sub-project 6, after 3, built when a project has
  a CI job (15).
- Sub-project 4 ships the `claude` runner only (D4 still holds: the runner is an existing agent command
  named in config); the built-in `claude-bare`, `codex` and `gemini` runners are deferred until asked for,
  and F4 (codex and gemini launchers) and T7 (step-prompt slots) move from 2 to 4.
- P4 becomes an `info:` line; `kg pr stamp` still records who wrote each file (D16a).
- `kg settings set` and `unset`, `kg pr list` and `kg pr templates init --force` are deferred: settings
  files are edited by hand, `kg settings show` and F1-F3 stay.
- Kept: S2, V1-V3 (D15: from the first build, switched off), X1-X4 (D9), G2-G3.

Effect on the rules (9.7): 53 today; with the cut, sub-projects 2 and 3 build 49 enforcing rules (S4 moves
to 6, F4 and T7 to 4, P4 becomes informational), and four commands or flags fewer.

### 16.3 Links between beads

The owner's decisions on links (D20) are listed in `2026-12-09-kg-links-design.md` section 14: which of
the lost `current_issue` edges to backfill, and whether rule B5 blocks by default
(`pr.gate.require_bead_ref`).

## 17. Where the architecture file and the real code disagree

1. **D13 "the bead's description follows the Epic template".** Today a bead's text cannot be edited by any
   bead tool: `issue_update` changes status, priority and `blocked_by` only. The one path is
   `knowledge_evolve`, which leaves an archive ghost (8.7). `issue_create` has no `source` parameter,
   though the chunk has the column, so "keeps the source link" needs one. No approval field exists (8.2, 8.4).
2. **D13 "one bead may have several packets" against D9 "every Epic criterion is covered by an Output
   requirement".** Both hold only with a per-packet scope (8.5).
3. **D13 and the 5,000-character description cap** of the bead tools: raised to 20,000, with the embedding
   built from the first 5,000 characters (8.3).
4. **D3 and D9 say "published".** Read as "handed over" (7.8).
5. **D10 "a project overrides any of them".** Narrowed to whole-set override (6.1).
6. **D9 "every cited ... command exists in the checkout".** Decidable only for `make` targets, package
   scripts and script paths; other commands are reported as not checked (X4).
7. **The company prompt names "GitHub PR ... branch aaaa at repos @render-crm-base-1395".** Sample values;
   they become slots. That, the id tags and the related line are the only changes to the company's texts.
   The local validator puts a preamble of facts and answer-form instructions before the prompt (section
   10); it gives no instruction on how to judge.
8. **The strict session-id rule against a person approving at a terminal.** Kept; `kg pr status` prints the
   ready-to-copy approve line with a session id (4.1).
9. **Note: the hotfix by tag.** upcoz-mobile ships a production hotfix from a tag with no merge request
    (`docs/git-workflow/CONVENTIONS.md`). The evidence is captured on the hotfix branch before the tag and
    gated on the merge request that brings the fix back (12.2); the tag itself is the project's.
10. **KG `CLAUDE.md`** says both "Exposes 44 tools" and "Tools (32 total)". Not fixed here.
11. **D16(c) "assigning a runner to another step later is a config entry plus that step's prompt
    template".** The runner and the prompt are data (`steps`, `step_prompts`); the call of `runStep` for the
    new step at its point of the flow is code (5.3). Not a redesign, but not config alone.
12. **D15 "which files the local gate requires is CONFIG".** Held by the locked shared setting `gate.modes`,
    whose default is the template set's `modes`; changing it needs no fork of the set (5.0).
13. **D11 "a hotfix requires Evidence only" and D20 "a hotfix creates bead A".** Both hold: a hotfix's
    packet requires only the evidence file, and it belongs to a bead that needs no Epic sections and no
    approval (8.1).
14. **The architecture file's "the hook fails open on its own errors".** Refined by 9.4: the hook blocks
    every gap of the branch's own packet (an unreadable or stale-roles packet included) and opens only where
    it cannot judge, saying why.
15. **`discoverProject` checks only the exact folder** (`src/project.ts:57-60`); a Claude Code session or a
    hook `cwd` in a subfolder finds no project. `kg pr` and the hook walk up to the git top level (4.1);
    the MCP server's own discovery is not changed here.

## 18. What was checked, and how

| Claim | Checked by |
|---|---|
| D1-D20 | re-reading the architecture file's decisions table after each change, and the cross-review's rulings |
| Archive ghosts, and what a no-ref issue chunk is | `src/tools/evolve.ts` (the archive copies `category`, adds the `archived` tag and an `[ARCHIVED v<n>]` summary), `src/tools/issue.ts` (`listAllIssues`); a script over upcoz-mobile's `.knowledge-graph/sync/chunks/` reading `category`, `issue_ref`, `tags`, `summary` and `created_at` of every file: 229 of category `issue`, 27 with an empty `issue_ref`, none of them tagged `archived` or summarised `[ARCHIVED v`, created 2026-08-05 to 2026-10-27, so all 27 are real findings stored through `knowledge_store` |
| What the bead tools accept today | the tool schemas in `src/client.ts` and the handlers in `src/tools/issue.ts` |
| A bead is readable without the daemon, and how soon | a synced issue file (fields `issue_ref`, `summary`, `content`, `source`, `version`); `queueChunkExport` after every issue mutation in `src/daemon.ts`; in `src/sync/auto-export.ts` the flush runs `DEBOUNCE_MS = 250` after the last change, under the RPC mutex, after a pre-write import, and only logs an error (so "usually within a second", not a guarantee); issue chunks have layer `core-knowledge`, which the exporter does not exclude; scanning upcoz-mobile's 3,102 sync files took 0.18 s |
| The cost of a new chunk column | every place `issue_priority` is handled: types, `storage/interface.ts`, both storage backends (schema, migration, create, update, row mappers), sync format, export, the three import paths and `hasMetadataChanged` in `src/sync/import.ts` |
| Ghost cleanup removes the sync files | only the daemon's `knowledge_delete` RPC path calls `queueChunkRemoval` (`src/daemon.ts`); `src/tools/delete.ts` does not touch sync files |
| Shipping assets and the skill | `package.json` `build` copies the dashboard page with `cp`; `install.sh` copies the whole `skills/` folder to `~/.knowledge-graph/skills/`; `EXPECTED_SKILLS` in `src/cli.ts` |
| Ids free for the new parts | `docs/architect`: modules M01-M09 own exact file lists (no globs), stages 0-5, principles PR1-PR4, external `claude_code` exists, container `hook_cli` holds M09 |
| Manual daemon commands need a session id and do not start a daemon | `requireCliSession` and `runList` in `src/cli.ts` |
| The hook pattern | `scripts/setup-hooks.sh`: `.claude/hooks/kg-*.sh`, `add_hook`, stderr and exit 2 to block, `.tool_input.command`, CLI commands as hooks |
| Commands that open or ready a change | `glab mr create --help`, `glab mr update --help`, `gh pr create --help`, `gh pr ready --help` (glab 1.122.0, gh 2.89.0) |
| How an agent can attach a file | `gh pr comment --help` (`--body-file`), `glab mr note create --help` (body from standard input) |
| Agent instruction files | strings of the installed codex binary name `AGENTS.md`; gemini's bundle sets `DEFAULT_CONTEXT_FILENAME = "GEMINI.md"` |
| Runner flags | `claude --help` (2.1.340), `codex exec --help` (0.145.0), `gemini --help` (0.36.0), `ccs --help` (8.11.1); no model was called |
| What a command knows about the session's model | a Bash tool call: `CLAUDE_CODE_SESSION_ID` is set; the session transcript carries `"model"` on assistant rows |
| The diff hash (7.5, `--unified=1`, base `origin/<target>`, KG data paths excluded) | measured 2026-12-09 in a scratch repository with a bare `origin`, git 2.50.1, a shell version of 7.5: `x()` added after `a()` and after `c()` gave `ef50eb7571e8` and `dc232a021f5b` (with `--unified=0` both gave `e83f0318bffe`); a feature branch kept `ff97c62e9dbc` across a real rebase over a `main` that changed a line 15 lines and a line 2 lines from the hunk, while the commit id changed; with local `main` reset one commit behind `origin/main`, the base `origin/main` still gave `ff97c62e9dbc` and the base `main` gave `6aca442cc5e1`; a commit of `.knowledge-graph/sync/c.json` left it unchanged, a commit of `.knowledge-graph/settings.json` changed it (`8227aea89f27`); a text edit, a binary edit, a rename and a mode change each changed it |
| The diff hash across a hotfix's return | the same script: `hotfix/x` cut from `env/prod` against `origin/env/prod`, and `fix/x` = `main` + `git merge --squash hotfix/x` against `origin/main`, where `main` had moved on in another file, in a line 10 lines and in a line 2 lines from the fix: both `9a2e5809cf0e`; `main` changing the line next to the fix: the squash merge conflicts. The procedure read: upcoz-mobile `docs/git-workflow/CONVENTIONS.md` "Hotfix" and `docs/architect-gitflow/M05-hotfix` |
| Which KG folders hold tracked files | upcoz-mobile `git ls-files .knowledge-graph`: 1,485 files under `sync/`, 46 under `attachments/`, 81 under `reports/`, plus `config.json`; `.gitignore` ignores `state/` |
| The colon bug of the command line | `src/cli.ts:86-170` (`parseArgs` treats any positional holding `:` as `serve:PORT`) called at `:2979` before the dispatch; run: `node dist/cli.js goal get "fix a:b"` printed `Error: Invalid port number "b"` |
| Project discovery from a subfolder | `discoverProject` in `src/project.ts:57-60` checks `<dir>/.knowledge-graph/config.json` for the given folder only |
| Learnings and the layer filter | `src/engine/retriever.ts:138-143` drops layer `operational` unless `filters.layer === "operational"`; `src/sync/auto-export.ts:35` `EXCLUDED_LAYERS = ['operational', 'entity-index']`; `knowledge_query`'s filters accept `layer` (`src/client.ts`) |
| The exporter can lag | `src/sync/auto-export.ts:145-152`: a failed pre-write import puts the work back and returns without scheduling a flush |
| What `/rpc` checks | `src/daemon.ts:481`: a tool RPC needs only a non-blank `client_session_id` |
| The build copy and its test | `package.json` `build` copies only `src/dashboard/index.html`; `scripts/build-artifact-test.ts` expects exactly `ts * 4 + 1` files and fails on any other file in `dist` |
| `kg doctor`'s hook lists | `expectedHooks` (`src/cli.ts:398`) and `expectedCliHooks` (`:475`) |
| The architecture docs' PNG rule and example schemas | `docs/architect/arch-kit.yaml` `png: required`; only `M05-work-tracking/examples/issue.schema.yaml` lists issue fields |
| The hook's cost when no trigger matches | a bash script with the `case` filter, fed a Bash-call JSON 20 times: 0.78 s; with `jq` reading the command: 0.94 s; a reviewer's 5 x 50 calls through `sh -c` with stdin JSON: 40-51 ms each, a bare `sh -c true` 21-29 ms |
| Short flags and `--undo` | `glab mr update --help` (`-r`, `--ready`, `-R`, `--repo`), `glab mr create --help` (`-s`, `--push`, `-R`; `-f`, `--fill`: "Sets `push` to `true`, and pushes the branch"), `gh pr ready --help` (`--undo`, `-R`), `gh pr create --help` (`-H`, `-d`, `-R`) |
| `--packet-dir` needs no Ollama | `install.sh:162-200` (step 7 installs Ollama, `error` on a failed install, starts the server, pulls bge-m3); the static imports of `src/cli.ts` (lines 3-57: `project`, `daemon-manager`, `version`, `activity-log`, `config` (a type-only import of the storage interface), `types`, `goal-store`, `session-store`) load no storage backend and no embedder; `package.json` `build` is `rimraf dist && tsc && cp ...`, so `npm ci && npm run build` gives a runnable `dist/cli.js` |
| The content an approval hashes | `src/tools/issue.ts:261-262` (`issue_create`: the title, two newlines and the trimmed description, or the title alone) and `:335-338` (`issue_update`: the same form) |
| Pathspecs follow git's working folder | a reviewer's run of the 7.5 commands from `lib/` of a scratch repository: a `settings.json` change vanished from the hash (`c102481f4c7f` instead of `c7878fd4692a`); hence `-C <project root>` |
| The Output template's own workflow | `~/Downloads/All Templates.md`, TEMPLATE_OUTPUT: "Spawn adversarial subagent to find edge cases." |
| Where `kg prime` builds its output | `runPrime` and `buildPrimeContentShort` in `src/cli.ts` |
| Module ownership gates | `docs/architect/arch-kit.yaml`, the nine `module.yaml` files |
| Where the 5,000-character cap comes from | `src/client.ts` (`description: z.string().max(5000)` of `issue_create`; the same cap on `knowledge_store` content), `src/tools/store.ts` (`CONTENT_SIZE_TARGETS.issue = 2000`, a warning), `src/engine/embedder.ts` (`embedFetch` sends the input untruncated), `ollama show bge-m3` (`bert.context_length` 8192), `src/sync/format.ts` (content is a plain JSON string) |
| How settings can be layered | `src/config.ts` (`CONFIG_PATH` = `~/.knowledge-graph/knowledge.json`; `mergeWithDefaults` and `applyOverrides` copy known keys only, so other keys in the file are ignored by it); `src/project.ts` (`initProject` appends only the missing `.gitignore` lines); upcoz-mobile's git tracks `.knowledge-graph/config.json` and ignores `state/`, `data/`, `daemon.*` |
| How `ccs` starts Claude Code | `ccs --help` (8.11.1): `ccs <profile> [claude-args...]`; `ccs codex` and `ccs gemini` are provider shortcuts |

Not checked, and marked so where used: whether `claude --bare` keeps the subagent tool and the tool's name
in `--allowedTools` (5.1; its help says only that skills still resolve); that the new code will keep the
lookup fast as the sync folder grows; how many bge-m3 tokens 5,000 characters of Vietnamese text make, and
the context length Ollama really applies to `/api/embed` (it truncates silently by default); that `ccs
claude -p` behaves like `claude -p` for the validator's flags (14.8); that a pseudo-terminal passes the
terminal checks (`script -q /dev/null ...`, measured by a reviewer, not re-run here); reading a bead through the daemon (no such code exists); that a CI job can run
`kg pr gate --packet-dir` (nothing of it exists); the `ccs codex` description (taken from the reviewers'
reading of `ccs --help`); that `life:*` tags pass `knowledge_query`'s tag filter unchanged by kebab-case
normalisation (a reviewer verified it, not re-run here). The KG's own MCP server did not connect in the sessions that wrote this
document, so no KG query informed it and nothing was stored in the KG.

## 19. Links between beads (D20)

The design lives in `docs/superpowers/specs/2026-12-09-kg-links-design.md`; this flow only makes every
packet belong to a bead (8.1). Nothing of a packet is written to the bead for links: git is the footprint,
read at query time (links spec 5). The links design needs three hooks from this flow:

1. A `Refs: <bead ref>` trailer in every commit of the branch, kept by rule B5 (9.1, links spec 6.1) in
   `kg pr lint` and `kg pr gate`, and reminded by a prime line.
2. A related-beads block, shown at phase 0 (after the bead is created) and in the `kg prime` block (4.3),
   and asked again at the gate and the export with code evidence from the branch's diff (links spec 7.5).
3. One `Related beads:` line in the rendered Epic's footer (8.6), whose fixed form the 9.5 parser accepts.
