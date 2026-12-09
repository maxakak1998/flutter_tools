# Team-readiness spec (2026-12-09-kg-team-readiness-design.md, 526 lines) - round-1 adversarial review, verbatim, then the rulings.

## review-team-readiness (opus), received 2026-12-09

Verdict: a plan can be written once the 5 fixes below land in the spec (findings 1-5 must change; 6-10 also need it).

FINDINGS
1 BLOCKER 5.2 R0 "locally changed" = updated_at > last_import_at. My scratch run (/tmp/review-team-readiness/exp.mts) shows a confidence-only updateChunk, which is what knowledge_validate does, stamps updated_at. A new chunk created by import keeps the REMOTE updated_at (a 2099 date read as "locally changed"), so the spec's claim that only one machine's clock matters is wrong. With R5 writing no file, a later teammate edit of that chunk becomes a false R3 conflict. R8 (last_import_at not advanced) and kg sync resolve make the same false positives. Fix: keep a per-machine map in the manifest, sync_id -> hash of the export projection at its last import or write; "locally changed" = the current hash differs from it.
2 HIGH 1.1/2.3: claim A is wrong for upcoz-mobile. `.knowledge-graph/sync/manifest.json` is still TRACKED (git ls-files; the ignore rule came later with no `rm --cached`; the HEAD copy dates from Sep 8), so a fresh clone does import. It is also a tracked file every daemon rewrites (dirty now), which blocks `git pull` on any machine once someone commits it. Fix: one plan step runs `git rm --cached` together with R7; T-0 covers both the tracked and the ignored case.
3 HIGH R3: keep-local writes the whole DB version, so it drops the teammate's attachment_refs (meant to be a set-union) and bead_links (latest-at merge plus re-export in links design 6.2). The links design also contradicts R0's "never decides". Fix: merge fields always merge, whichever side is kept; R3 ignores differences found only in those fields.
4 HIGH: the delete pass is outside R3. A chunk created or changed here whose file vanishes (`git stash -u`/`git clean`, a checkout or rebase onto a branch without the file, discarding noisy sync files) is deleted silently, and its local learning fields are lost for good. R2 (no cooldown) makes a mid-rebase import more likely. Fix: delete-by-absence skips locally changed chunks and records a `kind: delete` conflict instead.
5 HIGH: version skew between machines is not covered. exportChunk drops any field it does not know (format.ts:28-30), so a teammate on an older kg strips bead_links/issue_approval and commits the result. installed.json content hashes have no order, so an older kg's `kg init` reports "updated" and downgrades the committed hooks and rule, and the two machines flip it back and forth. Fix: a min-kg/format version in config.json; refuse to export or install when the project is newer; keep unknown fields through import and export.
6 MED R6: a parseable edge file that is "not wanted" gets deleted even when its endpoint is only deferred (R8) or not imported yet, and that deletion is committed. Edges die only with chunks: there is no unlink tool and import never removes edges. Fix: delete an edge file only when an endpoint's chunk file is absent.
7 MED 4: hooks walk up from $PWD, which moves after a Bash `cd` (the comment at setup-hooks.sh:1136 says so), while the MCP server stays at its start folder. A session that cds into a nested project then has its consult gate and `kg context` reading a different KG from the MCP tools. Fix: hooks start the walk at $CLAUDE_PROJECT_DIR.
8 MED 7.1: upcoz-mobile's hub `.claude/skills/knowledge-graph/SKILL.md` is a loadable skill that routes to the nested children, so "they never loaded" is overstated, and removing the children leaves the router pointing at nothing. Two of the nested copies (kg-beads, knowledge-graph-guide) differ from the shipped files, with no recorded hash. Fix: remove only copies byte-equal to a shipped version, and handle the hub explicitly.
9 MED: Claude Code merges identical hook handlers into one run (hooks docs), but an old local `kg prime` and the new `.claude/hooks/kg-run.sh prime` are different strings, so every hook runs twice on existing machines, and the README says not to re-run `kg init`. Fix: `kg-run.sh prime` detects KG registrations in the local file and prints the one fix line.
10 MED: `kg init --force` would mean both "allow a nested project" and "overwrite local edits". Use a separate flag (`--overwrite`).
LOW: R8 plus R2 means a full importAll before every write while Ollama is down (the spec calls this a feature; its cost is not measured). The user-scope MCP registration (O7) fails in every repository without a KG. In 8.3 Part B the consult gate exits 2 by design, so "every registered command exits 0" cannot hold.

VERIFIED TRUE
- A for projects made by `kg init`: importIfNewer returns null without a manifest (experiment), and daemon.ts:165 and :450 do the same.
- B: experiment shows blocked=1, content not imported, .conflicts.json written.
- C: export.ts:104 sets created_at = now; upcoz-mobile commits rewrite 376 of 376 edge files.
- A failed export is dropped from the queue (auto-export.ts:176-178).
- Export writes over a marker file (export.ts:122).
- accept-remote sets only the lifecycle (daemon.ts:1157).
- .claude/settings.json loads only from the starting folder (Context7).
- Moving project-root.ts into discoverProject is compatible: the PR spec's root is also the folder that holds .knowledge-graph, used with `git -C`.

NOT ADMITTED
- Branches and the MR flow: upcoz main accepts MRs only, mr-hygiene wants one commit per MR, and the auto-rebase bot cannot resolve JSON conflicts, so 8.4's "push and pull twice" cannot run as written.
- Worktrees (agent isolation) get a second DB, a cold re-embed and no goal or anchor.
- Nobody reviews what agents commit into the KG.

CAN BE CUT
- installed.json and the 5 doctor states: git diff already shows local edits; doctor needs only equal/differs/missing.
- artifacts.json target checks: a fixed folder tree does the same.
- `kg root`: the parity test can run `node -e`.
- Status shown in 4 places: the hook plus `kg sync status` is enough.
- R8: shrink it to a per-chunk catch that keeps the cooldown.

---

# RULINGS (team-lead, 2026-12-09, automated mode) - the work order for the round-1 fix

Apply every finding 1-10 and the three LOW items as the reviewer's "Fix:" says, with these decisions:

TR-1 (finding 1) "Locally changed" is decided by CONTENT, never by time: a per-machine map sync_id -> hash of the export projection at the last import or write. Remove every rule that compares updated_at with last_import_at.
TR-2 (finding 2) Correct claim A: true for projects made by `kg init`, false where the manifest is still tracked (upcoz-mobile). The catch-up of an existing project includes `git rm --cached` of the manifest; that step runs in the project's own repo by its owner, never by an agent from outside. T-0 covers both cases.
TR-3 (finding 3) attachment_refs, blocked_by and the links design's bead_links are MERGE FIELDS: always merged by their own rule whichever side wins; a difference only in them is never a conflict. Say that this matches links design 6.2.
TR-4 (finding 4) Delete-by-absence never deletes a locally changed chunk; it records a `kind: delete` conflict.
TR-5 (finding 5) Add a format version to `.knowledge-graph/config.json`; an older kg refuses to export or install into a newer project and says so; import and export carry unknown fields through unchanged.
TR-6 (findings 6-10) Accepted as written: edge files die only with an endpoint's chunk file; hooks walk up from $CLAUDE_PROJECT_DIR; only byte-equal legacy skill copies are removed and a hand-written hub is left alone and reported; `kg-run.sh prime` prints one fix line when KG hooks are still registered in the local settings file; a separate `--overwrite` flag.
TR-7 (CAN BE CUT) Cut `kg root` (the parity test uses node). Sync status is shown in two places only: the hook line and `kg sync status`. R8 shrinks to a per-chunk catch that keeps the cooldown. KEEP `installed.json` (without the recorded hash a stale shipped file cannot be told from a person's edit, so safe auto-update is impossible) but doctor shows four states: ok, stale, modified, missing; "not managed" is a note line, not a state. KEEP `artifacts.json` (it is the agreed seam with the workflow-tools design) with ONE target check: refuse a skill target Claude Code would not discover.
TR-8 (LOW) State the cost of an import before every write while Ollama is down, or remove that path with TR-7's shrink. The MCP server started in a folder without a KG must end with one clear line, not a bare "Connection closed". 8.3 Part B asserts the expected exit code per hook, not 0 for all.
TR-9 (NOT ADMITTED) Add a section "What this still does not cover": projects whose main branch takes merge requests only (JSON sync conflicts inside a one-commit MR and an auto-rebase bot), agent worktrees (a second database, cold re-embed, no goal or anchor), and review of what agents commit into the KG. Rewrite acceptance 8.4 so it can run: two clones of a bare remote on one machine; say plainly that a real second machine was not tried.
