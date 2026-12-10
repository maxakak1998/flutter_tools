# Round 2 (cross-review) — verdict summary and rulings. Round-1 reports: /tmp/pr-flow-review/round1.md

Totals: every finding of every report was checked by the two other reviewers (81 cross-checks). REFUTED: 0. PARTLY: A3, A5, A10, A12, B9, B11, B12, C5(a), C8. Everything else CONFIRMED, many re-measured.

## Partly-confirmed findings (what is true, what is not)
- A3 (all-NOT_PROVEN hotfix passes): true. rev-adversarial: MED, full mode already forbids not_proven through C5+E5+E4; make ONE explicit rule for both modes (not_proven allowed only with a Notes line, per 9.3). rev-code, rev-decisions: HIGH.
- A5 (hotfix claims have no source): unspecified rather than wrong; keep the claim text per row id (rev-decisions: in packet.json).
- A10: the spec never says `feedback` needs a row per requirement; clarify that feedback never requires ids.
- A12: set.json is data, so D15 holds, but changing modes means forking the whole set; a shared settings key `pr.gate.modes` (default from set.json) is cheaper.
- B9: dist test adds dashboard/index.html by hand; templates need one more line + the build copy step.
- B11: `png: required` in arch-kit.yaml confirmed; doctor's hook lists not re-checked.
- B12: "No code exists yet" is stale (sub-project 1 exists uncommitted). Hook cost measured by rev-adversarial: 20 Bash calls = 0.234 s (12 ms each), not 50 ms.
- C5(a): -U0 drops position (re-measured by rev-code: same hash 145178abefca for two positions; -U1 distinguishes).
- C8 (hollow evidence): true and 9.3 admits it; the proposed log-grep rule X5 is fragile (test names reach logs only with some reporters). Better (rev-code): the run's command must name the cited test file; else info only.
- C7 raised to HIGH by rev-decisions: company rule has chained PRs; scope absent from the Epic footer and validator preamble makes the host FAIL the first chained PR.

## Rulings on the tensions (agreement of the three unless noted)
1. Diff hash: use ONE line of context (-U1), base = remote-tracking target (origin/<target>), head must equal the pushed ref. Measured: -U1 stays equal across a rebase where main changed a line 1-2 lines away; an adjacent change conflicts in git anyway. Re-measure section 18's claims with -U1.
2. Exclusion from diff hash, dirty check, X0 and the validator's diff: exclude `.knowledge-graph/sync/`, `attachments/`, `reports/` (and the ignored `state/`). Do NOT exclude `.knowledge-graph/pr-templates/` or `settings.json`: an MR that loosens committed gate policy must show in the hash and to the validator (rev-code + rev-adversarial; rev-decisions had said the whole folder is safe: overruled 2:1). The Epic stays protected by the bead content hash in the packet hash (7.6) and rule B2.
3. Hook outcomes. BLOCK (exit 2): incomplete packet, S0 (no packet), K2 (packet written with other roles), this branch's packet unparsable or duplicated. OPEN (exit 0, one stderr line): project has no `pr` section (looked up at the git toplevel / walk-up, NOT the raw cwd: B3), not a git repo, K1 (the team's template set is broken), internal crash, a command aimed at another repo, an MR number that is not this branch.
4. Hard gates (final):
   - A signing key is NOT hard: same OS user, the agent reads the key or calls the signer. Hard only behind user presence (Touch ID) at approve: a native macOS helper, days of work; not first. (rev-decisions withdrew it.)
   - A host label is NOT hard: the agent holds the owner's glab/gh token. (rev-adversarial withdrew it.) The real host-side control is an approval rule "the author cannot approve" = a second human; a solo owner has none.
   - Project CI running `kg pr gate --packet-dir` on the handed-over files against the MR diff is the best value (1-2 days): it stops a skipped gate, web-UI MRs, aliases, hotfix laundering (C1) and stale Evidence after later pushes (C4), PROVIDED export writes the diff hash into Evidence and hands over packet.json + the run ledger so CI can recompute freshness. Limits: the agent can edit the CI file in the same MR and can hand-write lint-clean files; CI cannot see local runs. It is the project's job (D12): the KG only ships the command.
   - Locally: tamper EVIDENCE, not prevention: run id = hash of the full run record, lint recomputes it; the spec must say plainly "local marks stop mistakes, not cheats" (fix the claim in 9.2 that an agent's shell cannot create a manual entry).
5. Over-built for v1 (final): CUT rule G1 (hollow: the approver auto-sources every item when the KG is empty). KEEP sources.json and G3 (D9 needs a checkable record; 2:1, rev-code wanted all G rules cut). CUT the separate `src/harness/` folder and its import-grep test; D17 asks for neutral names, not a folder, and A13 shows the folder leaks PR concepts anyway: keep the neutral modules under one tree with neutral names. KEEP the model field in provenance (D16a) with transcript reading best-effort, value `unknown` allowed. KEEP `kg pr modules` (feeds D9) and the diff-hash code. DEFER the AGENTS.md / GEMINI.md instruction blocks (owner runs `ccs claude`). accepted_status: a locked shared key (not "stricter-only").
6. Decision errors in the reports: approval as a host label would replace D13's bead approval and is out of the KG (D12): rejected. Learnings being unsynced is consistent with D3; section 11.3 must say local-only.

## Merged priority list (union of the three TOP 10s)
P1 Exclude sync/attachments/reports from diff hash, dirty check, X0, validator diff (A1/B1). BLOCKER.
P2 Dispatch `pr` and `settings` before the global parseArgs; fixes an EXISTING bug (`kg goal set "fix a:b"` -> Invalid port) (B2).
P3 Hook block/open list of ruling 3 + project lookup from the git toplevel (A2/C2/B3).
P4 Hotfix: `rebind` keeps hotfix mode only when the new branch's diff hash equals one recorded on the origin branch; one explicit not_proven rule for both modes; claim text has a source (C1/A3/A5).
P5 Gate `git push` on a handed-over branch when the diff hash changed since hand-over; write the diff hash into Evidence (C4).
P6 Diff hash per ruling 1 (C5).
P7 Hand-over self-explaining: packet scope and which related change carries the rest, manual checks written out, bypasses, run ledger + packet.json for a CI gate (C7/A4/C11).
P8 Learnings: queries pass layer "operational"; say they are local-only (B4).
P9 Build order: bead read path in sub-project 2; 4 needs 3; build-artifact test and build copy step; fix sequence diagrams 01 (check before approval) and 02 (validate before gate/export) (A6/B5/B9/A7/A8).
P10 Honest trust: full-record run ids, F2 lists non-shared runner/step/launcher overrides and the verdict records them, a project template set is used only if git-tracked, secret patterns (AIza, eyJ; whole-word key match) (C3/C9/C10/A18).
Then the remaining MED/LOW items of round 1: A9, A11, A12, A13, A14, A15, A16, A17, A18, B6 (read the bead through a healthy daemon), B7 (ccs launchers only for the claude family), B8, B10/C6 (hook recognition cases), B11, C-D10 (list the four ordinary template edits that need code; hash only the mode's files).

## Owner's three questions — unanimous
1 Mature enough for an engineering team? NO. First: P1 fixed; one-command onboarding and a versioned upgrade (today: Ollama + bge-m3, install.sh from a local path, kg init, setup-hooks, setup-skills by hand; hooks land in uncommitted .claude/settings.local.json); visible failures (export errors only reach the daemon log; the KG MCP failed silently in a subdirectory); project discovery that walks up; sub-projects 1-3 proven on a real change; a second person runs it end to end; multi-person sync conflicts in sync/chunks tried for real.
2 Safe / trustworthy for agents? NO HARD GATE exists. Hooks fail open; a pseudo-terminal defeats "terminal only"; ledger, verdict and sync JSON are editable; /rpc trusts any non-blank id; reset-db and state_evict_orphans have no guard. See ruling 4.
3 Does everything link? NO. bead<->chunk exists; bead<->bead does not (scan skips beads on purpose; only store auto-link >= 0.82, manual issue_link, blocked_by); a hotfix has no bead in the spec; packet facts stay local; no commit names a bead. Cheapest reliable link: a `Refs: <bead>` trailer in every commit (the project's commit check can enforce it), then `git log --follow` over a change's files lists the earlier beads. Traps: links by meaning miss ("crash on expired token" vs "racing deeplink"); links by files mislead on hub files (app_constants.dart, main_app_inject.dart, translations, test_names.txt): weight files by rarity; footprints written only at packet finish rot (abandoned or tag-shipped hotfixes never write one).
