# PR-flow spec (2026-12-09-ai-pr-flow-design.md, 2,125 lines) — round-3 verification of the round-1/2 fixes, verbatim. P = PR-flow spec line, L = links spec line.

## rev-decisions (conformance / coherence), received 2026-12-09

1. MINE: all 18 FIXED.
A1 7.5 (ruling 2; my whole-folder exclusion overruled, agreed). A2 9.4 outcomes (K2 blocks). A3 E7 both modes, 1A row 5. A4 9.2 + 7.8 table. A5 packet.json claims + `evidence claim`. A6 15 (bead read in 2; 4 needs 3). A7 8.1, 1A, seq-01 (check 6-7 before bead 8, approval 11). A8 12.1 step 7, seq-02 (validate 11-12 before gate 13). A9 7.7/7.8. A10 11.3. A11 1, 9.4, 10. A12 5.0 gate.modes. A13 1B (folder cut, explained). A14 5.3, 17.11. A15 5. A16 8.1, 17.13. A17 1A, 11.1. A18: 9.2 claim, 11.2 Output, P4 + stamp <SLOT>, 10 step 3 / 17.7.
RULINGS 1-6: FIXED (7.5; 7.5/9.2; 9.4; 9.5/9.6; 2, 1B, 5.3, 4.3, 5.0; 9.6, 11.3). Ruling 3 widened: "any number while none is recorded" opens; surfaced as 16.2.

2. NEW MATERIAL
N1 MED S4 (l.1451, 14.5d) fails CI on ANY recorded bypass, and gate_bypass is never cleared. The bypass exists for a hook that misreads (l.1540), so a false block, once bypassed, fails CI forever, even when CI's full gate passes. 16.1 covers only the hotfix rebind. Fix: S4 counts rebind bypasses (hotfix mode kept) only; CI re-judges hook bypasses with its own full gate.
N2 MED 9.5 step 3 (l.1569): B2 hashes "the Epic text in the file", but the approval hashes chunk content (title, blank line, description; 8.3). The file has "EPIC: <title>" and a footer (8.6). Two readings: define the rebuild. Hotfix in CI: "B1 needs its footer", but there is no Epic file (7.8 step 4); say B1 reads the `Bead:` line (9.2).
N3 MED the hard gate (9.6 #1) needs ci/*.json in CI, but the agent attaches only Markdown notes (7.8) and the transport is "the project's choice". For upcoz none exists, so 9.6's "best value" is unusable as shipped. Add to 16 as the project's open decision.
N4 LOW E7 lets a packet pass with zero passing rows (each not_proven + a reason). A hotfix that "still needs Evidence" can be reasons only. Fix: hotfix needs >= 1 pass row, or an owner item.
N5 LOW flow-02 and seq-02 phase 7 lack S3's loop (capture, export, THEN push); flow-02 goes straight "back to implementation".
N6 LOW 16: item 1 is the owner's. Item 2 is a ruling already. Item 3 (remote = origin) is an engineering default. Item 4 is information, not a decision. Missing: N3, and links rule L1 blocking (links spec 14.2).
Sound new material: S1 + origin_diff_hashes + rebind --full/--bypass stop C1; S2 at open/ready; S3 consistent with re-export before push and with force-push after rebase (hash kept); F4; gate.modes locked + T8 on the effective value; step_prompts in T1; template set used only if git-tracked; mode-scoped roles hash; 9.6 honest; every packet has a bead (D20, 17.13); B4 + footer scope fix C7; no new host call (D12).

3. CONFIRMED mismatch: P2124 "a footprint (files, modules, change address, commit, diff hash) written to the bead" vs links spec L22-26/L216/L464 (git is the footprint, nothing stored). Fix: P19 = Refs trailer + rule L1, the related block at phase 0/prime, the Epic-footer line.

## rev-adversarial (break it / simplicity), received 2026-12-09

1 STATUS
C1 FIXED for rebind (S1, origin_diff_hashes, --full/--bypass, rebinds; CI re-checks 9.5.4). Still open: mode = branch name. Feature on `hotfix/new-page` gets the Evidence-only gate with no rebind (upcoz hygiene only wants a `fix` subject). Fix: at creation a hotfix target must match `hotfix.target_patterns` (upcoz origin/env/*). Laundered feature then diffs vs prod and never matches on return.
C2 FIXED (l.1518-1522, walk-up). C3 FIXED as honesty (9.6, X3). C5 FIXED (7.5). C6 FIXED (l.1504-1512). C7 FIXED (8.6, l.1627, B4). C8 FIXED (X5 info). C10, C11, D10 (6.7 per-mode hash, 6.8 four edits), rulings 1-6 FIXED (src/harness gone, G1 gone, accepted_status locked, AGENTS deferred l.133, learnings local-only l.1731).
C4 FIXED WRONG. S3 keys on handed_over.at; export --draft records it too (7.8 step 6 unconditional); skill runs `kg pr export --draft --url` right after opening a draft (l.1524). (a) Every WIP push to a draft hits S3, against "open unfinished as draft". (b) `kg pr export --draft && git push` resets handed_over, passes S3 on a READY change with stale attached files. Fix: `handed_over.ready`; only non-draft export sets/compares it; --draft never overwrites a ready hand-over.
C9 FIXED as visibility only: 9.5 step 5 never reads the overrides the verdict records, so with require_validation a personal always-pass runner passes CI. Fix: CI V-step fails a verdict whose runner/step/launcher isn't shared.

2 NEW RULES
S2 compares SHAs (@{push}==HEAD), not content: after a local rebase onto origin/main, same content still needs a force push. LOW; compare diff hashes.
S3: honest flow (capture, sync, export, push, re-attach) reasonable for ready changes; broken for drafts (C4).
S4 punishes honesty: hook misread (the bypass's purpose) fails CI forever; bypass lines are outside packet hash (7.6), so deleting gate_bypass is the easy way out. Fix: S4 fails only mode-keeping bypasses (rebind --bypass/S1); hook bypass on a CI-complete packet = info.
E7: any text passes ("- [EV-1] not proven: later"); E4 exempts explained rows -> full packet with ZERO runs passes (before, C5+E5+E4 required proof). Fix: >=1 pass row per requirement (full) / per packet (hotfix).
B4: carries is a promise never checked (`{"ref":"later","carries":["AC-3"]}` passes; packets local). OK for v1 if stated.
Run ids: recomputable; 9.6 admits. Fine.
9.5: B2 passes on a hand-written footer when the sync file isn't in the checkout (stated). l.1551 "CI covers the first four holes" holds only if the job fails when no hand-over exists (web-UI MR has none). 9.6 overpromises only there and in the hook row ("pushing a handed-over change", undone by C4b).

3 LATER for solo v1 (no D1-D20 lost, no finding reopened)
- 9.5, S4, ci/ export: a sub-project after 3, when a CI job exists (D12: project's).
- P4 -> info (stamp stays, D16a).
- claude-bare/codex/gemini runners, F4, T7 -> sub-4; v1 ships `claude` runner only (D4 met).
- `kg settings set/unset` -> hand-edit JSON; keep `show` + F1-F3 (D19).
- `kg pr list`, `templates init --force`.
Keep S2, V1-V3 (D15 says first build), X1-X4 (D9 list), G2-G3.
Net: 53 -> about 48 rules, 4 fewer commands; the bigger saving is 9.5 + runners.

## rev-code (spec vs real code / buildability), received 2026-12-09

Headline: 11 of B1-B12 and 6 rulings FIXED, B1 fixed incompletely, 4 new gaps.

B1 PARTLY (7.5): exclusion pathspecs right. My shell of 7.5 (bare origin, /tmp/rev-code-diffhash/w): sync commit leaves the hash, settings.json changes it. But `-- .` and the excludes are relative to cwd: run from lib/, a settings.json change vanished (c102481f4c7f instead of c7878fd4692a). Fix: run git with -C <project root> (or :(top)) and state it.
B2 FIXED (3.2, 15): pr/settings/goal/session dispatch before parseArgs. Bug real: `kg goal get --session x "fix a:b"` -> Invalid port "b". cliExplicitSession (cli.ts:1352) doesn't rely on parseArgs.
B3 FIXED (4.1, 9.4). B4 FIXED (11.1 layer:"operational"; 11.3 local-only). B5 FIXED (15: read path in 2; 3 needs 1+2; 4 needs 2+3). B6 FIXED (bead.ts via healthy daemon). B7 FIXED (F4). B8 FIXED (-m dropped when no model). B9 FIXED (mkdir -p + cp -r; test set and count). B10 FIXED (table, --undo). B11 FIXED (doctor lists, PNGs, issue.schema; embedder.ts in 3). B12 FIXED (status line; cost: see below).
Rulings 1-6: all reflected (7.5; exclusion list incl. state/reports; block/open table 9.4; 9.5/9.6 honest limits; G1 cut, harness folder gone, AGENTS deferred, accepted_status locked; 11.3 local-only).
New material:
N1 MED S2: before the first push `git rev-parse @{push}` fails ("no upstream configured"; with push.default=current "unknown revision"). The rule exempts only `--push`, yet `glab mr create --fill` also pushes ("Sets push to true", glab --help) and is 12.1's own example: a false block. Fix: --fill/-f count as pushing; no @{push} and no push in the line -> S2 fails with "push first".
N2 LOW S3: hash is taken from HEAD, but `git push origin other:feat`, `git push origin <sha>:feat` push another commit. Fix: hash the refspec's source commit; --all/--mirror/--tags/delete refspecs pass and print one line.
N3 MED 9.5 CI path: (a) the merge base needs history; GitLab clones shallow by default -> merge-base fails. State GIT_DEPTH: 0 or a fetch of the target. (b) installing kg in CI: install.sh installs and starts Ollama (install.sh:165-200, error on failure); name an Ollama-free install. (c) sources.json is "Local; not handed over" (7.3), so G2/G3 can't run in CI: hand it over or list G2/G3 as skipped.
N4 LOW X3: an id over "canonical JSON" needs a stated canonical form (key order, numbers) or two versions disagree; 32-bit id, evident only to naive edits (9.6 says so).
N5 LOW 6.1: tracked+unmodified via ls-files + status --porcelain is testable. But one uncommitted template edit drops the WHOLE set to defaults: every open packet gets K2, which now BLOCKS. Prefer K1 (open) with the warning.
Hook cost, measured properly: 5x50 calls through `sh -c` with stdin JSON, raw-text case, no jq: 40-51 ms/call; bare `sh -c true` 21-29 ms; jq variant 61-85 ms in a noisier run. This Mac (managed, load ~3) pays ~25 ms to start any process. State "about 40-50 ms per Bash call on the owner's machine, half of it the shell start Claude Code pays for any command hook". 12 ms did not reproduce here.
Re-verified true: -U0 one hash for two positions (145178abefca), -U1 two; -U1 unchanged across a rebase with a change 2 lines away plus an insert (0e7c929a0fb5); stale local main changes the hash, origin/<target> doesn't; 1,485 tracked under sync/.

---

# RULINGS (team-lead, 2026-12-09) — the work order for the round-3 fix of BOTH specs

Every finding in this file and in 2026-12-09-kg-links-review-round1.md is to be applied as its reviewer's "Fix:" says, EXCEPT where a ruling below decides between reviewers or changes the fix.

## PR-flow spec (R3-n)

R3-1 (rev-code B1) Diff hash: every git command of 7.5 runs with `-C <project root>`, pathspecs relative to that root. State it in 7.5 and in the hook section.
R3-2 (rev-adv C4) Add `handed_over.ready`. Only a non-draft export sets it and S3 compares against it; `--draft` never overwrites a ready hand-over; S3 does not apply while no ready hand-over exists.
R3-3 (rev-code N2) S3 hashes the refspec's source commit, not HEAD; `--all` / `--mirror` / `--tags` / delete refspecs pass and print one line.
R3-4 (rev-code N1, rev-adv S2) S2: `--fill` / `-f` count as pushing, like `--push`; no `@{push}` and no push in the line -> S2 fails with "push first". KEEP the SHA comparison (do not switch to diff hashes): state that after a local rebase the branch must be pushed before the MR command. Simpler rule wins over the LOW finding.
R3-5 (rev-decisions N1, rev-adv S4) S4 fails CI only for mode-keeping bypasses (`rebind --bypass`, S1). A hook bypass on a packet whose CI gate passes is info. This is now ruled: remove it from the owner's open items.
R3-6 (rev-decisions N4, rev-adv E7) E7 floor: full mode needs at least one pass row per requirement; hotfix mode needs at least one pass row in the packet. `not_proven` + reason stays allowed above that floor.
R3-7 (rev-adv C1) Hotfix mode needs the branch name AND a target that matches the shared, locked setting `hotfix.target_patterns` (example for upcoz: `origin/env/*`), checked at packet creation; otherwise the packet is full mode.
R3-8 (rev-adv C9) The CI validation step fails a verdict whose runner / step / launcher did not come from shared settings.
R3-9 (rev-decisions N2) 9.5 defines the exact rebuild of the approved content from the Epic file (which lines are dropped, what is hashed). In hotfix mode B1 reads the `Bead:` line of the Evidence file.
R3-10 (rev-code N3, rev-decisions N3, rev-adv 9.5) 9.5 states its prerequisites: full history (GIT_DEPTH: 0 or a fetch of the target); an install path that needs no Ollama (verify against install.sh and the code what `kg pr gate --packet-dir` really needs, and name it); G2/G3 are SKIPPED in CI and listed as such (sources.json stays local); the job fails when no hand-over exists. How `ci/*.json` reaches CI is the project's open decision: put it in section 16.
R3-11 (rev-code N4) X3 states the canonical JSON form (sorted keys, no insignificant whitespace, UTF-8, numbers as written).
R3-12 (rev-code N5) An uncommitted template edit gives K1 (open, with the warning), not a K2 block.
R3-13 (rev-code hook cost) Replace the 12 ms figure with "about 40-50 ms per Bash call on the owner's machine, about half of it the shell start any command hook pays".
R3-14 (rev-adv B4) State that `carries` is an unchecked promise in v1.
R3-15 (rev-decisions N5) flow-02 and seq-02 phase 7 show S3's loop (capture, export, THEN push). Re-render the PNGs.
R3-16 (rev-decisions N6) Section 16 lists ONLY real owner/project decisions: the ci/ transport (R3-10), the v1 scope cut (R3-17), and a pointer to the links spec's owner decisions. Rulings and engineering defaults move out of it.
R3-17 (rev-adv "LATER", PROPOSED: the owner approves or rejects it with the spec) Build order: 9.5 + S4 + the `ci/` export move to a sub-project after 3 ("when a project CI job exists"); v1 ships the `claude` runner only, the other runners + F4 + T7 move to sub-project 4; P4 becomes info; `kg settings set/unset`, `kg pr list`, `templates init --force` are deferred (hand-edit JSON; keep `show` and F1-F3). Keep S2, V1-V3, X1-X4, G2-G3. Do NOT delete the design text: mark each deferred part with its sub-project, and update the rule count.
R3-18 (rev-decisions links 1, PR 3; all three confirmed) Section 19 is a pointer to the links spec and names its three hooks: the `Refs:` trailer + the links gate rule, the related block at phase 0 / prime, the Epic-footer "Related beads:" line. Remove "a footprint ... written to the bead". Declare the "Related beads:" footer line in 8.6 so the 9.5 parser accepts it.

## Links spec (LK-n)

LK-1 (rev-code 1, 2; rev-adv 8) Anchor-edge fix = `auto_created:'false'` ONLY. No `description` property (RELATES_TO has none; the write would fail and be swallowed). It ships first, in L1. State the known limit: `current_issue` is per session and can be stale; once PR sub-project 2 exists, anchor only when `current_issue` equals the branch's packet bead.
LK-2 (rev-decisions 7, rev-code 3, rev-adv 8) No blanket backfill of the 712 edges. A `--dry-run` lists only chunk->bead auto edges whose chunk was created while the bead was open; the owner reviews the list, then applies. Similarity and backscan edges are never promoted. Reword owner decision 1 to this, recommendation = filtered and reviewed.
LK-3 (rev-code 6) The exclude-beads option also covers `relinkChunk` on import.
LK-4 (rev-adv 2, 3) Code kind evidence order: blame of the lines the fix removed or changed first (`git blame <fix>^ -L` per -U0 hunk, `-w`, `--ignore-revs-file` when present); rarity-weighted file history is the fallback (pure inserts). Generated files are ignored by default (`lib/generated/**`, `*.g.dart`, `*.freezed.dart`; a setting). A split or move commit is shown as "moved by", never as a link.
LK-5 (rev-adv 1, rev-code 5) Floor: relative (>= 50% of the top score) on top of the absolute one. State plainly that it was fitted on 6 fixes and give both reviewers' counts of wrong commits above the floor. Results are suggestions; nothing is auto-confirmed.
LK-6 (rev-adv 9, rev-code 8) From a cutoff on, only `Refs:` trailer lines count as a mention; free text counts only before the cutoff. The gate rule is met only by a `Refs:` trailer. `--grep` is word-bounded.
LK-7 (rev-adv 5) `issue_relate` over MCP records `by=agent:<session>` as PROPOSED. Only a person at the terminal confirms. The Epic footer shows which is which. Same reason `issue_approve` is not an MCP tool.
LK-8 (rev-decisions 5, rev-code 4, rev-adv 6) A pair is stored on one side only (the smaller ref); the latest `at` decides. A merging import re-exports the merged chunk (note: `attachment_refs` has the same existing gap, list it under facts). State that two machines editing one bead's `bead_links` produce a git conflict resolved by hand, and that a hand-edited future `at` is a known limit.
LK-9 (rev-adv 7) Phase 0 asks "which bead does this fix" with meaning as a hint only, and the question is asked AGAIN at gate/export with code evidence from the branch diff.
LK-10 (reconciles rev-decisions 2 "islands" with rev-adv "simplicity") Build order: L1 = anchor-edge fix + `Refs:` habit + the gate rule. L2 = code kind (blame + rarity), `kg links` by ref and `--path`, the confirmed `fixes` link. Later sub-projects = knowledge kind (it must include the `operational` layer when built), `--text` (search translations first, then key -> code), a chunk id as the subject, prime cache. Add a short "Not linked yet" list so the word "everything" is honest: commits that name chunks by hex prefix, chained PRs / MR addresses, modules, attachments.
LK-11 (rev-decisions 3, 4; rev-code 7) Build-order facts: `issue_approval` is PR sub-project 3; Kuzu migrations are independent ALTERs (drop the "same batch" claim); the code kind's route 3 uses `current_issue` until PR sub-project 2 provides the packet bead.
LK-12 (rev-decisions 8, rev-code 7) Rename the GATE RULE so "L1" names only the sub-project. Pick an id not among the PR spec's rule ids and use the same id in both specs.
LK-13 (rev-decisions 6) Add the content-boundary paragraph: files and commits are derived from git at query time and never stored; only a person's judgment (a confirmed or rejected link) is stored.
LK-14 (rev-decisions 11) git never runs under the daemon's RPC mutex: it runs in the CLI/client process, or under a timeout.
LK-15 (rev-decisions 10, rev-code 9) Small ones: five kinds vs "the four kinds"; `kg` vs `life` source kind; "rejection needs a reason" vs what the check tests; the feature bead is made in phase 1; the graph numbers date from 2026-11-17; 113 vs 117 hex prefixes (state both, with the regex).
