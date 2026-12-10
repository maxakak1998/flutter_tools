# KG work loop: implementation plan

Date: 2026-12-11. Bead: knowle-2zko3cv. Spec: `docs/superpowers/specs/2026-12-11-kg-work-loop-design.md`
(sections 1, 1b, W5.1-W5.8, 4-8) with the advisor's accepted changes (`...-review-advisor.md`, spec section 8).
Owner rulings that win over older text: no approval command at all (W5.7); no hotfix or chore exception, all four
files always; the general skill is `kg-work` (/kg-work), replacing `kg-pr-flow`, diagrams and one-line steps,
under 150 lines, a conductor; full autonomy mode (W5.8).

Every builder brief carries: "Before writing, load the skill `andrej-karpathy-skills:karpathy-guidelines`
(or Read ~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md)."

## 0. Facts checked in the code before planning

- No packet exists anywhere: `.knowledge-graph/state/pr/` is absent in the KG repo and in upcoz; neither has a
  `pr` section in `.knowledge-graph/settings.json`.
- No bead carries an approval: `grep '"issue_approval": "{'` over both sync folders finds 0 files.
- `KG_FORMAT` is 4 on this branch (`src/version.ts:30`), deployed to `~/.knowledge-graph` on this machine only;
  main's `src/version.ts` has no `KG_FORMAT`/`ARTIFACTS_HASH`, so the E2 "forgotten raise" check
  (`scripts/team-onboarding-test.ts:441-483`) compares against a base without a hash and passes either way.
  The KG repo's own `.knowledge-graph/config.json` says `kg_format: 4`; upcoz says 2.
- The epic is NOT a file in the packet folder: it is the bead's text (`packet-store.ts:270-272`,
  `render.ts:69-72`); export renders `EPIC.md` from the bead (`export.ts:33-46`).
- `EPIC.roles.json:12` already declares a required `# Assumptions & Constraints` section.

## 1. Units in build order

Spec order: W5.5, W5.1 (with W5.7, the short template set, the hotfix-mode removal, W5.6), W5.4, W5.2-lite,
W5.8, W5.3 last. W5.3 needs no code once `kg pr switch` is cut (spec section 8): its classification table ships
inside the skill (U6). Eight units, each finishable and testable by one builder:

| # | Unit | Spec |
|---|---|---|
| U1 | Steps core: steps without approval, `(after T-x)`, epic close refusal, `kg pr tick`, lint W4/W5 | W5.5 |
| U2 | Steps visible: step line in prime and pre-edit, blocked-step warning, step refs folded for goal compares | W5.5 |
| U3 | Remove the approval command and every approval check | W5.7 |
| U4 | Remove hotfix mode and claims; short pre-filled template set; all roles changes in one go | W5.1 |
| U5 | Mandatory flow (kg init writes `pr`, no `kg pr remove`, hook blocks, doctor, prime, S6 push block) and the tracked packet mirror (W5.6) | W5.1, W5.6 |
| U6 | `kg-work` skill as a shipped artifact; `kg-pr-flow` retired; rule text; KG_FORMAT 5 | W5.4, W5.3 |
| U7 | Write-back lite: Problems log W1, findings W2, tick snapshots, `kg pr status --resume` | W5.2 |
| U8 | Full autonomy: `review` in the packet, validation required, prime/hand-over show it | W5.8 |

Every unit ends with: `npm run build`; its verify list; the `sync-docs` skill (CLAUDE.md, `docs/`); one commit
ending `Refs: knowle-2zko3cv`. Deploy (`bash install.sh`) once after U8 (it also kills the stale daemon).
Each unit lists the tests it breaks; a builder adapts exactly those, never weakens an unrelated assertion.

---

## U1 Steps core (W5.5)

Files and behaviour:

1. **Steps are created without approval** (the spec's "each task is a step bead" is false today).
   - `src/tools/step-ref.ts:18,76-107`: drop `EpicView.approved`; `planStepSync` always returns `create`; drop the
     `skipped` "no valid approval" text (keep `skipped` for the closed-Epic case); `live` = every desired ref.
   - `src/tools/issue-steps.ts:35`: stop passing `approved: approvalView(epic)...` (import of `approvalView` goes).
2. **Task order `(after T-1.2)`**.
   - `src/pr/roles-parse.ts:25,57-60`: before `REFS_AT_END`, strip one trailing `(after T-a[, T-b])` group into a new
     `Item.after: string[]` (empty for every other item). `- [ ] [T-2.1] text (R-1) (after T-1.2)` gives
     refs `[R-1]`, after `[T-1.2]`. Constant word `after` in code is not a template token (PR5 stays green).
   - `src/pr/lint.ts` `checkIds` (134-164): new rule **I3**: an `after` id that is not a task of the same file.
   - `StepSpec` (`step-ref.ts:14`) gains `after: string[]`; `checkStepRequest` validates them as TIDs;
     `planStepSync` blocked_by = previous-phase steps ∪ `after` steps (deduped, sorted stable);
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
   - Lock: `mkdirSync(<packet dir>/.tick.lock)` with retry up to 5 s, removed in `finally` (parallel subagents).
   - Open parsed; find the task item; for a tick (not `--undo`) refuse with exit 1 and the lint lines when W4 or
     W5 (below) would fire for THAT task; otherwise rewrite only the checkbox character on the item's line.
   - Then `syncSteps` (stderr lines, exit code unchanged). Prints `ticked T-x` / `unticked T-x`.
5. **Lint rules** (`src/pr/lint.ts`, a new `rulesW(ctx)` added to `RULES` at 502):
   - **W4**: a ticked task that serves an `evidence_required` item needs, for that item, a latest proof that
     passes, is not dirty and has `diff_hash` equal to the current diff (reuse `latestProofs`, the E2 logic at
     414-427). No diff hash: info line "W4 skipped". Runs with and without `--complete`.
   - **W5**: a ticked task whose blocker (any task of the highest lower phase, or an `after` task) is unticked:
     "ticked before its blocker T-1.3 | fix: tick T-1.3 first, or kg pr tick T-x --undo".
   - Add `W4: ['tasks','evidence_table']`, `W5: ['tasks']` to `RULE_NEEDS` (25-31).

Tests:
- `scripts/step-beads-test.ts`: Part C (143-162) "closed with it" becomes "close refused while steps are open;
  closes after every step is ticked or after abandon"; line 213 ("close sweep still closes a step") inverted;
  every case that relied on approval to create steps (12 approval mentions) now creates without one; new cases:
  `after` adds the blocker; I3-style bad `after` is rejected by `checkStepRequest`.
- `scripts/pr-parse-test.ts`: `(after T-1.2)` alone and after refs.
- `scripts/pr-lint-test.ts`: one mutation each for I3, W4 (missing run, stale run, failing run), W5.
- `scripts/pr-steps-test.ts`: `kg pr tick` ticks/unticks one line, refuses on W4/W5, two concurrent ticks both land.
- `scripts/live-findings-test.ts` and `scripts/issue-ghost-test.ts`: grep for `issue_close` expectations of a sweep.

Docs: CLAUDE.md (step beads paragraph, `kg pr` command table: `tick`, `issue_close` behaviour), `docs/tools.md`
(issue_close), `skills/kg-beads/SKILL.md` only if it says closing an epic closes its steps (artifact change: then
ARTIFACTS_HASH changes too; prefer leaving skills to U6 and noting the line for the U6 builder).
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
2. **Step view** (`src/pr/steps.ts`, new pure `stepView(o, tid)`): text, served ids, blockers from the same rule
   as `planStepSync` (phase + `after`), each blocker open/ticked from TODO.md. Line:
   `Step <ref>: <T-id> <text> | serves R-1, EV-2 | ready` or `| blocked by T-1.3 (open)`.
3. **Where it prints**:
   - `kg goal pre-edit` (`src/cli.ts` ~2340-2362): read the marker for (session, agent_id); when present and its
     packet opens, append the step line to the emitted context (also when there is no goal).
   - `kg prime` (`src/cli.ts:1982`, `src/pr/status.ts` `primeBlock`): when the anchor is a step ref, the step line;
     else, when the branch has a packet, `Next ready step: <ref> <text> | anchor it: state_set_context {current_issue: "<ref>"}`.
   - `kg goal on-anchor`: anchoring a blocked step emits a warning (never a refusal, spec section 8):
     `<T-id> is blocked by T-1.3 (open): finish it or untick it first`.
4. **Fold step refs to their epic in goal compares** (advisor 4): `src/cli.ts:1964` (prime mismatch) and `:2397`
   (anchor mismatch) compare `epicOfStep(ref) ?? ref`; `decideEpicGoal` (`src/goal-store.ts:311-321`) likewise.
   `on-close` (2382) stays exact (closing a step is not closing the epic). B5 already folds (`lint.ts:495`).

Tests:
- `scripts/goal-test.ts`: step anchor under an epic goal prints no mismatch line (prime and on-anchor); marker file
  written/deleted per actor key; pre-edit prints the step line; blocked warning.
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
  `approved_by/approved_at` in the origin (79-82); teammate refusal stays (agent caller).
- `src/goal-store.ts`: `GoalOrigin` drops `approved_by/approved_at` (old files still parse; extra fields ignored);
  `goalSourceLine` epic form (259-261): `Epic <ref> v<n> (content xxxxxxxx), packet <id>`;
  `EPIC_REPLACED_REASON` text `replaced by the Epic`, `isReplacement` (187) accepts the old text too;
  `epicGoalKeptLine` (325-329) ends `then kg pr new again`.

Tests:
- `scripts/issue-approval-test.ts`: delete the `issue_approve` and approval-view parts; keep `issue_create`
  `source`, the 20,000 cap, `MAX_EMBED_CHARS`, the column/sync round trip (rename the file only if the lead wants).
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
for t in pr-bead pr-lint pr-handover pr-export pr-prime pr-gate pr-cli; do npx tsx scripts/$t-test.ts; echo "$t exit $?"; done
npx tsx scripts/issue-approval-test.ts; echo "exit $?"
npx tsx scripts/goal-epic-test.ts; echo "exit $?"
npx tsx scripts/goal-test.ts; echo "exit $?"
npx tsx scripts/live-findings-test.ts; echo "exit $?"
npx tsx scripts/sync-rules-test.ts; echo "exit $?"
npx tsx scripts/regression-test.ts; echo "exit $?"
grep -rn "approv" src/ | grep -v issue_approval; echo "grep exit $?"
```

## U4 Hotfix mode out; short template set; roles changes in one go (W5.1)

Hotfix mode (advisor addendum list, verified):
- `assets/pr/templates/set.json`: `modes` = `{ "full": [...] }` only; `version: 2`.
- `src/pr/templates.ts` `checkTemplateSet` (194+): new **T9**: the effective modes must be exactly
  `{ full: <every file of the set> }` (a project's `pr.gate.modes` cannot bring a short mode back).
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
- Claims: `kg pr evidence claim` (`cli.ts:388-398`), `addClaim` (`evidence.ts:126-131`), the claims fallback in
  `computeRows` (187: return `[]`), `TableDecl.claim_id_prefix` (`templates.ts:14`) and
  `EVIDENCE.roles.json:21`. Old packets with `claims`: `kg pr lint` prints one info line listing them
  ("write each as an OUTPUT required proof").

Short pre-filled template set (spec section 8: same four files, same agreement):
- `assets/pr/templates/short/{EPIC,OUTPUT,TODO,EVIDENCE}.md`: minimal texts in the roles' shape with
  `<placeholders>` (EPIC: one problem line, `AC-1` "the reproduction passes", out of scope "everything else";
  OUTPUT: `R-1` (AC-1), `EV-1`; TODO: phase 1 `T-1.1` reproduce with a failing test (EV-1), `T-1.2` fix (R-1),
  `T-1.3` prove (EV-1); EVIDENCE: the skeleton). The first line holds `{name}`.
- `set.json` gains `"short_dir": "short"` (optional key; `templates.ts:63` loader reads `set.shortTexts`).
  New check **T10**: each short text passes `checkStructure` and `checkIds` (like T6 `exampleProblems`,
  `lint.ts:532-538`); placeholders are allowed (P3 then forces the agent to fill them).
- `kg pr new --short` writes the short texts (title substituted) instead of skeletons; `kg pr templates show
  --short` prints the short EPIC text (the agent puts it into the bead with `issue_create`/`issue_update`).
  `--hotfix` is removed (usage error naming `--short`). No code literal of template text (PR5).

Roles changes, all here so packets meet K2 once (U7/U8 add only rules):
- `TODO.roles.json`: optional section after the phases: `{ "role": "problems", "heading": "## Problems",
  "required": false, "none_text": "None.", "list": { "marker": "bullet", "id_prefix": "PB", "serves": [] } }`
  (builder matches the exact list schema in `templates.ts`). EVIDENCE: claim prefix removed (above).
- EPIC unchanged: `# Assumptions & Constraints` (required, `EPIC.roles.json:12`) already holds W5.8's list.
- `set.json` version 2. Open knowle-d90xs2t's packet only after U4 (spec section 4), so it never meets K2.

Tests: `pr-templates-test.ts` (7 hotfix: T9, T10, short loader), `pr-packet-test.ts` (9: create/rebind),
`pr-gate-test.ts` (18: S1 cases delete, S4 rebind case delete), `pr-lint-test.ts` (7), `pr-handover-test.ts` (4),
`pr-evidence-test.ts` (4: claim delete), `pr-change-table-test.ts` (5), `pr-diff-hash-test.ts` (3),
`pr-feedback-test.ts` (2), `pr-validate-test.ts` (3), `pr-steps-test.ts` (2), `pr-modules-test.ts` (1),
`pr-settings-test.ts` (1 + the ignored `pr.hotfix` case), `pr-export-test.ts` (3), `links-git-test.ts` (2: check
whether "hotfix" there is only a branch name; leave if so), `pr-no-literal-test.ts` (must stay green with the
short texts in assets).

Docs: CLAUDE.md (`kg pr new` flags, `evidence claim`, `rebind`, S1/S4, settings keys, templates T9/T10),
`docs/pr-ci-gate.md`. ARTIFACTS_HASH / KG_FORMAT: unchanged (templates are not artifacts).

Verify:
```
npm run build
for t in pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal pr-packet pr-evidence pr-lint pr-change-table pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime pr-steps pr-runner pr-verdict pr-validate pr-feedback pr-skill pr-handover; do npx tsx scripts/$t-test.ts > /tmp/u4-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/links-git-test.ts; echo "exit $?"
grep -rn "hotfix" src/ assets/; echo "grep exit $?"
```

## U5 Mandatory flow and the tracked packet mirror (W5.1, W5.6)

Mandatory:
- `kg init` (`src/cli.ts` `runInit` ~1013, both the new-project and the catch-up path): call `setupSettings(root)`
  (`src/pr/setup.ts:20-36`) and print `wrote the pr section` / `pr section present`. `kg pr setup` stays as repair.
- `kg pr remove` goes: `cli.ts:216-222`, `removePr` (`setup.ts:126-150`).
- `enabled: false` counts as missing: `settings.ts:234` `adopted = isObj(pr) && pr.enabled !== false`.
- Hook (`gate.ts:236`): a project without `pr` (or disabled) and a command that opens, readies or pushes a change
  -> exit 2 with `PR flow missing: run kg init`. Settings refused / not a git repo stay "not gated" (open).
- Messages `fix: kg pr setup` -> `fix: kg init` (`cli.ts:105-106`, `packet-store.ts:204,210`, `handover.ts:96`).
- `kg doctor` (`cli.ts` `runDoctor` ~370-470): check `PR flow` status `fail` when not adopted
  (`no pr section in .knowledge-graph/settings.json | fix: kg init`), `ok` otherwise.
- `kg prime` (`status.ts` `primeBlock` 39-77): never silent in a KG project. Not adopted: `PR flow missing: run
  kg init`. On the target branch or a branch without a packet: `no packet: open one before writing code (a branch,
  a bead, kg pr new)`; heading `## Work packet`.
- **S6 push block** (advisor (d), `gate.ts:270-271`): a pushed branch with no packet whose source has commits not
  on `<remote>/<pr.target_branch>` (`git rev-list --count`) is blocked:
  `S6 push: <branch> has no packet and sends N commit(s) not on <remote>/<target> | fix: open its packet (kg pr new <slug> --bead <ref>)`.
  Tags (`refs/tags/*`) and deletions pass; a missing remote ref gives a "not gated" line. This also blocks a direct
  push of new commits to the target branch. Draft opens stay ungated (`gate.ts:281`).

Tracked mirror (W5.6; the working folder stays `state/pr/<id>/`, gitignored, because run logs, `sources.json` and
`verdict.json` are per machine):
- `src/pr/diff-hash.ts:9`: add `.knowledge-graph/packets` to `KG_DATA_PATHS` (outside the diff hash, ignored by the
  dirty check, B5 treats packet-only commits as KG data).
- `src/pr/config.ts:16`: `handover.dir` default `.knowledge-graph/packets`; `handoverFolder` (`export.ts:70-79`):
  an empty value means the default (cannot be unset); allowed under `.knowledge-graph/packets/` or
  `.knowledge-graph/reports/`.
- Extract steps 4-5 of `runExport` (`export.ts:160-198`: slot files, EPIC.md from the bead, `ci/`, the mark) into
  `writeHandoverFiles(o, dir)`; new `mirrorPacket(o)` writes them to `handoverFolder(o)` with no gate and without
  touching `handed_over` (S5 in CI still compares against the last ready export). `runExport` calls the same helper.
- `runPrCli` (`cli.ts:662-680`): after `new`, `evidence`, `stamp`, `rebind`, `todo`, `tick`, `feedback`,
  `validate`, call `mirrorPacket` best effort (one stderr info line on failure). The epic is edited by
  `issue_update`, so `EPIC.md` catches up at the next `kg pr` command (spec claim corrected below).
- `kg pr history [<packet id>]`: `git log --date=short -p -- .knowledge-graph/packets/<id>/{EPIC,OUTPUT,TODO,EVIDENCE}.md`;
  one line per commit and file: date, short sha, ids added/removed (`[A-Z]+-\d+(\.\d+)?` on +/- lines).
- `kg pr links` is cut: `issue_show` (files, steps, links) and `kg links` already show the links.

Tests: `pr-setup-test.ts` (remove cases, 3), `pr-hook-test.ts` (not adopted now blocks; disabled blocks; S6:
no-packet branch with new commits blocked, tag push passes, branch with packet unchanged), `pr-prime-test.ts`
(not adopted, no packet), `pr-export-test.ts` (default dir, mirror after `evidence run`, mirror keeps
`handed_over`, history output), `pr-diff-hash-test.ts` (a commit under `packets/` keeps the hash),
`pr-gate-test.ts` (S5 unchanged after a mirror), `team-onboarding-test.ts` (kg init output and the settings file),
`init-gitignore-test.ts` (packets stay tracked), `pr-settings-test.ts` (`enabled: false`).

Docs: CLAUDE.md (`kg init`, `kg pr setup`/`remove`, gate hook "silent without a pr section" text, S6, settings
`handover.dir`, `kg pr history`, `kg doctor`), `docs/pr-ci-gate.md` (the hand-over folder default).
ARTIFACTS_HASH / KG_FORMAT: unchanged (the protocol rule's "Only if ... pr section" line moves in U6).

Verify:
```
npm run build
for t in pr-setup pr-hook pr-prime pr-export pr-diff-hash pr-gate pr-settings pr-handover; do npx tsx scripts/$t-test.ts > /tmp/u5-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/team-onboarding-test.ts > /tmp/u5-onb.log 2>&1; echo "exit $?"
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
- `src/version.ts`: `KG_FORMAT = 5` (see decision 1), `ARTIFACTS_HASH` = the new computed hash.

Tests:
- `scripts/pr-skill-test.ts` rewritten: line budget < 150; no paragraph line longer than two lines; sections
  present (flow, invariants, blocks, if-then table, classification, three examples); every `kg pr <sub>` it names
  is a key of PR_COMMANDS and every other `kg <cmd>` a CLI command; every skill it names is in `artifacts.json`.
- `protocol-test.ts` (S: 9 skills; R: the rule line), `artifacts-test.ts` (retired skill removal, kept legacy),
  `team-onboarding-test.ts` (Skills 9/9, E2 hash), `pr-setup-test.ts` (skill cases out), `pr-no-literal-test.ts`
  (its two `kg-pr-flow` path mentions), `pr-prime-test.ts` (skill name).

Docs: CLAUDE.md (8 skills -> 9 everywhere, `kg pr setup` row, `skills/kg-pr-flow` key-files row, protocol rule
text), `docs/` references to `kg-pr-flow`.

Verify:
```
npm run build
npx tsx scripts/pr-skill-test.ts; echo "exit $?"
npx tsx scripts/protocol-test.ts; echo "exit $?"
npx tsx scripts/artifacts-test.ts; echo "exit $?"
npx tsx scripts/team-onboarding-test.ts > /tmp/u6-onb.log 2>&1; echo "exit $?"
npx tsx scripts/pr-setup-test.ts; echo "exit $?"
npx tsx scripts/pr-no-literal-test.ts; echo "exit $?"
wc -l skills/kg-work/SKILL.md
```

## U7 Write-back lite (W5.2 as cut by spec section 8)

- **W1** (`--complete` only): every ledger run with `exit_code !== 0` must have its id (`r-xxxxxxxx`) in an item of
  TODO.md's `problems` section: "run r-... failed (exit n) and Problems does not explain it | fix: add - [PB-n]
  <what failed, why, what changed> (r-...)". Replaces the spec's W1 and the four Revisions sections (cut).
- **W2** (`--complete` only): every key in `packet.feedback_marked` appears in the text of a task, an edge case, an
  `evidence_required` item or a Problems item.
- **Tick snapshot**: `kg pr tick` stores `packet.ticks[T-id] = {at, diff_hash, served: {<id>: sha256(text)}}`;
  `--undo` deletes it. `PacketJson.ticks` optional (old packets: `{}`).
- **`kg pr status --resume`**: lists ticked tasks to redo: a served item's text changed or is gone; a served
  item's latest proof is stale (diff hash differs, E2 logic); ticked without a snapshot (by hand). Each line ends
  `| fix: kg pr tick T-x --undo`. It never unticks by itself (the agent decides, the list is computed).
- Skill (`skills/kg-work/SKILL.md`): two if-then rows (failed run -> Problems line; restart -> `kg pr status --resume`).
  ARTIFACTS_HASH refreshed; KG_FORMAT stays 5 (same unmerged branch, not deployed yet).

Tests: `pr-lint-test.ts` (one mutation each: W1 unexplained failed run, W2 unreferenced marked key),
`pr-steps-test.ts` (snapshot written/removed), new cases for `--resume` in `pr-prime-test.ts` or `pr-steps-test.ts`
(changed item, stale proof, hand tick, clean packet lists nothing), `pr-skill-test.ts`, `team-onboarding-test.ts` E2.

Docs: CLAUDE.md (lint rules list, `kg pr status --resume`, `kg pr tick`).

Verify:
```
npm run build
for t in pr-lint pr-steps pr-prime pr-skill pr-feedback; do npx tsx scripts/$t-test.ts > /tmp/u7-$t.log 2>&1; echo "$t exit $?"; done
npx tsx scripts/team-onboarding-test.ts E2; echo "exit $?"
```

## U8 Full autonomy (W5.8)

- `kg pr new --review agent --model <m>` (default `person`): `packet.review = {by:'person'}` or
  `{by:'agent', model}`; old packets without it read as person.
- `rulesV` (`gate.ts:110-111`): validation required when the setting is on OR `review.by === 'agent'`. New **V4**:
  with agent review, `verdict.model` (written by `validate.ts:126`) must differ from `review.model`
  ("the reviewer is another model than the author").
- Shown: prime (`Review: person` / `Review: agent (<model>), no person reviewed`), `kg pr status`, and the export's
  EPIC footer `Review: ...` (where `Approved:` was, `export.ts:39`); `parseEpicFile` reads it as info only.
- The "Assumptions" list is the existing required `# Assumptions & Constraints` section of the epic; the skill
  says the agent writes there what it decided alone and why. No new lint rule (cut: it would need template text in
  code, PR5).
- Irreversible actions (release tag, data deletion, anything sent outside the team) stop for the person: skill
  text only; the KG does not inspect host or release commands (D12).
- Skill: the mode row ("you do it all" -> `--review agent`, another model reviews, VALIDATION required) and the
  irreversible list. ARTIFACTS_HASH refreshed.
- If the lead accepts decision 2: `kg pr evidence manual` without a TTY accepts `--steps --observed --held --by` and
  records `via: agent` (the terminal form records `via: terminal`); E-rules unchanged.

Tests: `pr-gate-test.ts` (agent review needs V1-V3; V4 same model fails), `pr-prime-test.ts` (review line),
`pr-export-test.ts` (footer), `pr-handover-test.ts` (footer parse), `pr-packet-test.ts` (`--review` stored),
`pr-evidence-test.ts` (if decision 2), `pr-skill-test.ts`, `team-onboarding-test.ts` E2.

Docs: CLAUDE.md (`kg pr new --review`, V4, prime line), `docs/pr-ci-gate.md` (V4 in CI).

Verify (then the full suite and deploy):
```
npm run build
for t in pr-gate pr-prime pr-export pr-handover pr-packet pr-evidence pr-skill; do npx tsx scripts/$t-test.ts > /tmp/u8-$t.log 2>&1; echo "$t exit $?"; done
```

## 2. Full suite after U8 (each output to a file, read with tail)

```
npm run build
for t in regression envelope chunk-id sync-gate sync-dataloss sync-rules sync-base sync-visible sync-defer \
  activity-log goal workflow-hooks links-anchor links-format links-git links-sync links-related links-cli \
  bead-files project-root artifacts protocol step-beads step-links issue-approval goal-epic vector-reembed \
  governing-rules live-findings actor-state init-gitignore session list-total \
  pr-cli pr-diff-hash pr-settings pr-bead pr-modules pr-templates pr-parse pr-no-literal pr-packet pr-evidence \
  pr-lint pr-change-table pr-gate pr-hook pr-stamp pr-export pr-setup pr-prime pr-steps pr-runner pr-verdict \
  pr-validate pr-feedback pr-skill pr-handover; do npx tsx scripts/$t-test.ts > /tmp/suite-$t.log 2>&1; echo "$t exit $?"; done
for t in daemon-integration build-artifact sync-daemon sync-visible-daemon sync-idle-daemon team-sync team-sync-visible team-onboarding serve-noproject; do npx tsx scripts/$t-test.ts > /tmp/suite-$t.log 2>&1; echo "$t exit $?"; done
bash install.sh > /tmp/install.log 2>&1; echo "install exit $?"
```
`install-test.ts` takes minutes (three real builds): run it once, last.

## 3. Spec claims the code contradicts

1. W5.5 "the epic is `blocked_by` its open steps, so it cannot close early": false. `handleIssueClose`
   (`src/tools/issue.ts:419-446`) sweeps open steps closed; `blocked_by` only filters `issue_ready`. Fixed in U1.
2. W5.5 "`kg pr todo sync` creates one step bead per task": only while the epic's approval is valid
   (`step-ref.ts:101-106`) and never for a hotfix packet (`steps.ts:17`). Fixed in U1 and U4.
3. W5.6 "`pr.handover.dir` default `.knowledge-graph/packets`": the code refuses any folder outside
   `.knowledge-graph/reports/` (`export.ts:73-77`), because only `KG_DATA_PATHS` (`diff-hash.ts:9`) stay out of the
   diff hash. U5 adds `packets` to `KG_DATA_PATHS`.
4. W5.6 "every `kg pr` command that changes a file writes it there": the epic is the bead's text, changed by
   `issue_update`, not by a `kg pr` command; the tracked `EPIC.md` catches up at the next `kg pr` command. The
   working folder stays in `state/pr/` (per-machine run logs, sources, verdict); the tracked folder is a mirror.
5. W5.1 "`kg init` installs `kg-pr-flow`": superseded by W5.4; U6 installs `kg-work`.
6. Spec 1b phase 5 records the person's checks with `kg pr evidence manual`, which refuses without a terminal
   (`src/pr/cli.ts:374`); W5.8 says the person never types a `kg` command. Decision 2 below.
7. W5.5 "a capture written while anchored on a step links ... through it, to the epic": no step-to-epic edge
   exists; the relation is the ref prefix only (links code folds it, `step-links-test.ts`). Not changed.
8. Superseded by spec section 8 and left out: anchor refusal (section 5 verification line 1), W3 and the
   Revisions sections, `kg pr switch` and its test.
9. W5.8 asks for an "Assumptions" list in `EPIC.md`: it exists already (`EPIC.roles.json:12`, required).

## 4. Migration

- **Packets**: none exist (checked). A packet written elsewhere against template set v1 meets K2 after U4; its fix
  is the existing K2 line (edit the files, set `template` from `kg pr templates show --json`). An old hotfix packet
  opens as full and lists the missing files (P1); its claims are listed once to be rewritten as OUTPUT proofs.
- **Approvals**: 0 beads carry one. The column and the sync field stay and are never written; old goal files with
  `approved_by` render without it.
- **kg_format 4 projects**: only this machine's KG repo project. After U6 raises KG_FORMAT to 5, the daemon of the
  deployed build (4) still imports but stops exporting into a project a newer daemon raised; deploy with
  `bash install.sh` after U8 and do not run a mid-way build's daemon in the KG repo (or deploy after each unit).
- **upcoz** (kg_format 2, no `pr` section): nothing changes until someone runs the new `kg init` there. Then it
  writes the `pr` section and `kg-work`, retires nothing (no `kg-pr-flow` there), and the gate hook starts blocking
  pushes of branches with no packet. Decision 4.

## 5. Cut, and why

- `kg pr switch` (section 8): class 4 works with `goal_clear` + `kg pr new`; build it when a real pause happens.
- `kg pr links`: `issue_show` and `kg links` already show every link the W5.6 table lists.
- Revisions sections, W3, the anchor refusal, chore mode, hotfix branch mechanics (S1, `rebind --full/--bypass`),
  `evidence claim`: cut by the owner or section 8.
- `--from-incident` pre-fill: the short texts carry placeholders that P3 forces the agent to fill.
- Removing `PacketJson.mode` and the `issue_approval` column: shape-only cleanups with format churn and no gain now.
- A lint rule for the agent's assumptions: needs template text in code (PR5); the required section plus the skill do it.
- A pre-edit step line for Bash edits (advisor gap): Edit/Write only, as today.

## 6. Decisions for the lead

1. **KG_FORMAT**: raise once to 5 in U6 (recommended: the deployed build 4 ships another artifact set), U7/U8 only
   refresh ARTIFACTS_HASH; or keep 4 (E2 passes because main has no hash).
2. **Phase 5 without a terminal**: let the agent record a person's check with flags and `via: agent` (U8), or keep
   `evidence manual` terminal-only (the person types one command, contradicting W5.8).
3. **Approval column**: keep in storage and sync, drop from `issue_show`/`issue_list` (recommended), or remove fully.
4. **upcoz**: running the new `kg init` there and the CI job MR (`kg pr gate --packet-dir` in the client-facing
   pipeline) change upcoz for the team: owner's call (goal: no upcoz CI or MR changes without telling the owner).
5. **S6** blocks a direct push of new commits to the target branch too (recommended); say if main must stay free.
6. The upcoz worktree `wt/workflow-skills` the spec deletes (W5.4.4): delete only with the owner's OK.
