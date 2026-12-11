# A project's CI gate for the PR flow (`kg pr gate --packet-dir`)

The KG ships the check; the job is the project's (PR design D12, 9.5, 16.1). The KG never calls GitLab or
GitHub, holds no token and writes no CI file. This page is documentation: copy what fits.

## What the author does (once per change)

1. The hand-over folder is `<pr.handover.dir>/<packet id>`; the default is `.knowledge-graph/packets`. To move it, set
   it once for the team in `.knowledge-graph/settings.json`:
   `{ "pr": { "handover": { "dir": ".knowledge-graph/reports/pr" } } }`. It must lie under `.knowledge-graph/packets/`
   or `.knowledge-graph/reports/`, which the diff hash leaves out (spec 7.5).
2. Capture the evidence and run `kg pr export --url <address>` as usual. The hand-over lands in
   `.knowledge-graph/packets/<packet id>/` (the Markdown files and `ci/`).
3. Commit that folder on the change's branch:
   - one commit per change (upcoz-mobile): `git add .knowledge-graph/packets/<packet id> && git commit --amend --no-edit`, then `git push --force-with-lease`;
   - otherwise: `git add .knowledge-graph/packets/<packet id> && git commit -m "chore(pr): hand-over <packet id>"`, then `git push`.

   The diff hash does not change, so the Evidence stays current and the push gate (S3) lets the push
   through; the evidence's commit line may then name the commit before the amend, and nothing judges by
   commit id.
4. When the content changes later: capture again, export again, commit (or amend) again, push.

## The job script (host-neutral)

Save it in the project, for example as `tools/kg-pr-ci-gate.sh`. Inputs: `TARGET` (the change's target
branch), `HEAD_SHA` (the change's head commit), `KG` (the built KG package: it lives in the
`knowledge-graph/` subfolder of its repository, so after `git clone` into `/tmp/kg` and a checkout of `KG_REF`,
`KG=/tmp/kg/knowledge-graph`, built there with `npm ci && npm run build`; no Ollama, no daemon), optional
`HANDOVER_DIR` (the team's `pr.handover.dir`). `KG_REF` is required: the tag or commit of the knowledge-graph
repository the project trusts. Never track a default branch, or a push to that repository changes what your
gate runs. The job needs the full history of the change and of the target (a shallow clone makes the merge
base fail).

<!-- kg-pr-ci-gate:start -->
```sh
#!/bin/sh
# kg pr gate --packet-dir on every hand-over folder the change touches; a change with none fails with S0.
set -u
set -f
HANDOVER_DIR=${HANDOVER_DIR:-.knowledge-graph/packets}
HANDOVER_DIR=${HANDOVER_DIR%/}
git fetch -q origin "$TARGET" || exit 2
BASE="origin/$TARGET"
MB=$(git merge-base "$HEAD_SHA" "$BASE") || exit 2
DEPTH=$(echo "$HANDOVER_DIR" | awk -F/ '{print NF+1}')
NL='
'
IFS=$NL
found=""
for d in $(git diff --name-only "$MB" "$HEAD_SHA" -- "$HANDOVER_DIR" | cut -d/ -f1-"$DEPTH" | sort -u); do
  [ -d "$d" ] && found="$found$d$NL"
done
[ -n "$found" ] || found="$HANDOVER_DIR/none$NL"
rc=0
for d in $found; do
  node "$KG/dist/cli.js" pr gate --packet-dir "$d" --base "$BASE" --head "$HEAD_SHA"
  c=$?
  [ "$c" -gt "$rc" ] && rc=$c
done
exit $rc
```
<!-- kg-pr-ci-gate:end -->

Exit 0: every hand-over passes. Exit 1: a rule failed (the lines say which and how to fix it on the
author's machine), or the change has no hand-over (S0). Exit 2 or 4: setup or template problem. The script
exits with the highest code of its folders, so 2 and 4 stay distinct from 1.

**The job must be required.** Not `allow_failure`; in GitLab turn on "Pipelines must succeed" so a failed gate
blocks the merge. A skipped pipeline (`rules` that do not match, `[ci skip]`, the `ci.skip` push option) runs no
gate and does not count as a pass: forbid skipping (a `workflow:rules` that always starts the pipeline, a
protected target branch) or the gate can be bypassed.

**Secrets.** `ci/runs/*.json` (each run's command and output tail) is committed to the default branch with the
folder. `kg pr export` prints a `warning:` line naming a run whose command or tail looks like a secret
(`token=`, `password:`, `-----BEGIN`, a long key after `=`). Take the secret out of the command, capture
again and export again before you commit; the records are never edited by the tool, because X3 hashes them.

What the job judges, and what it cannot: spec 9.5 and 9.6. A hook bypass is an `info:` line (S4); a verdict made with a personal runner fails V3 when Validation is required.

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
    - git clone "$KG_SOURCE_URL" /tmp/kg && git -C /tmp/kg checkout --detach "$KG_REF" && (cd /tmp/kg/knowledge-graph && npm ci && npm run build)
    - TARGET="$CI_MERGE_REQUEST_TARGET_BRANCH_NAME" HEAD_SHA="${CI_MERGE_REQUEST_SOURCE_BRANCH_SHA:-$CI_COMMIT_SHA}" KG=/tmp/kg/knowledge-graph sh tools/kg-pr-ci-gate.sh
```

In a merged-results pipeline the checkout is a merge commit; `CI_MERGE_REQUEST_SOURCE_BRANCH_SHA` is the
change's own head, so the diff is the change's. `KG_SOURCE_URL` is wherever the project keeps the
knowledge-graph source and `KG_REF` the tag or commit to run (both required CI variables; a submodule or a
vendored folder works too: point `KG` at its `knowledge-graph/` folder).

## GitHub Actions (example)

```yaml
name: kg-pr-gate
on: pull_request
jobs:
  kg-pr-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          ref: ${{ github.event.pull_request.head.sha }}
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: git clone "$KG_SOURCE_URL" /tmp/kg && git -C /tmp/kg checkout --detach "$KG_REF" && cd /tmp/kg/knowledge-graph && npm ci && npm run build
        env:
          KG_SOURCE_URL: ${{ vars.KG_SOURCE_URL }}
          KG_REF: ${{ vars.KG_REF }}
      - run: sh tools/kg-pr-ci-gate.sh
        env:
          TARGET: ${{ github.base_ref }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          KG: /tmp/kg/knowledge-graph
```

## Another transport

A project that brings the hand-over to the job another way (an upload, a note, an artifact) passes the
folder it fetched to `kg pr gate --packet-dir <folder> --base <target ref> --head <head commit>`. The
check is the same.

## The local push block (S6)

In a project where the flow is required (the kg-work skill is recorded in `.knowledge-graph/installed.json`), the
local gate hook also blocks a `git push` of a branch that has no packet and sends a commit not on
`<remote>/<pr.target_branch>` that touches a path outside the KG data paths. It accepts a packet that exists only in
the tracked hand-over folder (`<pr.handover.dir>/<id>/packet.json` or `<id>/ci/packet.json`), the same folder this CI
job reads, so a teammate or a fresh clone is not blocked. That folder is also the tracked mirror kg rewrites after most `kg pr` commands (slot files and `packet.json`, never `ci/`): a folder holding only the mirror has no `ci/packet.json`, so the job reports S0 for it until `kg pr export` has run. This check is local; the CI job above does not run it.
