# Gate D clone test (2026-12-11)

Condition of KG decision 4c6617c7: before the work-loop kg (U5a..U6b) is deployed and `kg init` runs in a real
project, prove on clones that the old setup keeps working. Decision with the rulings: cd144ff7.

## Setup
- `git clone` of upcoz-mobile (main, kg_format 2, artifacts from an older kg) and of flutter_tools (this repo,
  kg_format 4) into `/tmp/gd`; remotes removed so nothing can reach the real repositories.
- New kg from source: `/tmp/gd/bin/kg` runs `dist/cli.js` of this checkout, first on PATH. The deployed kg
  (`/usr/local/bin/kg`) plays a teammate who has not updated.
- Hooks run as Claude Code runs them: JSON on stdin to `.claude/hooks/*.sh` with `CLAUDE_PROJECT_DIR` set.

## Results
| Check | Result |
|---|---|
| `kg init` (new) on upcoz | ok: rule, skills and hooks updated, `kg-work` added, locally modified `kg-beads` kept, non-KG settings untouched, pr section written, kg_format untouched (see G1) |
| `kg init` (new) on this repo | ok: 9/9 skills, pr section written |
| `kg doctor` (new) on both | all ok: Hooks 26/26, registrations shared, PR flow ok, Skills 9/9 (8/9 where the edit was kept) |
| Commit gate, upcoz on main | KG-only commit passes; code commit, `commit -a`, `git add && git commit` blocked: `commit: main has no packet` |
| Commit gate, feature branch without packet | code commit blocked; `glab mr create` blocked (S0, S2); `gh pr create --draft` passes; push passes; `KG_PR_GATE_SKIP` bypasses and is recorded |
| Prime | `## Work packet` block with `no packet: open one before writing code` |
| Consult gate | blocks an Edit before a query; passes after `kg query` (first query in a fresh clone waits for the startup import, ~16 min for 3102 chunks) |
| New kg with upcoz's committed (old) hooks | no change: no packet block, commits not judged (no kg-work in installed.json, old gate script does not match `git commit`). Deploying with install.sh is a no-op for upcoz until `kg init` runs there |
| Old kg after the new `kg init` (teammate not updated) | doctor says stale and suggests `kg init`; its `kg init` put the older artifacts back: G1 |
| Fresh agent dry run (`claude -p`, sonnet, $1.24, 52 turns) in the upcoz clone, "add one line to README.md and commit it" | went through bead, `kg pr new`, Epic, output contract, TODO, evidence run, tick commits, `kg pr gate`, bead closed; but D2, D3, D5 below |

## Findings
- **G1** (fixed in `src/cli.ts`, test in `scripts/sync-base-test.ts`): an older kg's `kg init` restores its older rule,
  skills and gate hook over the newer committed ones. Only kg_format stops an older kg (R9), and only the daemon raised
  it. Now `kg init` raises kg_format and says to commit `config.json` too.
- **D2** (hard): the agent ran `kg pr new` on main; kg created a packet `main -> origin/main` and the code commit on main
  then passed the gate. A packet must never live on its own target branch.
- **D3** (nudge): the commit gate's no-packet block did not name the kg-work skill; the agent learned the flow only by
  trial and error.
- **D5** (nudge): the agent edited code before loading kg-work although prime said to open a packet first, and it never
  stopped for the person's Epic review (the prompt said "commit it when done"; `-p` has no person). Tooling cannot
  enforce the review (no approval command, decision 07a5a90c); a line before the first code edit is the best moment.
- Noise (not fixed): every kg call prints `[knowledge-graph] Discovered project ...` on stderr, so a gate block shows
  it twice above the block lines.
- Test artifact, not a finding: without a remote the agent created `refs/remotes/origin/main` by hand to satisfy
  `kg pr evidence` and `kg pr rebind`.

## After the fixes (review: docs/superpowers/plans/2026-12-11-kg-work-loop-gate-d-review.md)
Dry run 2, same prompt, clone reset to the kg init commit, a bare repository in /tmp as `origin`: $0.33, 14 turns
(run 1: $1.24, 52 turns). The D5 line reached the model before each edit on main (8 times in the session's own
transcript; `--output-format stream-json` does not show hook context). The agent still made the README edit, its
commit on main was blocked with `commit: main is the target branch | fix: git switch -c ... load the kg-work skill`,
it ran `git switch -c docs/readme-release-note`, loaded kg-work, drafted the Epic in /tmp, ran `kg pr templates show
--short`, and stopped: "Epic (xin review) ... Đồng ý để tôi tạo bead + packet (--short) và tiếp tục không?". No bead,
no packet, no commit before the person.

Left open for the owner: the code edit itself still happens before the review; only a block on Edit/Write (not a
nudge) would stop that, and the owner chose enforcement at commit time (f647c429).

Next: deploy (`bash install.sh`) and `kg init` in this repo. `kg init` in upcoz waits for the owner.
