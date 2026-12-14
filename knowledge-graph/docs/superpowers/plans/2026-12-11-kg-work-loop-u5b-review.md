# U5b Tracked packet mirror (+ U1 M1 escape): independent review (opus, read-only), 2026-12-11

Verdict: NO-GO until H1 (and M4 tests). Confirmed: KG_DATA_PATHS drives the diff hash, dirty check, validate,
B5 and S6, so a packets-only commit keeps the hash and passes B5/S6; a project that never adopted writes nothing
(openPacket throws "not adopted", mirrorAfter silent); SLUG blocks traversal through the packet id.

## HIGH
- H1 packet-store.ts ~134-139 / restoreFromMirror ~306-317: `git ls-files` sorts `<id>/ci/packet.json` before
  `<id>/packet.json`; findTracked takes the first match, so restore takes the export's stale packet.json (ticks,
  stamps, feedback_marked lost; a rebind undone) and the next mirror pushes it back. Fix: prefer `<id>/packet.json`,
  fall back to ci/ only when the root file is missing.

## MED
- M1 export.ts ~236-244: the mirror overwrites a newer tracked copy (teammate B's tick lost when A runs a command
  with an older working folder). Fix: skip with an info line when the tracked packet.json updated_at is later.
- M2 restore copies only the .md files, not run records: evidence sync then rebuilds rows from an empty ledger
  (unproven) and the next mirror commits that. Fix: also copy ci/runs/*.json into runs/ when present.
- M3 restore and mirror follow symlinks (a committed link to ~/.aws/credentials is read into state/pr and later
  exported). Fix: skip symlinks on restore; refuse to mirror into a folder holding one (firstSymlink).
- M4 Missing tests: gate --packet-dir passes after export -> identical mirror, S5 after export -> tick; a restore
  from a folder holding both an export and a mirror.

## LOW
- L1 abandon --epic does not refuse when a working folder or tracked mirror of the Epic exists (next todo sync
  reopens the steps). Fix: refuse and name --packet <id>.
- L2 abandon --epic: prints "abandoned" exit 0 when nothing was dropped; reason not stored; "no daemon" should be
  exit 4.
- L3 cli.ts ~125: args.indexOf('--packet') also matches after `--` in `evidence run -- CMD`. Fix: parseFlags.
- L4 restore copies EPIC.md and VALIDATION.md into state/pr. Fix: only mode files minus the bead file.
- L5 abandon removes the folder only at the current base; a copy under the other base restores it.
- L6 stale docs: docs/pr-ci-gate.md:8-15, docs/mcp-server.md:65, export.ts:6-7 header.

## Deviations
a-f accepted (a: by default ci/runs tails land in a tracked folder; the secret warning stays).

## Leftovers
U6 git-history skill line: deferred (U6 item 7). docs/tool-handlers.md:209: fix now (this diff changed the
message). skills/kg-pr-flow/SKILL.md:132: deferred (U6 deletes the skill).

## Lead rulings
Fix H1, M1-M4, L1-L6 and docs/tool-handlers.md:209 in U5b. Gotcha for life_store: git ls-files ordering puts
nested files first. Partial suite before fixes: 36 run, all exit 0.
