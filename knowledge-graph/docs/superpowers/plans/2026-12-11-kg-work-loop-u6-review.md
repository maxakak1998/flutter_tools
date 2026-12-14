# U6 The kg-work skill: independent review (opus, read-only), 2026-12-11

Verdict: NO-GO. Code half close: ARTIFACTS_HASH a15b657230bc4e31 verified; the four retired kg-pr-flow hashes match
its four shipped commits. The skill fails the fresh-agent test.

## HIGH
1. Blocks 5 -> 6 -> 7 cannot run in order: `kg pr evidence run` refuses uncommitted code (evidence.ts ~91); with
   --allow-dirty a run never proves a row (W4). Fix: block 5 ends "commit the code (Refs trailer)"; block 6 "on a
   clean tree"; block 7 "tick, then commit the tick (the packet mirror) with the printed line".
2. No branch step: kg pr new takes the current branch; on main the packet lands on main and later kg pr new there
   fails. Fix: block 4 starts `git switch -c <slug>` from the target branch; class 4 "commit WIP or stash, new
   branch"; same for the hotfix example.
3. Block 4 order and the Epic's home: the Epic is the bead description; `--file F` undefined; OUTPUT and TODO never
   written. Fix: draft the Epic to /tmp/<slug>-epic.md, kg pr epic check --file, review with the person,
   issue_create {description: the Epic}; after kg pr new write the output contract and the task file, kg pr lint.

## MED
1. Manual-check row dead-ends (W4 refuses the tick, E5/E7 block hand-over). See deviation 5.
2. The step ref form `<bead>/<packet>/<T-id>` is never given (only prime prints it).
3. If-then "hook blocks a code commit" gives the wrong fix when the packet exists unfilled.
4. rules/knowledge-graph.md:11 and kg-beads say "create a bead only if the user wants it tracked": contradicts
   mandatory packets.
5. Block 9 lacks push, opening the change and `kg pr export --url`; the hotfix example skips Tick and Learn (E5).
6. Knowledge only kg-pr-flow held: sources.json and the trust rule, --grounding, templates show --short, kg pr
   feedback. Fix: one line each or a short reference file beside the skill.
7. Committing kg init's own files (.claude/**, installed.json, settings.json, .gitignore) is blocked on a branch
   with no packet. Fix: KG artifact targets count as KG data in the commit gate.

## LOW
- CLAUDE.md:25 says 9 but lists 8 names; CLAUDE.md:333 "the 8"; protocol-test.ts:5 comment.
- docs/mcp-server.md:65 lists remove [--purge].
- Doctor note for a kept edited kg-pr-flow never says to delete it by hand; a SKILL.md.bak keeps the folder.
- protocol-test L asserts previous === undefined for kg-work (U7 must change it): loosen.
- Class 2 "refresh with goal_set": the goal comes from the Epic.

## Deviations
1 reject (no pressure test; do a fresh-agent dry run on a clone during Gate D); 2, 3, 4, 6, 7, 8 accept;
5 reject as written (manual proof): see lead rulings.

## Moment after `kg init` with this build (checklist for the Gate D clone test)
- Output: rule updated; added .claude/skills/kg-work/SKILL.md; removed legacy kg-pr-flow (shipped copy) or kept
  legacy; hooks updated (kg-pr-gate.sh judges commits); wrote the pr section; .gitignore line; installed.json
  records kg-work -> flow required; "Commit .claude/ and installed.json".
- Hook at once (re-read every call): agent `git commit` touching non-KG paths blocked unless the branch has a filled
  packet; on main "commit: main has no packet"; detached HEAD / rebase needs KG_PR_GATE_SKIP; PR/MR open or ready
  gated, drafts pass; pushes free except S3; terminal commits not gated.
- Prime: `## Work packet`; target or no-packet branch: "no packet: open one before writing code"; otherwise slots,
  Next ready step, Skill: kg-work.
- Doctor: PR flow ok, Skills 9/9; retired-skill note for a kept copy; pr section deleted -> PR flow fail.
- Teammates: flow required once they pull installed.json, only under kg >= U5c.

## Lead rulings
Fix HIGH 1-3, MED 2-7, all LOW in U6. Per task the rhythm becomes: do -> commit code (work-in-progress commits
allowed) -> prove on a clean tree -> tick -> commit the tick (packet mirror): the tick commit is the "task done"
commit of KG decision f647c429. MED 1 / deviation 5 waits for the owner.
