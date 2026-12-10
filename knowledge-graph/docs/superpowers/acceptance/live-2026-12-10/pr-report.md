# KG PR-flow live check (scratch /tmp/kg-live/pr/proj, deployed kg v1.0.0, real headless claude)
Session: 931da8f2-0301-4637-8fbf-a7d7e7dc7a3a. Epic proj-fmz4sk1, bugbead proj-k8r2bti, fixbead proj-nefuy08, packet slug-punct. Evidence dir: /tmp/kg-live/pr/evidence/

| # | Check | Result | Proving line | Evidence |
|---|---|---|---|---|
| 0 | kg init + pr setup + doctor | PASS | `All checks passed!` (Runner validate: claude) | setup in proj; doctor output in-session |
| 1a | `kg pr approve` without TTY | PASS | `kg pr approve needs a terminal: a person approves an Epic (run it yourself, not through an agent)` exit=2 | check1.txt |
| 1b | `kg links confirm` without TTY | PASS | `kg links confirm needs a terminal: a person confirms a link ...` exit=2 | check1.txt |
| 2 | W3 approve via pty, goal origin epic | PASS | `goal: the session goal is now the approved Epic proj-fmz4sk1 v1, approved by owner-test`; prime: `Source: Epic proj-fmz4sk1 v1, approved by owner-test 2026-12-10 (content 1d2fbc35)`; `kg goal get` origin.kind=epic; audit goal_set count 1 before and 1 after (8 lines both) | check2-approve.txt, check2-goal.txt, check2-prime.txt, audit-before-approve.jsonl |
| 3 | L2 `kg links confirm` via pty | PASS | `recorded: proj-k8r2bti fixes proj-nefuy08, confirmed by owner-test`; `kg links proj-k8r2bti` -> `fixes confirmed by owner-test 2026-12-10`; reverse side `fixed_by confirmed` | check3-confirm.txt, check3-links.txt |
| 4.1 | kg pr new | PASS | `created packet slug-punct (full) for feat/slug-punct -> origin/main, bead proj-fmz4sk1 v1` | stepsB.log |
| 4.2 | Epic approved (step 2) | PASS | see check 2 | |
| 4.3 | todo sync / step beads | PASS | `step beads of proj-fmz4sk1: 4 created`; T-1.1..T-1.4 open, Epic blocked_by all 4 | stepsB.log |
| 4.4 | code + evidence runs | PASS | 4 runs recorded r-4b016811, r-d505a105, r-a56bc319, r-90f5eae7 (exit 0); commits carry `Refs: proj-fmz4sk1` | stepsB.log, packet-slug-punct/runs |
| 4.5 | kg pr lint --complete | PASS | R-1..R-4, EV-1..EV-4 PASS; only info lines | stepsB.log |
| 4.6a | gate blocked first | PASS | `BLOCKED: P2 ... C6 ... X0 no difference between merge base and head; E1; E5 T-1.1..T-1.4 not done; E6; E7` exit=1 | stepsB.log |
| 4.6b | gate pass | PASS | `gate passed: no blocking line` exit=0 (re-run by me: exit 0) | stepsB.log, final-gate.txt |
| 4.7 | kg pr export | PASS | hand-over in .knowledge-graph/state/pr/slug-punct/handover (EPIC/OUTPUT/TODO/EVIDENCE.md + ci/); `recorded the hand-over in the session state (state_set_context)`; prime resume shows `Handed over slug-punct for proj-fmz4sk1` | stepsB.log, packet-slug-punct/handover |
| 4.8 | ONE kg pr validate (claude runner, opus) | PASS | `validation pass: runner claude via claude, model opus, 126 s` exit=0, verdict.json status pass | validate.out, packet-slug-punct/verdict.json |
| 4.9 | kg pr feedback | PASS | `feedback: pass (the file said pass), 2 finding(s), 0 marked`, ends with 2 ready `life_store {...}` calls and the `--mark` line, exit 0 | step9-feedback.txt |

Not done: running one printed life_store + `--mark` and a second packet that retrieves the pr-finding (checklist item 5's tail); not asked for here.

## Surprising / notes
1. `kg links confirm` (and probably other CLI commands) outside a Claude process needs `--session <id>`; the brief's command without it exits 2 `no session id`. `kg pr approve` needs it too for the root (given).
2. `kg pr approve` needs a RUNNING daemon ("never starts one"). After the headless session ended the daemon idle-exited, so approve failed with exit 2 until I ran `kg serve-standalone`. Real owner flow assumes an open claude session; a scripted flow must keep one alive.
3. The agent had already called goal_set (the anchor hook printed it): the goal was origin agent with the same text as the Epic title; approve replaced it (`replaced "Slugify ... (proj-fmz4sk1)"`), still origin epic, no new goal_set in the audit.
4. `kg pr evidence run` refuses a dirty tree: `.knowledge-graph/config.json` and `sync/` changed by the KG itself, so the agent had to commit KG data first (commit b032a0a). Friction worth a docs line in kg-pr-flow.
5. Packet files live in gitignored `.knowledge-graph/state/`, so `pr.handover.dir` empty means the hand-over is not committed; expected, not a failure.
6. The headless session ended its turn right after launching `kg pr validate` in background; I waited for validate.out myself. kg pr validate took 126 s.
7. `claude -p` runs opus 5.5 by default here: sessions cost 0.55 + 2.11 USD, validate extra.
8. Validation findings were written in Vietnamese (agent language), fine for feedback keys.
