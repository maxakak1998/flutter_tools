# Live checks with real Claude Code sessions (owner checklist C), 2026-12-10

Owner asked the agent to run every item of checklist C itself and prove it. Three testers (sonnet) ran real
`claude` sessions (headless `claude -p`, one interactive session in tmux) on scratch projects under `/tmp`;
nothing touched upcoz-mobile or this repository's KG. The lead re-opened each evidence file and matched every
quoted proof line before accepting a row. Build under test: deployed `146433e` (`KG_FORMAT` 2).

The tester reports are copied next to this file (`live-2026-12-10/`); raw evidence (session transcripts,
stream-json, command output) stayed in `/tmp/kg-live/*/evidence/` and is not kept.

## Result

| Checklist C item | Result | Proof (quoted from the session transcript or command output) |
|---|---|---|
| 1. W1 coordinator check | PASS 6/6 (items 2-7b; 1, 7a, 7c seen in the lead session) | item 2 `No session goal. Set it from bead proj-uowmudj now: goal_set {...}`; item 3 `Source: set by agent, unverified (goal_set); set just now`; item 4 `Goal not changed: the session goal belongs to the lead session`; item 5 `Goal ended: proj-uowmudj closed` and archive `end_reason: "bead proj-uowmudj closed"`; item 6 audit rows for goal_set and issue_close; item 7b (interactive tmux) `[KG] Plan finalized. Capture it now: - state_save_plan {source_path: ".../plan-a-one-line-change-wondrous-oasis.md"}` |
| 2. W3 Epic goal from `kg pr approve` | PASS | no TTY: `needs a terminal: a person approves an Epic` (exit 2); pseudo-terminal on the scratch project: `Source: Epic proj-fmz4sk1 v1, approved by owner-test`, goal origin `epic`, no new goal_set in the audit |
| 3. L2 `kg links confirm` | PASS | no TTY: `needs a terminal: a person confirms a link` (exit 2); pseudo-terminal: `fixes confirmed by owner-test 2026-12-10`, reverse side `fixed_by` |
| 4. PR sub 4 `kg pr validate` | PASS | claude runner: `validation pass` in 126 s, exit 0 |
| 5. PR sub 5 full feature | PASS | `kg pr new` -> approve -> 4 step beads -> evidence runs -> lint -> gate blocked first (`P2 EVIDENCE.md: required part ... is empty`, `C6 ... no row for R-1`) then passed -> export (`recorded the hand-over in the session state`) -> feedback with ready `life_store` calls |
| 6. TR6 live, two machines | PASS 4/4 | rule `# Knowledge Graph protocol (kg protocol v1)` and skill kg-storing load on A and B; `BLOCKED: Knowledge Graph not consulted before editing` then the edit passes after `kg query`; held conflict `Resolved 07aca092-... (edit): keep-local`, hook `SYNC CONFLICTS DETECTED`; both clones same HEAD, same chunk files (1069) |

## The edge-count difference after convergence

After convergence clone A held 392 edges and clone B 399 while the chunk files were identical. A rebuilt
fixture reproduced it: manual (synced) edges 339 = 339 on both sides; the whole difference is 3 automatic
`RELATES_TO` edges from an imported ARCHIVE chunk to its live chunk, present on one side only. Auto edges are
derived per machine and never synced (`src/sync/export.ts:88`, `src/sync/import.ts:312`); the linker skips an
archive as a target but not as a source (`src/engine/linker.ts:44`), and evolving the live chunk drops its auto
edges in both directions (`src/engine/linker.ts:196`, via `src/tools/evolve.ts:250`), so which archive edges
survive depends on the order of imports and evolves. Not a sync bug; archives are hidden from search since
`146433e`, so the edges change no result. Possible clean-up: skip archives as auto-link sources.

## Findings to fix (none blocks use)

1. `kg sync status` does not list a KG-held conflict (`.conflicts.json`); only the prompt hook prints it.
2. `kg pr evidence run` refuses a dirty tree, and the KG itself dirties it (`config.json`, `sync/`): the agent
   must commit KG data first. The kg-pr-flow skill does not say so.
3. `kg pr approve` does not start the daemon; with no Claude session open it fails until `kg serve-standalone`.
4. `kg links confirm` typed outside Claude needs `--session <id>`.
5. A subagent's `goal_set` returns `ok: true` (and audits ok) while the hook says "Goal not changed"; the goal is
   right, the answer misleads.
6. Archives are auto-link sources (above).
7. `knowledge_evolve` writes the archive and the SUPERSEDES edge before re-embedding; a later failure leaves both
   in one database, never exported (the MCP schema stops the input that triggered it).

Cost: the two headless PR-flow sessions about 2.66 USD plus one validate model call.
