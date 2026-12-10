# KG concurrency plan: F2, F3+F4, F6, F7, F5

Spec: docs/superpowers/specs/2026-12-10-kg-concurrency-design.md (owner-approved). Bead knowle-d90xs2t. F1 is built
separately (SIGINT only disconnects; /rpc/shutdown refuses with other clients unless force; kg stop forces). One
builder per fix; every builder brief: "load skill andrej-karpathy-skills:karpathy-guidelines first". Each fix ends
with `bash install.sh` (kills the stale daemon).

## Spec claims the code contradicts (settle before building)

1. F3 lists issue_create as an anchor reader. It is not. getCurrentIssue is called in store (daemon.ts:578),
   life_store (704), decision_record (750), issue_close (878), issue_related (958). Plan: change those five;
   issue_create is untouched.
2. F3 key `actor = client_session_id[/agent_id]` breaks /clear continuity: a /clear successor has a new client id
   and would lose the lead's anchor. Plan: actor base = own session id when the dictionary record has parent_id (a
   teammate), else resolveRoot (the lead line, /clear chain included); plus `/agent_id` for a subagent. The lead's
   actor equals the root, so legacy rows and lead behaviour do not change.
3. F3 transport: the spike returned permissionDecision "allow", which would auto-approve every KG call. The
   production hook must omit permissionDecision (Claude Code docs: updatedInput still applies through normal
   permission evaluation). Residual risk: in auto mode Claude Code may deny one changed call; the retry runs
   without agent_id and falls back to the root (today's behaviour).
4. F6 "(no pid)": reapDeadSessions never drops pid-less entries, so a CLI call (kg prime) or an F5 sibling call
   would keep a daemon alive forever. Plan: register only when the RPC carries a live client_pid.
5. F7 "worktrees overwrite each other's path": registerProject runs only from initProject and updateLastAccessed
   never writes a path. The real gap: a worktree is never in the registry. The atomic write stands.
6. Side find, fixed in F4: projection.ts edited_files includes `current_issue:<ref>` markers (extractFileRefs
   filters only `blocked_by:`).

## Version rule

Only scripts/setup-hooks.sh (an artifact) changes. Team-onboarding E2 compares with the merge-base with origin/main.
- F2: raise KG_FORMAT 2 -> 3 and set ARTIFACTS_HASH.
- F3: only reset ARTIFACTS_HASH (raise KG_FORMAT again only if F2 was merged to main before F3).
- F4, F5, F6, F7: no artifact change. The SessionState column is local, never synced: no format raise.

## F2: hook markers keyed by actor (C1, part of S4)

Evidence: b-hooklog.jsonl. PreToolUse/PostToolUse of subagents carry agent_id; SubagentStop carries agent_id and
fires twice per agent (the learning nudge makes it continue); the lead's events have agent_id null. SessionEnd was
never logged (cancelled at the end of claude -p). Markers today: $TMPDIR/claude-kg-hooks-<uid>/kg-<name>-<session_id>.

Marker writers / readers today:
- consulted: kg-mark-consulted.sh, kg-mark-consulted-bash.sh / read kg-require-consult-before-edit.sh, removed
  kg-clear-consulted-after-edit.sh
- consult-failed: kg-tool-failure.sh (2 places) / kg-require-consult-before-edit.sh
- domains-checked: kg-mark-domains-checked.sh / kg-require-domain-check.sh
- plan-reviewed: kg-collect-plan-findings.sh / kg-clear-plan-reviewed-after-exit.sh
- tool-used, code-edits, state-used: kg-mark-tool-used.sh, kg-track-code-edits.sh, kg-mark-state-used.sh / Stop
  (kg-learning-capture-check.sh)
- all: removed by kg-session-end-cleanup.sh

Stop counts edits as `wc -l kg-code-edits-<sid>`; every subagent's edits land in that same file today.

Change (scripts/setup-hooks.sh):
1. kg-lib.sh gets kg_marker_key: one jq call
   `(.session_id//"") as $s | if $s=="" then "" elif (.agent_id//"")!="" then "\($s)-\(.agent_id)" else $s end`;
   prints S or S-A; returns 1 when empty.
2. The 14 scripts above source kg-lib.sh and use KEY=$(kg_marker_key "$INPUT") in marker paths instead of
   SESSION_ID. Empty key or missing lib keeps today's fail-open path. Stop has no agent_id, so it reads the lead's
   files only (counts the lead's own edits).
3. kg-session-end-cleanup.sh handles three events:
   - SubagentStop with agent_id: rm the 7 kg-<name>-S-A files (deleting on both fires is harmless; life_store and
     decision_record are not gated).
   - SessionEnd: today's list plus `rm -f "$DIR"/kg-*-"$SID"-*` (one readdir).
   - SessionStart with .source startup|resume: same as SessionEnd (S4 --resume fix; compact untouched).
4. add_hook SubagentStop "" ...cleanup.sh and add_hook SessionStart "" ...cleanup.sh; add both to
   scripts/remove-hooks.sh; update the summary echo.
5. KG_FORMAT 3 + ARTIFACTS_HASH.

Cut: activity.log lines carry no agent_id, so Stop's research count still includes subagent calls.

Tests: new partActor in scripts/workflow-hooks-test.ts:
- a) kg_marker_key on {}, {session_id:S}, {session_id:S,agent_id:A} -> nothing, S, S-A
- b) lead consulted, subagent A edits -> A blocked (exit 2)
- c) A consults -> A's edit allowed; lead without its own consult blocked
- d) A's clear-after-edit removes only kg-consulted-S-A
- e) A's failed query opens the breaker for A only
- f) A's tracked edit goes to code-edits-S-A; Stop counts 0 lead edits
- g) SubagentStop(A) removes only *-S-A
- h) SessionEnd(S) removes S and S-*, keeps another session T
- i) SessionStart(resume) clears S

Also replay /tmp/kg-concurrency/evidence/01-consult-marker-replay.txt (must not reproduce) and extend
partRegistrations.

Docs: CLAUDE.md hook rows, docs/claude-interaction.md; run sync-docs.

Verify: npm run build; npx tsx scripts/workflow-hooks-test.ts; npx tsx scripts/team-onboarding-test.ts;
npx tsx scripts/artifacts-test.ts; npx tsx scripts/protocol-test.ts

## F3: anchor and focus trail per actor (C2)

Transport: new generated hook kg-tag-actor.sh, PreToolUse, matcher
`mcp__knowledge-graph__(state_set_context|state_get_context|state_checkpoint|knowledge_store|life_store|decision_record|issue_close|issue_related|state_projection)`:
- hook input has agent_id: print {hookSpecificOutput:{hookEventName:"PreToolUse", updatedInput:(.tool_input + {agent_id})}}
  with no permissionDecision;
- tool_input already has agent_id (a forged one from the lead): print updatedInput without it;
- else exit 0, no output.

Add to remove-hooks.sh. Reset ARTIFACTS_HASH.

Client (src/client.ts):
1. MCP SDK objectFromShape = z.object (strips unknown keys), so proxyTool and clientTool add
   `agent_id: z.string().optional().describe('Set by the KG hook for a subagent; never pass it')` to every schema.
2. currentActor(agentId?) = actorBase(sessionId) + (agentId ? '/'+agentId : '').
3. proxyTool sends actor_id: currentActor(params.agent_id); session_id stays the root.
4. Optional proxyTool arg defaultSession:'actor', used only by state_get_context (its default session becomes the
   actor).
5. issue_related (around line 934) adds actor_id.

src/session-store.ts: actorBase(id, dir) = readSession(id)?.parent_id ? id : resolveRoot(id); fail-open to root.

src/tools/state-context.ts:
1. Pure currentIssueMarker(rows): string | null | undefined (undefined = no marker, null = explicit clear);
   currentIssueFromRows keeps its contract on top.
2. resolveAnchor(storage, actor, root, projectId) -> {ref, owner}: actor's own marker; fall back to the root's only
   when the actor's is undefined and actor !== root. An explicit clear blocks the fallback.
3. handleStateSetContext takes rootId and stores it.

src/daemon.ts:
1. actor = params.actor_id || params.session_id || '' (old clients and CLI fall back to root = today).
2. The five anchor readers use resolveAnchor(...).ref; issue_close clears under owner.
3. state_set_context writes under actor with root_id = params.session_id; opportunistic compaction keyed by actor.
4. state_get_context falls back to root rows when the actor has none.
5. handleStateCheckpoint gets contextSessionId = actor for context rows; tasks/plans by root.

Storage: SessionStateRow.root_id?: string (readers use root_id || session_id).
- Kuzu: ALTER TABLE SessionState ADD root_id STRING DEFAULT '' (same guarded pattern as the Chunk ALTERs), plus
  CREATE and rowToSessionState.
- Surreal: DEFINE FIELD IF NOT EXISTS root_id ON session_state TYPE string DEFAULT '', plus CREATE CONTENT and row
  mapping.

src/cli.ts prime: fetchDaemonCurrentIssue reads actorBase(sid) first; if undefined and actor base != root, reads
root.

src/goal-store.ts: goalMismatchLine('prime') drops "(a subagent or teammate may have moved the shared anchor)".

Goal stays root-owned unchanged: kg goal on-anchor still checks isNonRootCaller(sessionId, hook.agent_id), so a
subagent's anchor never touches the goal. Tasks, plans, goal files stay root-keyed.

Tests: new scripts/actor-state-test.ts.
- Part A (source, temp KuzuDB, temp KG_SESSIONS_DIR): actorBase for lead, /clear successor (-> root), teammate
  (-> own id); currentIssueMarker three states; resolveAnchor own / fallback / clear blocks fallback; reopen DB
  twice (idempotent migration); argument `surreal` runs the same on SurrealDB.
- Part B (dist daemon + fake-ollama, C2 replay): lead L anchors b1; subagent L/A anchors b2; lead store ->
  anchored_issue b1, A store -> b2; teammate T anchors b3, lead still b1; A closes b2 -> only A's anchor clears;
  RPC without actor_id -> root behaviour.
- Part C: kg-tag-actor.sh on the three inputs, no permissionDecision in output; tools/call state_set_context with
  agent_id through the MCP stdio client (links-cli-test Part B pattern), daemon row session_id = L/A.
- goal-test: subagent on-anchor changes no goal; prime mismatch text. links-format-test Part B: prime Refs uses the
  teammate's own anchor, else the lead's.

Docs: CLAUDE.md session-state and goal sections, docs/tools.md, docs/storage.md.

Verify: npm run build; npx tsx scripts/actor-state-test.ts; npx tsx scripts/actor-state-test.ts surreal;
npx tsx scripts/goal-test.ts; npx tsx scripts/links-format-test.ts; npx tsx scripts/links-anchor-test.ts;
npx tsx scripts/workflow-hooks-test.ts; npx tsx scripts/team-onboarding-test.ts; npx tsx scripts/regression-test.ts

## F4: board per actor grouped by root (C5), after F3

src/engine/projection.ts:
1. ProjectionSessionFocus adds root_id; kind (lead when actor == root, subagent when it contains '/', else
   teammate); anchor (currentIssueMarker over that actor's rows).
2. extractFileRefs also drops current_issue:.
3. Sort by root; inside a root the lead first, then newest.
4. Markdown: one "### <root8>" block per root, lines "- lead|subagent <a>|teammate <id8> — focus (anchor: ref)";
   at most 5 subagents per root in markdown (JSON keeps all).
5. Tasks unchanged.

Tests: actor-state-test Part D: C5 replay -> three actors under one root, each with its own anchor, no marker in
edited_files.

Verify: same as F3.

## F6: an RPC registers its client (rest of C3)

1. Client: callRpc sends {...params, client_pid: process.pid}.
2. Daemon dispatchRpc: when client_session_id is not tracked and client_pid is a positive integer with isPidAlive ->
   set the entry, resetIdleTimer(), log "registered client <id> from RPC".
3. CLI and F5 sibling calls send no pid, so they never register.

Tests (scripts/daemon-integration-test.ts, KG_IDLE_TIMEOUT_MS=1500, KG_SESSION_REAP_MS=500):
- a) RPC with the test's own pid, no connect -> /health clients 1
- b) RPC with no pid -> not registered
- c) RPC with a dead pid -> not registered
- d) register with a child process's pid, kill the child -> reaped, then the daemon exits idle

Verify: npm run build; npx tsx scripts/daemon-integration-test.ts; npx tsx scripts/sync-idle-daemon-test.ts

Docs: CLAUDE.md "Client tracking" bullet.

## F7: registry atomic and keyed by folder (S1)

src/project.ts:
1. Registry path computed at call time: KG_REGISTRY_PATH, else ~/.knowledge-graph/registry.json.
2. saveRegistry writes tmp, then rename.
3. Version 2 keys entries by resolved folder, each holding project_id; loadRegistry migrates v1 by re-keying on
   entry.path.
4. registerProject and updateLastAccessed(project: ProjectInfo) upsert by projectDir; update the 3 calls in cli.ts
   (952, 1068, 3179).
5. resolveProjectById returns the first entry with that project_id.
6. runStatus dedup stays.

Tests: new scripts/registry-test.ts (temp KG_REGISTRY_PATH): v1 -> v2 migration; two folders with one project_id
keep two entries; 40 parallel child-process upserts all survive; no .tmp left.

Verify: npm run build; npx tsx scripts/registry-test.ts; npx tsx scripts/init-gitignore-test.ts;
npx tsx scripts/project-root-test.ts

## F5: read-only sibling worktree view (C4, option C)

New src/worktrees.ts (no printing):
1. listSiblings(projectDir): git rev-parse --show-toplevel, then git worktree list --porcelain (spawnSync, timeout
   links.git_timeout_ms). For each other worktree: kgDir = <wt>/<relative(ownTop, projectDir)>/.knowledge-graph,
   kept only when discoverProject finds the KG there; branch from the "branch refs/heads/..." line, else "detached".
2. siblingBeads(sib, localByRef, includeClosed): briefsFromSync(kgDir) (src/links/bead-links.ts); keep non-closed
   beads whose ref is absent locally or whose status differs; max 50 per sibling.
3. siblingBoard(sib, sessionId): only when daemon.port exists and /health says ok; POST /rpc state_projection with
   {client_session_id} and NO client_pid (F6 does not register it); timeout 1500 ms.

Client: these tools become clientTool wrappers; daemon RPCs unchanged (git never runs under the RPC mutex).
- issue_list, issue_ready: keep the bare array; append sibling entries {issue_ref, title, status, sibling:{branch,
  path}}. Description: "entries with sibling live in another worktree, read only: someone on that branch holds
  them; do not anchor them here".
- state_projection: adds siblings:[{branch, path, sessions, open_tasks}] and a markdown block "## Other worktrees",
  every line prefixed [branch]. A sibling with no daemon is omitted (no live session once F1 holds).
- issue_create: client sends sibling_beads (sibling-only open beads, max 20); the daemon scores each title's
  embedding (cached) against the new bead's with links.meaning_floor and returns
  sibling_related_beads:[{ref, title, branch, score}]. Cut this first if time is short.

Cut: knowledge_query fan-out; issue_show / issue_related on sibling refs; CLI views; sibling blocked_by and
priority; starting a sibling daemon; any cache.

Tests: new scripts/worktree-siblings-test.ts (scratch repo + git worktree add):
- A) listSiblings, incl. a KG in a subfolder and a detached HEAD
- B) siblingBeads rules: absent locally, status differs, closed excluded
- C) two temp dist daemons + fake-ollama: main's state_projection shows the feature session labelled "feature"; no
  sibling daemon -> no block; the sibling call registers no client on the sibling (F6)
- D) issue_create returns a sibling_related_beads hit above the floor

Docs: CLAUDE.md (new "Worktree sibling view" paragraph, tool rows), docs/tools.md.

Verify: npm run build; npx tsx scripts/worktree-siblings-test.ts; npx tsx scripts/links-cli-test.ts;
npx tsx scripts/regression-test.ts

## Critical files

scripts/setup-hooks.sh, src/client.ts, src/daemon.ts, src/tools/state-context.ts, src/engine/projection.ts
