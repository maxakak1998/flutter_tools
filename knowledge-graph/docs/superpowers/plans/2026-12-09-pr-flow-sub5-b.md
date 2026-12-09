# PR flow sub-project 5, part b: the generator skill, the grounding flag, the skill copy (B1-B3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Index: `2026-12-09-pr-flow-sub5.md`. The "Rules for every task" are in part a and bind every task here.

---

### Task B1: `kg pr new --grounding used|empty|unavailable`

Spec 11.1 "With no architecture docs or an empty KG": "`packet.json` records `grounding.kg: "empty"` or `"unavailable"`, printed by the linter as `info:`". Sub-project 2 writes `"used"` always (its index, assumption 1: "the generator skill (sub-project 5) is what knows otherwise and will set `"empty"` or `"unavailable"`"). The skill learns it while drafting the Epic, which comes before `kg pr new`, so the packet takes it as a flag at creation (index, deviation 5). The linter's info line exists (`rulesG`, `src/pr/lint.ts`): nothing to change there.

**Files:**
- Modify: `src/pr/packet-store.ts` (`NewPacketInput`, `createPacket`)
- Modify: `src/pr/cli.ts` (the `new` handler; shared with sub-project 6, take `/tmp/kg-prcli.lock`)
- Create: `scripts/pr-skill-test.ts` (Part A)

**Depends on:** nothing. **Parallel:** lane `skill`, builder b2 (after C1 step 2).

- [ ] **Step 1: Write the failing test** — create `scripts/pr-skill-test.ts`:

```ts
#!/usr/bin/env npx tsx
/**
 * The generator skill kg-pr-flow and what it relies on (spec 11.1, 11.2, 12, 4.2; workflow-tools appendix A8).
 *   Part A (task B1): kg pr new --grounding records grounding.kg; lint reports it.
 *   Part B (task B2): the skill: frontmatter, description, the kg pr subcommands and MCP tools it names exist, the rules it must state.
 *   Part C (task B3): kg pr setup copies the shipped skill flat; --check without the installed source.
 * Usage: npx tsx scripts/pr-skill-test.ts [A|B|C]
 */
import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { makePrProject, writeBead, epicDescription, BEAD_REF, FIX_TITLE, TSX, CLI } from './fixtures/pr-fixture.js';
import { gitc } from './fixtures/pr-git.js';

let passed = 0;
let failed = 0;
function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) { console.error(`  ✅ ${name}`); passed++; }
  else { console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`); failed++; }
}

const REPO = new URL('..', import.meta.url).pathname;
const SKILL = join(REPO, 'skills', 'kg-pr-flow', 'SKILL.md');

async function partA(): Promise<void> {
  console.error('\n📋 Part A: kg pr new --grounding (task B1)');
  const fx = makePrProject({ prefix: 'kg-skill-a-' });
  try {
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/x');
    writeBead(fx.kgDir, BEAD_REF, FIX_TITLE, epicDescription(fx.set()), 1, 'Kiet');
    const packetOf = (id: string) => JSON.parse(readFileSync(join(fx.kgDir, 'state', 'pr', id, 'packet.json'), 'utf-8'));
    let r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'maybe']);
    assert(r.status === 2 && r.errOut.includes('--grounding takes used, empty or unavailable') && !existsSync(join(fx.kgDir, 'state', 'pr', 'x')), 'an unknown value exits 2 before any packet is written', r.errOut);
    r = fx.kg(['pr', 'new', 'x', '--bead', BEAD_REF, '--grounding', 'empty']);
    assert(r.status === 0 && packetOf('x').grounding.kg === 'empty', '--grounding empty is recorded in packet.json (11.1)', r.out + r.errOut);
    r = fx.kg(['pr', 'lint']);
    assert(r.errOut.includes('info: packet.json grounding.kg is "empty"'), 'kg pr lint reports it as an info line', r.errOut);
    gitc(fx.root, 'checkout', '-q', '-b', 'feat/y');
    r = fx.kg(['pr', 'new', 'y', '--bead', BEAD_REF]);
    assert(r.status === 0 && packetOf('y').grounding.kg === 'used', 'without the flag the packet says used (the default is unchanged)', r.out + r.errOut);
  } finally { fx.cleanup(); }
}

async function main(): Promise<void> {
  const only = process.argv[2];
  if (!only || only === 'A') await partA();
  console.error(`\n📊 Results: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
```

(`spawnSync`, `copyFileSync`, `mkdirSync`, `dirname`, `TSX`, `CLI`, `SKILL` are used by Parts B and C; `tsconfig.json` has no `noUnusedLocals`: `grep -c noUnused tsconfig.json` prints `0`.)

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-skill-test.ts A`
Expected: FAIL — the first assert, stderr `kg pr new: unknown flag --grounding`.

- [ ] **Step 3: Implement** — in `src/pr/packet-store.ts`, in `interface NewPacketInput`, after `modeFiles: string[]; architectDocs: string[];` add a field so the interface reads:

```ts
export interface NewPacketInput {
  id: string; mode: 'full' | 'hotfix'; branch: string; target: string;
  bead: BeadRead; scope: string[]; set: TemplateSet; modeFiles: string[]; architectDocs: string[];
  /** Spec 11.1: what the generator skill found while drafting the Epic; default 'used'. */
  grounding?: PacketJson['grounding']['kg'];
}
```

and in `createPacket` replace `grounding: { kg: 'used', architect_docs: input.architectDocs },` by:

```ts
    grounding: { kg: input.grounding ?? 'used', architect_docs: input.architectDocs },
```

Take `/tmp/kg-prcli.lock`, re-read `src/pr/cli.ts`, and in the `new` handler replace its first two lines:

```ts
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', hotfix: 'bool' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix]');
```

by:

```ts
    const { flags, positional } = parseFlags(args, { bead: 'string', branch: 'string', target: 'string', scope: 'string', hotfix: 'bool', grounding: 'string' });
    const id = positional[0];
    if (!id || typeof flags.bead !== 'string') throw new UsageError('usage: kg pr new <slug> --bead REF [--branch B] [--target B] [--scope IDS] [--hotfix] [--grounding used|empty|unavailable]');
    const grounding = typeof flags.grounding === 'string' ? flags.grounding : 'used';
    if (grounding !== 'used' && grounding !== 'empty' && grounding !== 'unavailable') throw new UsageError('--grounding takes used, empty or unavailable (spec 11.1)');
```

and in the same handler's `createPacket({ ... })` call add `grounding: grounding as 'used' | 'empty' | 'unavailable',` after `scope,` (the cast keeps tsc quiet whether or not it narrows the string). Release the lock.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-skill-test.ts A && npx tsx scripts/pr-packet-test.ts && npx tsc --noEmit -p . && npx tsx scripts/pr-no-literal-test.ts`
Expected: Part A `4 passed, 0 failed`; `pr-packet-test` unchanged and green; tsc silent; no-literal `0 failed`.

- [ ] **Step 5:** `mkdir -p /tmp/kg-sub5 && touch /tmp/kg-sub5/B1.done`

**Done when:** Part A and `pr-packet-test` are green.

---

### Task B2: The skill `skills/kg-pr-flow/SKILL.md`

Spec 11.1 (order and human points, the grounded-generation table, finding the touched modules, recording the source, the layer filter, the trust rule, no architecture docs or an empty KG), 11.2 (knowledge extraction), 11.3 (what the skill does with a returned file), 12.1 and 12.2 (the normal change and the hotfix), 8.1 (the Epic becomes a bead in this order), D21 (each KG tool at its moment), workflow-tools 3A.3 (a description starts with `Use when` and a moment the agent observes, at most 300 characters; flat layout, appendix A8). KG decisions: `6c0e065f` and `3c9c977a` (the skill writes the task file and lets `kg pr todo sync` project it; it never creates, edits, closes or reopens a step bead), `3478f174` (the goal's `issue_ref` stays the Epic). D10: the skill names no template heading, prefix, column, status word or file name; it reads them from `kg pr templates show --json` (`pr-no-literal-test` scans the skill, rule 10).

**Files:**
- Create: `skills/kg-pr-flow/SKILL.md`
- Modify: `scripts/pr-skill-test.ts` (Part B)
- Modify: `scripts/pr-no-literal-test.ts` (the skill becomes required)

**Depends on:** A3 for step 4 only (the test checks that every `kg pr` subcommand the skill names exists, `feedback` included); steps 1-3 start at once. **Parallel:** lane `skill`, b2.

- [ ] **Step 1: Write the failing test** — add to `scripts/pr-skill-test.ts`, above `main`:

```ts
async function partB(): Promise<void> {
  console.error('\n📋 Part B: the skill (task B2)');
  assert(existsSync(SKILL), 'skills/kg-pr-flow/SKILL.md ships in the KG source (spec 15 item 5)');
  if (!existsSync(SKILL)) return;
  const text = readFileSync(SKILL, 'utf-8');
  const flat = text.replace(/\s+/g, ' ');
  const fm = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
  assert(fm?.[1] === 'kg-pr-flow', 'frontmatter name kg-pr-flow');
  const desc = fm?.[2] ?? '';
  assert(desc.startsWith('Use when') && desc.length <= 300, 'the description starts with "Use when" and is at most 300 characters (workflow-tools 3A.3)', `${desc.length}: ${desc}`);
  const help = spawnSync(TSX, [CLI, 'pr', '--help'], { cwd: REPO, encoding: 'utf-8', env: { ...process.env, CLAUDE_PROJECT_DIR: '' } });
  const subs = new Set((/subcommands: (.*)/.exec(help.stderr ?? '')?.[1] ?? '').split(', '));
  const named = [...new Set([...text.matchAll(/kg pr ([a-z-]+)/g)].map(m => m[1]))];
  const unknownSubs = named.filter(s => !subs.has(s));
  assert(named.length >= 12 && unknownSubs.length === 0, 'every kg pr subcommand the skill names exists', `named ${named.join(',')}; unknown ${unknownSubs.join(',')}`);
  const client = readFileSync(join(REPO, 'src', 'client.ts'), 'utf-8');
  const tools = [...new Set([...text.matchAll(/`((?:knowledge|issue|state|life|goal|decision|attachment|session)_[a-z_]+)(?: \{[^`]*)?`/g)].map(m => m[1]))];
  const unregistered = tools.filter(t => !client.includes(`'${t}'`));
  assert(tools.length >= 12 && unregistered.length === 0, 'every MCP tool the skill names is registered in src/client.ts (workflow-tools WT-3)', `tools ${tools.join(',')}; unregistered ${unregistered.join(',')}`);
  const must: Array<[string, string]> = [
    ['kg pr epic check --file', '8.1, 11.1: the draft is checked before the bead exists'],
    ['never try to run it yourself', '8.4: a person approves the Epic'],
    ['--grounding empty|unavailable', '11.1: an empty or unreachable KG is recorded'],
    ['pr.grounding.min_confidence', '11.1: the trust rule'],
    ['sources.json', '7.3, 11.1: every grounded item records its source'],
    ['kg pr modules --paths', '11.1: finding the touched modules'],
    ['adversarial subagent', '11.1: edge cases'],
    ['filters: {layer: "operational", tags: ["pr-finding"]}', '11.1, 11.3: the next Output step queries past findings with the layer filter'],
    ['issue_link {issue_ref: <bead ref>, chunk_id: <id>}', '11.2: a kept rule is linked to the bead'],
    ['user-confirmed:', '11.2: the interview protocol source'],
    ['kg pr todo sync', 'decision 6c0e065f: the tasks become step beads through the projection'],
    ['Never create, edit, close or reopen a step bead', 'decisions 6c0e065f, 3c9c977a'],
    ['kg pr feedback <file> --mark <keys>', '11.3: mark after storing'],
    ['the class of gap to cover next time', '11.3: a learning states what was missing, not how to word a file'],
    ['life_feedback {id, outcome: "success"}', '11.3: a later pass reports success'],
    ['--hotfix --bead', '12.2: the hotfix flow'],
  ];
  for (const [phrase, why] of must) assert(flat.includes(phrase), `the skill states: ${why}`, phrase);
  assert(!text.includes('issue_steps_sync'), 'the skill never calls the daemon-only step method');
  assert(!/EXPECTED_SKILLS = \[[^\]]*kg-pr-flow/.test(readFileSync(join(REPO, 'src', 'cli.ts'), 'utf-8')), 'kg setup-skills does not install it: only kg pr setup does (spec 4.2 step 2)');
}
```

In `main`, add `if (!only || only === 'B') await partB();`. In `scripts/pr-no-literal-test.ts`, replace:

```ts
const skill = join(REPO, 'skills', 'kg-pr-flow', 'SKILL.md');
if (existsSync(skill)) {
```

by:

```ts
const skill = join(REPO, 'skills', 'kg-pr-flow', 'SKILL.md');
assert(existsSync(skill), 'the generator skill ships (sub-project 5), so it is always scanned');
if (existsSync(skill)) {
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx tsx scripts/pr-skill-test.ts B; npx tsx scripts/pr-no-literal-test.ts`
Expected: both FAIL on the missing skill (`skills/kg-pr-flow/SKILL.md ships in the KG source`, `the generator skill ships`).

- [ ] **Step 3: Write the skill** — create `skills/kg-pr-flow/SKILL.md` with exactly this content:

````markdown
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
3. **A person approves.** The epic is approved by a person with `kg pr approve <ref>` in their own terminal
   (it refuses without one); never try to run it yourself. The plan is approved by a person as the project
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
   `goal_set` call the anchor prints. After approval the harness writes the goal from the epic. Commits for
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
   to the person and ask them to run `kg pr approve <ref>`; wait for it. An edit after approval
   (`issue_update {issue_ref, title, description, expected_version}`) voids it: ask again.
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
12. **A review file comes back.** Save it, then `kg pr feedback <file>`. It lists every finding not yet
    marked, each with a key, and ends with one ready `life_store` call per finding. Load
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

1. The bead: `issue_create {title, description: <what broke>, source: <incident or ticket address, or
   "prompt">}`. It has no epic sections and needs no approval.
2. `kg pr new <slug> --hotfix --bead <ref> [--target <the branch the hotfix was cut from>]` on the hotfix
   branch. When the command says hotfix mode was refused, the packet is in full mode: follow the normal
   change.
3. Write and commit the fix with `Refs: <ref>`.
4. Each claim: `kg pr evidence claim "<what the fix guarantees>"` (it prints the claim id), then
   `kg pr evidence run --row <claim id> -- <test command>`, then `kg pr evidence sync`.
5. Gate, open, export and attach as in step 11. When the fix returns to the default branch on a new
   branch: `kg pr rebind --branch <new branch> [--target <default branch>]` in the same worktree, then
   step 11 again.

## When something fails

- `kg pr lint` or the gate prints a rule id and a fix: apply the fix, never edit ids or links by hand to
  silence a rule.
- A KG tool fails: load `kg-troubleshooting`.
- The gate hook blocked a command you must run anyway: tell the person; a bypass is theirs to decide.
````

- [ ] **Step 4: Run the tests and see them pass** — first wait for A3: `( until [ -f /tmp/kg-sub5/A3.done ]; do sleep 30; done )`.

Run: `npx tsx scripts/pr-skill-test.ts B && npx tsx scripts/pr-no-literal-test.ts`
Expected: Part B `23 passed, 0 failed`; no-literal `0 failed`. A no-literal hit names a line of the skill and the token (for example `"Phase"`): reword that line in lower case or around the word; never add the token to an allow list.

- [ ] **Step 5:** `touch /tmp/kg-sub5/B2.done`

**Done when:** Part B and `pr-no-literal-test` are green.

---

### Task B3: `kg pr setup` copies the shipped skill; `--check` fails without it

Spec 4.2 step 2 (copy `~/.knowledge-graph/skills/kg-pr-flow/SKILL.md` to `.claude/skills/kg-pr-flow/SKILL.md`, flat; the skill is not added to `EXPECTED_SKILLS`) and `--check` ("skill present and current"); workflow-tools appendix A8. The copy itself was built by sub-project 3 (`setupSkill`, `skillCheck` in `src/pr/setup.ts`) and waited for the skill: `bash install.sh` already copies every folder of `skills/` to `~/.knowledge-graph/skills/` (`install.sh`, "Copy skill definitions"), so shipping the file in B2 is what makes the copy work. What changes: the two "it ships with sub-project 5" texts become a fix line, and a missing installed skill is a `FAIL` of `--check` (index, deviation 6).

**Files:**
- Modify: `src/pr/setup.ts` (`setupSkill` comment, `skillCheck`)
- Modify: `src/pr/cli.ts` (the `setup` handler's message; take `/tmp/kg-prcli.lock`)
- Modify: `scripts/pr-setup-test.ts` (the "no skill on this machine yet" block)
- Modify: `scripts/pr-skill-test.ts` (Part C)

**Depends on:** B2 (Part C copies the real skill). **Parallel:** lane `skill`, b2.

- [ ] **Step 1: Write the failing tests** — add to `scripts/pr-skill-test.ts`, above `main`:

```ts
async function partC(): Promise<void> {
  console.error('\n📋 Part C: kg pr setup copies the shipped skill (task B3)');
  const fx = makePrProject({ prefix: 'kg-skill-c-' });
  try {
    const src = join(fx.home, '.knowledge-graph', 'skills', 'kg-pr-flow', 'SKILL.md');
    const dst = join(fx.root, '.claude', 'skills', 'kg-pr-flow', 'SKILL.md');
    let r = fx.kg(['pr', 'setup']);
    assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills') && r.out.includes('fix: bash install.sh') && !existsSync(dst), 'no installed skill: setup names the fix and copies nothing', r.out);
    r = fx.kg(['pr', 'setup', '--check']);
    assert(/^FAIL: skill kg-pr-flow is not in .*\| fix: bash install\.sh/m.test(r.out), '--check: a missing installed skill is a FAIL now that it ships', r.out);
    mkdirSync(dirname(src), { recursive: true });
    copyFileSync(SKILL, src); // what install.sh does: skills/ -> ~/.knowledge-graph/skills/
    r = fx.kg(['pr', 'setup']);
    assert(r.status === 0 && existsSync(dst) && readFileSync(dst, 'utf-8') === readFileSync(SKILL, 'utf-8'), 'setup copies the shipped skill byte for byte, flat (4.2 step 2, A8)', r.out);
    assert(!existsSync(join(fx.root, '.claude', 'skills', 'knowledge-graph', 'kg-pr-flow')), 'never the nested layout');
    r = fx.kg(['pr', 'setup', '--check']);
    assert(r.out.includes('ok: .claude/skills/kg-pr-flow/SKILL.md is current'), '--check: the skill is current', r.out);
    r = fx.kg(['pr', 'setup']);
    assert(r.out.includes('.claude/skills/kg-pr-flow/SKILL.md is current'), 'a second setup changes nothing', r.out);
  } finally { fx.cleanup(); }
}
```

In `main`, add `if (!only || only === 'C') await partC();`. In `scripts/pr-setup-test.ts`, replace the block:

```ts
  console.error('\n📋 no skill on this machine yet (task C2)');
  rmSync(skillSrc);
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not installed on this machine') && !existsSync(skillDst), 'no skill source: setup says so and copies nothing', r.out);
  c = check();
  assert(/^info: skill kg-pr-flow is not installed/m.test(c.out), '--check: an info line, not a FAIL, while the skill does not exist', c.out);
```

by:

```ts
  console.error('\n📋 no installed skill on this machine (sub-project 5, task B3)');
  rmSync(skillSrc);
  r = kg(['pr', 'setup']);
  assert(r.status === 0 && r.out.includes('info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills') && !existsSync(skillDst), 'no skill source: setup names the fix and copies nothing', r.out);
  c = check();
  assert(/^FAIL: skill kg-pr-flow is not in /m.test(c.out), '--check: a FAIL line now that the skill ships with the KG', c.out);
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx tsx scripts/pr-skill-test.ts C; npx tsx scripts/pr-setup-test.ts`
Expected: Part C fails its first two asserts (the old `info: ... (it ships with sub-project 5)` text); `pr-setup-test` fails its last two.

- [ ] **Step 3: Implement** — in `src/pr/setup.ts` replace the comment `/** Step 2: copy the skill when this machine has it (it ships with sub-project 5). */` by:

```ts
/** Step 2: copy the skill installed with the KG (skills/kg-pr-flow/SKILL.md in the KG source; install.sh copies it to ~/.knowledge-graph/skills). */
```

and in `skillCheck` replace:

```ts
      : { status: 'info', text: `skill ${SKILL_NAME} is not installed on this machine yet (it ships with sub-project 5)` };
```

by:

```ts
      : { status: 'fail', text: `skill ${SKILL_NAME} is not in ${dirname(dirname(src))} (a KG install older than PR sub-project 5) | fix: bash install.sh in the knowledge-graph source, then kg pr setup` };
```

Take `/tmp/kg-prcli.lock`, re-read `src/pr/cli.ts`, and in the `setup` handler replace:

```ts
      : 'info: the kg-pr-flow skill is not installed on this machine yet (it ships with sub-project 5); run kg pr setup again once it is');
```

by:

```ts
      : 'info: the kg-pr-flow skill is not in ~/.knowledge-graph/skills (a KG install older than PR sub-project 5) | fix: bash install.sh in the knowledge-graph source, then kg pr setup');
```

Release the lock.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npx tsx scripts/pr-skill-test.ts && npx tsx scripts/pr-setup-test.ts && npx tsc --noEmit -p . && npx tsx scripts/pr-no-literal-test.ts`
Expected: `pr-skill-test` `33 passed, 0 failed` (A 4, B 23, C 6); `pr-setup-test` `0 failed`; tsc silent; no-literal `0 failed`.

- [ ] **Step 5:** `touch /tmp/kg-sub5/B3.done`

**Done when:** `pr-skill-test` (all parts) and `pr-setup-test` are green.

## End of part b
