# KG work loop: implementation plan

Date: 2026-12-11. Bead: knowle-2zko3cv. Spec: `docs/superpowers/specs/2026-12-11-kg-work-loop-design.md`
(sections 1, 1b, W5.1-W5.8, 4-8) with the advisor's accepted changes (`...-review-advisor.md`, spec section 8).
Owner rulings that win over older text: no approval command at all (W5.7); no hotfix or chore exception, all four
files always; the general skill is `kg-work` (/kg-work), replacing `kg-pr-flow`, diagrams and one-line steps,
under 150 lines, a conductor; full autonomy mode (W5.8).

Amended after the independent review `2026-12-11-kg-work-loop-plan-review.md` (verdict GO once fixed). The lead
accepted H1-H3, M1-M7 and L1-L6 as the review's fixes say; the tags `[H1]` ... `[L6]` below mark each change.
Lead cuts: the tick snapshot moves into U1; `kg pr history` is cut (one skill line instead); `--short` stays.

Every builder brief carries: "Before writing, load the skill `andrej-karpathy-skills:karpathy-guidelines`
(or Read ~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md)."

## 0. Facts checked in the code before planning

- No packet exists anywhere: `.knowledge-graph/state/pr/` is absent in the KG repo and in upcoz; neither has a
  `pr` section in `.knowledge-graph/settings.json`.
- Both repositories already register `kg-pr-gate.sh` in their committed `.claude/settings.json` (line 311) `[H1]`:
  the hook runs there today and is silent only because there is no `pr` section (`gate.ts:236`).
- No bead carries an approval: `grep '"issue_approval": "{'` over both sync folders finds 0 files.
- `KG_FORMAT` is 4 on this branch (`src/version.ts:30`), deployed to `~/.knowledge-graph` on this machine only;
  main's `src/version.ts` has no `KG_FORMAT`/`ARTIFACTS_HASH`, so the E2 "forgotten raise" check
  (`scripts/team-onboarding-test.ts:441-483`) compares against a base without a hash and passes either way.
  The KG repo's own `.knowledge-graph/config.json` says `kg_format: 4`; upcoz says 2. The daemon raises the
  committed `kg_format` at start (`daemon.ts:149-152`) `[L4]`.
- The epic is NOT a file in the packet folder: it is the bead's text (`packet-store.ts:270-272`,
  `render.ts:69-72`); export renders `EPIC.md` from the bead (`export.ts:33-46`).
- `EPIC.roles.json:12` already declares a required `# Assumptions & Constraints` section.
- `EVIDENCE.roles.json:24` declares `reproduce_failure` as a plain section (not an item list).

## 1. Units in build order

Spec order: W5.5, W5.1 (with W5.7, the short template set, the hotfix-mode removal, W5.6), W5.4, W5.2-lite,
W5.8, W5.3 last. W5.3 needs no code once `kg pr switch` is cut (spec section 8): its classification table ships
inside the skill (U6). U4 and U5 are split `[M6]`. Ten units, each finishable and testable by one builder:

| # | Unit | Spec |
|---|---|---|
| U1 | Steps core: steps without approval, `(after T-x)`, epic close refusal, `kg pr tick` (with the tick snapshot), lint I3/W4/W5 | W5.5 |
| U2 | Steps visible: step line in prime and pre-edit, blocked-step warning, step refs folded for goal compares | W5.5 |
| U3 | Remove the approval command and every approval check | W5.7 |
| U4a | Remove hotfix mode and claims; extra modes ignored | W5.1 |
| U4b | Short pre-filled template set; the Problems section (all roles changes) | W5.1, W5.2 |
| U5a | Mandatory flow: kg init writes `pr`, no `kg pr remove`, hook/doctor/prime when kg-work is installed, S6 push block | W5.1 |
| U5b | The tracked packet mirror | W5.6 |
| U6 | `kg-work` skill as a shipped artifact; `kg-pr-flow` retired; rule text; KG_FORMAT 5 | W5.4, W5.3 |
| U7 | Write-back lite: Problems log W1, findings W2, `kg pr status --resume` | W5.2 |
| U8 | Full autonomy: `review` in the packet, validation required, V4, prime/hand-over show it | W5.8 |

Every unit ends with: `npm run build`; its verify list; the `sync-docs` skill (CLAUDE.md, `docs/`); one commit
ending `Refs: knowle-2zko3cv`. Each unit lists the tests it breaks; a builder adapts exactly those, never weakens
an unrelated assertion. Deploy (`bash install.sh`, which also kills the stale daemon) happens only after the
**Gate D** steps in section 2: no build containing U5a is deployed before them `[H1][M7][L4]`.

---

## U1 Steps core (W5.5)

Files and behaviour:

1. **Steps are created without approval** (the spec's "each task is a step bead" is false today).
   - `src/tools/step-ref.ts:18,76-107`: drop `EpicView.approved`; `planStepSync` always returns `create`; drop the
     `skipped` "no valid approval" text; `live` = every desired ref.
   - The closed-Epic skipped text (`step-ref.ts:77`, "its steps were closed with it") becomes
     `Epic <ref> is closed; its steps are not synced` `[L2]`.
   - `src/tools/issue-steps.ts:35`: stop passing `approved: approvalView(epic)...` (import of `approvalView` goes).
2. **Task order `(after T-1.2)`**.
   - `src/pr/roles-parse.ts:25,57-60`: before `REFS_AT_END`, strip one trailing `(after T-a[, T-b])` group into a new
     `Item.after: string[]` (empty for every other item). `- [ ] [T-2.1] text (R-1) (after T-1.2)` gives
     refs `[R-1]`, after `[T-1.2]`. The word `after` in code is not a template token (PR5 stays green).
   - `src/pr/lint.ts` `checkIds` (134-164): new rule **I3**: an `after` id that is not a task of the same file.
   - `StepSpec` (`step-ref.ts:14`) gains `after: string[]`; `checkStepRequest` validates them as TIDs;
     `planStepSync` blocked_by = previous-phase steps ∪ `after` steps (deduped, stable order);
     `desiredSteps` (`src/pr/steps.ts:24`) passes `after`.
3. **An epic cannot close while a step is open** (spec claim "cannot close early" is false: `issue.ts:419-446`
   sweeps steps closed).
   - `src/tools/issue.ts:415-447` `handleIssueClose`: delete `sweep`; when the bead is not a step and any
     `<ref>/...` step bead is not closed, throw
     `Cannot close <ref>: N step bead(s) still open (<refs>) | fix: tick them (kg pr tick T-x) or drop the packet (kg pr abandon)`.
     Return type loses `closed_steps`/`closed_step_ids`; fix the caller in `src/daemon.ts` (export queue) and
     any `issue_close` result printer (grep `closed_step`). `kg pr abandon` stays the escape (dropped steps are closed).
   - Confirm `classifyError` (`src/client.ts` ~179) maps "Cannot close" to `validation`; add the pattern if not
     (and a case in `scripts/envelope-test.ts`).
4. **`kg pr tick <T-id> [--undo] [--packet ID] [--session ID]`** (new handler in `src/pr/cli.ts` PR_COMMANDS,
   logic in `src/pr/steps.ts` `tickTask`).
   - Lock: `mkdirSync(<packet dir>/.tick.lock)` with retry up to 5 s, removed in `finally`; a lock older than
     30 s is broken (removed, one stderr line) `[L1]`.
   - Open parsed; find the task item; for a tick (not `--undo`) refuse with exit 1 and the lint lines when W4
     (including staleness, see below) or W5 would fire for THAT task; otherwise rewrite only the checkbox
     character on the item's line.
   - **Tick snapshot** (moved here from U7, lead cut 1): a tick stores
     `packet.ticks[T-id] = {at, diff_hash, served: {<id>: sha256(text)}}`; `--undo` deletes it.
     `PacketJson.ticks` is optional (old packets read as `{}`).
   - Then `syncSteps` (stderr lines, exit code unchanged). Prints `ticked T-x` / `unticked T-x`.
5. **Lint rules** (`src/pr/lint.ts`, a new `rulesW(ctx)` added to `RULES` at 502):
   - **W4**: a ticked task that serves an `evidence_required` item needs, for that item, a latest proof that
     passes and is not dirty (reuse `latestProofs`, the E2 logic at 414-427). Plain lint checks only that such a
     passing proof exists; the staleness check (`diff_hash` equal to the current diff) runs at tick time and with
     `--complete` only `[M3]`. No diff hash under `--complete`: info line "W4 staleness skipped".
   - **W5**: a ticked task whose blocker (any task of the highest lower phase, or an `after` task) is unticked:
     "ticked before its blocker T-1.3 | fix: tick T-1.3 first, or kg pr tick T-x --undo".
   - Add `W4: ['tasks','evidence_table']`, `W5: ['tasks']` to `RULE_NEEDS` (25-31).

Tests:
- `scripts/step-beads-test.ts`: Part C (143-162) "closed with it" becomes "close refused while steps are open;
  closes after every step is ticked or after abandon"; line 213 ("close sweep still closes a step") inverted;
  every case that relied on approval to create steps (12 approval mentions) now creates without one; new cases:
  `after` adds the blocker; a bad `after` is rejected by `checkStepRequest`; the reworded closed-Epic text.
- `scripts/pr-parse-test.ts`: `(after T-1.2)` alone and after refs.
- `scripts/pr-lint-test.ts`: one mutation each for I3, W4 (missing run, failing run in plain lint; stale run only
  under `--complete`), W5.
- `scripts/pr-steps-test.ts`: `kg pr tick` ticks/unticks one line, refuses on W4 (stale run too) and W5, writes and
  removes the snapshot, two concurrent ticks both land, a 31-second-old lock is broken.
- `scripts/live-findings-test.ts` and `scripts/issue-ghost-test.ts`: grep for `issue_close` expectations of a sweep.

Docs: CLAUDE.md (step beads paragraph, `kg pr` command table: `tick`, `issue_close` behaviour), `docs/tools.md`
(issue_close). If `skills/kg-beads/SKILL.md` says closing an epic closes its steps, leave it and note the line for
U6 (skills are artifacts; U6 changes them together).
ARTIFACTS_HASH / KG_FORMAT: unchanged (no artifact touched).

Verify:
```
npm run build
npx tsx scripts/step-beads-test.ts; echo "exit $?"
npx tsx scripts/step-links-test.ts; echo "exit $?"
npx tsx scripts/pr-parse-test.ts; echo "exit $?"
npx tsx scripts/pr-lint-test.ts; echo "exit $?"
npx tsx scripts/pr-steps-test.ts; echo "exit $?"
npx tsx scripts/envelope-test.ts; echo "exit $?"
npx tsx scripts/regression-test.ts; echo "exit $?"
```

## U2 Steps visible (W5.5)

1. **Local anchor marker** (the pre-edit hook must not call the daemon on every edit).
   - `src/cli.ts` `kg goal on-anchor` (2388-2402): for every caller (root, teammate, subagent), when
     `current_issue` parses as a step ref (`parseStepRef`, `step-ref.ts:25`) write
     `<kgDir>/state/steps/<key>.json` `{ref, at}`, key = `session_id` plus `-<agent_id>` when the hook input has
     one (same key as `kg_marker_key`); a non-step or empty anchor deletes the file. The goal logic below it is
     unchanged.
2. **Step view** (`src/pr/steps.ts`, new pure `stepView(todo: ParsedFile, tid)`): text, served ids, blockers from
   the same rule as `planStepSync` (phase + `after`), each blocker open/ticked from TODO.md. Line:
   `Step <ref>: <T-id> <text> | serves R-1, EV-2 | ready` or `| blocked by T-1.3 (open)`.
3. **Where it prints**:
   - `kg goal pre-edit` (`src/cli.ts` ~2340-2362): read the marker for (session, agent_id); the step ref names the
     packet, so read `<kgDir>/state/pr/<packet>/TODO.md` and parse it with the TODO roles only
     (`.knowledge-graph/pr-templates/TODO.roles.json` if present, else the shipped one). No `openPacket`, no
     template-set check, no git call `[L5]`. Append the step line to the emitted context (also with no goal).
   - `kg prime` (`src/cli.ts:1982`, `src/pr/status.ts` `primeBlock`): when the anchor is a step ref, the step line;
     else, when the branch has a packet, `Next ready step: <ref> <text> | anchor it: state_set_context {current_issue: "<ref>"}`.
   - `kg goal on-anchor`: anchoring a blocked step emits a warning (never a refusal, spec section 8):
     `<T-id> is blocked by T-1.3 (open): finish it or untick it first`.
4. **Fold step refs to their epic in goal compares** (advisor 4): `src/cli.ts:1964` (prime mismatch) and `:2397`
   (anchor mismatch) compare `epicOfStep(ref) ?? ref`; `decideEpicGoal` (`src/goal-store.ts:311-321`) likewise.
   `on-close` (2382) stays exact (closing a step is not closing the epic). B5 already folds (`lint.ts:495`).

Tests:
- `scripts/goal-test.ts`: step anchor under an epic goal prints no mismatch line (prime and on-anchor); marker file
  written/deleted per actor key; pre-edit prints the step line without spawning git (stub `PATH` without git in the
  case); blocked warning.
- `scripts/pr-prime-test.ts`: step line, next-ready-step line.
- `scripts/workflow-hooks-test.ts`: unchanged registrations (no new hook); run it to prove it.

Docs: CLAUDE.md Goal subsystem (fold rule), hooks section (`state/steps/` marker), `kg prime` row.
ARTIFACTS_HASH / KG_FORMAT: unchanged (logic is in the CLI, `scripts/setup-hooks.sh` untouched).

Verify:
```
npm run build
npx tsx scripts/goal-test.ts; echo "exit $?"
npx tsx scripts/pr-prime-test.ts; echo "exit $?"
npx tsx scripts/actor-state-test.ts; echo "exit $?"
npx tsx scripts/workflow-hooks-test.ts; echo "exit $?"
```

## U3 Remove the approval command (W5.7)

Delete:
- `src/pr/cli.ts`: `approve` handler (560-578), `runApprove` + `ApproveOptions` (153-189), the approve line in
  `status` (517-520), the B2 info line in `epic check` (552), now-unused imports (line 18 `approveLine`, 22).
- `src/pr/bead.ts`: `BeadApproval`, `approval` on `BeadRead`, `parseApproval`, `approvalValid`, `approvalLabel`,
  `approveBead`, `waitForSyncApproval` (14-63, 112-136); `make` stops reading `issue_approval`.
- `src/pr/lint.ts:245-250` (B2) and the import at 6.
- `src/pr/handover.ts`: `APPROVED` regex and `KEY.approved` (21-22), the approval in `parseEpicFile` (46-48), the
  B2 sync-approval check (135-142).
- `src/pr/export.ts:35-39`: the `Approved:` footer line (U8 adds `Review:` there).
- `src/pr/status.ts`: `approveLine` (79-83), `approvalLabel` in prime (68-72); `ruleLine` (29-35) says
  `(the KG bead)` instead of `(an approved KG bead)`.
- `src/tools/issue.ts:734-779` (`approvalView`, `handleIssueApprove`) and `approval:` in issue_show/list (795);
  `src/daemon.ts:518` (`issue_approve` in MUTATING_METHODS) and its `case` (845-857).
- Keep the `issue_approval` storage column, the sync field and `sync_extra` handling untouched: removing a synced
  column would need a format migration for zero stored values. It is never written again.

Change:
- `kg pr new` (`cli.ts:311-315`): always `applyEpicGoal` for the root, origin `epic`, content hash =
  `bead.contentSha256`.
- `src/pr/epic-goal.ts`: drop `approval` and `by` params, the `approval.content_sha256 !== bead` guard (67-69) and
  `approved_by/approved_at` in the origin (79-82); the teammate refusal stays (agent caller).
- `src/goal-store.ts`: `GoalOrigin` drops `approved_by/approved_at` (old files still parse; extra fields ignored);
  `goalSourceLine` epic form (259-261): `Epic <ref> v<n> (content xxxxxxxx), packet <id>`;
  `EPIC_REPLACED_REASON` text `replaced by the Epic`, `isReplacement` (187) accepts the old text too;
  `epicGoalKeptLine` (325-329) ends `then kg pr new again`.

Tests:
- `scripts/issue-approval-test.ts`: delete the `issue_approve` and approval-view parts; keep `issue_create`
  `source`, the 20,000 cap, `MAX_EMBED_CHARS`, the column/sync round trip.
- `scripts/goal-epic-test.ts`: delete Part D (runApprove); A-C use the new `applyEpicGoal` signature; source line.
- `scripts/pr-bead-test.ts` (36 mentions), `pr-lint-test.ts` (B2 cases), `pr-handover-test.ts` (B2, footer),
  `pr-export-test.ts` (footer), `pr-prime-test.ts` (approval label/line), `pr-gate-test.ts` (3),
  `live-findings-test.ts` C ("approve's no-daemon message": delete), `goal-test.ts` (2), `step-beads-test.ts`
  (left after U1), `sync-rules-test.ts` (3: column sync, keep).

Docs: CLAUDE.md (`kg pr approve`, `issue_approve`, approval column row now "legacy, never written", W3 goal text,
`issue_show`/`issue_list` fields), `docs/tools.md`, `docs/pr-ci-gate.md` if it names B2.
ARTIFACTS_HASH / KG_FORMAT: unchanged in code; the skill still names `kg pr approve` until U6 (noted for U6).

Verify:
```
npm run build
for t in pr-bead pr-lint pr-handover pr-export pr-prime pr-gate pr-cli; do npx tsx scripts/$t-test.ts > /tmp/u3-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/issue-approval-test.ts; echo "exit $?"
npx tsx scripts/goal-epic-test.ts; echo "exit $?"
npx tsx scripts/goal-test.ts; echo "exit $?"
npx tsx scripts/live-findings-test.ts; echo "exit $?"
npx tsx scripts/sync-rules-test.ts; echo "exit $?"
npx tsx scripts/regression-test.ts; echo "exit $?"
grep -rn "approv" src/ | grep -v issue_approval; echo "grep exit $?"
```

## U4a Hotfix mode and claims out (W5.1)

Hotfix mode (advisor addendum list, verified):
- `assets/pr/templates/set.json`: `modes` = `{ "full": [...] }` only; `version: 2`.
- **Extra modes are ignored, never a template failure** `[M1]` (a K1 failure makes the hook "not gated",
  `gate.ts` ~299, so a failing T-check would turn the gate off): `effectiveModes` (`templates.ts:327-330`)
  returns `{ full: <every file of the set> }` always; when `set.json` or `pr.gate.modes` names another mode or a
  `full` list that differs from the set's files, one info line `info: pr.gate.modes <mode> ignored: every packet
  needs every file (decision 311b346c)` (shown by `kg pr templates check` and `kg doctor`). No T9 problem.
- `PacketJson.mode` stays as the literal `'full'` (verdict and ci/packet.json keep their shape; cut later).
  `openPacket` (`packet-store.ts:219`) uses `modes.full`; an old `mode: 'hotfix'` packet opens as full with
  `info: packet <id> was a hotfix packet; it now needs every file (decision 311b346c)`.
- Delete the `mode !== 'full'` branches: `lint.ts:239,242,245,462-467`; `gate.ts:41,102,147,178,188`;
  `export.ts:168,178`; `handover.ts:118-157` (else branch) and `beadLine` (69-73); `evidence.ts:210`
  (`Bead:` line) and the `mode` param of `renderTestResultBody`; `steps.ts:17`; `loadPacketModel`
  (`packet-store.ts:271`); `cli.ts:288-296,314`.
- Delete S1 (`gate.ts:52-69`) and the rebind-bypass violation of S4 (77; keep the hook-bypass info line);
  `rebindPacket` hotfix branch (`packet-store.ts:142-175`, `RebindRefused`); `kg pr rebind` flags `--full`,
  `--bypass` (`cli.ts:421-453`). Rebind stays for renaming a branch.
- `src/pr/config.ts:10,23`: `hotfix` default and its two locked keys go. An old settings file with `pr.hotfix`
  is ignored (the builder confirms no F rule fires, with a case in `pr-settings-test.ts`).
- `kg pr new --hotfix` goes (usage error; U4b adds `--short`).
- Claims: `kg pr evidence claim` (`cli.ts:388-398`), `addClaim` (`evidence.ts:126-131`), the claims fallback in
  `computeRows` (187: return `[]`), `TableDecl.claim_id_prefix` (`templates.ts:14`) and
  `EVIDENCE.roles.json:21`. Old packets with `claims`: `kg pr lint` prints one info line listing them
  ("write each as an OUTPUT required proof").

Tests: `pr-templates-test.ts` (7 hotfix: extra modes ignored with the info line), `pr-packet-test.ts` (9:
create/rebind), `pr-gate-test.ts` (18: S1 cases delete, S4 rebind case delete; a project with a hotfix mode in
`pr.gate.modes` is still gated), `pr-lint-test.ts` (7), `pr-handover-test.ts` (4), `pr-evidence-test.ts` (4:
claim delete), `pr-change-table-test.ts` (5), `pr-diff-hash-test.ts` (3), `pr-feedback-test.ts` (2),
`pr-validate-test.ts` (3), `pr-steps-test.ts` (2), `pr-modules-test.ts` (1), `pr-settings-test.ts` (1 + the
ignored `pr.hotfix` case), `pr-export-test.ts` (3), `pr-hook-test.ts`, `links-git-test.ts` (2: check whether
"hotfix" there is only a branch name; leave it if so).

Docs: CLAUDE.md (`kg pr new` flags, `evidence claim`, `rebind`, S1/S4, settings keys, modes), `docs/pr-ci-gate.md`.
ARTIFACTS_HASH / KG_FORMAT: unchanged (templates are not artifacts).

Verify:
```
npm run build
for t in pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal pr-packet pr-evidence pr-lint pr-change-table pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime pr-steps pr-runner pr-verdict pr-validate pr-feedback pr-skill pr-handover; do npx tsx scripts/$t-test.ts > /tmp/u4a-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/links-git-test.ts; echo "exit $?"
grep -rn "hotfix" src/ assets/; echo "grep exit $?"
```

## U4b Short pre-filled set and the Problems section (W5.1, W5.2 roles)

Short pre-filled template set (spec section 8: same four files, same agreement; lead: kept, it keeps urgent
fixes fast without skipping a file):
- `assets/pr/templates/short/{EPIC,OUTPUT,TODO,EVIDENCE}.md`: minimal texts in the roles' shape with
  `<placeholders>`; the first line holds `{name}`.
  - EPIC: one problem line, `AC-1` "the reproduction passes", out of scope "everything else".
  - OUTPUT: `R-1` (AC-1); `E-1` the reported failure; `EV-1` (R-1, E-1).
  - TODO, phase 1: `T-1.1` "reproduce the failure with a failing test; record the failing run in EVIDENCE's
    reproduce section" (E-1); `T-1.2` fix (R-1); `T-1.3` prove (EV-1) `[M2]`. T-1.1 must not serve `EV-1`: W4
    would then demand a passing proof before the fix exists. `reproduce_failure` is a plain section
    (`EVIDENCE.roles.json:24`), not an item a task can name, so T-1.1 serves the edge case `E-1` and its text
    points at the reproduce section; W4 never asks T-1.1 for a passing proof.
  - EVIDENCE: the skeleton.
- `set.json` gains `"short_dir": "short"` (optional key; the loader at `templates.ts:63` reads `set.shortTexts`).
  New check **T10**: each short text passes `checkStructure` and `checkIds` (like T6 `exampleProblems`,
  `lint.ts:532-538`); placeholders are allowed (P3 then forces the agent to fill them).
- `kg pr new --short` writes the short texts (title substituted) instead of skeletons; `kg pr templates show
  --short` prints the short EPIC text (the agent puts it into the bead with `issue_create`/`issue_update`).
  No code literal of template text (PR5).

Roles changes, all here so a packet meets K2 once:
- `TODO.roles.json`: optional section after the phases: `{ "role": "problems", "heading": "## Problems",
  "required": false, "none_text": "None.", "list": { "marker": "bullet", "id_prefix": "PB", "serves": [] } }`
  (the builder matches the exact list schema in `templates.ts`). U7 adds the rule that uses it.
- EPIC unchanged: `# Assumptions & Constraints` (required, `EPIC.roles.json:12`) already holds W5.8's list.
- EVIDENCE: claim prefix already removed in U4a (same set version 2; U4a and U4b land before any real packet).
- Open knowle-d90xs2t's packet only after U4b (spec section 4), so it never meets K2.

Tests: `pr-templates-test.ts` (T10, short loader), `pr-packet-test.ts` (`--short` writes the texts; the T-1.1 line
serves E-1), `pr-lint-test.ts` (a short packet with placeholders fails only P3; filled, it passes; ticking T-1.1
with no proof is allowed by W4), `pr-no-literal-test.ts` (stays green with the short texts in assets),
`pr-parse-test.ts` (the Problems section).

Docs: CLAUDE.md (`kg pr new --short`, `templates show --short`, T10, the Problems section).
ARTIFACTS_HASH / KG_FORMAT: unchanged.

Verify:
```
npm run build
for t in pr-templates pr-packet pr-lint pr-no-literal pr-parse pr-evidence pr-steps; do npx tsx scripts/$t-test.ts > /tmp/u4b-$t.log 2>&1; echo "$t exit $?"; done
```

## U5a Mandatory flow and the S6 push block (W5.1)

One condition, **flow required** `[H1]`: `.knowledge-graph/installed.json` records the `kg-work` skill target
(`.claude/skills/kg-work/SKILL.md`), i.e. a kg init of the new kg ran in this project. New helper
`flowRequired(projectDir)` in `src/pr/setup.ts`. Until U6 ships kg-work the condition is never true, so U5a
changes nothing in upcoz or the KG repo even if deployed early; it bites only after the new `kg init`.

- `kg init` (`src/cli.ts` `runInit` ~1013, both the new-project and the catch-up path): call `setupSettings(root)`
  (`src/pr/setup.ts:20-36`) and print `wrote the pr section` / `pr section present`. `kg pr setup` stays as repair.
- `kg pr remove` goes: `cli.ts:216-222`, `removePr` (`setup.ts:126-150`).
- `enabled: false` counts as missing: `settings.ts:234` `adopted = isObj(pr) && pr.enabled !== false`.
- Hook (`gate.ts:236`): when the project is not adopted (no `pr` or disabled), a command that opens, readies or
  pushes a change exits 2 with `PR flow missing: run kg init` **only when flow is required**; otherwise silent as
  today. Settings refused / not a git repo stay "not gated" (open).
- Messages `fix: kg pr setup` -> `fix: kg init` (`cli.ts:105-106`, `packet-store.ts:204,210`, `handover.ts:96`).
- `kg doctor` (`cli.ts` `runDoctor` ~370-470): check `PR flow`: `fail` when flow is required and the project is
  not adopted (`no pr section in .knowledge-graph/settings.json | fix: kg init`); `ok` when adopted; nothing when
  flow is not required.
- `kg prime` (`status.ts` `primeBlock` 39-77): when flow is required and not adopted: `PR flow missing: run kg
  init`; when adopted, on the target branch or a branch without a packet: `no packet: open one before writing code
  (a branch, a bead, kg pr new)`; heading `## Work packet`. Not required and not adopted: silent as today.
- **S6 push block** (advisor (d), `gate.ts:270-271`, runs only where the project is adopted): a pushed branch
  with no packet is blocked when the push carries a commit not on `<remote>/<pr.target_branch>` that touches a
  path outside `KG_DATA_PATHS` `[H2]`: list `git rev-list <remote>/<target>..<src>` and drop each commit for which
  `commitIsKgDataOnly` (`lint.ts:473-481`) is true; a KG sync commit (on main too) never counts.
  `S6 push: <branch> has no packet and sends N commit(s) not on <remote>/<target> | fix: open its packet (kg pr new <slug> --bead <ref>)`.
  Tags (`refs/tags/*`) and deletions pass; a missing remote ref gives a "not gated" line. A direct push of new
  code commits to the target branch is blocked too. Draft opens stay ungated (`gate.ts:281`).
- **S6 also finds tracked packets** `[H3]`: before blocking, look for a packet of that branch in the tracked
  hand-over folder: `<handover base>/*/packet.json` (the U5b mirror) and `<handover base>/*/ci/packet.json` (an
  export), where the base is `pr.handover.dir` when set (U5b gives it a default). A teammate or a fresh clone whose
  packet exists only there is not blocked. Helper `findTrackedPacket(projectDir, settings, branch)` in
  `src/pr/packet-store.ts`.

Tests: `pr-setup-test.ts` (remove cases, 3; `flowRequired`), `pr-hook-test.ts` (not adopted + kg-work recorded
blocks; not adopted + no kg-work record stays silent; disabled blocks; S6: no-packet branch with a code commit
blocked; a branch with only `.knowledge-graph/sync/` commits passes, also on main; tag push passes; packet only in
the tracked folder passes; branch with packet unchanged), `pr-prime-test.ts` (the three prime states),
`pr-settings-test.ts` (`enabled: false`). `kg init` output changes `[L3]`: adapt `team-onboarding-test.ts`,
`init-gitignore-test.ts`, `artifacts-test.ts`, `install-test.ts`, `project-root-test.ts`, `protocol-test.ts`,
`sync-base-test.ts`, `live-findings-test.ts`, `serve-noproject-test.ts`, `team-sync-test.ts` (each runs kg init;
fix only expectations about its output or about `settings.json`).

Docs: CLAUDE.md (`kg init`, `kg pr setup`/`remove`, gate hook text, S6, `kg doctor`, prime), `docs/pr-ci-gate.md`.
ARTIFACTS_HASH / KG_FORMAT: unchanged (the protocol rule's "Only if ... pr section" line moves in U6).

Verify:
```
npm run build
for t in pr-setup pr-hook pr-prime pr-settings pr-gate pr-handover; do npx tsx scripts/$t-test.ts > /tmp/u5a-$t.log 2>&1; echo "$t exit $?"; done
for t in team-onboarding init-gitignore artifacts project-root protocol sync-base live-findings serve-noproject team-sync; do npx tsx scripts/$t-test.ts > /tmp/u5a-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/install-test.ts > /tmp/u5a-install.log 2>&1; echo "install-test exit $?"
```

## U5b The tracked packet mirror (W5.6)

The working folder stays `state/pr/<id>/`, gitignored (run logs, `sources.json`, `verdict.json` are per machine);
the tracked folder is a mirror.

- `src/pr/diff-hash.ts:9`: add `.knowledge-graph/packets` to `KG_DATA_PATHS` (outside the diff hash, ignored by the
  dirty check, B5 and S6 treat packet-only commits as KG data).
- `src/pr/config.ts:16`: `handover.dir` default `.knowledge-graph/packets`; `handoverFolder` (`export.ts:70-79`):
  an empty value means the default (cannot be unset); allowed under `.knowledge-graph/packets/` or
  `.knowledge-graph/reports/`.
- New `mirrorPacket(o)`: writes ONLY `EPIC.md` (rendered from the bead, `renderEpicFile`), `OUTPUT.md`, `TODO.md`,
  `EVIDENCE.md` and `packet.json` to `handoverFolder(o)`, plus the hand-over mark; no gate, never touches
  `handed_over` (S5 in CI still compares against the last ready export) `[M4]`. `ci/` (run records with output
  tails, the `secretLikeRuns` warning) stays export-only. Shared code with `runExport` (`export.ts:160-198`) is the
  slot loop; the builder extracts it into `writeSlotFiles(o, dir)` used by both.
- `runPrCli` (`cli.ts:662-680`): after `new`, `evidence`, `stamp`, `rebind`, `todo`, `tick`, `feedback`,
  `validate`, call `mirrorPacket` best effort (one stderr info line on failure). The epic is edited by
  `issue_update`, so `EPIC.md` catches up at the next `kg pr` command (spec claim corrected in section 4).
- History: `kg pr history` and `kg pr links` are cut (lead cut 2). U6's skill carries one line:
  `history of the four files: git log -p -- .knowledge-graph/packets/<id>`.
- `findTrackedPacket` (U5a) now finds mirrors at the default base.

Tests: `pr-export-test.ts` (default dir; mirror after `evidence run` holds the four files and `packet.json` and no
`ci/`; mirror keeps `handed_over`; export still writes `ci/`), `pr-diff-hash-test.ts` (a commit under `packets/`
keeps the hash), `pr-gate-test.ts` (S5 unchanged after a mirror), `pr-hook-test.ts` (S6 finds a mirror at the
default base; a mirror-only commit passes S6), `init-gitignore-test.ts` (packets stay tracked), `pr-evidence-test.ts`
(dirty check ignores `packets/`).

Docs: CLAUDE.md (settings `handover.dir`, the mirror, `KG_DATA_PATHS`), `docs/pr-ci-gate.md` (hand-over default).
ARTIFACTS_HASH / KG_FORMAT: unchanged.

Verify:
```
npm run build
for t in pr-export pr-diff-hash pr-gate pr-hook pr-evidence pr-handover; do npx tsx scripts/$t-test.ts > /tmp/u5b-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/init-gitignore-test.ts; echo "exit $?"
```

## U6 The `kg-work` skill (W5.4, W5.3)

- New `skills/kg-work/SKILL.md`, under 150 lines, frontmatter `name: kg-work`, a description that triggers on any
  request for work (bug, feature, fix, screenshot, ticket) and on `/kg-work`. Content, in this order:
  1. One ASCII flow of the loop (phases 1-5 of spec 1b).
  2. Invariants (four lines, spec W5.4.1).
  3. Blocks as numbered one-line steps `do X -> tool -> done when Y`: Understand, Locate, Classify, Plan, Do one
     task (anchor the step, `kg pr tick`), Prove (`kg pr evidence run`), Write back, Hand over (`kg pr gate`,
     `kg pr export`), Learn (`life_store`, `knowledge_validate`). Each block names the KG skill to load
     (`kg-beads`, `kg-storing`, `kg-session-state`, `kg-troubleshooting`, ...) and says "list `.claude/skills/` and
     load the project skills whose description fits the area" (never copies their content).
  4. If-then table (two columns, spec W5.4.3; the blocked-step and tick rules of U1).
  5. Classification table (W5.3 classes 1-4; class 4 = `goal_clear` then `kg pr new` on the new bead, the current
     packet stays as it is; no `kg pr switch`).
  6. Three examples as block sequences: screenshot bug, production hotfix (`kg pr new --short`), feature from a
     design link.
  7. One line: `history of the four files: git log -p -- .knowledge-graph/packets/<id>` (U5b).
  8. Never ask the person to run a `kg` command, `kg links confirm` included (terminal-only by design); propose
     links with `issue_relate` instead `[L6]`.
- `artifacts.json`: add the `kg-work` skill entry. Delete `skills/kg-pr-flow/`.
- `src/artifacts.ts:34,343`: `PR_SKILL_DIR` becomes a retired skill: `kg init` removes `.claude/skills/kg-pr-flow/`
  when its SKILL.md equals a version that shipped (the builder lists them from
  `git log --format=%H -- skills/kg-pr-flow/SKILL.md` through `contentVersion`), else `kept legacy` (reuse
  `cleanLegacySkills`, ~310-330); `kg doctor` notes it.
- `src/pr/setup.ts`: delete `SKILL_NAME`, `skillSource`, `skillTarget`, `setupSkill`, `skillCheck` (38-81);
  `kg pr setup` (`cli.ts:208-213`) and `setup --check` drop the skill lines (doctor's `Skills` covers it).
- `rules/knowledge-graph.md:35`: replace the "Only if ... pr section" line by "Every change goes through a work
  packet: load `kg-work`"; add `kg-work` to the "Load a skill" list.
- `src/pr/status.ts:59,75` and any `kg-pr-flow` text in src: `kg-work`.
- Fix `skills/kg-beads/SKILL.md` if it says closing an epic closes its steps (noted by U1).
- `src/version.ts`: `KG_FORMAT = 5`, `ARTIFACTS_HASH` = the new computed hash (lead: the raise stands; the owner is
  told before deploy, section 2 `[L4]`).

Tests:
- `scripts/pr-skill-test.ts` rewritten: line budget < 150; no paragraph longer than two lines; sections present
  (flow, invariants, blocks, if-then table, classification, three examples); every `kg pr <sub>` it names is a key
  of PR_COMMANDS and every other `kg <cmd>` a CLI command; every skill it names is in `artifacts.json`; it never
  tells the person to run `kg links confirm`.
- `protocol-test.ts` (S: 9 skills; R: the rule line), `artifacts-test.ts` (retired skill removal, kept legacy),
  `team-onboarding-test.ts` (Skills 9/9, E2 hash), `pr-setup-test.ts` (skill cases out; `flowRequired` true after
  kg init now), `pr-no-literal-test.ts` (its two `kg-pr-flow` path mentions), `pr-prime-test.ts` (skill name),
  and the kg-init tests of U5a again (skill count in their output) `[L3]`.

Docs: CLAUDE.md (8 skills -> 9 everywhere, `kg pr setup` row, `skills/kg-pr-flow` key-files row, protocol rule
text), `docs/` references to `kg-pr-flow`.

Verify:
```
npm run build
for t in pr-skill protocol artifacts pr-setup pr-no-literal pr-prime pr-hook; do npx tsx scripts/$t-test.ts > /tmp/u6-$t.log 2>&1; echo "$t exit $?"; done
for t in team-onboarding init-gitignore project-root sync-base live-findings serve-noproject team-sync; do npx tsx scripts/$t-test.ts > /tmp/u6-$t.log 2>&1; echo "$t exit $?"; done
wc -l skills/kg-work/SKILL.md
```

## U7 Write-back lite (W5.2 as cut by spec section 8)

- **W1** (`--complete` only): every ledger run with `exit_code !== 0` must have its id (`r-xxxxxxxx`) in an item of
  TODO.md's `problems` section (added in U4b): "run r-... failed (exit n) and Problems does not explain it | fix:
  add - [PB-n] <what failed, why, what changed> (r-...)". Replaces the spec's W1 and the Revisions sections (cut).
- **W2** (`--complete` only): every key in `packet.feedback_marked` appears in the text of a task, an edge case, an
  `evidence_required` item or a Problems item.
- **`kg pr status --resume`** (the tick snapshot exists since U1): lists ticked tasks to redo: a served item's text
  changed or is gone; a served item's latest proof is stale (diff hash differs, E2 logic); ticked without a
  snapshot (by hand). Each line ends `| fix: kg pr tick T-x --undo`. It never unticks by itself.
- Skill (`skills/kg-work/SKILL.md`): two if-then rows (failed run -> Problems line; restart -> `kg pr status --resume`).
  ARTIFACTS_HASH refreshed; KG_FORMAT stays 5 (same unmerged branch, not deployed yet).

Tests: `pr-lint-test.ts` (one mutation each: W1 unexplained failed run, W2 unreferenced marked key),
`pr-steps-test.ts` or `pr-prime-test.ts` for `--resume` (changed item, stale proof, hand tick, clean packet lists
nothing), `pr-skill-test.ts`, `team-onboarding-test.ts` E2.

Docs: CLAUDE.md (lint rules list, `kg pr status --resume`).

Verify:
```
npm run build
for t in pr-lint pr-steps pr-prime pr-skill pr-feedback; do npx tsx scripts/$t-test.ts > /tmp/u7-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/team-onboarding-test.ts E2; echo "exit $?"
```

## U8 Full autonomy (W5.8)

- `kg pr new --review agent --author <model> --reviewer <model>` (default `--review person`):
  `packet.review = {by:'person'}` or `{by:'agent', author, reviewer}` `[M5]`; old packets without it read as person.
- `rulesV` (`gate.ts:110-111`): validation required when the setting is on OR `review.by === 'agent'`. New **V4**:
  with agent review, `verdict.model` (written by `validate.ts:126`) must differ from `review.author`
  ("the reviewer is another model than the author").
- Shown: prime (`Review: person` / `Review: agent (<reviewer>), author <author>, no person reviewed`),
  `kg pr status`, and the export's EPIC footer `Review: ...` (where `Approved:` was, `export.ts:39`; the mirror
  renders the same footer); `parseEpicFile` reads it as info only.
- The "Assumptions" list is the existing required `# Assumptions & Constraints` section of the epic; the skill
  says the agent writes there what it decided alone and why. No new lint rule (it would need template text in
  code, PR5).
- Irreversible actions (release tag, data deletion, anything sent outside the team) stop for the person: skill
  text only; the KG does not inspect host or release commands (D12).
- Skill: the mode row ("you do it all" -> `--review agent`, another model reviews, VALIDATION required) and the
  irreversible list. ARTIFACTS_HASH refreshed.
- If the lead accepts decision 2: `kg pr evidence manual` without a TTY accepts `--steps --observed --held --by` and
  records `via: agent` (the terminal form records `via: terminal`); E-rules unchanged.

Tests: `pr-gate-test.ts` (agent review needs V1-V3; V4 fails when the verdict model equals the author, passes when
it equals the reviewer), `pr-prime-test.ts` (review line), `pr-export-test.ts` (footer), `pr-handover-test.ts`
(footer parse), `pr-packet-test.ts` (`--review` stored), `pr-evidence-test.ts` (if decision 2),
`pr-skill-test.ts`, `team-onboarding-test.ts` E2.

Docs: CLAUDE.md (`kg pr new --review`, V4, prime line), `docs/pr-ci-gate.md` (V4 in CI).

Verify:
```
npm run build
for t in pr-gate pr-prime pr-export pr-handover pr-packet pr-evidence pr-skill; do npx tsx scripts/$t-test.ts > /tmp/u8-$t.log 2>&1; echo "$t exit $?"; done
```

## 2. Gate D: before any deploy of a build that contains U5a `[H1][M7][L4]`

The lead runs these in order; the deploy waits for step 1.

1. **Tell the owner and wait for decision 4.** What changes after deploy: (a) the first session in upcoz with the
   new daemon raises upcoz's committed `.knowledge-graph/config.json` `kg_format` 2 -> 5 (`daemon.ts:149-152`), and
   teammates on an older kg then get `export_refused`; (b) nothing in the gate changes in upcoz until someone runs
   the new `kg init` there, which writes the `pr` section and kg-work and then makes the hook block pushes of code
   commits on branches with no packet (S6) and every change without a `pr` section; (c) the upcoz CI job
   (`kg pr gate --packet-dir`) is a separate MR.
2. In the KG repo, with the new build run from source (`npx tsx src/cli.ts`): `kg init` (writes the `pr` section,
   installs kg-work), then open knowle-2zko3cv's packet on `feat/kg-goal-session-prime` (spec section 4): the epic
   from the spec, `TODO.md` ticking the units already built with their commits, `EVIDENCE.md` holding the suite
   runs. Commit it with `Refs: knowle-2zko3cv`. Otherwise S6 blocks this branch's next push.
3. Full suite (below), each test's output to a file, read with tail.
4. `bash install.sh` (deploy; it kills the stale daemon).

```
npm run build
for t in regression envelope chunk-id sync-gate sync-dataloss sync-rules sync-base sync-visible sync-defer \
  activity-log goal workflow-hooks links-anchor links-format links-git links-sync links-related links-cli \
  bead-files project-root artifacts protocol step-beads step-links issue-approval goal-epic vector-reembed \
  governing-rules live-findings actor-state init-gitignore session list-total issue-ghost \
  pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal pr-packet pr-evidence \
  pr-lint pr-change-table pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime pr-steps pr-runner pr-verdict \
  pr-validate pr-feedback pr-skill pr-handover; do npx tsx scripts/$t-test.ts > /tmp/suite-$t.log 2>&1; echo "$t exit $?"; done
for t in daemon-integration build-artifact sync-daemon sync-visible-daemon sync-idle-daemon team-sync team-sync-visible team-onboarding serve-noproject; do npx tsx scripts/$t-test.ts > /tmp/suite-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/install-test.ts > /tmp/suite-install.log 2>&1; echo "install-test exit $?"
bash install.sh > /tmp/install.log 2>&1; echo "install exit $?"
```

## 3. Spec claims the code contradicts

1. W5.5 "the epic is `blocked_by` its open steps, so it cannot close early": false. `handleIssueClose`
   (`src/tools/issue.ts:419-446`) sweeps open steps closed; `blocked_by` only filters `issue_ready`. Fixed in U1.
2. W5.5 "`kg pr todo sync` creates one step bead per task": only while the epic's approval is valid
   (`step-ref.ts:101-106`) and never for a hotfix packet (`steps.ts:17`). Fixed in U1 and U4a.
3. W5.6 "`pr.handover.dir` default `.knowledge-graph/packets`": the code refuses any folder outside
   `.knowledge-graph/reports/` (`export.ts:73-77`), because only `KG_DATA_PATHS` (`diff-hash.ts:9`) stay out of the
   diff hash. U5b adds `packets` to `KG_DATA_PATHS`.
4. W5.6 "every `kg pr` command that changes a file writes it there": the epic is the bead's text, changed by
   `issue_update`, not by a `kg pr` command; the tracked `EPIC.md` catches up at the next `kg pr` command. The
   working folder stays in `state/pr/` (per-machine run logs, sources, verdict); the tracked folder is a mirror of
   the four files and `packet.json`.
5. W5.1 "`kg init` installs `kg-pr-flow`": superseded by W5.4; U6 installs `kg-work`.
6. Spec 1b phase 5 records the person's checks with `kg pr evidence manual`, which refuses without a terminal
   (`src/pr/cli.ts:374`); W5.8 says the person never types a `kg` command. Decision 2 below.
7. W5.5 "a capture written while anchored on a step links ... through it, to the epic": no step-to-epic edge
   exists; the relation is the ref prefix only (links code folds it, `step-links-test.ts`). Not changed.
8. Superseded by spec section 8 and left out: anchor refusal (section 5 verification line 1), W3 and the
   Revisions sections, `kg pr switch` and its test.
9. W5.8 asks for an "Assumptions" list in `EPIC.md`: it exists already (`EPIC.roles.json:12`, required).
10. W5.8 "`review: agent (<model>)`" names one model; V4 needs both the author and the reviewer, so the packet
    stores both (U8, `[M5]`).

## 4. Migration

- **Packets**: none exist (checked). A packet written elsewhere against template set v1 meets K2 after U4a/U4b; its
  fix is the existing K2 line (edit the files, set `template` from `kg pr templates show --json`). An old hotfix
  packet opens as full and lists the missing files (P1); its claims are listed once to be rewritten as OUTPUT proofs.
- **Approvals**: 0 beads carry one. The column and the sync field stay and are never written; old goal files with
  `approved_by` render without it.
- **kg_format 4 projects**: only this machine's KG repo project. After U6 raises KG_FORMAT to 5, the daemon of the
  deployed build (4) still imports but stops exporting into a project a newer daemon raised; deploy only through
  Gate D, and do not run a mid-way build's daemon in the KG repo before it.
- **upcoz and the KG repo** `[H1]`: both already register `kg-pr-gate.sh` and have no `pr` section. The deploy
  alone does not block them: "PR flow missing" and doctor's fail need kg-work recorded in `installed.json`, which
  only the new `kg init` writes; S6 runs only in an adopted project. The first new-daemon session does raise
  `kg_format` in the committed config (`[L4]`, Gate D step 1). After the new `kg init` in upcoz, its pushes of
  code commits on branches without a packet are blocked: owner's decision 4.

## 5. Cut, and why

- `kg pr switch` (section 8): class 4 works with `goal_clear` + `kg pr new`; build it when a real pause happens.
- `kg pr history` and `kg pr links` (lead cut 2): one skill line `git log -p -- .knowledge-graph/packets/<id>`;
  `issue_show` and `kg links` already show every link the W5.6 table lists.
- Revisions sections, W3, the anchor refusal, chore mode, hotfix branch mechanics (S1, `rebind --full/--bypass`),
  `evidence claim`: cut by the owner or section 8.
- `--from-incident` pre-fill: the short texts carry placeholders that P3 forces the agent to fill.
- Removing `PacketJson.mode` and the `issue_approval` column: shape-only cleanups with format churn and no gain now.
- A lint rule for the agent's assumptions: needs template text in code (PR5); the required section plus the skill do it.
- A pre-edit step line for Bash edits (advisor gap): Edit/Write only, as today.
- `ci/` in the mirror `[M4]`: run tails may hold secrets; `ci/` is written by export only, with its warning.

## 6. Decisions

Settled by the lead: KG_FORMAT 5 in U6 (decision 1); the review fixes H1-H3, M1-M7, L1-L6; the cuts above.
Still open:
2. **Phase 5 without a terminal**: let the agent record a person's check with flags and `via: agent` (U8), or keep
   `evidence manual` terminal-only (the person types one command, contradicting W5.8).
3. **Approval column**: keep in storage and sync, drop from `issue_show`/`issue_list` (planned), or remove fully.
4. **upcoz** (owner): the deploy (Gate D step 1), running the new `kg init` there, and the CI job MR.
5. **S6** blocks a direct push of new code commits to the target branch (planned; KG data commits pass, `[H2]`).
6. The upcoz worktree `wt/workflow-skills` the spec deletes (W5.4.4): delete only with the owner's OK.
