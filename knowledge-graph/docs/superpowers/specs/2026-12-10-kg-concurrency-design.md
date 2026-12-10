# KG concurrency: sessions, subagents, teammates and worktrees at the same time

Date: 2026-12-10. Status: approved by the owner (decision b3a1907c, section 7), not built. Owner requirement:
80552e5f. Bead: knowle-d90xs2t.

## 1. Requirement

The owner (decision 80552e5f): "the KG must make it easy for teammates, subagents and other sessions to run at the
same time and communicate with each other without conflict; a project may create many worktrees and run them in
parallel."

Owner clarification (2026-12-10): keying state by session is deliberate, so each agent or teammate keeps its own
session isolated. Keep it. The gap is where isolation does not hold today. Extend the existing key
(session_id + agent_id when present) instead of a new scheme. "Communicate without conflict" means sharing through
KG data (chunks, beads, state_projection) while each agent's working markers stay its own.

Terms used below:

| Term | Meaning |
|---|---|
| session | one Claude Code process; the hook input `session_id` and the MCP client's `CLAUDE_CODE_SESSION_ID` |
| in-process subagent | an Agent/Task call inside a session; same `session_id`, same MCP process; hook input adds `agent_id` and `agent_type` |
| pane teammate | its own Claude process and session id; the session dictionary gives it `parent_id` = the lead |
| root | `resolveRoot(session)`: the lead for a teammate, the first session of a `/clear` chain |
| actor | proposed key: `session_id` plus `/agent_id` when the hook input has one |
| project folder | the folder holding `.knowledge-graph/`; each git worktree is its own project folder |

## 2. Inventory of shared state

"Should be" applies the owner's rule: working markers belong to the actor, while knowledge, beads, the goal and
the task board are shared on purpose.

| State | Where | Key today | Shared today by | Should be | Conflict |
|---|---|---|---|---|---|
| Daemon process, RPC mutex | one per project folder | project folder | every session in the folder | shared (serializes all DB writes) | any client exit shuts it for all (C3) |
| `daemon.port`, `daemon.pid` | `.knowledge-graph/` | project folder | all clients | shared | spawn race is benign (S2) |
| Daemon client registry (memory) | daemon | client session id, with pid | - | shared | lost on every restart (C3) |
| Database (`data/`) | per project folder | folder | all sessions in the folder | shared per folder | worktrees do not see each other (C4) |
| Sync folder, AutoExporter | `.knowledge-graph/sync/`, git tracked | folder = branch | the daemon | shared per branch | none in one folder |
| Self-write ledger, `manifest.json` | sync folder | folder | one daemon | per folder | none |
| `.conflicts.json`, `.status.json` | sync folder | folder | daemon, hooks | per folder | none |
| Goal | `state/goals/<root>.json` | root | lead, its subagents and teammates | deliberately shared, root-owned (bind refuses `agent_id` and `parent_id`) | none: intended |
| Goal injection ledger | `state/goals/.injected/<own id>.json` | own session id | - | per session | none |
| Goal bead check | `state/goals/.checked/<root>.json` | root | - | per root | none |
| Hook markers: consulted, consult-failed, domains-checked, plan-reviewed, tool-used, code-edits, state-used | `$TMPDIR/claude-kg-hooks-<uid>/kg-<name>-<session_id>` | session id (machine-wide, not per project) | the lead and ALL its in-process subagents | per actor | C1 |
| `state_*` rows: focus trail and anchor (`current_issue`) | DB `SessionState` | root (the client sends `currentRoot()`) | lead, subagents AND pane teammates | anchor and focus per actor, grouped by root | C2, C5 |
| `state_*` rows: tasks, plans | DB | root | lead's team | deliberately shared under root | none |
| Session dictionary | `~/.knowledge-graph/sessions/<id>.json` | session id; tmp + rename writes | machine | per session | none |
| `.proc/<key>` pointer (`/clear` chaining) | sessions dir | Claude process | - | per process | none |
| Audit log | `sessions/<root>.audit.jsonl`, append | root; each line has `agent_id` | team | shared, already says who | none |
| `activity.log` | project folder, hook appends, rotated at 5 MB by `mv` | folder; lines carry the session | all | shared | suspected: lines lost while two hooks rotate (S3) |
| Attachments | `.knowledge-graph/attachments/<sha256>` | content hash | all | shared | none (idempotent) |
| `registry.json` | `~/.knowledge-graph/` | project_id; read-modify-write on every `kg serve` | machine | shared | suspected lost update (S1); worktrees share one project_id |
| `config.json` | project folder, git tracked | - | - | - | the first daemon in each worktree bumps `version` 1 to 2 (same change on every branch, merges clean) |

## 3. Reproduced conflicts

All runs used real `claude -p` sessions (Sonnet) or an interactive session in a private tmux session, on scratch
repositories under `/tmp/kg-concurrency/` (`p1`, `p2` with worktree `p2-wt`, `p3`). A scratch-only logging hook
(`/tmp/kg-concurrency/tools/log-hook.sh`, via `.claude/settings.local.json`) recorded every hook input's
`session_id` and `agent_id`. Evidence is in `/tmp/kg-concurrency/evidence/`. A redeploy (`install.sh`, `pkill`,
21:13:21 local) happened after the runs of C1 to C4. It never writes the `shutdown requested via /rpc/shutdown`
line the evidence relies on, and C3 was seen again after it (`e-daemon-log.txt`).

### Proven

| # | Conflict | How reproduced | Evidence |
|---|---|---|---|
| C1 | **Consult markers are shared by a lead and its in-process subagents.** A subagent's edit clears the lead's or a sibling's marker, so an agent that just consulted is blocked. An agent that never consulted passes on another's marker. One agent's failed query opens the breaker for all. | Lead queried, then spawned two parallel subagents. All 45 hook events carried one `session_id`; the subagents added `agent_id`. The lead's Edit at 21:02:47 cleared the marker that subagent `a23b...` set at 21:02:46. Its Edit of `c.ts` at 21:02:52 was blocked ("BLOCKED: Knowledge Graph not consulted"). A replay of the real generated hooks shows all three directions. | `b-hooklog.jsonl`, `b-subagents-stream.jsonl`, `01-consult-marker-replay.txt` |
| C2 | **The anchor is shared through the root, so subagents and pane teammates move the lead's anchor and the lead's captures link to the wrong bead.** | Lead anchored `p3-wnoc392`. A subagent anchored `p3-kcu9xmx`, and the lead's next `knowledge_store` returned `anchored_issue: p3-kcu9xmx`. A teammate session (own id, `parent_id` = lead through `kg session set`, the documented adoption path; real teammates get the same `parent_id` from `--agent-id`) anchored `p3-n0x7yf1`. The daemon logged its row under the lead's id `ce75c93e`, and the lead's next store returned `anchored_issue: p3-n0x7yf1`. | `e-anchored-issue.txt`, `e-daemon-log.txt`, `e-sessions.txt`, `e1/e2/e3-*-stream.jsonl` |
| C3 | **Every session exit shuts down the shared daemon for all other sessions.** This covers normal `/exit` and the end of a headless `claude -p`, not only Ctrl+C. Claude Code stops stdio MCP servers with SIGINT, and the client's SIGINT handler (`src/client.ts:1099`) calls `/rpc/shutdown` unconditionally. | (a) three sessions in one project: B ended at 21:06:07, and the daemon logged `shutdown requested via /rpc/shutdown`, then `clients=3`, at 21:06:06.7 while A and C still ran. A's next call respawned a daemon at 21:06:36. (d) `kill -INT` of one session at 21:11:14 gave `clients=2` at 21:11:14.6; the worker respawned at 21:11:56. Interactive `/exit` at 21:10:17 also gave `shutdown requested`. Self-heal hid every break from the model, so the cost is a daemon restart (startup import, an empty client registry, a dashboard drop) for every other session, every time anyone exits. | `a-daemon-log.jsonl`, `dd-daemon-log.jsonl`, `dd-sessions.txt`, `d-interactive-exit.txt` |
| C4 | **Worktrees do not share knowledge, beads or the board until a git merge.** | `p2` (main) and `p2-wt` (feature) ran at once: two daemons, two databases, two sync folders, one project_id. Main stored a fact at 21:11:34 and the feature stored one at 21:11:37. Main's query at 21:12:41 did not return the feature fact, and each `state_projection` listed only its own folder's session. | `c-daemon-logs.txt`, `c-main-stream.jsonl`, `c-feature-stream.jsonl`, `c-worktree-config-diff.txt` |
| C5 | **`state_projection` folds a lead, its subagents and its teammates into one row.** The board cannot show who works on what. | In the same run as C2, `state_projection` listed one session (`ce75c93e`) whose focus was the teammate's. | `e3-lead-stream.jsonl` |

### Suspected, not reproduced

| # | Suspicion | What was tried | Evidence |
|---|---|---|---|
| S1 | `registry.json` lost update: `saveRegistry` truncates and rewrites with no lock, and a torn read is treated as an empty registry and saved. | 40 parallel `registerProject` calls (real dist code, scratch HOME): 40 of 40 entries survived. | `05-registry-race.txt` |
| S2 | ensureDaemon spawn race (no lock between the port-file check and the fork). | 6 parallel `ensureDaemon()` calls with no daemon: all six got the same URL. Losers die on the DB lock inside `createCore` before their first log line. **Benign**; `kg query` never spawns a daemon. | `06-ensuredaemon-race.txt`, `02-spawn-race.txt` |
| S3 | `activity.log` rotation (`mv` at 5 MB by whichever hook sees the size) may drop lines that two hooks write at the same moment. | not tested (needs 5 MB of log) | - |
| S4 | Markers outlive their session: SessionEnd was "Hook cancelled" at the end of `claude -p`, and the marker folder held 35 stale files. A `--resume` reuses the session id, so a stale `kg-consulted` lets the first edit through. | observed the cancel | `b-subagents-stderr.txt` |

Outside this spec, for whoever owns dedup: two sessions stored "Session B/C fact: the warehouse closes at 18:00"
(similarity 0.949, above the 0.88 dedup threshold). Both were kept, and the second auto-linked instead of
deduplicating. The calls were serialized, so this is not a concurrency bug (`a-B/C-stream.jsonl`).

### What the owner's model assumes vs what happens

- Pane teammates: isolated for hook markers (own `session_id`), **not** isolated for `state_*` rows. The client
  sends `session_id = currentRoot()` (`src/client.ts:419`), so a teammate's focus trail and anchor land under the
  lead's id (C2).
- In-process subagents: not isolated anywhere. The hook input has `agent_id`, but the MCP call has none: the MCP
  process is shared and the tool call carries no agent identity.
- Transport for agent_id, proven: a PreToolUse hook can rewrite a KG tool's input through
  `hookSpecificOutput.updatedInput`. The spike stored focus `lead spike [agent=lead]` for the lead and
  `sub spike [agent=a3558c40227415a2a]` for the subagent (`f-updatedinput-focus.txt`). Assumption to verify: a new
  key such as `agent_id` survives only if the client's zod schema declares it (unknown keys are stripped).

## 4. Worktrees: options

What "communicate" means for the KG, so it does not duplicate the harness:

| Need | Who provides it |
|---|---|
| live messages, hand-offs, "I am done" | Claude harness: SendMessage, task notifications, agent return values. The KG adds no mailbox. |
| durable knowledge (rules, decisions, gotchas) | KG chunks |
| shared work items, who fixes what, links between them | KG beads (refs, `blocked_by`, `issue_relate`) |
| who is working on what right now, which files they touch | KG `state_projection` (focus, edited files, open tasks per actor) |
| don't edit the same file at once | `state_projection.edited_files` as a signal; no KG locks |

| Option | How | For | Against |
|---|---|---|---|
| A. Per-branch KG (today) | each worktree has its own DB and its own sync folder on its branch | no new code; knowledge follows the code (a dropped branch drops its knowledge); sync rules stay as tested | parallel worktrees are blind to each other: duplicate beads for the same bug, no shared board; N daemons each embed the same chunks; a fresh worktree imports everything at first start |
| B. One machine-local KG for all worktrees, branch-scoped sync | one DB and one daemon keyed by the git common dir; each worktree's sync folder is exported from it, with chunks tagged by branch | live sharing, one daemon | breaks the sync model: import deletes by absence, so worktree A's files (which lack B's chunks) would delete B's chunks; the branch-to-file mapping and merges become a new, hard subsystem; one DB lock across all worktrees; highest risk |
| C. Per-worktree DB plus read-only sibling view | writes stay local (A). Reads add the siblings from `git worktree list`: beads from each sibling's `sync/chunks/*.json` on disk (no daemon needed), and the board from each running sibling daemon's `state_projection`. Results are labelled with the branch. | keeps branch correctness and the tested sync rules; answers the real parallel-work questions ("is someone already on this bug?", "who works on what?"); a sibling with no daemon has no live session (once F1 holds), so nothing is missed | knowledge chunks of an unmerged branch stay invisible to `knowledge_query` (deliberate: unmerged rules are unconfirmed); a little I/O per read |

**Recommendation: C.** Start with beads (`issue_list`, `issue_ready`, the related-beads hint of `issue_create`) and
`state_projection`. Add a `knowledge_query` fan-out later only if asked; it would need the sibling daemon and
labels showing an unmerged source.

## 5. Fixes, ordered by value

| # | Fix | Key | Fixes | Size |
|---|---|---|---|---|
| F1 | The client's SIGINT does what SIGTERM does (`disconnectAndExit`). `/rpc/shutdown` refuses while other clients are connected unless the body says `force: true`; `kg stop` sends `force`. The idle timer and the pid reaper stop an unused daemon as today. | daemon per project folder (unchanged) | C3 | S: about 10 lines plus a daemon test (two clients, SIGINT one, daemon stays) |
| F2 | Hook markers keyed by actor. One helper in `kg-lib.sh` builds the key: `kg_marker_key` = `session_id` plus `-agent_id` when the input has one. Every marker hook uses it (consulted, consult-failed, domains-checked, plan-reviewed, tool-used, code-edits, state-used). SubagentStop (its input has `agent_id`, seen in `b-hooklog.jsonl`) deletes that agent's markers; SessionEnd also removes `kg-*-<session_id>-*`. The lead's Stop nudge then counts only the lead's own edits. | actor | C1, S4 in part | S to M: `scripts/setup-hooks.sh`, raise `ARTIFACTS_HASH`, cases in `workflow-hooks-test.ts` |
| F3 | Anchor and focus trail per actor. A generated PreToolUse hook on `mcp__knowledge-graph__.*` adds `agent_id` to the tool input when the hook input has one (proven transport). `proxyTool` declares and forwards it. The daemon computes `actor = client_session_id[/agent_id]`. `state_set_context` writes the row under the actor and keeps the root in a new `root_id` column (an ALTER migration like the learning columns). `getCurrentIssue` reads by actor in store, life_store, decision_record and issue_create. Resume and `kg prime` read the actor's anchor, falling back to the root's. Tasks, plans and the goal stay root-owned. | actor; root kept for grouping | C2 (silent wrong bead links, which sync to the team as manual edges) | M: client, daemon, state-context, storage migration, prime, tests |
| F4 | `state_projection` lists one line per actor, grouped under its root (lead, then its subagents and teammates), with each actor's focus, anchor and edited files. | actor grouped by root | C5 | S after F3 |
| F5 | Worktree option C: sibling beads from disk, sibling board from running sibling daemons, labelled by branch. | git common dir lists siblings; writes stay per folder | C4 | M |
| F6 | Any RPC from an unregistered `client_session_id` registers it (no pid), so a respawned daemon knows its quiet clients and does not idle out under them. | client session id | the rest of C3 | S |
| F7 | `registry.json`: write tmp + rename, and key entries by project folder so worktrees stop overwriting each other's path. | project folder | S1 | S |

Not proposed: locks on files or beads (the board is the signal), a KG message channel (the harness has
SendMessage), or a shared DB across worktrees (option B).

Order: F1 first (the smallest change with the widest blast radius: every exit hits every other session). Then F2
(visible false blocks and silent bypasses). Then F3: it is larger, but C2 silently writes wrong bead links that
sync to teammates. F4 rides on F3, F5 is new capability, and F6 and F7 are hygiene.

## 6. Open questions for the owner

1. **Should a pane teammate keep its own anchor and focus trail instead of writing under the lead's root?** Today
   it writes under the root (C2), which conflicts with "each teammate keeps its own session isolated".
   Recommended: yes. Anchor and focus per actor; tasks, plans and the goal stay root-owned; the board groups actors
   under their root (F3, F4).
2. **For worktrees, accept option C (local writes, read-only sibling view of beads and the board) rather than one
   shared DB?** Recommended: C. B fights the delete-by-absence sync rule, and unmerged knowledge should not count
   as confirmed on other branches.
3. **Should a lead's KG consult count for the subagents it spawns?** Recommended: no. Each actor consults for
   itself (F2). One query costs little, and a subagent working from a stale lead query is exactly the drift the
   gate exists to stop.

## 7. Owner rulings (2026-12-10, decision b3a1907c)

All three questions answered as recommended:

| # | Ruling | Builds |
|---|---|---|
| 1 | Anchor and focus trail per actor (lead, each in-process subagent, each pane teammate). Tasks, plans and the goal stay root-owned. The board groups actors under their root. | F3, F4 |
| 2 | Worktrees: option C. Writes stay in each worktree's own KG; reads add a read-only, branch-labelled view of sibling beads and the sibling board. | F5 |
| 3 | Each actor consults the KG for itself; the gate key is `session_id` plus `agent_id`. | F2 |

Build order stays as in section 5: F1, F2, F3 with F4, F6, F7, F5. Each step: builder, review, full suite, deploy.
