# KG work loop: every task ends in the packet, problems are written back first

Date: 2026-12-11. Status: design, awaiting owner review. Bead: knowle-2zko3cv. Owner rulings: decision 98d5ee0a.

## 1. Requirement (owner, 2026-12-10 and 11)

1. **The output of every task is the packet**: the epic (`EPIC.md`), the output contract (`OUTPUT.md`), the
   task file (`TODO.md`) and the proof file (`EVIDENCE.md`). The validation file (`VALIDATION.md`) stays
   optional. Everything inside the KG (beads, links, decisions, goal, anchor, step beads) exists to produce
   these files.
2. **Mandatory, no off switch.** A project that uses the KG cannot turn the flow off.
3. **The files are the source of truth while working.** Whenever a problem appears the agent stops, writes it
   back into the right file, and resumes from the files. A restart re-reads all four files, keeps the done
   steps whose evidence is still valid and redoes only what the change affects (owner chose option a; not a full
   redo).
4. **One general skill**, not one skill per use case: invariants, reusable step blocks, if-then rules and a few
   common worked examples, so an agent infers which blocks fit a case nobody wrote down.
5. **A new task arriving mid-goal is classified** before anything else, and one goal equals one packet.

## 1b. The four phases (owner, 2026-12-11, decision a6a13cc1)

```
 source: Jira ticket | developer request | client request | bug found
    |
    v
 PHASE 1  human + agent          EPIC.md  --->  OUTPUT.md
          (KG retrieves earlier chunks, decisions, beads; informs the person,
           decides what the agent may decide, proposes solutions such as an
           architecture; links chunks, attachments, plans to the epic)
    |     the person agrees with both files  (the hand-off point)
    v
 PHASE 2  agent alone            TODO.md   (each task = a step bead, ordered:
                                            A before B, all under the epic bead)
 PHASE 3  agent alone            code -> tests -> EVIDENCE.md
 PHASE 4  agent alone, when      VALIDATION.md
          settings require it
    |
    v
 PHASE 5  human + agent          verify EVIDENCE.md: test together, re-test what the
                                 person doubts; each check the person makes is
                                 recorded with `kg pr evidence manual --row <ids>`
```

- The person is accountable for the whole project; the KG is the tool that supports them. The system stays lean
  (no step that does not make the result more trustworthy) and trustworthy (every claim in the four files points
  to a source, a run or a person's check).

- **No approval command** (owner, 2026-12-11, decision below in W5.7). What matters is that a person reviewed the
  epic and the output with the agent in the conversation; when the person says the two files are right, the agent
  goes on to phase 2. Nothing is run outside the conversation.
- After the hand-off the agent does not need the person, except when a problem changes the epic or the output
  (write-back, section W5.2): that sends the work back to phase 1 for those two files.
- Purpose: a developer runs many projects at once and only makes decisions.

## 2. What exists (built in PR-flow sub-projects 1-6 and W1-W4)

| Piece | Where |
|---|---|
| Packet files from templates, `kg pr new`, step beads projected from `TODO.md` | `src/pr/`, `assets/pr/templates/` |
| Epic approval by a person at a terminal, bound to a content hash (an edit voids it) | `kg pr approve`, `issue_approval` |
| Goal written from the approved epic (origin `epic`) | `src/pr/epic-goal.ts` |
| Lint rules (K2, P, I, C, B, G, X, E, T6), stale evidence when the diff changes (E1) | `src/pr/lint.ts` |
| Gate before a change is opened or pushed; hand-over gate for CI (`--packet-dir`) | `src/pr/gate.ts`, `kg-pr-gate.sh`, `docs/pr-ci-gate.md` |
| Review findings into learnings | `kg pr feedback` |
| The generator skill (order of the packet steps) | `skills/kg-pr-flow/SKILL.md` |

## 3. Gaps and fixes

### W5.1 Mandatory flow

Today the flow is off unless `.knowledge-graph/settings.json` has a `pr` section (`kg pr setup`); the gate hook
is silent without it, and neither the KG repository nor upcoz has it. Change:

- `kg init` (new project and catch-up) writes the `pr` section and installs `kg-pr-flow` with the other
  artifacts. `kg pr setup` stays as the repair command.
- `kg pr remove` is deleted. A `pr` section that is missing or carries `enabled: false` is not "off": the gate
  hook blocks the open/push command with "PR flow missing: run kg init", and `kg doctor` reports an error.
- `kg prime` prints the packet state at every session start (`kg pr status` one-liner): the active packet, or
  "no packet: open one before writing code".
- CI: each project runs `kg pr gate --packet-dir` (already built), so a person who edits without the hooks is
  still checked. For upcoz this is one CI job in the client-facing repository's pipeline, added by an MR (the KG
  never calls the host, D12).
- **No exception, hotfix included** (owner, 2026-12-11, decision 311b346c). Today's hotfix mode (`kg pr new
  --hotfix`: no epic approval, claims instead of acceptance criteria) is removed or brought into the full flow;
  an urgent fix is fast by doing the same steps quickly, never by skipping them. A draft change may still be
  opened before the packet is complete (useful for CI); marking it ready needs the full packet.

### W5.2 Write-back on every problem

Today nothing forces the write-back. Change:

- Each packet file gets a closing `Revisions` section: one dated line per change of meaning (what changed and
  why, with the evidence id or finding key that caused it). Templates and roles gain the section; the skill says
  when to add a line.
- New lint rules:
  - **W1**: a failed run in the evidence ledger newer than the task file's last change, and not referenced by a
    task line, is a violation ("explain the failure in TODO.md or re-run").
  - **W2**: a finding marked by `kg pr feedback` must be referenced by a task, an edge case or a required proof.
  - **W3**: when the epic was re-approved, `EPIC.md` `Revisions` has a line dated after the previous approval.
- Restart rule (option a) is computed, not remembered: `kg pr status --resume` lists the tasks whose evidence is
  stale (E1) or whose served items changed since they were ticked, and only those are unticked.

### W5.3 New task mid-goal

The general skill starts every incoming request with a classification; the KG supports each outcome:

| Class | Packet change | Goal |
|---|---|---|
| 1. Same scope, same acceptance | a new task line in `TODO.md` | unchanged |
| 2. Same goal, scope or acceptance changes | edit the epic and the output with the person (back to phase 1) | rewritten from the epic |
| 3. Independent, not urgent | its own bead and packet, phase 1 when the person is free | unchanged; the new bead is queued (`issue_ready`) |
| 4. Independent, urgent | its own bead and packet, full flow (a production fix too) | switched to the new epic; the current packet is paused |

New command: `kg pr switch <packet id>` makes another packet the active one and rewrites the root's goal from its
approved epic (the W3 code path), archiving the previous goal with the reason `paused for <ref>`. One goal is
always one packet.

### W5.4 One general skill

`kg-pr-flow` is rewritten and renamed `kg-work` (invoked as `/kg-work`; owner, 2026-12-11); the old name is removed
so no second skill competes with it. `kg-work` conducts the process only: at each block it loads the KG skills
(`kg-beads`, `kg-storing`, `kg-troubleshooting`, ...) and the project's own skills for the area of code (in upcoz
`clean-architecture`, `flutter-testing`, `shorebird-deploy`, ...) and never copies their knowledge. It is:

1. **Invariants**: the four files are the output and the source of truth; no code before the person has reviewed
   the epic and the output (no exception); every problem is written back before the next step; one goal is one packet.
2. **Step blocks** (each names its KG calls): Understand the input; Locate (module card, `knowledge_query`, code
   search); Classify (section W5.3); Plan (epic, output contract, task file); Do one task; Prove (evidence);
   Write back; Hand over (gate, export); Learn (`life_store`, `knowledge_validate`).
3. **If-then rules**, general: two hypotheses failed, ask the person; a file outside the bead's modules, widen
   with a reason; stale evidence, re-run; the epic or output must change, go back to phase 1 with the person; a tool or hook blocks, load
   `kg-troubleshooting` and never bypass; a new request, classify first.
**Form (owner, 2026-12-11): diagrams and steps, few words.** The skill is a workflow diagram first: one ASCII
flow of the whole loop at the top, then each block as numbered one-line steps (`do X -> tool -> done when Y`),
the if-then rules as a two-column table, the examples as block sequences (`Understand -> Locate -> ...`). No
paragraph longer than two lines; target under 150 lines in total. A test checks the line budget.

4. **Worked examples** (a few lines each, the order of blocks only): a client complaint screenshot, a bug to
   track on the team's tracker, a production hotfix, a feature from a design link, a refactor. The two early
   drafts (`bug-from-screenshot`, `track-bug` in upcoz `wt/workflow-skills`) become examples here; the worktree
   is deleted.

### W5.5 Steps drive the work (owner, 2026-12-11)

Each task line of `TODO.md` is a step bead; a done task must close its bead, because the beads after it are
blocked by it. The agent must always know which step bead it works on, which task that is, and which items of the
output contract the task serves.

Already built: `kg pr todo sync` creates one step bead per task (`<epic>/<packet>/<T-id>`); ticking the task
closes it, unticking reopens it; phase n is `blocked_by` the highest open phase below it; the epic is
`blocked_by` its open steps, so it cannot close early; every task names the items it serves (requirements, edge
cases, required proofs).

Change:

- **Anchor on the step, not only the epic.** The agent anchors (`state_set_context {current_issue: <step ref>}`)
  on the step it starts; per actor since F3, so parallel subagents each hold their own step. A capture written
  while anchored on a step links to the step and, through it, to the epic.
- **A blocked step cannot be started.** Anchoring on a step whose `blocked_by` still holds an open step is
  refused with the blocker's ref and text ("T-2.1 is blocked by T-1.3 (open): finish it or untick it first").
- **The step is visible at every edit and start.** `kg prime` and the pre-edit hook print one line: step ref,
  task text, the items it serves, and its open blockers or "ready".
- **Done means ticked, and ticked means proven.** The only way to close a step is ticking its task (the agent
  never calls `issue_close` on a step). New lint rule **W4**: a ticked task that serves a required proof needs a
  passing evidence run for that proof that is not stale.
- **Task-level order when phases are not enough**: a task line may end with `(after T-1.2)`; the step gets that
  task's bead in `blocked_by`.

### W5.6 History and links of the four files (owner, 2026-12-11)

Today: the working files live in `.knowledge-graph/state/pr/<id>/`, which is gitignored, so only the epic has a
history (it is the bead's text, synced in `sync/chunks/` with a version counter and the approval hash); the other
three files keep only their last version, and they reach git only when `pr.handover.dir` is set and the export is
committed (default: unset).

Change: the packet folder is tracked. `pr.handover.dir` gets a default (`.knowledge-graph/packets`) that cannot be
unset, and every `kg pr` command that changes a file writes it there, so each commit with `Refs: <epic>` carries
the packet as it stood. `git log -p -- <packet folder>` is the history of the four files;
`kg pr history <ref>` prints it per file (date, commit, which ids changed).

What each file links to (all already stored, now shown in one place by `kg pr links <ref>` or `issue_show`):

| File | Links to |
|---|---|
| EPIC.md | its bead; the chunks, decisions, attachments and plans linked to the bead; the ticket or request it came from (`source`); `sources.json` entries per item |
| OUTPUT.md | the epic items each requirement serves; module contracts it rests on (`arch` sources); KG rules and learnings behind edge cases |
| TODO.md | one step bead per task, ordered, under the epic bead; the OUTPUT items each task serves; the commits whose `Refs:` name the epic (and the files they touched) |
| EVIDENCE.md | the runs (command, output tail, diff hash) per required proof; the person's checks (`evidence manual`); review findings and the learnings stored from them |

### W5.7 Remove the approval command (owner, 2026-12-11)

The owner: the epic needs no approval; the external `kg pr approve` step is removed entirely. Code impact:
`kg pr approve`, the `issue_approve` RPC and the `issue_approval` checks go (lint B2, the gate's approval check);
step beads are created as soon as `TODO.md` has tasks, not after an approval; the goal is written from the
epic when the packet is opened (`kg pr new`), origin `epic`; the epic's history is its git history (W5.6), which
replaces the approval hash. Supersedes the approval parts of W5.1, W5.3 and the advisor's approver proposals.

### W5.8 Who talks to whom, and full autonomy (owner, 2026-12-11)

**The person never types a `kg` command.** The person's interface is the general skill, invoked as `/kg-work` with
a sentence ("/kg-work fix the bug in this screenshot") or triggered by its description when the person just asks for
work. Every `kg pr` command (open the packet, tick a step, record evidence, lint, gate) is run by the agent from
the skill.

**Full autonomy** ("you do it all", "tu lam het"): the flow and the files stay the same; only the reviewer of
phases 1 and 5 changes.

| Change | Why |
|---|---|
| The reviewer is a separate agent: fresh context, another model than the author (e.g. opus reviews sonnet's work) | an agent reviewing its own work confirms what it already believes |
| `VALIDATION.md` is required | with no person re-testing, the validation run is the phase 5 check (`kg pr validate` already runs another model) |
| The packet records `review: person` or `review: agent (<model>)`; prime and the hand-over show it | the person sees at once which packets no person reviewed |
| `EPIC.md` gets an "Assumptions" list: what the agent decided alone and why | the questions a person would have answered are written down for a later glance |
| **Irreversible actions still stop for the person** (owner chose option a): a production release tag, deleting data, sending anything to a client or outside the team | these cannot be undone by the next loop |

The skill picks the mode from the person's words; the agent opens the packet with the matching option.

## 4. Applying it to the work in flight

- knowle-d90xs2t (concurrency): open its packet now. F1-F4 are done and committed; the epic records F1-F7 with
  the owner's rulings, `TODO.md` ticks F1-F4 with their commits, `EVIDENCE.md` holds the suite runs. The owner
  reviews the epic and output with the agent; F6, F7, F5 continue inside the packet.
- knowle-nwzd3t9 (module awareness) and knowle-2zko3cv (this work loop): each gets its own packet; their specs are
  the input of the epics.
- Order: W5.1 and W5.4 first (they make the rest enforceable), then W5.5, then W5.2, then W5.3.

## 5. Verification

- Steps: anchoring on a blocked step is refused with the blocker's ref; ticking the blocker and syncing lets it
  through; prime and pre-edit print the step line; W4 fails a ticked task whose proof run is missing or stale;
  `(after T-1.2)` puts that step in `blocked_by`.

- `kg init` on a fresh project writes the `pr` section; deleting it makes the gate block a push and `kg doctor`
  fail; `kg pr remove` no longer exists.
- Lint tests for W1, W2, W3 (one mutation each, the existing pr-lint-test pattern).
- `kg pr switch` test: goal rewritten from the target epic, previous goal archived with its reason.
- `kg pr status --resume` test: only tasks with stale evidence or changed items are listed.
- The skill: protocol-test checks its sections and that every command it names exists.

## 6. Not in scope

A per-use-case skill library; KG calls to a git host or CI (D12); a generic engine (D17); making the validation
file mandatory (owner: optional).

## 7. Open questions for the owner

1. Settled: hotfix is not an exception (decision 311b346c).
2. Settled: no approval command at all (W5.7).

## 8. Advisor review: accepted changes (2026-12-11-kg-work-loop-review-advisor.md)

Accepted on the advisor's recommendation (the owner may overrule any line): no chore mode and no hotfix mode, a
short pre-filled template set instead (all four files, same agreement); cut the Revisions sections and W3; replace
the refusal to anchor a blocked step by a tick-time lint plus `kg pr tick T-x`; one "Problems" log in `TODO.md`
checked at `--complete` (replaces W1); drop `kg pr switch` for now; three worked examples (screenshot bug, hotfix,
feature); an epic cannot be closed while its steps are open (today `issue_close` sweeps them closed); fold step refs
to their epic wherever goal or `Refs:` compare refs; a push of new commits on a branch with no packet is blocked;
CI `kg pr gate --packet-dir` plus branch protection is the only hard gate, local hooks guide. Build order: W5.5,
W5.1 (with the template set and the hotfix-mode removal), W5.4, W5.2, W5.3.
