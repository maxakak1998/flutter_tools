---
name: kg-beads
description: "Use when about to call issue_create, issue_link or issue_close, or to anchor on a bead. Gives refs, blocked_by, the closed loop and what closing triggers. Also when the user asks what to work on next."
---

# kg beads — Issues as First-Class Graph Nodes

Durable, team-synced bug/issue tracker built INTO the knowledge graph. An issue is a `Chunk` (category `issue`) so it can link to decisions, insights, and the sessions that worked it — something a flat issue tracker cannot do. Issues sync via git (team + CI see them), have short human refs (e.g. `upcozm-a3f9`), status, priority, blocked_by, and ready-work detection.

**This replaces the external `beads` tool.** Do not create beads issues; create kg beads issues.

## The 4 modules — which one owns this content?

| The content is… | Module | Tool |
|---|---|---|
| Something that must be DONE (bug, ticket, task with an owner) | **kg beads** | `issue_create` |
| Where I am right now / resume state | **kg memory** | `state_*` |
| A business rule / domain truth | **kg chunks** | `knowledge_store` |
| A coding gotcha / reusable technique | **kg chunks** | `life_store` |
| A design decision + rationale | **kg chunks** | `decision_record` |

Litmus: **issue = "must DO"; memory = "where am I"; chunk = "what I KNOW/DECIDED".** A TODO does NOT go in `state_*` (it vanishes, team can't see it) — it is an issue. "Currently fixing X" is NOT an issue (backlog rot) — it is `state_set_context`.

## The closed loop (the whole point)

```
1. issue_create {title, priority}           → durable issue, ref upcozm-a3f9
2. state_set_context {current_issue: "upcozm-a3f9"}   → anchor this session to it
3. work → decision_record (with `work: ["<bead ref>"]` or `work: ["none"]`) / knowledge_store / life_store
        → each chunk AUTO-LINKS back to upcozm-a3f9 (because the session is anchored)
4. issue_close upcozm-a3f9                  → closed, but the graph is kept
5. later:  issue_show upcozm-a3f9           → the bug + why we fixed it + what we learned + who
```

The anchor (`current_issue`) is the thread stitching memory + chunks back to the issue. Without it, decisions written while working are ORPHANED — `issue_orphans` surfaces them so you can `issue_link` them after the fact.

## Autonomous rules

| WHEN | DO |
|---|---|
| A request for work (bug, feature, fix, ticket) | `issue_create` through the `kg-work` skill: every work request gets a bead and a packet |
| The user asks to track something else | `issue_create` on request/confirmation, never speculative "resolve later" |
| You start working an issue | `state_set_context {current_issue: <ref>}` — anchor so chunks auto-link |
| You commit to a fix decision while working | `decision_record {..., work: ["<bead ref>"] or ["none"]}` (auto-links to the anchored issue) |
| You make a git commit while working an issue | End the message with the trailer `Refs: <ref>` (several issues: `Refs: upcozm-a, upcozm-b`). A ref in the body text does not count. `kg prime` reminds you with `Commits on this branch end with: Refs: <ref>` |
| Status changes (start/block) | `issue_update {status}` — update in place, do NOT create a new issue |
| Work is done | `issue_close <ref>` — dedicated close verb (not issue_update) |
| A close with no proof here (`no_packet_reason`) | only with the person's own consent: end your message to the person with the line `Close without proof: <ref>?` and close after they answer yes (or after they write `close <short ref>`); an umbrella bead with no packet closes through its done beads in `blocked_by`, with the same question |
| "What can I pick up?" | `issue_ready` (open issues with no open blockers) |
| "What have we forgotten?" | `issue_stale` (open issues untouched > N days) |
| A decision/insight wasn't linked to its issue | `issue_orphans` → `issue_link` |
| You find a fault in a tool while the person keeps a findings list | Add one numbered item to the list's bead: `<n>. <what goes wrong>. Cause: <path>:<line> \| unproven (<what is known>). Direction: <next step>.`, with `kg change bead write <ref> --file F --version N`. Which bead: the open bead the person named; none named: the only open bead whose title is the list name and a colon; several open and none named: ask; none open and the person asked for a list: `kg change bead write --new --file F`; none open and nobody asked: ask whether to create one. A notes file outside the KG is not the place |

The end of a commit message is one paragraph: the `Refs:` line directly above `Co-Authored-By:`, no blank line between them, nothing after them (git reads trailers only from the last paragraph):

```
Refs: <bead ref>
Co-Authored-By: Claude <noreply@anthropic.com>
```

**Anti-graveyard:** the old beads tracker rotted into 200 unresolved issues because AI created them speculatively. Do NOT repeat that: outside a work request (`kg-work`), create issues only when the user wants one tracked. A step bead is never closed or edited by hand: closing an Epic is refused while its steps are open (tick the task, `kg change todo sync`, or `kg change abandon`, which needs the person's consent: the line `Drop and close without proof: <ref>?`). Use `issue_stale` to catch backlog nobody returned to, and close aggressively.

## Answering the classic questions
- "What bugs are open?" → `issue_list`
- "What's ready to work / not blocked?" → `issue_ready`
- "What's blocked?" → `issue_list {status: blocked}`
- "What did we decide about this bug?" → `issue_show <ref>` (linked decisions)
- "What have we abandoned?" → `issue_stale`

## Rules that matter
- `blocked_by` holds **issue_refs** (the short IDs), never internal chunk ids — refs are stable across git sync, chunk UUIDs are re-minted per machine.
- Closing an issue HIDES it from default lists but PRESERVES the whole linked graph — the knowledge survives.
- Two similar bug titles = two issues (dedup is bypassed for issues, on purpose).
