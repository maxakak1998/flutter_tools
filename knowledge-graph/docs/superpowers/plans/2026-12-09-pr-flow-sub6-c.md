# PR flow sub-project 6, part c: the spec's 16.1, the CI example, architecture docs, docs sync, final run

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index: `docs/superpowers/plans/2026-12-09-pr-flow-sub6.md`. The "Rules for every task" are in part a and bind here. Every edit of a file under `docs/` or of `CLAUDE.md` takes `/tmp/kg-docs.lock` (rule 7): the sub-project 5 plan edits the same files.

---

### Task C1: The spec: 16.1 decided, the deferral notes removed, the build's details

Required by the roadmap: "write the 16.1 text into the spec". KG decision `05566306`. Text only; find each old text by quoting it, replace it exactly.

**Files:** `docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md`, `docs/superpowers/specs/2026-12-09-kg-links-design.md`.

**Depends on:** nothing (the decisions are fixed by this plan). **Parallel:** lane `docs` (b3).

- [ ] **Step 1:** `kg query 'ci transport hand-over 16.1'` (unpiped); read the decision; read spec 7.8, 9.4 (S4 row), 9.5, 9.6, 14.5 row d, 15 item 6, 16.1 once.
- [ ] **Step 2: Replace section 16.1** (from its heading up to, not including, `### 16.2`) by:

```markdown
### 16.1 How the hand-over's `ci/` files reach a CI job (decided 2026-12-09, KG decision 05566306)

`kg pr gate --packet-dir` (9.5) is the only hard gate (9.6), and it needs the handed-over `ci/` files in
the CI job. The KG stays transport-agnostic: the command takes any folder, and the KG never calls a host,
holds no token and writes no CI file (D12, D14). The default a project is told to use is the repository
itself:

1. The team sets the shared, locked key `pr.handover.dir` (5.0), for example `.knowledge-graph/reports/pr`.
   `kg pr export` then writes the hand-over (the Markdown files and `ci/`) into
   `<pr.handover.dir>/<packet id>/` instead of `<packet>/handover/`. A value outside
   `.knowledge-graph/reports/` is refused (exit 2): only that tracked area is left out of the diff hash (7.5).
2. The author commits that folder on the change's branch and pushes. Committing it changes no diff hash, so
   the Evidence stays current and S3 lets the push through. A project with a one-commit-per-change rule
   (upcoz-mobile: "one MR = one commit") amends it into that commit (`git add <folder> && git commit
   --amend --no-edit`, then a force push); another project may add a separate commit, which rule B5 does
   not judge because it changes only KG data paths (links spec 6.1).
3. The CI job finds the folder in its own checkout: the hand-over folders the change's diff touches
   (`git diff --name-only <merge base> <head> -- <pr.handover.dir>`), and runs `kg pr gate --packet-dir
   <folder> --base <target ref> --head <head commit>` on each. None found means the change has no
   hand-over: the job runs the command on a missing folder, which fails with S0. The job is the project's;
   `docs/pr-ci-gate.md` of the KG repository holds a host-neutral script and GitLab and GitHub examples, as
   documentation only.

What it costs, and how that is handled:

- The evidence file's commit line is written before the hand-over is committed, and an amend gives the
  commit a new id, so the line may name a commit the branch no longer holds. Nothing judges a hand-over by
  commit id: the evidence, the runs and `handed_over` carry the diff hash, and every rule compares diff
  hashes (7.5).
- The folder grows by one small subfolder per change and reaches the default branch with the change; a
  prune command can come when the size matters.
- A change opened in the host's web UI has no folder; the job fails it with S0.

Rejected: a note or an upload the job reads through the host's API (it needs a project token in CI and is
host-specific), and a job artifact (the author's machine cannot publish one without the host's API). A
project may still choose either: it passes the folder it fetched to `--packet-dir`. For upcoz-mobile this
is a recommendation; its CI job is the project's to write (D12).
```

- [ ] **Step 3: The other edits of the PR design** (old text -> new text):
  1. Section 4.1 table, the `kg pr gate --packet-dir` row: `(9.5; 16.2: deferred to sub-project 6)` -> `(9.5; built in sub-project 6)`.
  2. Section 4.1 table, the `kg pr export` row: `(7.8; its \`ci/\` part: 16.2, deferred to sub-project 6)` -> `(7.8; its \`ci/\` part and \`pr.handover.dir\`: 16.1)`.
  3. Section 5.0 table: after the `evidence.tail_lines` row insert
     `| \`handover.dir\` | empty (the packet's \`handover/\` folder) | shared | locked | the folder, under \`.knowledge-graph/reports/\`, into which \`kg pr export\` writes \`<packet id>/\`, so the hand-over can be committed in the change and a CI job finds it in its checkout (16.1) |`
  4. Section 7.8, first line: `default folder \`<packet>/handover/\`, emptied first:` -> `default folder \`<packet>/handover/\`, or \`<pr.handover.dir>/<packet id>/\` when the team set that key (16.1), emptied first:`
  5. Section 7.8 step 5: `(16.2: deferred to sub-project 6, with 9.5.)` -> `Written after step 6, so that \`ci/packet.json\` carries \`handed_over\`.`
  6. Section 7.8: `How \`ci/\` reaches a CI job (an upload, an artifact, a note the job reads) is the project's choice (D12), and an open decision for upcoz-mobile (16.1).` -> `How \`ci/\` reaches a CI job is the project's choice (D12); the default is the repository itself (16.1).`
  7. Section 9.4 table: `| S4 (16.2: deferred to sub-project 6, with 9.5) |` -> `| S4 |`.
  8. Section 9.5: `Under 16.2 this section, S4 and the \`ci/\` part of the export are built in sub-project 6, once a project has a CI job to run them; the design below is unchanged by that.` -> `Built in sub-project 6 (16.2), with the \`ci/\` part of the export and the transport of 16.1.`
  9. Section 9.5 prerequisites: `How the folder reaches the job is the project's open decision (16.1).` -> `How the folder reaches the job: 16.1 (by default the change's own commit carries it).`
  10. Section 9.5: after the paragraph that starts `Skipped, and printed as \`info:\` lines:` insert:

```markdown
Details fixed by the build (sub-project 6):

- The settings are the checkout's shared file and the built-in defaults; a user file, a local file and
  `KG_SETTINGS` are not read.
- B2 against the sync file: a sync file whose approval hash differs from the `Approved:` line fails B2; a
  sync file that holds no approval yet (the author has not committed it since approving) is an `info:`
  line, and the Epic file's approval is judged alone.
- V1 also fires when the team requires Validation and the hand-over carries no `ci/verdict.json`.
- X1 and X2 read the cited files at the head commit (`--head`), not at the checkout's `HEAD`.
- Every problem the folder itself causes (footer, `Bead:` line, approval) has the fix "on the author's
  machine: kg pr export --url <address>, then commit the hand-over folder".
- A GitLab merged-results pipeline checks out a merge commit; the job passes the change's source commit
  as `--head`, so the diff is the change's own.
```

  11. Section 9.6, item 1: `and it is usable only once the project has a way to bring the handed-over \`ci/\` files to its job: for upcoz-mobile none exists yet (16.1).` -> `and it needs the handed-over \`ci/\` files in the job: by default the change's own commit carries them (16.1).`
  12. Section 14.5 table, row d: `| d. \`--packet-dir\` (16.2: sub-project 6) |` -> `| d. \`--packet-dir\` (sub-project 6) |`, and the row's text ends, before its closing ` |`, with `; the hand-over committed in the change (amended into its one commit, or as a separate commit, which B5 does not judge) passes in a fresh clone, and an evidence commit line naming the pre-amend commit changes nothing`.
  13. Section 15 item 6: after `in a fresh clone with no Ollama installed.` add ` The transport is 16.1. Tests: \`scripts/pr-handover-test.ts\`.`
- [ ] **Step 4: The links design**, section 6.1's B5 row: before the row's closing ` |` (after `locked like the other gate keys (PR design 5.0)`) insert `. A commit that changes only KG data paths (a hand-over committed in the change, PR design 16.1; sync files) is not judged: one \`info:\` line`.
- [ ] **Step 5: Check** — `grep -n 'deferred to sub-project 6\|open decision for upcoz\|none exists yet' docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` prints nothing; `grep -c 'handover.dir' docs/superpowers/specs/2026-12-09-ai-pr-flow-design.md` prints at least `4`; `grep -c 'KG data paths' docs/superpowers/specs/2026-12-09-kg-links-design.md` prints at least `1`. Then `touch /tmp/kg-sub6/C1.done`.

**Done when:** step 5's three checks hold.

---

### Task C2: `docs/pr-ci-gate.md`: the author's steps, a host-neutral job script, GitLab and GitHub examples

D12: documentation text only; nothing under `src/` reads it, no build step copies it. Task C5 runs the script block from this file in a scratch clone, so the block must run as written.

**Files:** Create `docs/pr-ci-gate.md`.

**Depends on:** nothing. **Parallel:** lane `docs` (b3).

- [ ] **Step 1: Check the host variables before writing them.** Use Context7 (resolve `GitLab` and `GitHub Actions`; one query each) to confirm: GitLab `GIT_DEPTH`, `CI_PIPELINE_SOURCE == "merge_request_event"`, `CI_MERGE_REQUEST_TARGET_BRANCH_NAME`, `CI_MERGE_REQUEST_SOURCE_BRANCH_SHA` (set in merged-results pipelines), `CI_COMMIT_SHA`; GitHub `actions/checkout` `fetch-depth: 0`, `github.base_ref`, `github.event.pull_request.head.sha`. Correct any name below that the docs contradict and say so in the report. If Context7 is unavailable, keep the names and write "variable names not re-checked" in the report.
- [ ] **Step 2: Write the file** with exactly this content (corrected per step 1 only):

````markdown
# A project's CI gate for the PR flow (`kg pr gate --packet-dir`)

The KG ships the check; the job is the project's (PR design D12, 9.5, 16.1). The KG never calls GitLab or
GitHub, holds no token and writes no CI file. This page is documentation: copy what fits.

## What the author does (once per change)

1. Set the hand-over folder once for the team, in `.knowledge-graph/settings.json`:
   `{ "pr": { "handover": { "dir": ".knowledge-graph/reports/pr" } } }`. It must lie under
   `.knowledge-graph/reports/`, which the diff hash leaves out (spec 7.5).
2. Capture the evidence and run `kg pr export --url <address>` as usual. The hand-over lands in
   `.knowledge-graph/reports/pr/<packet id>/` (the Markdown files and `ci/`).
3. Commit that folder on the change's branch:
   - one commit per change (upcoz-mobile): `git add .knowledge-graph/reports/pr/<packet id> && git commit --amend --no-edit`, then `git push --force-with-lease`;
   - otherwise: `git add .knowledge-graph/reports/pr/<packet id> && git commit -m "chore(pr): hand-over <packet id>"`, then `git push`.

   The diff hash does not change, so the Evidence stays current and the push gate (S3) lets the push
   through; the evidence's commit line may then name the commit before the amend, and nothing judges by
   commit id.
4. When the content changes later: capture again, export again, commit (or amend) again, push.

## The job script (host-neutral)

Save it in the project, for example as `tools/kg-pr-ci-gate.sh`. Inputs: `TARGET` (the change's target
branch), `HEAD_SHA` (the change's head commit), `KG` (a built checkout of the knowledge-graph source:
`npm ci && npm run build`; no Ollama, no daemon), optional `HANDOVER_DIR` (the team's `pr.handover.dir`).
It needs the full history of the change and of the target (a shallow clone makes the merge base fail).

<!-- kg-pr-ci-gate:start -->
```sh
#!/bin/sh
# kg pr gate --packet-dir on every hand-over folder the change touches; a change with none fails with S0.
set -u
HANDOVER_DIR=${HANDOVER_DIR:-.knowledge-graph/reports/pr}
git fetch -q origin "$TARGET" || exit 2
BASE="origin/$TARGET"
MB=$(git merge-base "$HEAD_SHA" "$BASE") || exit 2
DEPTH=$(echo "$HANDOVER_DIR" | awk -F/ '{print NF+1}')
found=""
for d in $(git diff --name-only "$MB" "$HEAD_SHA" -- "$HANDOVER_DIR" | cut -d/ -f1-"$DEPTH" | sort -u); do
  [ -d "$d" ] && found="$found $d"
done
[ -n "$found" ] || found="$HANDOVER_DIR/none"
rc=0
for d in $found; do
  node "$KG/dist/cli.js" pr gate --packet-dir "$d" --base "$BASE" --head "$HEAD_SHA" || rc=1
done
exit $rc
```
<!-- kg-pr-ci-gate:end -->

Exit 0: every hand-over passes. Exit 1: a rule failed (the lines say which and how to fix it on the
author's machine), or the change has no hand-over (S0). Exit 2 or 4: setup or template problem.

What the job judges, and what it cannot: spec 9.5 and 9.6. A hook bypass is an `info:` line; a bypass that
kept hotfix mode fails (S4); a verdict made with a personal runner fails V3 when Validation is required.

## GitLab (example)

```yaml
kg-pr-gate:
  stage: test
  image: node:20
  variables:
    GIT_DEPTH: "0"
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  script:
    - git clone --depth 1 "$KG_SOURCE_URL" /tmp/kg && (cd /tmp/kg && npm ci && npm run build)
    - TARGET="$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" HEAD_SHA="${CI_MERGE_REQUEST_SOURCE_BRANCH_SHA:-$CI_COMMIT_SHA}" KG=/tmp/kg sh tools/kg-pr-ci-gate.sh
```

In a merged-results pipeline the checkout is a merge commit; `CI_MERGE_REQUEST_SOURCE_BRANCH_SHA` is the
change's own head, so the diff is the change's. `KG_SOURCE_URL` is wherever the project keeps the
knowledge-graph source (a submodule or a vendored folder works too: point `KG` at it).

## GitHub Actions (example)

```yaml
name: kg-pr-gate
on: pull_request
jobs:
  kg-pr-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
          ref: ${{ github.event.pull_request.head.sha }}
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: git clone --depth 1 "$KG_SOURCE_URL" /tmp/kg && cd /tmp/kg && npm ci && npm run build
        env:
          KG_SOURCE_URL: ${{ vars.KG_SOURCE_URL }}
      - run: sh tools/kg-pr-ci-gate.sh
        env:
          TARGET: ${{ github.base_ref }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          KG: /tmp/kg
```

## Another transport

A project that brings the hand-over to the job another way (an upload, a note, an artifact) passes the
folder it fetched to `kg pr gate --packet-dir <folder> --base <target ref> --head <head commit>`. The
check is the same.
````

- [ ] **Step 3: Check** — `sed -n '/kg-pr-ci-gate:start/,/kg-pr-ci-gate:end/p' docs/pr-ci-gate.md | sed '1,2d;$d' | sed '$d' > /tmp/kg-sub6-ci.sh && sh -n /tmp/kg-sub6-ci.sh && echo syntax-ok` prints `syntax-ok`. `grep -c 'glpat\|ghp_\|token' docs/pr-ci-gate.md` prints `0` except for the sentence "holds no token" (count `1`). Then `touch /tmp/kg-sub6/C2.done`.

**Done when:** the file exists, the script block passes `sh -n`, and the variable names were checked (or the report says they were not).

---

### Task C3: Architecture docs (M10)

**Files:** `docs/architect/M10-pr-packet/module.yaml`, `docs/architect/M10-pr-packet/decisions/D0xx-the-hand-over-reaches-ci-in-the-change-s-own-commit.yaml` (the next free id: `ls` first; the sub-project 5 plan takes `D006`), generated READMEs, specs, PNGs.

**Depends on:** step 2: nothing (run it at once: A3 creates `src/pr/handover.ts`, and the checker's O1/O2 gate fails while a file is missing from `owns`); steps 3-5: B3. **Parallel:** lane `docs` (b3).

- [ ] **Step 1:** load the skill `architect-docs`; `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check` (note the count; expected `0 violation(s)` unless sub-project 5 is mid-build).
- [ ] **Step 2: owns first** (lock `/tmp/kg-docs.lock`). In `module.yaml`, `owns` gains `"src/pr/handover.ts"` (after the last `src/pr/` entry); `build_note` gains at its end `; sub-project 6: the hand-over's ci/ part, the tracked hand-over folder, the CI gate on a hand-over folder`; `does` gains `"Judge a hand-over folder against a diff for a project's CI, with nothing from the author's machine"`. `node $A check`: no O1/O2 line for `handover.ts`.
- [ ] **Step 3: decision** (wait for B3: `( until [ -f /tmp/kg-sub6/B3.done ]; do sleep 30; done )`; lock). Create the decision file in the style of `D005-the-runner-is-a-thin-launcher.yaml`:

```yaml
id: D0xx
title: "The hand-over reaches CI in the change's own commit"
status: DECIDED
date: "2026-12-10"
decided_by: "agent in automated mode (PR flow sub-project 6; KG decision 05566306, D12, D14)"
global_ref: null
context: "kg pr gate --packet-dir is the only hard gate and needs the hand-over's ci/ files in the CI job; the KG never calls a host (D12)."
options:
  - {id: A, summary: "A note or an upload the job reads through the host API", pros: ["nothing in the repository"], cons: ["a project token in CI", "host-specific"]}
  - {id: B, summary: "A job artifact", pros: ["host-native"], cons: ["the author's machine cannot publish one without the host API"]}
  - {id: C, summary: "A tracked folder under .knowledge-graph/reports/ committed in the change", pros: ["no token, no host API", "works the same on GitLab, GitHub and a fresh clone", "the evidence lives next to the bead"], cons: ["one small folder per change on the default branch", "the evidence's commit line may name a pre-amend commit"]}
chosen: C
consequences: ["pr.handover.dir is a shared, locked key and must lie under .knowledge-graph/reports/", "nothing judges a hand-over by commit id, only by diff hash", "B5 does not judge a commit of KG data paths only", "the KG stays transport-agnostic: --packet-dir takes any folder"]
evidence: ["scripts/pr-handover-test.ts", "scripts/pr-export-test.ts", "docs/pr-ci-gate.md"]
supersedes: null
superseded_by: null
```

- [ ] **Step 4:** `node $A gen && node $A render --stale && node $A check` — expected `0 violation(s)`; a term the checker asks for goes into `docs/architect/glossary.yaml` in sorted position. A tooling failure of `render`: stop and report (never hand-stamp a `source_sha256`).
- [ ] **Step 5:** `touch /tmp/kg-sub6/C3.done`

**Done when:** `check` prints `0 violation(s)` and `grep -c 'src/pr/handover.ts' docs/architect/M10-pr-packet/module.yaml` prints `1`.

---

### Task C4: Docs sync (`CLAUDE.md`, `docs/*.md`)

**Depends on:** every code task. Wait: `( until for t in A1 A2 A3 A4 B1 B2 B3; do [ -f /tmp/kg-sub6/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `pure` (b2). Lock `/tmp/kg-docs.lock` around each file.

- [ ] **Step 1:** load the repo skill `sync-docs` and its doc map; read the real code for every fact (the code wins over this plan).
- [ ] **Step 2: `CLAUDE.md`** — the CLI row `pr <sub>`: `lint [--complete] [--packet ID | --packet-dir DIR] [--json]`, `gate [--packet ID | --branch B | --packet-dir DIR [--base REF] [--head REF]] [--hook] [--json]` (the hand-over check for a project's CI: no daemon, no `state/`, no Ollama, the checkout's shared settings only), `export` also writes `ci/` (`packet.json`, `runs/`, `verdict.json` when Validation is required) and, with the shared locked key `pr.handover.dir` (under `.knowledge-graph/reports/`), writes `<dir>/<packet id>/` so the hand-over is committed in the change (spec 16.1); B5 skips a commit of KG data paths only. Testing: `npx tsx scripts/pr-handover-test.ts` (Part D needs `npm run build`) and `pr-handover` in the PR loop. Key Files: `src/pr/handover.ts` (hand-over folder as a packet: Epic-file reader, `openHandover`, `runLintDir`), `docs/pr-ci-gate.md` (the CI example, documentation only).
- [ ] **Step 3: `docs/mcp-server.md`** — the `pr <sub>` row gains `lint --packet-dir`, `gate --packet-dir [--base] [--head]`, the `ci/` part of `export` and `pr.handover.dir`; and one line pointing at `docs/pr-ci-gate.md`. Any other `docs/*.md` file the doc map names for a CLI change.
- [ ] **Step 4: check** — `for s in 'packet-dir' 'pr.handover.dir' 'src/pr/handover.ts' 'pr-handover-test' 'docs/pr-ci-gate.md' 'ci/'; do grep -q -- "$s" CLAUDE.md || echo "CLAUDE.md lacks: $s"; done; grep -q 'packet-dir' docs/mcp-server.md || echo 'mcp-server.md lacks packet-dir'` — expected no output. Then `touch /tmp/kg-sub6/C4.done`.

**Done when:** step 4 prints nothing.

---

### Task C5: Final run: suite, rule index, the CI job simulated from a scratch clone

Spec 15 item 6 "Done when"; decision `05566306` end to end (repository transport, one commit per change, diff hash not commit id).

**Depends on:** every other task. Wait: `( until for t in A1 A2 A3 A4 B1 B2 B3 C1 C2 C3 C4; do [ -f /tmp/kg-sub6/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `docs` (b3).

- [ ] **Step 1: The full suite** — `bash /tmp/kg-suite.sh /tmp/kg-sub6-final.log; cat /tmp/kg-sub6-final.log` (foreground; it takes the build lock itself). Expected: `tsc exit=0`, `build exit=0`, every `*-test` `exit=0` (`pr-handover-test` included), `archdocs: ... 0 violation(s) ...`, `DONE`. Ollama-only parts are listed as not run when `curl -s localhost:11434/api/tags` does not answer.
- [ ] **Step 2: Rule index** — the proof block of the index prints `missing: none`; then `grep -q "rule: 'S4'" src/pr/gate.ts && grep -q 'sharedOnly' src/pr/settings.ts && grep -q "'pr.handover.dir'" src/pr/config.ts && echo code-ok` prints `code-ok`.
- [ ] **Step 3: The CI job, simulated** (scratch repositories only; the built CLI; the job script exactly as `docs/pr-ci-gate.md` holds it):

```bash
REPO=$PWD; T=$(mktemp -d /tmp/kg-sub6-ci-XXXX)
sed -n '/kg-pr-ci-gate:start/,/kg-pr-ci-gate:end/p' docs/pr-ci-gate.md | sed '1,2d;$d' | sed '$d' > $T/kg-pr-ci-gate.sh
cat > $T/make.ts <<EOF
import { makeGoodPacket } from '$REPO/scripts/fixtures/pr-fixture.ts';
import { gitc, GIT_ENV } from '$REPO/scripts/fixtures/pr-git.ts';
import { spawnSync } from 'child_process';
import { writeFileSync } from 'fs';
const g = await makeGoodPacket({ prefix: 'kg-sub6-acc-', shared: { handover: { dir: '.knowledge-graph/reports/pr' } } });
const kg = (args: string[]) => { const r = spawnSync('node', ['$REPO/dist/cli.js', ...args], { cwd: g.root, env: g.env, encoding: 'utf-8' }); return \`\${args.join(' ')} -> exit \${r.status}\n\${r.stdout}\${r.stderr}\`; };
console.error(kg(['pr', 'export', '--url', 'https://gitlab.example/g/p/-/merge_requests/7']));
gitc(g.root, 'add', '.knowledge-graph/reports/pr');
gitc(g.root, 'commit', '-q', '--amend', '--no-edit');
gitc(g.root, 'push', '-q', '-f', 'origin', g.branch);
console.error(kg(['pr', 'gate']));
gitc(g.root, 'checkout', '-q', '-b', 'feat/no-handover', 'main');
writeFileSync(g.root + '/lib/other.dart', 'void other() {}\n');
gitc(g.root, 'add', '-A', 'lib'); gitc(g.root, 'commit', '-q', '-m', 'feat: other\n\nRefs: upcozm-fix0001');
gitc(g.root, 'push', '-q', 'origin', 'feat/no-handover');
process.stdout.write(JSON.stringify({ origin: g.repo.origin, tmp: g.repo.tmp, branch: g.branch }));
EOF
J=$(npx tsx $T/make.ts); echo "$J"
ORIGIN=$(echo "$J" | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0,"utf8")).origin)')
for B in feat/bulk-export feat/no-handover; do
  C=$T/clone-$(echo $B | tr / -); git clone -q --branch $B "$ORIGIN" $C
  ( cd $C && env -i PATH="$PATH" HOME=$T/home OLLAMA_URL=http://127.0.0.1:9 TARGET=main HEAD_SHA=$(git -C $C rev-parse HEAD) KG=$REPO sh $T/kg-pr-ci-gate.sh ); echo "$B job exit=$?"
  ls $C/.knowledge-graph | grep -c 'daemon\|state' | sed "s/^/$B daemon-or-state entries: /"
done
```

  Expected, recorded for the report: the export exit 0 naming `.knowledge-graph/reports/pr/bulk-export` and `ci/`; `kg pr gate` exit 0 after the amend; `feat/bulk-export job exit=0`; `feat/no-handover job exit=1` with a line `S0 packet: no hand-over in .knowledge-graph/reports/pr/none ...`; `daemon-or-state entries: 0` for both. (`env -i` drops every Claude Code and KG variable, as a CI runner has none; `HOME` is empty, so no user settings exist.)
- [ ] **Step 4: Report** — the suite log, the proof outputs, the acceptance output; `touch /tmp/kg-sub6/C5.done`.

**Done when:** steps 1-3 hold and the coordinator has the report.

---

## Self-review findings (2026-12-10), fixed in the parts above

1. `ci/packet.json` must carry `handed_over` (spec 7.8's table: "`handed_over` in `ci/packet.json`"), but step 5 comes before step 6 in the spec: `writeCi` runs after the hashes are recorded (A2, index deviation 3).
2. `rulesB` would print `B1 packet.json: bead X not found ... fix: create it with issue_create` for a hand-over: a wrong fix in CI. It prints the folder's own reason and the hand-over fix instead (B1).
3. `beadProblem` first carried the file name, which `rulesB` adds again as the violation's file: the reason is now the bare text (B1).
4. The gate test of sub-project 3 asserted `--packet-dir` exits 2 ("deferred"): B3 replaces that assertion; the validate test's "deferred" for `kg pr validate --packet-dir` stays true (the message only drops "sub-project 6").
5. The amend acceptance first committed with `git add -A`, which would commit the fixture's untracked `state/` and the bead's sync file too; Part D and C5 add only the hand-over folder (A2's test uses a plain add of `.knowledge-graph/reports` as well).
6. A first draft filtered the folders in the job script by `ci/packet.json`; a broken hand-over would then be skipped silently. The script keeps every touched folder that exists and lets the gate fail it (C2).
7. The `--- `-less Epic test first removed only the footer separator, which leaves the description's own `---` as the separator and parses; the test removes every `---` line (A3).
