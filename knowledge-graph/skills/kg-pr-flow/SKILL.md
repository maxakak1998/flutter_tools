---
name: kg-pr-flow
description: Use when work will become a merge request in a project whose .knowledge-graph/settings.json has a pr section, when kg pr status or the gate hook names a missing file, or when a review file comes back. Gives the order of the packet steps and the KG call behind each.
---

# kg-pr-flow: the PR packet, written from what the knowledge graph knows

Applies only when `.knowledge-graph/settings.json` has a `pr` section. Otherwise `kg pr status` says the
project has not adopted the flow: ignore this skill.

A packet is the bead (the epic) plus the files `kg pr new` creates: the output contract, the task file and
the proof file. The gate hook refuses to open or ready a change while the packet is incomplete.

## Ground rules

1. **The templates are data.** Never assume a heading, a line prefix, a column or a status word. Read them
   from `kg pr templates show --json` (`roles` of each file, `bead` names the epic's template, `dir` is the
   folder holding the template texts) and from the skeleton files `kg pr new` writes. Item ids come from
   each role's `id_prefix` (`BR-1`, `AC-1`, `R-1`, `E-1`, `EV-1`, `T-1.1` in the shipped set); an item
   references the items its role `serves` or `refs` name, in brackets at the end, as in the skeletons.
2. **Lint after every file you write:** `kg pr lint`, fix every line it prints (each has a fix), then go on.
3. **A person reviews.** The person reviews the Epic and the output contract with you in chat; on the person's go-ahead run
   `kg pr new` (KG decision 07a5a90c; there is no approval command). The plan is approved by a person as the project
   already requires.
4. **The KG never calls the git host.** You open the change and attach files with the host tool already on
   the machine (`glab`, `gh`).
5. **Step beads are derived.** Once the epic is approved, `kg pr todo sync` (also run by `kg pr lint` and
   `kg pr evidence sync`) projects each task of the task file into a hidden step bead. Never create, edit,
   close or reopen a step bead with an `issue_*` tool: edit the task file (tick, untick, remove a line).
   `kg pr abandon --reason TEXT` drops a packet you give up; closing the epic closes its steps.
6. **Learnings need the layer filter.** `life_store` writes layer `operational`, which every query drops
   unless it asks for it: every query for a `life:*` or `pr-finding` tag passes
   `filters: {layer: "operational", tags: [...]}`.
7. **Anchor and goal.** Anchor on the epic's ref (`state_set_context {focus, current_issue}`) and make the
   `goal_set` call the anchor prints. After `kg pr new` the harness writes the goal from the epic. Commits for
   the bead carry the trailer `Refs: <bead ref>`.

## The trust rule

A stored chunk may become a business rule or a requirement only when its category is `fact`, `rule`,
`workflow` or `decision`, its lifecycle is `active`, `validated`, `promoted` or `canonical`, and its
`effective_confidence` is at least `pr.grounding.min_confidence` (`kg settings show`; 0.5 by default).
Put everything else to the person as a question while you draft. A yes adds a `human` source and
`knowledge_validate {id, action: "confirm", evidence: "confirmed by <name> while drafting <ref>"}`; a no
drops it. A draft rule that contradicts a trusted stored rule is shown to the person with both texts before
the epic can be approved. A learning (`life:*`, `pr-finding`) is never a business rule: it may only become
an edge case or a task.

## Record every source

`sources.json` sits in the packet folder (`kg pr new` prints it). It maps an item id to a list of entries,
written when the item is written:

```json
{
  "BR-2": [ { "kind": "kg", "id": "<chunk id>", "category": "rule", "lifecycle": "promoted", "confidence": 0.82, "summary": "<chunk summary>" } ],
  "AC-1": [ { "kind": "ticket", "url": "<ticket address>" } ],
  "E-4":  [ { "kind": "arch", "path": "docs/architect/<module>/contract.yaml", "anchor": "lifecycle.transitions" },
            { "kind": "life", "id": "<chunk id>", "summary": "<learning summary>" } ],
  "BR-5": [ { "kind": "human", "by": "<name>", "at": "<ISO time>" } ]
}
```

`confidence` is the `effective_confidence` the lookup returned. Lint rule G2 checks each entry's shape and
that an `arch` path exists; G3 refuses a rule or requirement that rests on a hypothesis, a refuted chunk or
one below the minimum confidence unless a `human` entry confirms the same item. While the epic is a draft
the packet does not exist yet: keep its entries in a scratch file and copy them into `sources.json` right
after `kg pr new`.

## A normal change

1. **Start.** `kg pr status`. Gather the text: the ticket (through the tracker tool you have, for example
   the DOPS tracker's `get_item`) or the person's prompt.
2. **Draft the epic.** Look up the domain:
   - `knowledge_query {query: "<the feature in one sentence>", filters: {min_confidence: 0.5, limit: 25}}`
   - the same query with `filters: {category: "decision", limit: 25}`
   - `knowledge_list {filters: {domain: "<domain>", lifecycle: "hypothesis"}}`: open hypotheses and
     questions, to ask the person.
   Apply the trust rule. Write the draft in the shape of the epic's template (the file `bead` names, in the
   folder `dir`) to a scratch file outside the checkout, for example `/tmp/<slug>-epic.md`, and run
   `kg pr epic check --file /tmp/<slug>-epic.md` until it prints `ok:`.
   **Grounding:** when every KG lookup answered but found nothing, the KG is `empty`; when the KG tools
   failed and `kg doctor` confirms the daemon or Ollama is down, it is `unavailable`. In both cases the
   sources are `ticket` and `human` only, and step 5 passes `--grounding`.
3. **Create the bead.** `issue_create {title: <the epic's name>, description: <the draft without its title
   line>, source: <ticket address, or "prompt">, domain}`. Read `auto_linked_chunks` and
   `candidate_orphans` and attach the relevant ones (`issue_link {issue_ref, chunk_id}`); `related_beads`
   are hints (`issue_relate` only when you can say why). Anchor on the new ref (rule 7). Then show the ref
   to the person and review it with them in chat; wait for their go-ahead. After an edit
   (`issue_update {issue_ref, title, description, expected_version}`) review again.
4. **Keep what was confirmed** (right after the approval, and again after the plan is approved). For each
   business rule, acceptance criterion, and requirement that states a business rule rather than an
   implementation step, without a `kg` source: ask the person which to keep as knowledge; nothing is stored
   without a yes. For each yes: load `kg-storing`; `knowledge_list` to reuse an existing domain;
   `knowledge_store {content, metadata: {category: "rule" or "fact", source: "user-confirmed:<name>", ...}}`
   (a reported `duplicate_of` is merged with `knowledge_evolve` instead); `issue_link {issue_ref: <bead
   ref>, chunk_id: <id>}`; add a `kg` entry for that item to `sources.json`.
5. **Open the packet.** `kg pr new <slug> --bead <ref> [--branch B] [--target B] [--scope IDS]
   [--grounding empty|unavailable]` (no `--grounding` when the KG answered). Copy the epic's source entries
   into `sources.json`.
6. **The output contract.** Find the touched modules: `kg pr modules --paths <paths the plan names>`
   (`kg pr modules --diff` once code exists). For each module read `contract.yaml` (`states` and
   `lifecycle.transitions`: every transition the change touches gives an edge case, the forbidden move and
   the final state; `inputs` and `outputs`: a requirement that the contract still holds), `module.yaml`
   `does_not` (a requirement that the boundary is kept) and `decisions/*.yaml` with status DECIDED
   (constraints). For each acceptance criterion:
   - `knowledge_query {query: "<criterion>", filters: {min_confidence: 0.5}}` and the same with
     `category: "decision"`: rules and decisions that constrain it;
   - `knowledge_query {query: "<criterion>", filters: {layer: "operational", tags: ["life:gotcha"]}}`, and
     likewise `life:anti-pattern` and `life:tool-limitation`: learnings;
   - `knowledge_query {query: "<criterion>", filters: {layer: "operational", tags: ["pr-finding"]}}`: gaps
     earlier reviews found; cover each one with an edge case or a required proof.
   Write the requirements, edge cases and required proofs with ids, references and sources. Then spawn an
   adversarial subagent (the template's own workflow asks for it) with the epic, the draft and the
   contracts, asking which edge cases are missing; add the real ones. `kg pr lint`. The person approves
   the plan; then run step 4 again for the requirements.
7. **The task file.** `state_get_plan` when a plan was saved; `knowledge_query {query: "<domain>",
   filters: {layer: "operational", tags: ["life:pattern"]}}`. One phase per touched module, in the order of
   the modules' `uses`; a task for every contract or `owns` list that must change (in the knowledge-graph
   repository a new source file needs its module, gate O2). Every task names the items it serves.
   `kg pr lint` (it also projects the tasks into step beads, rule 5).
8. **Implement.** Tick each task in the task file when it is done, `kg pr lint`, commit with
   `Refs: <bead ref>`.
9. **Prove.** For each required proof: `kg pr evidence run --row <ids> -- <test command>`; a check a person
   must make on a screen: ask them to run `kg pr evidence manual --row <ids>` (it needs a terminal). Then
   `kg pr evidence sync`, write the parts of the proof file it does not compute, and get
   `kg pr lint --complete` clean.
10. **Optional local validation:** `kg pr validate` (required when `pr.gate.require_validation` is true).
11. **Hand over.** `kg pr gate`; push; open the change (`glab mr create`, `gh pr create`: the hook runs the
    gate; a draft change passes); `kg pr export --url <change address>`; attach the Markdown files it lists
    to the change with the host tool.
    After `kg pr export --url <address>`: when `.knowledge-graph/settings.json` sets `pr.handover.dir`, the
    hand-over is in `<that folder>/<packet id>/`. Commit that folder on the change's branch: in a project
    with one commit per change, `git add <folder> && git commit --amend --no-edit`, then `git push
    --force-with-lease`; otherwise a separate commit (B5 does not judge a commit of KG data paths only),
    then `git push`. Never edit a file in that folder by hand; capture and export again. The project's CI
    runs `kg pr gate --packet-dir` on it (docs/pr-ci-gate.md of the knowledge-graph repository).
    The folder's `ci/runs/*.json` (commands and output tails) is committed to the default branch: when `kg pr export`
    prints a `warning:` line about a secret-like run, remove the secret, capture again and export again before committing.
12. **A review file comes back.** Save it, then `kg pr feedback <file>`. It lists every finding not yet
    marked, each with a key, and ends with one ready `life_store` call per finding (its `source` is `code-review:<change address>`, or
    `code-review:packet:<id>` before an export). Load
    `kg-life-knowledge`. Before each call, rewrite its `content` and `summary` as the class of gap to cover
    next time ("no test at exactly the limit"), never as advice on how to word a file; then run it, then
    `kg pr feedback <file> --mark <keys>`. A finding that is a business rule goes through step 4 instead.
    Fix the code or the proof, capture again, `kg pr evidence sync`, export again, and only then push (the
    push gate refuses content that was not exported).
13. **Close the loop.** A learning you retrieved in step 6 whose point this change now passes:
    `life_feedback {id, outcome: "success"}`. After the merge: `knowledge_validate {id, action: "confirm",
    evidence: "held in <ref>"}` for each rule behind the requirements; `issue_close` when the bead's last
    packet is done (its hook ends the session goal).

## A hotfix

A hotfix is a normal packet: there is no hotfix mode, and every packet has all four files (decision 311b346c).

1. The bead: draft the epic and create the bead as in steps 2 and 3 of a normal change; the problem is what broke, and the
   source is the incident (its ticket address, or "prompt").
2. `kg pr new <slug> --bead <ref> [--target <the branch the hotfix was cut from>]` on the hotfix branch, then
   write each file as in steps 1 to 10, as short as the fix allows.
3. Write and commit the fix with `Refs: <ref>`.
4. Each guarantee of the fix is a requirement with a proof item: `kg pr evidence run --row <EV id> --
   <test command>`, then `kg pr evidence sync`.
5. Gate, open, export and attach as in step 11. When the fix returns to the default branch on a new
   branch: `kg pr rebind --branch <new branch> [--target <default branch>]` in the same worktree, then
   step 11 again.

## When something fails

- `kg pr lint` or the gate prints a rule id and a fix: apply the fix, never edit ids or links by hand to
  silence a rule.
- A KG tool fails: load `kg-troubleshooting`.
- The gate hook blocked a command you must run anyway: tell the person; a bypass is theirs to decide.
