# AI PR flow: general architecture (2026-12-09)

Status: owner-confirmed decisions, input for the detailed design. Not a design yet. The sections below the
decisions table follow D1-D20 and agree with the design spec after its cross-review.

Sources: `~/Downloads/Meeting Notes - Dec 9.md`, `~/Downloads/All Templates.md` (EPIC, OUTPUT, TODO,
EVIDENCE templates and VALIDATION_PROMPT, verbatim from the company).

## The company rule

Every PR carries five files: Epic (or a ticket link), Output, TODO, Evidence, Validation. Order: Epic
(reviewed and fixed by a human) -> Output -> TODO -> Evidence -> Validation. The files go on the PR, not
in the repo. One failing validation path fails the PR. A small hotfix still needs Evidence. Open
unfinished PRs as drafts so the bot reviews the final version. Each PR lists related or chained PRs.
Kiet's team has no human reviewer: the auto review bot plus green tests decide.

## Owner decisions (each confirmed on 2026-12-09)

| # | Decision |
|---|---|
| D1 | The flow is built as a feature of the knowledge-graph (KG) system, not as a per-repo script. |
| D2 | Epic source does not matter: generated from a prompt, or pulled from a ticket (Jira, DOPS tracker, other). |
| D3 | Storage is hybrid. The five files form a "PR packet" kept LOCAL in the KG (never git-synced, like session state), tied to an issue, and published to the MR/PR. Only confirmed business rules from Epic / Output become durable knowledge chunks that sync to the team. |
| D4 | Validation runs through existing agent CLIs (claude, codex, gemini, ccs profiles), chosen in one config file: runner name -> command. Changing provider or using a private API key is a config change. No provider SDK inside the KG. |
| D5 | The Validation file is a fixed-format contract; who produces it does not matter. Two producers: a local run (optional, a preview for the author) and a reviewer on the host: a person or a bot on GitLab / GitHub / Bitbucket. |
| D6 | The host bot is the gate for VALIDATION. It blocks the MR/PR until everything passes. Local never blocks on a validation verdict (amended by D11: local does block on completeness). |
| D7 | The bot ALWAYS validates again itself. A local PASS never counts for the gate (the validator must be independent of the author). |
| D8 | Everything ships inside the KG so the whole process can be carried to any other project. A project adopts it with KG commands (as it adopts skills and hooks today), not by copying scripts out of upcoz-mobile. Nothing in the flow may be specific to upcoz-mobile; per-project differences live in that project's KG config. |
| D9 | The four authored files (Epic, Output, TODO, Evidence) must be consistent with each other, accurate and trustworthy, so the bot's review passes because the files are true, not because they are worded well. They are generated FROM what the KG and the architecture docs already know, and checked by a deterministic linter before they are published. |
| D10 | Templates are data in one place, never code. When the company changes the structure of a template, the expected work is editing that template and nothing else. |
| D11 | A LOCAL gate blocks the creation of an MR/PR unless the packet is complete: (1) a bead (KG issue) or Epic, (2) Output, (3) TODO, (4) Evidence. Validation is not part of this gate. |
| D12 | SCOPE CORRECTION (owner, 2026-12-09, overrides D6 / D7 and components 6 and 7 below). The KG is independent: it has nothing to do with source management, CI, runners, host tokens or the host bot. The bot (or a human reviewer) on the host is somebody else's system; whenever it exists it returns a Validation file, and which model it uses is not the KG's concern. The KG's job ends at: the four authored files (grounded, consistent, trustworthy), an OPTIONAL local validation run that writes a Validation file in the same fixed format, a local gate, and whatever makes a CLI agent understand that all four files are required. Out of the KG: host adapters, the bot job, CI bundles, pipeline secrets, runner images, the bot's model, what the gate does with NEEDS_REVIEW. |
| D13 | Every Epic is a KG bead (issue). The bead's description follows the Epic template; an Epic generated from a prompt or taken from Jira / DOPS is imported into a bead that keeps the source link. The bead is the ticket the company rule speaks of ("the Epic lives in the ticket"), so it syncs to the team like any bead. One bead may have several packets (one per branch / PR: the company's chained PRs); a packet (Output, TODO, Evidence) belongs to exactly one bead. The Epic text for the PR is rendered from the bead. To add to beads: an "approved" mark (who, when), the template-role check of the description (D10), and the fix of the ghost-issue bug on bead edits (`tools/evolve.ts`, found by the 2026-12-09 review). |
| D14 | The KG never calls a git host. It writes the packet's files to a folder; the CLI agent that opens the MR/PR attaches them with the host tool already on the machine (`glab`, `gh`), following the skill. No `kg pr publish`. |
| D15 | Which files the local gate requires is CONFIG, not code. Today: bead/Epic, Output, TODO, Evidence. The owner must be able to also require the Validation file (produced by the local run) by changing config only: the gate then demands a Validation whose verdict is for the current content (diff hash and packet hash) and whose status is one of the accepted ones. The rule ships from the first build, switched off. |
| D16 | Room to scale to "which model / CLI / API key writes which file". (a) Every file of a packet records who wrote it: producer (agent session, runner, person), runner name, model, time. (b) A runner is generic: a named command that takes a prompt and writes a result, with the credential it uses named by environment variable. (c) Config maps each STEP (write Epic, write Output, write TODO, write Evidence, validate) to a runner; in the first build only the validate step uses it and the four files are written by the session's own agent. Assigning a runner to another step later is a config entry plus that step's prompt template, not a redesign. |
| D17 | DIRECTION (owner, 2026-12-09): the KG is to become a tool for building a harness around Claude, not only a knowledge graph. The PR flow is the first workflow of that harness. It is built concretely (no generic workflow engine yet), but its three seams stay general and are named neutrally so a second workflow can reuse them: templates with role declarations, runners mapped to steps, and gates (a check command plus a hook that calls it). |
| D18 | The command line that starts an agent is a per-machine setting (owner runs `ccs claude`); project config names runners, the machine config names how each is launched. |
| D19 | Config has a shared file (committed) and a local file (git-ignored), as Claude Code does, over a user-level default; local wins except for the team's gate rules. |
| D20 | MAIN PURPOSE (owner, 2026-12-09): everything in the system carries information about everything related, so that looking at one problem shows what it is connected to. Example: a hotfix creates bead A; the system must find the feature done earlier under bead C and connect the two. NOT YET DESIGNED. Facts today: a bead links to knowledge chunks (backward scan on `issue_create`), but the scan skips other beads on purpose (`src/tools/issue.ts`: "issue<->issue is blocked_by's job"), so bead-to-bead discovery does not exist; a packet's facts (touched files and modules, the MR/PR address, the commit) are local-only and never reach the bead; the last 200 commits of upcoz-mobile name KG chunks in `Refs:` but never a bead. To design after the cross-review: three kinds of link for a bead: by meaning (similar beads, open and closed), by code (beads whose changes touched the same files or modules, from a durable footprint written to the bead when its packet finishes and from the local git history), and by knowledge (beads that share rules, decisions or learnings); plus the one place a person or an agent sees them (when a bead is created, in `issue_show`, and in the `kg prime` block). |
| D21 | PROACTIVE USE OF THE KG ECOSYSTEM (owner, 2026-12-09, after seeing that agents neither set the session goal on their own nor clear it when the work is done): inside the workflow, agents must use the KG's own tools proactively, and every tool the KG supports has a stated place in the workflow. His examples: the session goal (set when work starts, cleared when it is done) and files linked to the bead (evidence, spec, plan files). Facts today: `goal_set` tells the agent to call it only after the user confirms and never speculatively, and `kg prime` only suggests proposing one; there is no `goal_clear` tool, only the `kg goal clear` command, and neither `issue_close` nor a finished task touches the goal; attachments accept images and PDF only (`src/tools/attachment.ts:35`), so a spec or a plan cannot be attached to a bead. Designed in `2026-12-09-kg-workflow-tools-design.md`. |
| D22 | ONE STANDARD PROTOCOL AS A RULE (owner, 2026-12-09): the workflow is one standard protocol, written as a rule for every project that has an initialised KG; his suggestion is that `kg init` creates it. Reason in his words: the KG skills trigger too rarely and agents barely use them. Facts today: no project has a KG rule file; `kg setup-skills` installs its 8 skills nested as `.claude/skills/knowledge-graph/<name>/SKILL.md`, a layout Claude Code does not discover (in a freshly set-up project `Skill("kg-session-state")` is "Unknown skill"), so none of them can trigger; upcoz-mobile has one hand-written hub skill the installer does not produce; the skill descriptions are written around user phrases, not around moments in the work. Reading taken: rule = WHEN (always in context), hooks = the rows that must not be skipped, `kg prime` = the state-dependent next step, skills = HOW. Content designed in `2026-12-09-kg-workflow-tools-design.md`; the installer in `2026-12-09-kg-team-readiness-design.md`. |

## Local completeness gate (D11, D15)

- One gate, local, at the opening of an MR/PR or the marking of one as ready: "is the packet complete and
  consistent?" (no model, seconds). Whether the implementation is correct is the host reviewer's question,
  outside the KG (D12).
- Slot 1 is the Epic, which is an approved bead (D13). Which slots a mode requires is config (D15: a locked
  shared setting whose default comes from the template set); a hotfix requires Evidence only, and the
  Validation slot ships switched off. Every packet belongs to a bead, a hotfix's too: a hotfix's bead has a
  title, a description and a source link, no Epic sections and no approval (the minimal part of D20).
- "Complete" means the required slots exist AND the packet linter (D9) passes; a file that exists but is
  empty or inconsistent does not count.
- The gate is a command (`kg pr gate`) plus a Claude Code hook before the Bash commands that open or ready a
  change (`glab mr create`, `gh pr create`, a push that creates a merge request, marking ready) and before a
  `git push` that changes a change already handed over. Drafts pass. The hook blocks every gap of the
  branch's own packet (an unreadable packet, or one written with other template roles, included) and opens,
  with one line saying why, only where it cannot judge (no adoption, not a git repository, a broken team
  template set, its own error, another repository, a change number it cannot match). A bypass needs a
  stated reason, is recorded, and is handed over with the change. It ships with the KG's existing hook
  installer (`kg setup-hooks`, D8).
- Local marks stop mistakes, not cheats: everything the local gate reads is a file the author's agent can
  write. A hard gate lives off the author's machine: a project's own CI running `kg pr gate --packet-dir` on
  the handed-over files against the change's diff (the KG ships the command, never the job, D12), or the
  host's rule that the author cannot approve (a second person; a solo owner has none).
- Known holes of the local gate: a change opened in the host's web UI, a command hidden in a script, an
  agent outside Claude Code that does not run the gate, a bypass. A project's CI gate catches them; that is
  the project's choice, not the KG's (D12).

## Templates as data (D10)

- One templates folder holds the five templates (Epic, Output, TODO, Evidence, validation prompt). The KG
  ships the company's current set as the default; a project that overrides commits its own whole set, so
  every teammate reads the same one; a set that is not tracked by git, or has uncommitted edits, is not
  used.
- Code reads ROLES, never headings: each template declares, next to its text, which part plays which role
  (acceptance criteria, requirements, tasks and Definition of Done, the evidence table and its columns, the
  status words, the verdict line). Renaming, reordering, adding or removing a section is an edit of the
  template and its role declaration only.
- A packet records the version of the templates it was written with.
- Honest limit: a change of structure is a template edit. A change of MEANING (a new kind of check, a new
  computed value) needs code.

## Grounding and consistency (D9)

1. **Grounded generation**: the Epic draws on stored business rules and decisions of its domain; the Output
   on rules, decisions, operational learnings (`life:*`) and, where the project has gated architecture docs,
   the contracts of the modules the change touches; the TODO follows those modules; Evidence comes from
   test runs the tool captured (command, exit code, output digest, diff hash), never from typed results.
   Only trustworthy knowledge is written as fact; a hypothesis is put to the person as a question.
2. **Consistency by construction**: every Epic criterion, Output requirement, TODO task and Evidence row
   carries an id and names the item it serves, inside the company's template format.
3. **Packet linter** (deterministic, no model): coverage both ways, no orphans, cited files, tests and
   commands exist, no ticked task without evidence, evidence captured for the current diff hash. The gate
   and the hand-over refuse a packet that fails it.

Feedback loop: a Validation file that comes back from the host is read locally; each FAIL / NOT_PROVEN
finding becomes an operational learning, so the next packet covers that gap. Operational learnings stay
on the machine that stored them (they are not synced), consistent with D3. Limit: grounding makes the
files complete and honest; it cannot make wrong code pass, and it must never be used to hide a gap.

## Components (all inside the KG, D12)

```
 ticket / prompt
       |
 [1 Epic bead] --approved--> [2 Packet generators (skill)] --writes--> [3 Packet folder (local only)]
       |                                                                    |
 [4 Knowledge extraction] <-- confirmed rules                     [5 Linter + gate + hook]
                                                                            |
                                       [6 Optional local validator] -> [7 Hand-over folder] -> agent attaches
                                         (runner per step, D16)          with glab / gh (D14)
```

1. **Epic bead** (D13): a KG issue whose description follows the Epic template, with a source link and an
   approval mark (who, when, for which content) that any later edit voids. It syncs to the team.
2. **Packet generators** (skill): Output, TODO and Evidence from the approved Epic and the KG, written by
   the session's own agent; each file records who wrote it (D16).
3. **Packet folder**: Output, TODO, Evidence, the run ledger and an optional Validation, local only, one
   per branch, tied to one bead. Never exported to `.knowledge-graph/sync/`.
4. **Knowledge extraction**: business rules confirmed in Epic / Output go through the interview protocol
   into `knowledge_store`, linked to the bead.
5. **Linter, gate and hook** (D9, D11, D15).
6. **Optional local validator** (D4, D5, D16): the company's validation prompt through a runner from
   config; writes a Validation file in the company format. It blocks nothing unless config requires it.
7. **Hand-over folder** (D14): the files for the change, written to disk; the agent attaches them. Beside
   them, the packet manifest and the run ledger, for a project's own CI gate.

Three seams stay general for a second workflow (D17): templates with role declarations, runners mapped to
steps, gates (a check command plus a hook). They are separate modules with neutral names inside the PR
flow's one source folder; they move to a folder of their own when a second workflow arrives. No workflow
engine.

## Constraints the design must respect

- Evidence and a local verdict are tied to the CONTENT of the change (a hash of the diff), not to a commit
  SHA: upcoz-mobile's `auto-rebase` bot rebases MRs on the server, which changes every SHA. The diff is
  taken with one line of context, against the remote-tracking target, and leaves out the KG's own data
  folders (`sync/`, `attachments/`, `reports/`, `state/`) but not its committed policy (`settings.json`,
  `pr-templates/`).
- Hotfix: a bead and Evidence only; the KG fits the project's own hotfix procedure without changing it. A
  hotfix packet keeps its mode on a new branch only for content captured on the hotfix branch.
- Drafts are not gated.
- The local validator uses the company's prompt and output format unchanged, so its result reads like the
  host reviewer's.
- Nothing names upcoz-mobile outside examples and config defaults (D8).
- Settings that one person may change (the launcher, a model, requiring Validation for oneself) live in
  the local or user layer; the team's gate keys are read from the shared file only (D18, D19).
- The knowledge-graph repo has gated architecture docs (`docs/architect`, ownership gates O1/O2 on
  `src/**/*.ts`): every new source file belongs to exactly one module.
- KG content boundaries stay intact: the packet is a new local-only boundary, not embedded, not searched.
  Only extracted rules are chunks.

## What exists vs what to build

| Need | Exists today | To build |
|---|---|---|
| Epic | KG issues (`issue_*`), DOPS / Jira tools, `brainstorming` | Epic in the bead (text edits, `source`, approval mark, long descriptions), role check, bead edits that leave no archive ghost |
| Output, TODO | `writing-plans`, `state_save_plan`, `state_task_upsert`, plan-approval rule | generator skill in the company format, ids and links |
| Evidence | `verification-before-completion`, `make gate` output, KG attachments | captured runs, evidence sync |
| Gate | `kg setup-hooks` and its PreToolUse hooks | `kg pr gate`, the Bash hook (open, ready, push after hand-over), the prime block; `kg pr gate --packet-dir` for a project's CI |
| Hand-over | `glab`, `gh` on the machine | `kg pr export` (files to a folder, plus the manifest and run ledger) |
| Validation | installed agent CLIs (claude, codex, gemini, ccs) | runner config, per-machine launcher, optional `kg pr validate`, verdict parser |
| Settings | `~/.knowledge-graph/knowledge.json` (machine), `.knowledge-graph/config.json` (project identity) | shared and local settings files over the user file (D19) |
| Durable knowledge | `knowledge_store`, interview protocol, `decision_record`, `life_store` | extraction from Epic / Output; feedback from a returned Validation file |

## Suggested build order

1. Bead edits without archive ghosts (prerequisite of D13).
2. Settings layers, templates, linter, captured evidence, reading a bead.
3. Epic bead approval, gate (local and `--packet-dir`), hook, prime block, hand-over.
4. Optional local validator, runner config and launcher (needs 2 and 3).
5. Generator skill, knowledge extraction, feedback.

Detail and dependencies: the design spec, section 15.

## Open questions for the design

None at this level. The design spec's section 16 lists the defaults it chose that the owner may reverse,
and links between beads (D20) are designed in `2026-12-09-kg-links-design.md`.
