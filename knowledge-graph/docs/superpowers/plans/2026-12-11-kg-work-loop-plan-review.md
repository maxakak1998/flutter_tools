# Work loop plan: independent review (opus, 2026-12-11)

Reviewed: docs/superpowers/plans/2026-12-11-kg-work-loop-plan.md. Verdict: GO once fixed.

HIGH
H1 The deploy blocks upcoz right away. upcoz already registers kg-pr-gate.sh (upcoz .claude/settings.json:311) and has no pr section. U5's "no pr -> exit 2" (today open, gate.ts:236) would block every push in upcoz as soon as install.sh runs, not "when someone runs kg init" (plan §4 is wrong). The KG repo has the same problem (.claude/settings.json:311, no .knowledge-graph/settings.json). Fix: block "PR flow missing" only when installed.json records kg-work (the new kg init ran), and deploy only after owner decision 4.
H2 S6 blocks pushes that carry only KG data. A KG sync commit (.knowledge-graph/sync/**, or a packets-mirror commit) on any branch, main included, has no packet, so S6 blocks it, yet the sync design expects those commits. Fix: S6 counts only commits that touch paths outside KG_DATA_PATHS (reuse the lint.ts:480 helper).
H3 S6 finds packets only on this machine. findPacket reads the gitignored state/pr, so a teammate or a fresh clone pushing a branch whose packet sits only in the tracked mirror gets blocked. Fix: S6 also accepts .knowledge-graph/packets/*/ci/packet.json when its branch matches.
MED
M1 T9 fails open. A K1 (non-K2) template failure makes the hook "not gated" (gate.ts ~291: exitCode 4 && !K2 -> open), so a project that adds a hotfix mode back in pr.gate.modes turns the gate off. Fix: ignore extra modes with an info line instead of failing T9.
M2 Short template plus W4 gives an impossible order: T-1.1 "reproduce with a failing test (EV-1)" can be ticked only once EV-1 has a passing proof, which means after the fix. Fix: T-1.1 serves EVIDENCE reproduce_failure (EVIDENCE.roles.json:24), not EV-1.
M3 W4 "with and without --complete" plus diff_hash equality: every new commit turns all earlier ticks into violations in plain lint. Fix: check staleness at tick time and with --complete only; plain lint checks only that a passing proof exists.
M4 The mirror on every kg pr command keeps committing ci/runs output tails. The secretLikeRuns warning runs only in export (export.ts ~195). Fix: mirror only the four .md files plus packet.json; ci/ stays export-only.
M5 V4 is ambiguous. The spec records the reviewer's model ("review: agent (<model>)"), while V4 treats review.model as the author's. Fix: store {by:'agent', author, reviewer}; V4 = verdict.model != author.
M6 U4 and U5 are each too big for one sonnet builder at medium effort (U4 touches ~20 test files; U5 = mandatory flow + S6 + mirror + history). Fix: split into U4a (hotfix + claims removal), U4b (short set + Problems), U5a (mandatory + S6), U5b (mirror + history).
M7 After deploy and kg init, feat/kg-goal-session-prime has no packet, so S6 blocks its push. Fix: add a plan step that opens knowle-2zko3cv's packet (spec §4) before deploy, or push before deploy.
LOW
L1 .tick.lock has no stale-lock break, so a crash leaves every later tick failing. Fix: break a lock older than 30 s.
L2 The closed-Epic skipped text "its steps were closed with it" (step-ref.ts:76) becomes false after U1. Fix: reword it.
L3 kg init output changes in U5/U6. Also adapt artifacts, install, project-root, protocol, sync-base, live-findings, serve-noproject and team-sync tests (all run kg init); the plan lists only onboarding and gitignore.
L4 KG_FORMAT 5: the daemon raises the committed config at start (daemon.ts:149-152), so upcoz's config.json changes at the first session after deploy, and teammates on an older kg get export_refused. Tell the owner (the ruling stands).
L5 U2 pre-edit opens the packet on every edit. Fix: parse TODO.md only, with no git calls.
L6 kg links confirm stays terminal-only. Fix: the skill must never ask the person to run it (W5.8).
Owner rulings: none violated. Cut/merge: (1) Fold U7's tick snapshot into U1. (2) Optional: cut kg pr history, keep one skill line git log -p. (3) Optional: cut --short and T10.
