---
name: kg-work
description: Use when the person asks for any work (a bug, a feature, a fix, a screenshot, a ticket, a client request), types /kg-work, or sends a new request in the middle of a goal.
---

# kg-work: every task ends in the packet

```
request -> 1 Understand -> 2 Locate -> 3 Classify -> 4 Plan -> person reviews the Epic and the output contract in chat
        -> per task [ 5 Do + commit -> 6 Prove -> 7 Tick + commit ] -> 9 Hand over -> 10 Learn
        any problem, at any block -> 8 Write back first, then resume
```

## Invariants

- The four files (the Epic, the output contract, the task file, the proof file) are the output and the source of truth.
- No code before the person has reviewed the Epic and the output contract with you in chat. No exception.
- Every problem is written back into its file before the next step. One goal is one packet.
- Irreversible actions (a production tag, deleting data, sending anything outside the team) stop for the person.
- The agent runs every `kg` command. Never ask the person to run one; propose bead links with `issue_relate`.

## Blocks

Each block: do X -> tool -> done when Y. Load the named KG skill, then list `.claude/skills/` and load the project
skills whose description fits the area of code. Never copy their rules here.

1. **Understand**: read the ticket, screenshot or message -> `knowledge_query`, skill `kg-exploring` -> done when you can state the ask in one sentence.
2. **Locate**: `kg pr modules --paths <paths>`, `knowledge_query`, code search -> done when you know the files and the rules that hold there.
3. **Classify**: the table below, skill `kg-beads` -> done when the request is one of the four classes.
4. **Plan**: `git switch -c <slug>` from the target branch; draft the Epic in `/tmp/<slug>-epic.md`, `kg pr epic check --file /tmp/<slug>-epic.md`; the person reviews it.
   Then `issue_create {description: <the Epic>}`, `kg pr new <slug> --bead <ref>`, write the output contract and the task file, `kg pr lint`; the person reviews the output contract -> done when lint is clean and the person said yes.
5. **Do one task**: `state_set_context {current_issue: <bead>/<packet>/<T-id>}` (the ref after `Next ready step:` in `kg pr status`), skill `kg-session-state`, edit, commit the code with `Refs:` -> done when the change works and is committed.
6. **Prove**: on a clean tree, `kg pr evidence run --row <ids> -- <test command>`, then `kg pr evidence sync` -> done when the run passes and the row is proven.
7. **Tick and commit**: `kg pr tick T-x`, then run the line it prints (commits the packet mirror as `T-x done: <text>`, with `Refs:`) -> done when that commit exists.
8. **Write back**: stop, put the problem in the file it belongs to, `kg pr lint` -> done when lint is clean.
   A change to the Epic or the output contract goes back to the person (`issue_update` for the Epic).
9. **Hand over**: `kg pr lint --complete`, `kg pr gate`, push, open the change (`glab`, `gh`), `kg pr export --url <address>`, commit the folder it names, push again -> done when the gate passes. Merge only when every task is ticked and the proof file is complete.
10. **Learn**: `life_store` (skill `kg-life-knowledge`), `knowledge_validate` (skill `kg-lifecycle`), `issue_close` -> done when the bead is closed.

Work-in-progress commits inside a task are fine. The tick commit is the "task done" commit.

## Also

- Sources: record each item's source in `sources.json`; a stored chunk is a rule only if trusted (`pr.grounding.min_confidence`).
- An empty or unreachable KG: `kg pr new ... --grounding empty|unavailable`.
- A small fix: `kg pr templates show --short`, then `kg pr new ... --short`.
- A review file comes back: `kg pr feedback <file>`, then store each finding with `life_store`.

## If-then

| If | Then |
|---|---|
| two hypotheses failed | ask the person |
| a file outside the bead's modules | widen the scope and write the reason in the task file |
| proof is stale (the code changed after the run) | commit, run block 6 again |
| the Epic or the output contract must change | stop, back to the person, `issue_update` |
| a tool or hook blocks | load `kg-troubleshooting`, never bypass |
| the hook blocks a code commit | no packet: open it (`kg pr new`); packet unfilled: fill it, `kg pr lint` |
| `kg pr tick` refuses (no proof, or an earlier task is open) | prove or finish the earlier task, tick again |
| a step bead looks wrong | edit the task file, `kg pr todo sync`; `kg pr abandon --reason TEXT` drops the packet; never `issue_*` on a step |
| a check that needs eyes | capture a screen recording or screenshots with the project's simulator or browser skill; list them in the hand-over note (media evidence command: next unit) |
| a new request | block 3 first |

## Classify

| Class | Do |
|---|---|
| 1. same scope, same acceptance | add a task line to the task file; the goal stays |
| 2. same goal, scope or acceptance changes | edit the Epic and the output contract with the person; the goal follows the Epic |
| 3. independent, not urgent | `issue_create` its own bead; it waits in `issue_ready`; the goal stays |
| 4. independent, urgent | commit work-in-progress or stash, `goal_clear`, new branch, `kg pr new` on the new bead; the old packet stays as it is |

## Examples

- **Screenshot bug**: Understand (read the image) -> Locate -> Classify -> Plan -> [Do -> Prove -> Tick] -> Hand over -> Learn.
- **Production hotfix**: Understand -> Locate -> Classify (class 4 if mid-goal) -> Plan with `kg pr new <slug> --bead <ref> --short` -> Do -> Prove -> Tick -> Hand over -> Learn. The production tag stops for the person.
- **Feature from a design link**: Understand (the design) -> Locate -> Plan (tasks ordered with `(after T-x)`) -> [Do -> Prove -> Tick] per task -> Hand over -> Learn.

History of the four files: `git log -p -- .knowledge-graph/packets/<id>`
