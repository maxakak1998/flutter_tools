# PR flow sub-project 5, part c: architecture docs, docs sync, final run (C1-C3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index: `2026-12-09-pr-flow-sub5.md`. The "Rules for every task" are in part a and bind every task here.

---

### Task C1: Architecture docs (M10)

Spec 15 ("every sub-project that adds a TypeScript file adds it to M10's `owns` and updates `CLAUDE.md` and `docs/`"), 3.1 (M10 owns `src/pr/*`). Gates O1/O2 of the architect-docs checker. Sub-project 6 edits the same module folder in parallel: take `/tmp/kg-docs.lock` around every edit, and use only the ids reserved here: decision `D006`, contract step `55` (sub-project 6 takes `D007`+ and step `56`+; index, "Shared with sub-project 6").

**Files:** `docs/architect/M10-pr-packet/module.yaml`, `contract.yaml`, `decisions/D006-a-returned-review-becomes-local-learnings.yaml`, `examples/feedback.schema.yaml`; `docs/architect/glossary.yaml` if the checker asks for a term; the generated READMEs, specs and PNGs.

**Depends on:** nothing for step 2 (do it first, before A1 creates the file); steps 3-6 after A2. **Parallel:** lane `skill`, builder b2.

- [ ] **Step 1:** load the skill `architect-docs`; `A=~/.claude/skills/architect-docs/scripts/archdocs.mjs; node $A check` (expected now: `0 violation(s)`).
- [ ] **Step 2: owns first.** Under the lock, in `docs/architect/M10-pr-packet/module.yaml`: after the line `  - "src/pr/validate.ts"` add `  - "src/pr/feedback.ts"`; `build_note` gains at its end `; sub-project 5: kg pr feedback, the grounding flag, the generator skill kg-pr-flow`; `does` gains, after `"Start a step's runner through the launcher, the only process start"`, the line `    - "Read a returned review file into findings and ready life_store calls; store nothing itself"`. Run `node $A check`: no O1/O2 line. Then `mkdir -p /tmp/kg-sub5 && touch /tmp/kg-sub5/C1-owns.done`.
- [ ] **Step 3: contract output** — wait for A2 (`( until [ -f /tmp/kg-sub5/A2.done ]; do sleep 30; done )`). Under the lock, M10 `contract.yaml` `outputs:` gains, after `local_verdict`:

```yaml
  - id: review_findings
    label: "review findings"
    to: M09
    stage: 6
    step: 55
    format: file
    schema: examples/feedback.schema.yaml
    trigger: "an agent or a person runs kg pr feedback on a review file that came back"
```

  and create `docs/architect/M10-pr-packet/examples/feedback.schema.yaml`:

```yaml
# The copy kg pr feedback keeps of a returned review file (spec 11.3), and the findings it prints.
review_copy:
  sha256: {type: "string", key: true, description: "one copy per distinct content, in validations/ of the packet"}
  copied_at: {type: "string"}
  diff_hash: {type: "string", description: "the diff hash at that moment; empty when the target ref is missing"}
  packet_hash: {type: "string", description: "the packet hash at that moment"}
  status: {type: "string", description: "pass, fail or needs_review, tightened as the local verdict is"}
finding:
  key: {type: "string", key: true, description: "f- plus 10 hex digits of the hash of kind, result and text"}
  kind: {type: "string", description: "row, issue or missing"}
  marked: {type: "boolean", description: "listed in packet.json feedback_marked after kg pr feedback --mark"}
```

- [ ] **Step 4: decision** — create `docs/architect/M10-pr-packet/decisions/D006-a-returned-review-becomes-local-learnings.yaml`:

```yaml
id: D006
title: "A returned review becomes local learnings through ready calls"
status: DECIDED
date: "2026-12-10"
decided_by: "agent in automated mode (PR flow sub-project 5; D3, D12, D21)"
global_ref: null
context: "Spec 11.3 and workflow-tools W4: a review file that comes back from the host must teach the next packet, without the KG calling the host or storing on its own."
options:
  - {id: A, summary: "kg pr feedback stores the learnings itself through the daemon", pros: ["one command"], cons: ["stores text no one rewrote as a class of gap", "needs a daemon to read a file"]}
  - {id: B, summary: "kg pr feedback lists keyed findings and prints one ready life_store call each; the agent rewrites and runs them, then marks the keys", pros: ["no daemon needed", "the agent states the gap as a class", "marks make re-runs idempotent"], cons: ["two steps for the agent"]}
chosen: B
consequences: ["findings are keyed by a hash of their text, so a re-run lists the same keys", "the learnings are layer operational: local, never exported (D3)", "the next Output step finds them only with the layer filter"]
evidence: ["scripts/pr-feedback-test.ts"]
supersedes: null
superseded_by: null
```

- [ ] **Step 5:** `node $A gen && node $A render --stale && node $A check` — expected `0 violation(s)`; a term the checker asks for goes into `docs/architect/glossary.yaml` in sorted position. A tooling failure of `render`: stop and report (never hand-stamp a `source_sha256`). Release the lock. Then `touch /tmp/kg-sub5/C1.done`.

**Done when:** `node $A check` prints `0 violation(s)`; `grep -c 'src/pr/' docs/architect/M10-pr-packet/module.yaml` prints `25` (24 at 4c5601d plus `feedback.ts`; if sub-project 6 already added a file there, 25 plus its count).

---

### Task C2: Docs sync (`CLAUDE.md`, `docs/*.md`)

**Depends on:** A4, B3, C1. Wait: `( until for t in A4 B3 C1; do [ -f /tmp/kg-sub5/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `skill`, b2. Every edit under `/tmp/kg-docs.lock` (sub-project 6 edits the same files).

- [ ] **Step 1:** load the repo skill `sync-docs` and its `references/doc-map.md`; read the real code for every fact (the code wins over this plan).
- [ ] **Step 2: `CLAUDE.md`** —
  - the CLI row `pr <sub>`: `new` gains `[--grounding used|empty|unavailable]` (spec 11.1: what the generator skill found); add `feedback <file> [--mark KEYS] [--json] [--packet ID]` (reads a returned Validation file through the prompt's output roles, copies it to the packet's `validations/` with the hashes, lists the findings not yet marked with keys and ends with one ready `life_store` call each; exit 4 when it does not parse); `setup` copies the skill `kg-pr-flow` from `~/.knowledge-graph/skills` (put there by `install.sh` from `skills/`), and `setup --check` fails when it is missing;
  - Testing: the PR loop line `for t in pr-cli pr-diff-hash ...` gains `pr-feedback pr-skill`; add one line `# kg pr feedback (A-C pure and CLI; D needs npm run build): npx tsx scripts/pr-feedback-test.ts` and one `# the generator skill kg-pr-flow, --grounding, the skill copy: npx tsx scripts/pr-skill-test.ts`;
  - Key Files: rows `| src/pr/feedback.ts | kg pr feedback: findings keyed by a hash of their text, the copy in validations/, ready life_store calls (W4) |`, `| skills/kg-pr-flow/SKILL.md | The generator skill (PR sub-project 5): the packet steps and the KG call behind each; copied into a project by kg pr setup |`, `| scripts/pr-feedback-test.ts | kg pr feedback: findings, copy, marks, JSON, CLI, the learning loop through a temp daemon |`, `| scripts/pr-skill-test.ts | --grounding, the skill's shape and the names it uses, the skill copy of kg pr setup |`;
  - the `src/pr/export.ts` row loses nothing (`kg pr feedback` was planned there by spec 3.1 and lives in `feedback.ts`).
- [ ] **Step 3: `docs/mcp-server.md`** — in the `pr <sub>` row add `feedback` (as in step 2) and `new --grounding`; one sentence: "The skill `kg-pr-flow` ships in `skills/` and reaches a project only through `kg pr setup` (never `kg setup-skills`)." Other `docs/*.md` per the doc map (no MCP tool, parameter or schema changes in this sub-project, so `docs/tools.md`, `docs/storage.md`, `docs/engine.md` stay).
- [ ] **Step 4: check** — `for s in 'kg pr feedback' 'feedback <file>' '--grounding' 'src/pr/feedback.ts' 'skills/kg-pr-flow/SKILL.md' 'pr-feedback-test' 'pr-skill-test' 'pr-feedback pr-skill'; do grep -q -- "$s" CLAUDE.md || echo "CLAUDE.md lacks: $s"; done; grep -q 'kg pr feedback\|`feedback' docs/mcp-server.md || echo 'mcp-server.md lacks feedback'; grep -q 'kg-pr-flow' docs/mcp-server.md || echo 'mcp-server.md lacks the skill'` — expected no output. Then `touch /tmp/kg-sub5/C2.done`.

**Done when:** step 4 prints nothing.

---

### Task C3: Final run: suite, item index, scratch acceptance, owner checklist

**Depends on:** every task. Wait: `( until for t in A1 A2 A3 A4 B1 B2 B3 C1 C2; do [ -f /tmp/kg-sub5/$t.done ] || exit 1; done; do sleep 30; done )`. **Parallel:** lane `feedback`, b1.

- [ ] **Step 1: the full suite** — `bash /tmp/kg-suite.sh /tmp/kg-sub5-suite.log` (it takes the build lock itself; foreground, repeat the wait if the tool times out: `( until grep -q DONE /tmp/kg-sub5-suite.log 2>/dev/null; do sleep 30; done )`). Expected: `tsc exit=0`, `build exit=0`, every `*-test` line `exit=0`, `archdocs: 0 violation(s)`. A red test that this sub-project did not touch: rerun it once alone; still red, report it with its first failing line and stop (do not fix another lane's or sub-project 6's file).
- [ ] **Step 2: the item index** — run the proof block of the index (`missing: none`).
- [ ] **Step 3: scratch acceptance** (no model, no live data; the built `dist/`):

```bash
R=/Users/kiet.phi/Documents/AC_Project/upcoz-mobile/flutter_tools/knowledge-graph
S=$(mktemp -d /tmp/kg-sub5-acc.XXXX); mkdir -p "$S/home/.knowledge-graph/skills" "$S/proj"
cp -R "$R/skills/." "$S/home/.knowledge-graph/skills/"      # what install.sh does
cd "$S/proj" && git init -q && git commit -q --allow-empty -m init
export HOME="$S/home" KG_SESSIONS_DIR="$S/sessions"; unset CLAUDE_PROJECT_DIR CLAUDE_CODE_SESSION_ID
node "$R/dist/cli.js" init >/dev/null 2>&1; node "$R/dist/cli.js" pr setup
cmp "$S/home/.knowledge-graph/skills/kg-pr-flow/SKILL.md" "$S/proj/.claude/skills/kg-pr-flow/SKILL.md" && echo SKILL-COPIED
node "$R/dist/cli.js" pr setup --check | grep 'kg-pr-flow'
node "$R/dist/cli.js" pr feedback; echo "exit=$?"
ls "$S/proj/.claude/skills/knowledge-graph/kg-pr-flow" 2>/dev/null || echo NOT-NESTED
```

Expected: `SKILL-COPIED`; `ok: .claude/skills/kg-pr-flow/SKILL.md is current`; the usage line and `exit=2`; `NOT-NESTED`. Then `rm -rf "$S"`. (`kg init` may print Ollama or daemon warnings: ignored; it must not touch any folder outside `$S`.)
- [ ] **Step 4: report** — the suite log, the proof output, the acceptance output, the line counts `wc -l src/pr/feedback.ts skills/kg-pr-flow/SKILL.md`, and the owner checklist below verbatim. Then `touch /tmp/kg-sub5/C3.done`.

**Owner checklist (needs a person or a model; never run by a builder, decision 701f604d):**

1. After the coordinator's commit and `bash install.sh`: `ls ~/.knowledge-graph/skills/kg-pr-flow/SKILL.md`, then `kg pr setup` in each adopted project (this repository; upcoz-mobile once it adopts) and commit `.claude/skills/kg-pr-flow/`.
2. Spec 15 item 5 "Done when", the model half: in a Claude Code session on one real feature, the skill produces the bead and the three files; each item taken from the KG has an entry in `sources.json`; `kg pr gate` passes without hand edits to ids or links; the person approved the Epic with `kg pr approve`; at least one confirmed rule was stored and `issue_link`ed to the bead; a returned Validation file run through `kg pr feedback` became a learning, and a second packet's Output step retrieved it (`knowledge_query` with `layer: "operational"`, tag `pr-finding`). Record: the bead ref, the packet ids, the stored chunk ids, and anything the skill got wrong (each one becomes a skill fix).
3. When W0 (the protocol rule file) is planned: ship it with the PR paragraph of workflow-tools 3A.2 directly (its names, `kg-pr-flow` and `kg pr gate`, exist after this sub-project).

**Done when:** step 1's log has no red line, step 2 prints `missing: none`, step 3 prints the four expected markers.

## Self-review findings and their fixes (2026-12-10)

Checked once against spec 4.1, 4.2, 7.1, 7.3, 11.1-11.3, 12.1, 12.2, 13, 14.6, 14.7, 15 item 5, 16.2; workflow-tools 3A.2, 3A.3, 7, 9, 10 (W4), appendix A4, A8; KG decisions 6c0e065f, 662f3250, 701f604d, 3c9c977a, 3478f174; the code at 4c5601d.

1. The first draft put `kg pr feedback` in `src/pr/export.ts` as spec 3.1 says; sub-project 6 edits that file (the `ci/` part). Moved to a new `src/pr/feedback.ts` (deviation 1).
2. The first draft ended the text output with the `--mark` line, after the calls; spec 11.3 step 5 says the output ENDS with the calls. The mark line now comes before them, and A2 tests that the last lines are the calls.
3. The skill draft was run through the same token finder `pr-no-literal-test` uses (it already scans the skill once the file exists) and through Part B's phrase, subcommand and tool checks before it was put in the plan: no hit, 15 tools all registered, 15 subcommands (only `feedback` missing until A3). B2 makes the skill's presence a test of its own.
4. The first draft counted asserts that did not match the code (Part A 16, Part B of the skill 24); recounted from the code blocks (14, 23).
5. `--check` kept the "not installed yet" info line; now that the skill ships, a missing installed copy means an old install and is a `FAIL` with its fix (deviation 6); `pr-setup-test`'s two assertions on the old text are updated in B3.
6. A finding's long text could make a keyword longer than is useful; keywords are capped at 40 characters (A1 tests it).
7. The W4 hand-over row cases are not duplicated into `pr-feedback-test`: they are in `pr-export-test` with `state_resume` (decision 3478f174).

## End of part c
