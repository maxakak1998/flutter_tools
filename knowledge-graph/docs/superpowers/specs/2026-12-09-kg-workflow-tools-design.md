# KG workflow tools: one standard protocol and proactive use of the KG (D21, D22), design (2026-12-09)

Round-1 review applied 2026-12-09 (rulings WT-1..WT-14 in 2026-12-09-kg-workflow-tools-review-round1.md)

Status: reviewed once, corrected in place, ready for an implementation plan; no code exists. Written
without the owner (away): the choices taken for him are section 11. Inputs: the architecture file
(D1-D22), the APPROVED `2026-12-09-ai-pr-flow-design.md` ("PR design") and `2026-12-09-kg-links-design.md`
("links design"), `2026-12-09-kg-team-readiness-design.md` (the installer, 3A.4), the KG `CLAUDE.md`, and
the working tree of `feat/kg-goal-session-prime`. Links L1 was being built in the same tree (36 lines added
to `src/cli.ts`): `src/cli.ts` lines below are read after it, so the brief's `:1714` and `:2125` are
`:1744` and `:2161`.

Words. **Bead** = a KG issue (a chunk with a non-empty `issue_ref`). **Anchor** = the session's
`current_issue`. **Root session** = the session a goal and the session-state rows are keyed by (KG
`CLAUDE.md`, Session Dictionary). **Non-root caller** = a hook input that carries `agent_id` (an
in-process subagent: its hooks carry the PARENT's `session_id` plus its own `agent_id`), or a session whose
dictionary record has `parent_id` (a pane teammate). **mech 1 / mech 2 / mech 3** = the three mechanisms of
section 3.

## 1. The design in brief

- **One standard protocol, carried by a rule, not by skills (D22, section 3A).** Every project with a KG
  gets `.claude/rules/knowledge-graph.md`, always loaded by Claude Code: a table of moments (start of a
  task, before an edit, while working, finishing a unit, end of session) with the exact tool per row, and
  one line per skill saying when to load it. It names only tools and params registered when it ships;
  each later sub-project adds its own rows. Hooks enforce the rows that must not be skipped; `kg prime`
  and `kg context` inject only state-dependent next steps (the static rules prime injects today move into
  the rule); skills say HOW, on demand. The 8 KG skills move to the flat layout Claude Code discovers
  (today they are installed nested and none can trigger) and get descriptions written around moments in
  the work, with bodies that hold what the descriptions promise. `kg init` installs it all; the installer
  is the team-readiness design's (3A.4).
- **Root cause of D21, found first.** The ExitPlanMode nudge (the one that tells the agent to refresh the
  goal), the SubagentStop nudge and the Stop nudge write to stderr and exit 0 (`scripts/setup-hooks.sh:
  1005-1018`, `:1025-1035`, `:266-376`); Claude Code never shows the model that stderr (hooks reference,
  "Exit code 0"). Part of what the owner saw is a delivery bug, not reluctance. W1 fixes the delivery.
- **The goal gets a lifecycle the harness runs** (5). A goal records its bead and its origin (`agent`,
  `manual` or `epic`; never a claim about a person). Anchoring a bead without a goal puts the ready
  `goal_set` call in front of the agent, and the agent makes it without asking (mech 2, WT-11); every
  injection labels it "set by agent, unverified". Closing the bead ends the goal (hook, mech 1). Anchoring
  another bead never ends a goal, it prints a mismatch line. Only the root session sets, replaces or
  clears its goal; a subagent's or teammate's attempt is refused with a visible line. An Epic a person
  approved becomes the goal, labelled with the approver (mech 1, W3). New tool `goal_clear`.
- **A bead's files are derived, nothing is stored** (6): the files touched by the commits whose `Refs:`
  trailer names the bead (the trailer habit shipped in links L1; the git reading is links L2's).
  `issue_show` and the prime block print them as a `Files:` line. Images stay attachments; packet files
  stay local (D3).
- **Coverage** (4): each of the 45 tools (44, plus `goal_clear`) has a row: 16 already placed by the
  approved designs, 12 placed here, 17 out of the workflow with a reason; CLI and hook tables.
- **Five sub-projects** (10), built in the order W1, W0, W2, W3, W4. W1 needs only links L1 (landed); W0
  ships with the team-readiness installer; W2 follows links L2; W3 and W4 follow PR sub-projects.

## 2. What exists today (checked in the code)

| # | Fact | Where |
|---|---|---|
| F1 | Three nudge hooks print to stderr and exit 0: ExitPlanMode (`state_save_plan`, `decision_record`, `state_task_upsert`, refresh the goal), SubagentStop (harvest learnings), Stop (checkpoint, capture). Claude never sees stderr of an exit-0 hook; to reach the model a hook returns `hookSpecificOutput.additionalContext` (PostToolUse, Stop, SubagentStop) or exits 2 | `scripts/setup-hooks.sh:1005-1018`, `:1025-1035`, `:266-376`; registered at `:1212`, `:1271`, `:1268`; hooks reference (section 13) |
| F2 | The Stop hook guards loops with an environment variable `KG_STOP_HOOK_ACTIVE` that Claude Code never sets; the documented guard is the input field `stop_hook_active` | `scripts/setup-hooks.sh:275`; hooks reference, "Stop input" |
| F3 | Hooks that do reach the model exist and use the right channel: `kg goal pre-edit` (PreToolUse `additionalContext`) and `kg-tool-failure.sh` (PostToolUseFailure `additionalContext`) | `src/cli.ts:2112-2137`; `scripts/setup-hooks.sh:692-743` |
| F4 | `goal_set` says: call it ONLY after the user confirms, never speculatively | `src/client.ts:624-634` |
| F5 | `kg prime` with no goal only says "propose it and call goal_set after the user confirms" | `src/cli.ts:1743-1745` |
| F6 | No `goal_clear` tool; `kg goal clear` deletes the goal file of the root session | `src/cli.ts:2161-2166`; `src/goal-store.ts:115-128` |
| F7 | A goal is `{goal, done_criteria, non_goals, session_id, set_at}`: no link to a bead, no origin | `src/goal-store.ts:37-43`, `:100-112` |
| F8 | Goals are files keyed by the ROOT session (`state/goals/<root>.json`); `kg goal bind` (PostToolUse on `goal_set`) writes them with `rootOf(session_id)` and checks nothing about the caller, so a subagent's `goal_set` overwrites the lead's goal; `kg goal set` takes the session id from `--session` or `CLAUDE_CODE_SESSION_ID`, so an agent can reach it through Bash | `src/goal-store.ts:76-83`; `src/cli.ts:2091-2110`, `:2142-2146`; `scripts/setup-hooks.sh:1223` |
| F9 | `issue_close` does not touch the goal, but it already clears the session's anchor when it pointed at the closed bead: a precedent for mech 1 | `src/daemon.ts:785-799` |
| F10 | Daemon answers already carry mech-2 lines: `issue_create` returns `next_step` naming the anchor call; a store without an anchor returns a warning naming `state_set_context` | `src/tools/issue.ts:284-290`; `src/daemon.ts:526-544`, `:696-705` |
| F11 | The anchor lives in session-state rows keyed by the root (`current_issue:<ref>` in `refs`), so a lead and its teammates share it; L1 added `currentIssueFromRows` and a prime fetcher `fetchDaemonCurrentIssue`, which reads a running daemon only: prime never starts the daemon | `src/tools/state-context.ts:35-72`; `src/client.ts:389-395`; `src/cli.ts:1478-1504` (L1, landed in f285fe2) |
| F12 | `state_checkpoint` persists nothing ("a read-only snapshot fold"); a later session reads back the append-only `state_set_context` trail, tasks and plans | `src/tools/state-checkpoint.ts:185-196` |
| F13 | `state_save_plan` clones the file to `<kg>/state/plans/<project>/<session>/` (git-ignored) and records a SessionState row (not synced): a saved plan is local to one machine | `src/tools/state-plan.ts:90-131` |
| F14 | `attachment_add` does NOT refuse other files: an unknown type is copied as `<sha256>.bin`, mime `application/octet-stream` (a Markdown file was stored that way in a temp folder, section 13). `ALLOWED_EXT` only decides the recognised types | `src/tools/attachment.ts:35`, `:80-91` |
| F15 | `issue_show` returns the bead, its 1-hop neighbours and its attachments | `src/tools/issue.ts:419-459` |
| F16 | The Epic template declares keyed sections `goal` and `out_of_scope` and the role `acceptance_criteria` | PR design 6.4, `EPIC.roles.json` (spec lines 651, 657, 658) |
| F17 | `kg setup-skills` installs the 8 skills NESTED (`.claude/skills/knowledge-graph/<name>/SKILL.md`); Claude Code discovers only `.claude/skills/<name>/SKILL.md`, so none can trigger (`Skill("kg-session-state")` answers "Unknown skill", verified by the lead); upcoz-mobile works a little only through a hand-written, committed hub `.claude/skills/knowledge-graph/SKILL.md`. `kg doctor` checks the same nested path, so it reports the broken layout as "8/8 installed" | `src/cli.ts:2332-2381` (`EXPECTED_SKILLS`, `runSetupSkills`), `:534-574` (doctor); skills docs, "Choose where skills load" |
| F18 | Six of the 8 descriptions are built around user phrases (`'store this rule'`, `'confirm this'`, `'file a bug'`); only `kg-session-state` and `kg-life-knowledge` name moments in the work | `description:` of each `.claude/skills/knowledge-graph/*/SKILL.md` |
| F19 | `kg prime` injects static rules every session: a header per source (READ / ANCHOR / CAPTURE at startup, a re-query checklist at compact, a re-anchor checklist at resume) and a "KG rules (short)" block naming the nested skill path | `src/cli.ts:1750-1786`, `:1324-1330`, `:1805` |
| F20 | No project has a KG rule file; Claude Code loads every `.claude/rules/*.md` at session start, also from parent folders, and one with `paths:` frontmatter only with matching files | memory docs "Path-specific rules"; claude-directory docs |
| F21 | Three loose ends: `life_store` is not auto-linked to the anchored bead (unlike `decision_record`); the prime `Refs:` line is printed for any anchor, even a closed or deleted bead; the consult marker is set by any Bash command whose text contains `kg query` or `kg list`, even a failed one | `src/daemon.ts:649`; `src/cli.ts:1799-1801`; `scripts/setup-hooks.sh:900-912` |
| F22 | The main agent's `Agent` calls run in the background by default, so PostToolUse `Agent` fires at launch with `tool_response.status: "async_launched"`, before the subagent learned anything; a SubagentStop `additionalContext` goes to the subagent | round-1 review, finding 4 (hooks docs) |

## 3. The principle, and the rule about a person's word

For each capability, the strongest mechanism that fits:

1. **mech 1, the harness does it**: a CLI command or a hook writes the state itself.
2. **mech 2, the harness puts the exact next call in front of the agent when it applies**: a prime line, a
   hook's `additionalContext`, a tool result's `next_step`. Always a ready call with its arguments, never
   "consider ...".
3. **mech 3, a gate fails when it was not done**: a check command plus a hook (D17's gate seam).

Skill text alone is not a mechanism; it may explain, never carry.

**The binding lesson** (why `issue_approve` is not an MCP tool, PR design 8.4; `kg links confirm`, links
design 8): an agent must never be able to produce something that reads as confirmed by a person. Here: no
goal origin is written from an agent's claim about a person (5.1). A goal an agent set, with or without
asking, is labelled "set by agent, unverified" in every injection; `manual` needs a terminal; `epic` is
written only by the harness from a valid approval, with the approver and the content hash. No MCP path
can write `manual` or `epic`.

## 3A. The standard protocol (D22): the backbone

### 3A.1 Division of labour

| Layer | Carries | Why there |
|---|---|---|
| Rule file `.claude/rules/knowledge-graph.md` | WHEN: each moment of the work and its exact tool | always in context, no trigger needed (F20); the skills that should have carried it never fired (F17, F18) |
| Hooks | the rows that must not be skipped: mech 1 (goal end on close, refusal of a non-root goal change) and mech 3 (consult before edit, source rules, evidence, B5) | they act whether or not the agent read the rule |
| `kg prime`, `kg context` | the state-dependent next step only: the goal or the ready `goal_set` call, resume packet, briefing, orphans, PR packet block, `Refs:` line, `Files:` line | changes per session; a static line here would be paid twice once the rule exists |
| Skills | HOW: categories, source rules, lifecycle, error fixes | loaded on demand, at the moment the rule's skill line names |

**What moves from prime into the rule file** (F19): the startup header's READ / ANCHOR / CAPTURE lines, the
compact header's re-query checklist, the resume header's checklist and the "KG rules (short)" block. Prime
keeps a one-line header per source and the state sections; the resume header's "the anchor does NOT
survive across sessions" becomes state (`Anchored on upcozm-x`, from L1's fetcher, or nothing). When the
rule file is missing (a project not refreshed yet), prime keeps today's static text plus `KG protocol rule
missing: run kg init, then commit .claude/`, so nothing is lost before the refresh. `--full` stays.

### 3A.2 The rule file

Shipped in the KG source as `rules/knowledge-graph.md` (data, D10), installed as
`.claude/rules/knowledge-graph.md`, committed (shared layer, D19). Static text, no per-project rendering:
the shipped and installed files are byte-equal, so the installer versions it by its hash (team-readiness
7.1); its first line carries a human version, raised when the meaning changes. No `paths:` frontmatter: it
must load in every session. Budget: at most 3,000 characters (a test enforces it), against about 1,100
characters of static prime text it replaces.

**Only registered names (WT-3).** The file ships only rows whose tools and params are registered in
`src/client.ts` at that commit; `protocol-test` reads the registered tool and param names from
`src/client.ts` and fails on any name the rule mentions that is not registered. Each later sub-project
adds its own rows and raises the version line. **Two opening lines (WT-8)**: rules load from parent
folders too (F20), so a nested KG project loads two copies and a non-KG subfolder loads one while the MCP
server fails there; the file therefore applies only when the `mcp__knowledge-graph__*` tools are present,
and the copy nearest the working folder wins.

Version 1, shipped by W0 (built after W1, so W1's `goal_clear` and `goal_set.issue_ref` are registered):

```markdown
# Knowledge Graph protocol (kg protocol v1)

Applies only when the `mcp__knowledge-graph__*` tools are present in this session; otherwise ignore this file.
If several copies of this file are loaded (nested projects), follow the one nearest the working folder.

This project has a knowledge graph (MCP server `knowledge-graph`, CLI `kg`). Use it at these moments.
"(hook)" marks what a hook enforces or does for you; the rest is yours.

| Moment | Do | Call |
|---|---|---|
| Start of a task | anchor on the task's bead (create one only if the user wants it tracked) | `state_set_context {focus, current_issue}`, `issue_create` |
| | no goal yet: make the `goal_set` call the anchor prints (hook); a subagent never sets the goal | `goal_set {goal, done_criteria, issue_ref}` |
| | after a break, catch up | `state_resume` |
| Before an edit (hook) | look up what the KG knows about the area | `knowledge_query` or `kg query '<topic>'` |
| While working | a design decision you committed to | `decision_record` |
| | a coding gotcha you hit and solved | `life_store` (tag `life:*`) |
| | a business rule the user confirmed (ask before storing an inference) | `knowledge_store` |
| | a plan finalized | `state_save_plan {source_path}` |
| | a screenshot that proves something about the bead | `attachment_add {source, issue_ref}` |
| | every commit made for a bead (this also links its files to the bead) | trailer `Refs: <bead ref>` |
| Finishing a unit | the bead is done: close it (hook ends its goal), confirm the rules that held | `issue_close`, `knowledge_validate` |
| | a goal with no bead is done | `goal_clear {reason}` |
| End of session or long pause | where you are and the next step | `state_set_context {focus, next_step}` |

Load a skill at its moment:
- `kg-storing`: before `knowledge_store` or `decision_record`.
- `kg-exploring`: before acting on lookup results you must judge (trust, lifecycle, domains).
- `kg-life-knowledge`: before `life_store` or `life_feedback`.
- `kg-lifecycle`: before `knowledge_validate` or `knowledge_promote`.
- `kg-session-state`: for `state_*` calls beyond this table.
- `kg-beads`: before creating, linking or closing a bead.
- `kg-troubleshooting`: when a KG tool fails or a KG hook blocks you.
- `knowledge-graph-guide`: when no row above fits.
```

Which sub-project ships each part:

| Part of the rule | Names it needs registered | Ships in |
|---|---|---|
| The two opening lines, the intro, the skill lines | the 8 skills under `skills/` (exist) | W0 |
| Start: anchor, catch up; before an edit; while working (decision, gotcha, rule, plan, screenshot, `Refs:` trailer); end of session | `state_set_context {focus, current_issue, next_step}`, `issue_create`, `state_resume`, `knowledge_query`, `decision_record`, `life_store`, `knowledge_store`, `state_save_plan {source_path}`, `attachment_add {source, issue_ref}`, `issue_close`, `knowledge_validate`: registered today; the trailer habit is L1's (landed) | W0 |
| The `goal_set {goal, done_criteria, issue_ref}` row, `goal_clear {reason}`, "(hook ends its goal)" | `goal_set.issue_ref`, `goal_clear`: added by W1 | W1's names, written into the file by W0 (W1 lands first, 10); if W0 were ever built first, these rows wait for W1 |
| One paragraph for the PR flow: `Only if .knowledge-graph/settings.json has a pr section: a ready MR/PR needs the PR packet; kg pr status at the start, kg pr gate before opening (hook); load kg-pr-flow.` | the skill `kg-pr-flow` (PR sub-project 5) and `kg pr gate` (PR sub-project 3) | PR sub-project 5, as v2 of the rule |

Measured (section 13): v1 is 2,296 characters; v2 with the PR paragraph about 2,480.

**Amended by the TR4 plan (decision 9).** The PR paragraph ships in v1, because PR sub-project 5 landed before W0.

### 3A.3 Skills: flat layout, descriptions written by moment

**Layout.** Each skill is installed at `.claude/skills/<name>/SKILL.md`; the names already start with
`kg-` or `knowledge-graph`, so they do not collide with a project's own. No generated hub: a hub costs one
more load before the right skill, its nested children would still be invisible as skills (reachable only
by `Read`), and the rule's skill lines already route. upcoz-mobile's hand-written hub becomes redundant
("not managed" in team-readiness 7.1; a person deletes it after the refresh). The KG source keeps its flat
`skills/<name>/SKILL.md`; only the install target changes. `kg-pr-flow` lands flat too (appendix A8).

**`kg doctor`'s skill check** (`src/cli.ts:534-574`) looks at the nested path with its own copy of the
names (`:537-546`, a duplicate of `EXPECTED_SKILLS` at `:2332`), so it would call the fixed layout "not
installed". It is replaced by the installer's per-artifact check (team-readiness 7.1) over the one
artifact list; both hard-coded lists go.

**How a description is written** (Claude Code matches it to decide whether to load the skill): (1) start
with `Use when` and a moment the agent itself observes: about to call a named tool, a tool failed, a hook
blocked, a plan was finalized, a fix took several attempts, never only what a user might say; (2) one
sentence on what the skill gives; (3) user phrases at most as a short tail; (4) at most 300 characters.

| Skill | New description |
|---|---|
| `knowledge-graph-guide` | Use when a KG situation is not in the protocol rule's table, or when choosing between two KG tools. Gives the map of every KG tool and which content goes where. |
| `kg-storing` | Use when about to call knowledge_store or decision_record, or right after the user confirms a rule you inferred. Gives the category, source and interview rules the store hooks check. |
| `kg-exploring` | Use when about to act on KG lookup results: before editing a domain with stored rules, after compaction, when results disagree. Gives trust order, lifecycle and filters. |
| `kg-life-knowledge` | Use when a fix took several attempts, a tool surprised you, or a review finding names a gap; before life_store or life_feedback. Gives tags, scoring and when a learning becomes a skill. |
| `kg-lifecycle` | Use when about to call knowledge_validate or knowledge_promote, or when evidence confirms or contradicts a stored chunk. Gives the state machine and the evidence each step needs. |
| `kg-session-state` | Use when starting, pivoting, pausing or finishing work, or when a plan is finalized. Gives the state_* call for each moment: anchor, goal, plan snapshot, tasks, hand-over note. |
| `kg-beads` | Use before issue_create, issue_link, issue_close or anchoring on a bead. Gives refs, blocked_by, the closed loop and what closing triggers. Also when the user asks what to work on next. |
| `kg-troubleshooting` | Use when a knowledge-graph tool returns an error or a KG hook blocks a tool call. Gives cause and fix per error class. |

**Bodies hold what the descriptions promise (WT-9).** W0 changes the bodies, not only the descriptions:
`kg-session-state` gains the anchor step and the goal steps (the `goal_set` call the anchor prints,
`goal_clear`, the lead owns the goal) and drops the advice that `state_checkpoint` persists (F12; the
hand-over note is `state_set_context {focus, next_step}`); `knowledge-graph-guide` gains `goal_set` and
`goal_clear` and its tool count; `kg-troubleshooting` gains the envelope error codes (`daemon_unreachable`,
`version_conflict`, `ollama_failed`, `not_found`, `validation`, `internal`) with the fix for each;
`kg-exploring` gains the "results disagree" step. Every body also loses the nested paths. `protocol-test`
checks that every tool a description names appears in that skill's body.

**Amended by the TR4 plan (decision 8).** kg-pr-flow stays installed by kg pr setup (adopted projects only), not by the installer. **Also (decision 21):** the `kg-beads` description starts "Use when about to call issue_create, issue_link or issue_close, or to anchor on a bead", because this section's own rule 1 requires "Use when".

### 3A.4 The seam with the team-readiness design

`2026-12-09-kg-team-readiness-design.md` 7.1 names the seam and this design accepts it as written. That
design owns the INSTALLER: the artifact list `artifacts.json`, `kg init` as the one installer and as the
catch-up of an initialised project, targets, committed files, `installed.json` versions, `kg doctor`'s
ok / stale / modified / missing states, removal of the legacy nested copies. This design owns the
CONTENT: the protocol table, the rule text and file name, which skills exist and their descriptions,
which hooks the workflow needs and what they print. The content reaches the installer as entries:
`{"kind": "rule", "source": "rules/knowledge-graph.md", "target": ".claude/rules/knowledge-graph.md"}`,
one `{"kind": "skill", "source": "skills/<name>/SKILL.md", "target": ".claude/skills/<name>/SKILL.md"}`
per skill, and the hooks entry with W1's hooks. So `kg init` writes hooks, skills and the rule in one
step; an initialised project (upcoz-mobile, this repository) runs `kg init` again in its root and commits
`.claude/` and `.knowledge-graph/installed.json`.

## 4. Coverage matrix

Phases are the PR design's 1A (0 Ticket ... 7 Review returns). "Approved" cites the approved designs; "W"
is the sub-project of section 10 that adds the use.

### 4.1 MCP tools (44 today, plus the 1 added: `goal_clear`)

| Tool | Already used (approved designs) | Added here: mechanism, moment | W |
|---|---|---|---|
| `knowledge_query` | PR 1A ph1-2, 11.1 grounding | none: already mech 1 (`kg context` queries with every prompt, `src/cli.ts:1920`) and mech 3 (consult-before-edit hook) | - |
| `knowledge_list` | PR 1A ph1, 11.1 hypotheses, 11.2 domain reuse | none: mech 3 exists (`kg-require-domain-check.sh` before a store) | - |
| `knowledge_evolve` | PR 8.7 (refuses beads), 11.2 merge a duplicate | none | - |
| `knowledge_briefing` | injected by `kg prime` (`src/cli.ts:1792`) | none: mech 1 exists | - |
| `knowledge_store` | PR 11.2, 1A ph7 | none beyond the rule's row | - |
| `state_get_plan` | PR 1A ph3, 11.1 TODO | none | - |
| `state_resume` | injected by `kg prime` (`src/cli.ts:1792`) | none: mech 1 exists | - |
| `state_task_list` | read through `state_resume` in prime | none | - |
| `state_compact` | run by `state_set_context` far over the window (`src/daemon.ts:917-930`) | none: mech 1 exists | - |
| `issue_create` | PR 8.1, 1A ph0-1; links 7.1 | none | - |
| `issue_update` | PR 8.2 | none | - |
| `issue_list` | PR 8.2 (shows the approval) | none | - |
| `issue_link` | PR 11.2, 1A ph7 | none | - |
| `issue_orphans` | count injected by `kg prime` | none | - |
| `attachment_list` | through `issue_show` | none | - |
| `life_feedback` | PR 11.3 (the skill reports success when a later change passes) | none | - |
| `goal_set` | PR 1A ph0 ("proposes a session goal") | mech 2: on anchor and at prime the ready call, which the agent makes itself (5.2); mech 1: the approved Epic becomes the goal (W3); new param `issue_ref`; a non-root call is refused by `kg goal bind` (5.3) | W1, W3 |
| `state_set_context` | PR 8.1, 1A ph0-1; links 6.3 | mech 2: on anchor the hook prints the ready `goal_set` call or the mismatch line, never changing the goal (5.2, 5.3); mech 1: a ready hand-over appends a hand-over row (7) | W1, W4 |
| `state_get_context` | L1 prime fetcher (F11) | prime reads the anchor to print the `goal_set` call and the mismatch line (5.2, 5.5), reusing L1's fetcher | W1 |
| `issue_close` | PR 12.1 step 12, 1A ph7 | mech 1: hook `kg goal on-close` ends the goal of that bead (5.3); mech 2: its `next_step` lists the bead's linked rules to confirm (7) | W1 |
| `state_save_plan` | PR 1A ph2 | mech 2: the visible ExitPlanMode nudge carries the ready call `state_save_plan {source_path}` | W1 |
| `knowledge_validate` | PR 11.1 trust rule, 12.1 step 12 | mech 2: `issue_close`'s `next_step` lists each linked rule with its ready confirm call (7) | W1 |
| `life_store` | PR 11.3, 1A ph4, ph7 | mech 2: the after-subagent nudge made visible (W1, 4.3); mech 1: auto-linked to the anchored bead like `decision_record` (W1, 7); `kg pr feedback` prints one ready call per finding (W4) | W1, W4 |
| `decision_record` | PR 1A ph1, ph4; anchor auto-link (`src/daemon.ts:696`) | mech 2: the ExitPlanMode nudge made visible | W1 |
| `state_task_upsert` | PR 1A ph3-4 | mech 2: the ExitPlanMode nudge made visible; scope: outside a packet only, inside one `TODO.md` is the ledger (7) | W1 |
| `issue_show` | PR 1A ph1; links 7.2 | gains `files`, derived from the commits whose `Refs:` trailer names the bead (6) | W2 |
| `attachment_add` | PR 1A ph5 (screenshot on the bead) | mech 2: refuses a non-image, non-PDF file with a line naming the `Refs:` trailer (6.3) | W2 |
| `goal_clear` (new) | - | the root ends its goal; mech 2 lines name it (5.6) | W1 |
| `knowledge_link` | - | not part: chunk-to-chunk curation; a bead's links go through `issue_link` and `bead_links` (links 6.2) | - |
| `knowledge_delete`, `attachment_remove` | PR 8.7 cleanup script (delete) | not part: curation | - |
| `knowledge_promote` | - | not part: needs the four golden sources (KG `CLAUDE.md`), a curation step with its own hook | - |
| `knowledge_export` | - | not part: reporting | - |
| `knowledge_ingest` | - | not part: bulk text to candidates; Epic drafting uses `knowledge_query` | - |
| `life_draft_skill` | - | not part: owner-run when learnings reach score 10 | - |
| `state_checkpoint` | - | not part as a write: it persists nothing (F12); the hand-over writes `state_set_context` instead (7) | - |
| `state_sessions`, `state_projection` | - | not part: diagnostic | - |
| `state_prune` | - | not part: orphaned intentions already reach prime through `state_resume` | - |
| `state_evict_orphans` | - | not part: destructive, a person decides | - |
| `issue_ready` | - | not part: choosing the next work is the person's call | - |
| `issue_stale`, `attachment_gc` | - | not part: housekeeping | - |
| `session_list`, `session_update` | - | not part: the harness reads the dictionary directly (`src/session-store.ts`); `session_update` is manual adoption of `claude -p` sessions | - |

### 4.2 CLI commands

| Command | Already used | Added here | W |
|---|---|---|---|
| `kg init`, `kg setup-skills`, `kg setup-hooks`, `kg remove-hooks` | PR 4.2, 9.4 (gate hook) | install the rule, the flat skills and the hooks (3A.4; the installer is team-readiness 7.1) | W0, W1 |
| `kg prime` | PR 4.3 (packet block); links 7.4 (Refs line) | static rules move to the rule file (3A.1); the ready `goal_set` call, mismatch, stale and last-goal lines (5.2, 5.5); the `Refs:` line omitted for a closed or deleted bead (7); the `Files:` line (6) | W0, W1, W2 |
| `kg context` | PR 1A ph4 | none (goal re-injection unchanged) | - |
| `kg goal set / get / clear / list` | - | `set` writes origin `manual` only when stdin is a terminal, else `agent` (5.1); `clear` archives instead of deleting (5.3) | W1 |
| `kg goal bind`, `kg goal pre-edit` | PR 1A ph4 (pre-edit) | `bind` writes origin `agent`, also handles `goal_clear`, refuses a non-root caller (5.1, 5.3); `pre-edit` re-checks the goal's bead every 10 minutes (5.5) | W1 |
| `kg goal on-close`, `kg goal on-anchor` (new hook commands) | - | mech 1 and mech 2 (5.2, 5.3) | W1 |
| `kg session audit` | - | measures adoption: W1 and W3 are accepted by reading `sessions/<root>.audit.jsonl` (10) | - |
| `kg doctor` | PR 3.2, 5.2 | the new hooks; `nudge invisible` for a nudge script without `additionalContext`; skill check per 3A.3 | W0, W1 |
| `kg pr approve`, `new`, `export`, `feedback`, `gate` | PR 4.1 | goal writes in `approve` and `new` (W3); the hand-over row in `export`, ready `life_store` calls in `feedback` (W4) | W3, W4 |
| `kg links`, `kg links confirm`, `kg list`, `kg query` | links 7.3; the rule's "before an edit" row | none (W2 reuses L2's git reader) | - |
| `kg session list / show / set / repair`, `serve`, `stop`, `serve-standalone`, `setup`, `reset-db`, `uninstall`, `import-memory-bank` | - | not part: maintenance and operations | - |

### 4.3 Hooks (`scripts/setup-hooks.sh`, registrations from `:1175`)

| Hook | Today | Here |
|---|---|---|
| `kg prime` (SessionStart), `kg context` (UserPromptSubmit) | reach the model | prime: 3A.1 and the lines of 4.2 |
| `kg goal pre-edit` (PreToolUse Edit/Write) | reaches the model | re-checks the goal's bead from its sync file at most every 10 minutes (5.5) (W1) |
| `kg goal bind` (PostToolUse `goal_set`) | writes the goal for any caller (F8) | writes origin `agent`; also on `goal_clear`; refuses a non-root caller with a visible line (W1) |
| `kg-nudge-plan-capture.sh` (PostToolUse ExitPlanMode) | invisible (F1) | returns `additionalContext` with ready calls (`state_save_plan {source_path}`, `decision_record`, `state_task_upsert` outside a packet) (W1) |
| `kg-nudge-subagent-learning.sh` | SubagentStop, invisible (F1) | two deliveries (WT-4): PostToolUse on the subagent tool (`Agent`, `Task`) returns `additionalContext` to the lead only when `tool_response.status` is `completed` (a foreground call) and stays silent for `async_launched` (F22); SubagentStop returns `additionalContext` to the subagent itself, once, and prints nothing when `stop_hook_active` is true (W1) |
| `kg-learning-capture-check.sh` (Stop) | invisible (F1); wrong loop guard (F2); recommends `state_checkpoint` (F12) | stays silent to the model (11.4); keeps its `turn_stop` log; texts name `state_set_context`; guard reads `stop_hook_active` (W1) |
| `kg-mark-consulted-bash.sh` (PostToolUse Bash) | sets the consult marker on any command text naming `kg query` or `kg list` (F21) | sets it only when the command succeeded (it reads the result, not the command text) (W1) |
| `kg-tool-failure.sh`; the gates (consult-before-edit, store source / domain / entity checks, validate and golden evidence, plan review); the other markers and logs (`kg-mark-*`, `kg-track-code-edits`, `kg-activity-tracker`, `kg-session-end-cleanup`, `kg-sync-conflict-check`, `kg session audit`); `kg-pr-gate.sh` (PR 9.4) | work as intended | none; the gates are the mech-3 rows of the rule |
| `kg goal on-close` (PostToolUse `issue_close`), `kg goal on-anchor` (PostToolUse `state_set_context`) | - | new (W1); each acts only when the envelope in `tool_response` parses and holds `ok: true`, else exits 0 doing nothing (WT-5) |

## 5. Goal lifecycle

### 5.1 The record

`GoalRecord` (`src/goal-store.ts:37`) gains two optional fields; an old file without `origin` reads as
origin `agent` (the label that claims least).

```json
{ "goal": "Deliver Racing type deeplink (upcozm-a3f9k2x)",
  "done_criteria": "AC-1 ...; AC-2 ...", "non_goals": "...",
  "issue_ref": "upcozm-a3f9k2x",
  "origin": { "kind": "epic", "bead_version": 4, "content_sha256": "...",
              "approved_by": "Kiet", "approved_at": "2026-12-09T03:10:00Z", "packet": "ft-1149-racing-deeplink" },
  "session_id": "<root>", "set_at": "..." }
```

`origin.kind` has three values, none written from an agent's claim about a person (WT-2):

- `agent`: any `goal_set` MCP call, written by `kg goal bind`, which ignores any origin in the tool input;
  also `kg goal set` run without a terminal on stdin (an agent's Bash call, F8).
- `manual`: `kg goal set` typed in a terminal (stdin is a TTY).
- `epic`: built by the harness from an approved Epic, only by `kg pr approve` and `kg pr new` (W3), after
  reading a valid approval; it carries the bead version, the content hash, the approver and the time.

The goal block (`formatGoalBlock`, `src/goal-store.ts:146`) adds one source line rendered from the record,
never from the goal text, in every injection: `Source: set by agent, unverified (goal_set)`, `Source:
typed at a terminal (kg goal set)`, or `Source: Epic upcozm-a3f9k2x v4, approved by Kiet 2026-12-09
(content 1a2b3c4d)`; each followed by `set 3 days ago`. Honest limit, as in PR design 9.6: whoever can
write files can write a goal file; this stops mistakes, not cheats.

### 5.2 When a goal is set

Only the root session sets a goal (5.3, WT-1).

| Situation | What happens | Mech | W |
|---|---|---|---|
| The user states the objective, or the agent knows it | `goal_set {goal, done_criteria?, non_goals?, issue_ref?}`, plus `issue_ref` when the work serves a bead; origin `agent` | - | W1 |
| The root anchors on a bead (`state_set_context {current_issue}`, envelope `ok: true`) and has no goal | hook `kg goal on-anchor` returns `additionalContext`: `No session goal. Set it from bead upcozm-x now: goal_set {goal: "<title> (upcozm-x)", issue_ref: "upcozm-x"}`. The agent makes the call itself without asking (WT-11); the goal is stored with origin `agent` and shown as "set by agent, unverified" | 2 | W1 |
| The root anchors on a bead while its goal belongs to another bead | the mismatch line of 5.3; the goal is kept | 2 | W1 |
| `kg prime` (startup, resume, compact), anchored, no goal | the same `goal_set` line replaces today's generic hint (`src/cli.ts:1744`) | 2 | W1 |
| `kg pr approve <ref>` succeeds for a session (`--session` or `CLAUDE_CODE_SESSION_ID`, PR 4.1) whose root has no goal, or a goal of origin `agent` or `manual` for the same bead | the goal is written from the approved Epic, origin `epic` (the old one archived, `replaced by the approved Epic`). A goal for another bead is kept and `approve` prints the mismatch line | 1 | W3 |
| `kg pr new <slug> --bead <ref>` on a bead with a valid approval | the same, with the packet's scope | 1 | W3 |

**Text of the `goal_set` call printed on anchor** (W1): `goal` = the bead title plus ` (<ref>)`, read from
the bead's sync file (a local read, no daemon); `issue_ref` = the ref. W1 has no Epic roles parser, so no
`done_criteria` is filled; the agent adds them when the bead states them.

**Text of an Epic goal** (W3), read through the Epic roles (PR design 6.5, never headings): `goal` = the
bead title plus ` (<ref>)`; `done_criteria` = the ids and first lines of the acceptance criteria in the
packet's `scope` (all when the scope is empty, PR 8.5), joined with `; `; `non_goals` = the first 300
characters of the keyed section `out_of_scope` (F16). A template set without these keys gives the title
alone, with an `info:` line. Nothing else enters the goal: no ticket text, no agent draft. "Approved"
means only a valid approval (`issue_approval.content_sha256` equals the hash of the current content, PR
8.4).

### 5.3 When a goal ends, and who may change it

**Who (WT-1).** A non-root caller (an input with `agent_id`, or a dictionary record with `parent_id`)
never archives, replaces or clears the root's goal: `kg goal bind` refuses its `goal_set` and `goal_clear`
and returns `additionalContext`: `Goal not changed: the session goal belongs to the lead session; ask the
lead to call goal_set or goal_clear.`; its anchor changes no goal. A goal ends only by `goal_clear` (or `kg
goal clear`) from the root, by the close of ITS bead, or by a new `goal_set` from the root.

A goal never just disappears: `deleteGoal` becomes an archive (`state/goals/.archive/<root>-<time>.json`
with `ended_at` and `end_reason`), so prime can say once `Last goal ended: bead upcozm-x closed`, and W1's
acceptance can count endings.

| Event | Result | Mech | W |
|---|---|---|---|
| `issue_close` of the goal's `issue_ref`, envelope `ok: true`, by any session of that root | hook `kg goal on-close` archives the goal (`bead closed`) and returns `additionalContext`: `Goal ended: upcozm-x closed. Anchor the next bead to get its goal_set call, or leave none.` A subagent's close counts: the closed bead is a fact in the store, not the caller's claim | 1 | W1 |
| `issue_close` of the anchored bead while the goal has no `issue_ref` | goal kept; `additionalContext`: `The anchored bead closed. If the goal "<goal>" is done: goal_clear {reason: "done"}` | 2 | W1 |
| `issue_close` or `state_set_context` whose envelope is not `ok: true` (or does not parse) | nothing; exit 0 (WT-5) | - | W1 |
| The root re-anchors onto another bead | goal kept, never archived; `additionalContext`: `The goal belongs to bead upcozm-x, you anchored upcozm-y: goal_clear, or goal_set for upcozm-y.` | 2 | W1 |
| A non-root caller anchors | goal untouched; no goal line | - | W1 |
| Anchor cleared (`current_issue: ""`) | goal kept | - | - |
| `goal_clear {reason}` or `kg goal clear` from the root | archived with that reason | - | W1 |
| A new `goal_set` from the root | old one archived (`replaced`), new one written | 1 | W1 |
| `goal_set` or `goal_clear` from a non-root caller | refused, goal unchanged, the line above | 2 | W1 |
| `kg goal pre-edit` or `kg prime` finds the goal's bead closed or absent in the sync folder | archived (`bead closed` or `bead not found`), and the hook's output says so (5.5) | 1 | W1 |

Why the bead's close ends it and the hand-over does not: after a ready hand-over a review may return
(phase 7) with the same objective; the bead is closed "when its last packet is done" (PR 12.1 step 12).

### 5.4 Several sessions, one bead; one session, several beads

- Goals are per root. Two root sessions on one bead have two goal files built from the same source. The
  `issue_close` hook ends only the closing root's goal; another root's goal for the closed bead is caught
  by its next `pre-edit` re-check or prime (5.5) and archived there (`bead closed`), including a close that
  arrived by `git pull`.
- A lead and its subagents and teammates share one goal and one anchor (F8, F11). Hooks inside an
  in-process subagent carry the lead's `session_id` plus `agent_id`, so the `agent_id` test is what keeps
  a subagent from overwriting the lead's goal; the `parent_id` test covers pane teammates.
- One session moving A -> B: A's goal is kept and the anchor hook prints the mismatch line; the root
  clears it or sets B's (W3: B's approved Epic replaces it only when it is for B, 5.2). Coming back to A
  needs nothing: the goal still matches.

### 5.5 Detecting a stale goal

One check, two callers, no daemon: for a goal with an `issue_ref`, read the bead's status from the sync
folder (the file whose `issue_ref` matches; `issue_status` is in it). Closed or absent -> archived
(`bead closed` or `bead not found`, mech 1).

- `kg goal pre-edit` runs the check at most once every 10 minutes per session, a timestamp kept beside the
  injection ledger (WT-6); when it archives, its `additionalContext` says `Goal ended: upcozm-x is closed
  (seen in the sync folder).` instead of the goal block.
- `kg prime` runs it on every start; it also prints `Last goal ended: ...` once, and, when the anchor names
  another bead, the mismatch line. Because it reads files, it works after the daemon's idle shutdown
  (prime never starts the daemon, F11); only the anchor needs the daemon, and without one the mismatch
  line is skipped.
- `kg context` does not check (it runs on every prompt).

### 5.6 `goal_clear`

New MCP tool `goal_clear {reason: string}`, validate-and-echo like `goal_set` (`src/tools/goal.ts`); the
archive is done by `kg goal bind`, also registered on `mcp__knowledge-graph__goal_clear`, which refuses a
non-root caller (5.3). It claims nothing on a person's behalf, so the root agent may call it freely.
`goal_set`'s description drops "only after the user confirms" (F4) and says: sets this session's goal,
stored as set by agent, unverified; pass `issue_ref` when the goal serves a bead; it ends by itself when
that bead closes; end a finished goal with `goal_clear`; a subagent's call is refused, the goal belongs to
the lead. KG `CLAUDE.md`'s "Set only after the user confirms" is replaced by the three origins when W1 is
built.

## 6. A bead's files: derived from commits with a `Refs:` trailer, nothing stored

### 6.1 Decision

A bead's files (specs, plans, designs, code) are **derived**, never stored: the files touched by the
commits whose `Refs:` trailer names the bead. No field on the chunk, no new tool, no sync rule, no gate
rule. This is the links design's line (links 5: "the files and commits behind a link are derived from git
at query time and never stored"), applied to documents as well as code. The trailer habit shipped in
links L1 (the prime line and, from PR sub-project 3, rule B5); the git reading is links L2's (4.1 route 1).
Nothing about a session id or a path is written to a synced chunk, so KG `CLAUDE.md` needs no exception.

What this costs, said plainly: a document reaches its bead only through a commit with the trailer. A spec
written before the bead, or committed without the trailer, does not show until a later commit for the bead
touches it. The rule's row "every commit made for a bead (this also links its files to the bead)" is the
habit that closes the gap. A project whose squash setting drops the commit body loses the trailer (links 5,
"Where this degrades").

### 6.2 What `issue_show` and the prime block show (W2)

- **`issue_show`** gains `files`: the paths of links 4.1 route 1 (commits naming the bead in a `Refs:`
  trailer; before `links.refs_only_since`, anywhere in the message), minus `links.ignore_paths`, each with
  the number of those commits that touched it. Computed in the MCP client with L2's reader, never under
  the daemon's mutex (links 7.3). Not a git repository, or git failing: `files` is empty and the answer's
  `missing` names `code` (links 9).
- **The prime block**, when anchored or when the branch's packet names a bead: one line, `Files of
  upcozm-x: docs/.../design.md, docs/.../plan.md, lib/... (+12 more: issue_show)`, at most 8 paths, with
  one git call through L2's reader under `links.git_timeout_ms`; past the timeout, or outside a git
  repository, `Files of upcozm-x: not checked (<reason>)`.

### 6.3 What stays where it is

| Item | Where | W |
|---|---|---|
| plan clones (local, F13) | stay local to `state_save_plan`; the team sees a plan when it is committed with the trailer | - |
| packet files (local, D3) | stay in the packet; the team sees what the agent attached to the change (D14) | - |
| evidence screenshots | stay attachments (images are not in git); `attachment_add` refuses unrecognised types: `validation: attachments hold images and PDF; a document reaches its bead through a commit with the trailer Refs: <ref>` (mech 2, 11.8) | W2 |

## 7. The remaining tools, each with its moment

The rule's table (3A.2) names every moment; the rows below add only what it does not say.

| Tool | Detail | Mech, W |
|---|---|---|
| `state_set_context` hand-over row | `kg pr export` without `--draft`: with a healthy daemon and a known session id (the PR 4.1 rule) it appends `{focus: "Handed over <packet> for <ref>", next_step: "wait for review; then kg pr feedback <file>", refs: [<change url>]}`; otherwise it prints that call | 1 else 2, W4 |
| `state_task_*` | outside a packet only; inside one `TODO.md` is the one ledger (a mirror would drift from the file the gate reads); the visible ExitPlanMode nudge offers to seed tasks only on a branch without a packet | 2, W1 |
| `state_checkpoint` | not a write (F12); every nudge that named it names `state_set_context {focus, next_step}` | -, W1 |
| `knowledge_validate` | the `issue_close` result gains `next_step`: each linked chunk of category `rule`, `fact` or `workflow` with `knowledge_validate {id, action: "confirm", evidence: "held in <ref>"}`, to call for those that held | 2, W1 |
| `life_store` | the after-subagent nudge made visible (4.3); `kg pr feedback` prints a ready `life_store` per finding (appendix A4) | 2, W1 and W4 |

**The three loose ends of F21, closed in W1 (WT-10), each with one test:**

1. `life_store` auto-links to the anchored bead exactly as `decision_record` does (`src/daemon.ts:649`
   gains the same anchor auto-link as `:696`).
2. The prime `Refs:` line is omitted when the anchored bead is closed or deleted (`src/cli.ts:1799-1801`).
3. The consult marker is written only by a query that succeeded: `kg-mark-consulted-bash.sh` reads the
   tool result (a zero exit and no error envelope), not the command text (`scripts/setup-hooks.sh:900-912`).

## 8. Where the code lives (`docs/architect`, gates O1 and O2)

No new TypeScript file in W1 or W2 (the client computes git facts in place, reusing L2's reader). Owners
from each file's `module.yaml`:

| Module | File | Change | W |
|---|---|---|---|
| M09 | `src/goal-store.ts` | `issue_ref`, `origin`; archive instead of delete; source and mismatch lines; the bead-status read from the sync folder | W1 |
| M09 | `src/cli.ts` | `kg goal on-close`, `on-anchor`; `bind` writes origin `agent`, handles `goal_clear`, refuses a non-root caller; `kg goal set` origin by TTY; `pre-edit` 10-minute re-check; prime `goal_set` line, mismatch, stale and last-goal lines, `Refs:` line omitted for a closed or deleted bead; `kg doctor` lists | W1 |
| M09 | `src/cli.ts` | prime `Files:` line | W2 |
| M09 | `src/tools/goal.ts` | `goal_clear` validation | W1 |
| none (scripts) | `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh` | three nudges to `additionalContext`; subagent nudge on PostToolUse `Agent`/`Task` when `completed` plus SubagentStop once; Stop guard; consult marker on success only; new registrations | W1 |
| M01 | `src/client.ts` | `goal_set.issue_ref` and its description, `goal_clear` | W1 |
| M01 | `src/client.ts` | `issue_show.files`, through L2's git reader | W2 |
| M02 | `src/daemon.ts` | routes; `issue_close` `next_step`; `life_store` anchor auto-link | W1 |
| M06 | `src/tools/attachment.ts` | refuse unknown types | W2 |
| none (data) | `rules/knowledge-graph.md` (new), the 8 `skills/*/SKILL.md` descriptions and bodies, the content entries of `artifacts.json` (team-readiness 7.1) | the protocol content of 3A | W0 |
| M09 | `src/cli.ts` | prime drops its static header lines and the short rules block when the rule file is installed (3A.1) | W0 |
| M10 | `src/pr/*` (PR design) | goal writes in approve and new (W3); hand-over row, feedback calls (W4) | W3, W4 |

Docs through `sync-docs`: `CLAUDE.md` (tool count 44 -> 45, the Goal subsystem: origins, root-only
changes, `goal_clear`, archive; the Attachment subsystem: unknown types refused), `docs/tools.md`,
`docs/tool-handlers.md`, the M09 `contract.yaml` (goal states `set -> archived`, the three origins).

## 9. Tests (each written first and seen failing; no host, no model)

| Script | Cases |
|---|---|
| `scripts/goal-test.ts` (extended, W1) | `bind` writes `origin.kind: agent` even when the tool input carries an `origin`; `kg goal set` with a TTY stdin writes `manual`, without one writes `agent`; a file without `origin` reads as `agent`; every injection's source line comes from `origin` (never from the goal text) and an `agent` goal shows `set by agent, unverified`; `bind` with `agent_id` in its input, or for a session whose record has `parent_id`, refuses `goal_set` and `goal_clear`: the goal file is unchanged and the output is the `additionalContext` line naming the lead; `goal_clear` through `bind` from the root archives with the reason; `kg goal clear` archives; `on-close` with `ok: true` and the goal's `issue_ref` archives and prints `additionalContext` JSON, with `ok: false` or an unparsable response does nothing and exits 0, with another ref keeps it, with no `issue_ref` but the anchored ref prints the `goal_clear` line; `on-anchor` (`ok: true`) with no goal prints the `goal_set` call with the bead's title, with a goal for another bead prints the mismatch line and keeps the goal, from a non-root caller changes nothing; `pre-edit` with the goal's bead closed in the sync folder archives and says so, and reads the sync folder at most once per 10 minutes (the timestamp); prime, anchored with no goal, prints the `goal_set` call instead of today's hint; prime archives a goal whose bead is closed and prints `Last goal ended` once, with the daemon stopped |
| `scripts/workflow-hooks-test.ts` (new, W1) | every nudge script, fed its event JSON, prints valid JSON with `hookSpecificOutput.additionalContext`, exits 0 and writes nothing to stderr; PostToolUse `Agent` and `Task` with `status: completed` print the nudge, with `async_launched` print nothing; SubagentStop prints the nudge once and nothing when `stop_hook_active` is true; the Stop hook with `stop_hook_active: true` prints nothing; the consult marker is set after a successful `kg query` and not after a failed one; `kg doctor` lists the new registrations and flags an installed nudge without `additionalContext`; the installer run twice registers once; `remove-hooks` removes all |
| `scripts/links-anchor-test.ts` (extended, W1) | `life_store` while anchored creates the anchor edge to the bead, as `decision_record` does |
| `scripts/links-format-test.ts` (extended, W1) | prime prints no `Refs:` line when the anchored bead is closed or deleted |
| `scripts/protocol-test.ts` (new, W0) | the shipped rule has at most 3,000 characters, no `paths:` frontmatter, its version line first and the two applicability lines after it; every tool name and every param name it mentions is registered in `src/client.ts` (read from the `proxyTool` calls and their schemas), else it fails naming the word; every skill it names exists under `skills/` with frontmatter `name` equal to its folder; every description starts with `Use when`, has at most 300 characters, and every tool it names appears in that skill's body; `kg prime` with the rule installed omits the static header lines and the short rules block, without it prints them and the missing-rule line |
| `scripts/bead-files-test.ts` (new, W2; scratch git repository, temporary KuzuDB) | `issue_show.files` lists the files of commits whose `Refs:` trailer names the bead, with their commit counts, and leaves out a commit after `links.refs_only_since` that names the bead only in free text, and the `links.ignore_paths`; outside a git repository `files` is empty and `missing` names `code`; the prime line caps at 8 paths with the `+N more` tail and prints `not checked` past the timeout; `attachment_add` of a `.md` file is refused with the trailer line, a PNG still passes |
| `scripts/goal-epic-test.ts` (new, W3) | `kg pr approve` (stdin a pseudo-terminal in the test) writes an `epic` goal whose `done_criteria` lists the scoped AC ids and whose `non_goals` comes from `out_of_scope`, replacing an `agent` goal for the same bead and keeping a goal for another bead with the mismatch line; `kg pr new --bead` on an unapproved bead writes no goal |
| `scripts/pr-feedback-test.ts` (extended, W4) | the text output ends with one ready `life_store` call per unmarked finding; a ready export leaves the hand-over row in session state, a draft export does not |

## 10. Build order

Each sub-project is usable alone and ends with `sync-docs`, `npm run build`, `bash install.sh`. Rows are
in build order (WT-13).

| # | Sub-project | Needs | Done when |
|---|---|---|---|
| **W1** | Visible nudges, the goal lifecycle core and the three loose ends: three nudges to `additionalContext`, the subagent nudge on PostToolUse `Agent`/`Task` (`completed` only) plus SubagentStop once, Stop guard and texts; `GoalRecord.issue_ref` and `origin`, archive; `goal_clear`; `goal_set.issue_ref` and its description; root-only goal changes in `bind`; hooks `kg goal on-close`, `on-anchor` (`ok: true` only); the `pre-edit` and prime stale checks from the sync folder; the prime `goal_set` line, mismatch and last-goal lines; `issue_close` `next_step`; `life_store` anchor link; `Refs:` line for open beads only; consult marker on success; `kg doctor` lists | links L1 (landed) | `goal-test`, `workflow-hooks-test` and the extended `links-anchor-test` and `links-format-test` green; in one real session: anchoring a bead with no goal shows the `goal_set` call and the agent makes it without asking, the goal block says `set by agent, unverified`, a subagent's `goal_set` is refused with the line naming the lead, closing the bead ends the goal, and that root's `~/.knowledge-graph/sessions/<root>.audit.jsonl` shows `goal_set` and `issue_close` while no `kg goal clear` was typed |
| **W0** | The protocol content: `rules/knowledge-graph.md` v1, the 8 descriptions and bodies (3A.3), the content entries for the installer, prime trimmed when the rule is present | W1 (its rows name `goal_clear` and `goal_set.issue_ref`); planned together with, and shipped by, the team-readiness installer sub-project (its 7.1): until then `kg setup-skills` keeps writing nested copies | `protocol-test` green; after `kg init` in this repository a new session lists the 8 skills, `Skill("kg-session-state")` loads, and prime shows no static rules |
| **W2** | A bead's files: `issue_show.files` and the prime `Files:` line, derived from `Refs:` commits through L2's git reader; the `attachment_add` refusal of unknown types | links L2 (the git reader) | `bead-files-test` green; on upcoz-mobile a bead whose commits carry `Refs:` shows their files in `issue_show` and in prime |
| **W3** | Goal from the approved Epic: `kg pr approve` and `kg pr new --bead` | PR sub-projects 2 (roles parse, packet store) and 3 (approval) | `goal-epic-test` green; in a real session the person's `kg pr approve` makes the agent's next prime show the Epic goal with `Source: Epic ..., approved by ...`, with no `goal_set` call in the audit |
| **W4** | The hand-over row on a ready export; the ready `life_store` calls of `kg pr feedback` | row: PR sub-project 3 (export); feedback calls: PR sub-project 5 | `pr-feedback-test` green; a ready export leaves a `state_set_context` row that `state_resume` returns in the next session |

Relation to the plans being written: none of W0-W4 changes the scope of PR sub-projects 2-6, links L1/L2
or the team-readiness installer. W0 fills that installer's content entries; W2 reuses L2's git reader and
adds no stored column; W3 and W4 add calls into commands the PR sub-projects create; PR sub-project 5 adds
the rule's PR paragraph as v2 (3A.2). W1, W0 and L1 all edit `runPrime` (`src/cli.ts:1665`): L1 (landed)
added the `Refs:` line and the anchor fetcher, W1 changes the goal part (`:1729-1745`) and the `Refs:`
condition, W0 drops the static text; order L1, W1, W0. W2 adds the `Files:` line after L2.

## 11. Decisions taken without the owner

| # | Decision | Reason | Cheaper alternative |
|---|---|---|---|
| 11.1 | On anchoring a bead with no approved Epic, the harness prints the exact `goal_set` call built from the bead, and the AGENT makes it without asking the person (WT-11; the owner can reverse it). The goal is stored with origin `agent` and every injection shows "set by agent, unverified"; an approved Epic later replaces it with origin `epic` (W3) | D21 is the owner's complaint that agents do not set goals on their own; asking first keeps that complaint alive until W3. The binding lesson holds through the label: nothing reads as a person's word | only propose and wait for the user's yes; rejected, it keeps D21's complaint |
| 11.2 | The goal ends when its bead closes, not at hand-over | a review may return; the bead's close is the PR design's end of work (12.1 step 12) | end at the ready export; simpler, but phase 7 runs without a goal |
| 11.3 | Add `goal_clear` as an MCP tool | the owner wants agents to clear goals themselves; clearing claims nothing on a person's behalf | let agents run `kg goal clear` in Bash (works today, F6); kept as the manual path |
| 11.4 | The Stop hook stays silent to the model | a visible Stop context makes Claude take one more turn after every turn with edits (hooks reference, Stop decision control): a model call per turn for a vague reminder; the moments that matter (plan finalized, subagent returned, bead closed) get visible lines instead | visible once per session behind a marker; deferred until W1's audit shows captures still missing. Outcome 2026-12-15 (capture audit knowle-7ztnu3i, decision 8433b98f): the audit found no closed bead without a capture and 1 orphan in the last 59 captures; the owner kept the Stop hook silent and chose a count at close instead: `issue_close` prints the bead's captures and a ready `life_store` call when there are none (knowle-ig3nuc4) |
| 11.5 | A bead's documents and files are derived from the commits that name it in a `Refs:` trailer, not stored | git holds them; no schema, no tool, no sync rule, no gate rule; nothing session- or path-shaped on a synced chunk (links 5) | a stored list of document references with a link tool and a gate rule; catches a spec no commit names, but costs a synced column, a tool and a rule, and breaks on squash, rename and branch-only paths (round-1 review, finding 7) |
| 11.6 | No hook on Write of a document in v1 | a Write fires on every draft save; plans are covered by ExitPlanMode and `state_save_plan`; documents reach the bead through their commit's trailer | a PostToolUse Write hook with a pattern and a once-per-path marker; add if W2's use shows specs left unseen |
| 11.7 | `state_task_*` is not mirrored from `TODO.md` | one ledger per packet; the gate reads the file | mirror ticks into tasks; rejected, two sources drift |
| 11.8 | `attachment_add` refuses unknown types | today it stores an unreadable `.bin` without a word (F14) | leave it |
| 11.9 | (cut in round 1, WT-7: it was the merge rule of the stored document list; the number is kept so references stay valid) | - | - |
| 11.10 | One static rule file for every project, the PR rows as one conditional paragraph (added by PR sub-project 5) | byte-equal to the shipped file, so versioning stays a hash; no rendering code | a rule rendered per project from settings; more exact, but a generator to build and test |
| 11.11 | Flat skill layout, no hub | the rule routes; a hub adds a load and keeps nested children invisible | a generated hub with the nested children (upcoz-mobile's shape): one installer change, but every skill costs two loads |
| 11.12 | The rule's budget is 3,000 characters, enforced by a test | it is paid in every session; v1 is 2,296 | no cap |
| 11.13 | Prime keeps its static text while the rule file is missing | a project not yet refreshed would otherwise lose every instruction | drop it at once and rely on `kg doctor` |

## 12. Left out (YAGNI)

| Left out | Why |
|---|---|
| A generic "workflow step -> tool" engine or registry | D17; each mechanism sits at its concrete point |
| Per-project rendering of the rule file, or one rule per adopted feature | one static file stays byte-equal to the shipped one; the PR rows are one conditional paragraph |
| A generated hub skill | the rule routes; a hub adds a load and keeps its children invisible (3A.3) |
| Gate rules requiring a session goal, a plan or a spec | the goal steers and is no deliverable; the Output is the PR flow's plan; projects differ |
| Linking a document to a bead by hand (a stored field, a tool, a CLI, a gate rule on it); linking plan clones to a bead | documents come from the commits that name the bead (6, WT-7) |
| Restoring an archived goal; archiving on re-anchor | a goal for a bead comes back by anchoring it; re-anchoring only prints a mismatch line (5.3, WT-1) |
| The goal states "handed over" and "approval void"; the `life_feedback` list on close; the prime line naming rules with no kg source; a Stop text for the model | cut in round 1 (WT-12): each added a state or a line no next call depends on; 11.4 keeps the Stop hook silent |
| Embedding document content into the KG | the KG stores domain knowledge; confirmed rules go through the interview (PR 11.2) |
| Coordinating sessions on one bead through `state_projection` | per-root goals and the stale checks of 5.5 suffice until team use |

## 13. What was checked, and how

Every fact of section 2 carries its source in its "Where" column (files read in the working tree; the
`src/cli.ts` lines after L1's edit). Beyond those:

| Claim | Checked by |
|---|---|
| Hook channels: exit-0 stderr invisible; `additionalContext` on PostToolUse, Stop, SubagentStop; SubagentStop context goes to the subagent; Stop context continues the turn; `stop_hook_active`; rules in `.claude/rules/` (also from parent folders) and `paths:`; skill discovery paths; hooks inside a subagent carry the parent's `session_id` plus `agent_id`; background `Agent` launches report `async_launched` | Claude Code docs through Context7 on 2026-12-09: hooks ("Exit code 0", decision control, "Stop input", "SubagentStop input"), hooks-guide, memory ("Path-specific rules"), claude-directory ("rules"), skills ("Choose where skills load"); the last two items and the parent-folder loading from the round-1 review (findings 1, 4, 8) |
| `attachment_add` stores Markdown as `.bin` | run: `hashAndCopy('/tmp/kgwf-check/spec.md', '/tmp/kgwf-check/att')` through `npx tsx` returned `ext: "bin", mime: "application/octet-stream"` (temp folders only) |
| `state_checkpoint` persists nothing | its doc comment, and no `storage.create`/`update` call in the handler (grep) |
| 44 tools | the `proxyTool(` calls in `src/client.ts:414-916`, plus `session_list` (`:960`) and `session_update` (`:976`) answered by the client |
| The rule's tool and param names are registered | `src/client.ts` schemas read on 2026-12-09: `state_set_context` (`focus`, `next_step`, `current_issue`), `state_save_plan` (`source_path`), `attachment_add` (`source`, `issue_ref`), `goal_set` (`goal`, `done_criteria`; `issue_ref` comes with W1), `goal_clear` (W1) |
| A bead's sync file holds `issue_ref` and `issue_status` | one file of upcoz-mobile's `.knowledge-graph/sync/chunks/` read (3,102 files, named by `sync_id`) |
| The skills, their descriptions, the committed upcoz-mobile hub | `ls` and the `description:` lines of `.claude/skills/knowledge-graph/*`; upcoz-mobile `git ls-files .claude/skills/knowledge-graph` |
| The rule's size | the v1 text of 3A.2 (the fenced block's content) measured with `wc -m`: 2,296 characters; the PR paragraph adds 180 (v2 about 2,480); prime's replaced static text at `src/cli.ts:1750-1786` and `:1324-1330` |
| The installer seam | `2026-12-09-kg-team-readiness-design.md` 7.1 (read, not edited) |
| Module ownership | `docs/architect/M*/module.yaml` |
| KG consulted (hook-required) | first pass: `kg query` returned only the D21 and approval decisions of domain `kg-roadmap`, nothing in conflict; D22 pass: "Daemon not running", not started (no writes to `.knowledge-graph/`); round-1 correction: `knowledge_query` returned the round-1 rulings decision, consistent with this text |

Not checked: the subagent tool's matcher name in every Claude Code version (`Agent` today, `Task` in older
builds; W1 registers both and its test feeds both); `tool_response.status` values beyond `completed` and
`async_launched`; the cost of finding a bead's sync file by `issue_ref` among about 3,100 files (at most
every 10 minutes in `pre-edit`, once per prime); that the `Files:` git call stays inside the timeout on a
large repository; whether `Use when` descriptions trigger more often than today's (W0's acceptance checks
loading, not frequency); how often agents make the printed `goal_set` call (W1 measures it).

## Appendix A. Edits to the approved specs (applied on 2026-12-09)

Rewritten in round 1 (WT-14): A3 (the prime knowledge line) and A5 (a gate rule on stored documents) were
dropped, and A6 keeps only the hand-over row. The numbers are kept so references stay valid.

A1. PR design, 1A, row "0 Ticket received", column "New in this design": append `; the goal set from the
anchored bead and the Epic goal after approval (workflow-tools design 5.2)`.

A2. PR design, 1A, row "7 Review returns", column "KG today": after `issue_close` append ` (its hook ends
the session goal of that bead, workflow-tools design 5.3)`.

A4. PR design, 11.3, after step 4: `5. The text output ends with one ready life_store call per unmarked
finding, in the shape given below (workflow-tools design 7, W4).`

A6. PR design, 7.8, at its end: `A ready export also records the hand-over in the session state
(workflow-tools design 7, W4).`

A7. Links design, 13, "Not linked yet": replace `attachments;` with `attachments (documents are derived from
the commits that name the bead: workflow-tools design 6);`.

A8. PR design, 4.2 step 2: the skill's target becomes `.claude/skills/kg-pr-flow/SKILL.md` (flat, the only
layout Claude Code discovers), installed through the team-readiness installer (its 7.1), not
`.claude/skills/knowledge-graph/kg-pr-flow/` (workflow-tools design 3A.3).

A9. Links design, 6.1, row "Skill text": owner becomes `KG (the protocol rule .claude/rules/knowledge-graph.md,
row "every commit made for a bead"; kg-pr-flow)` (workflow-tools design 3A.2).
