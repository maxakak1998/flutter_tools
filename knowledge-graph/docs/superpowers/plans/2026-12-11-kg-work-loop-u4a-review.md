# U4a Hotfix mode and claims out: independent review (opus, read-only), 2026-12-11

Verdict: GO with the two MED items in the same commit. [M1] confirmed end to end: effectiveModes always
`{full: files}`, ignoredModesInfo goes to info lines never problems, so K1 and the hook's "not gated" branch
cannot be reached through modes; a project set.json v1 with hotfix and claim_id_prefix loads; pr.gate.modes.hotfix
lints clean with the info line; an old pr.hotfix section fires no F rule. Removed flags exit 2 (usage).

## HIGH
none

## MED
1. skills/kg-pr-flow/SKILL.md ~157: hotfix step 1 still says issue_create with a free description: the bead has no
   epic sections, lint fails, and it contradicts step 2. Fix: "draft the epic and create the bead as in steps 2-3;
   the problem is what broke, the source is the incident".
2. scripts/pr-gate-test.ts ~118-134: rebind coverage lost with the hotfix blocks (rebind -> evidence sync -> gate
   exit 0 on the new branch, --target, matched:false after a new commit). Fix: add them to the new block.

## LOW
- src/pr/setup.ts ~120: ignored-mode line printed with status ok; dangling else on a repeated `if (a.set)`.
- kg doctor has no template check; the info shows in `kg pr setup --check` instead (accept; say so in the commit).
- Unused imports: fileDeclaring (cli.ts:12), shortHash (packet-store.ts:8).
- Stale text: gate.ts ~148 "S1", config.ts:3 gate.modes default, pr-validate-test.ts:4 "hotfix fact",
  pr-export-test.ts ~127 "hotfix" section title.
- Old hotfix packet through openPacket with parse: K2 compares only template.files; acceptable (no packet exists).
- templates.ts ~63: `modes` still a required set.json key (T1): deleting it gives K1 and "not gated", same risk as
  [M1]. Fix: not required.
- [M1] test gap: no hook/runGate case that a committed project set.json v1 keeps the gate on.

## Deviations
1-7 accepted (5 with MED-1).

## Leftovers
- openHandover does not normalize mode hotfix: an old hotfix hand-over fails in CI (right under the ruling) but the
  P1 reason "mode hotfix requires ..." confuses. Optional: normalize like openPacket with the info line.
- PacketJson.mode literal, Rebind.matched, Bypass.kind rebind: accepted.
- Docs outside superpowers: only CLAUDE.md:219 (correct) and the skill (MED-1).

## Lead rulings
Fix MED-1, MED-2, every LOW except the openPacket K2 note; normalize mode hotfix in openHandover with the info line.
Partial suite before fixes: 51/51 run, all exit 0 (stopped for the fixes).
