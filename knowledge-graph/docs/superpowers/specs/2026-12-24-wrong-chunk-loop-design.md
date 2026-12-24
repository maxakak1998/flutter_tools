# Design: the KG closes the loop when stored knowledge is found wrong or outdated

Date: 2026-12-24. Agreed with the owner in chat (brainstorming skill). This file is the source for two work packets
(`near-at-store`, `evidence-doubt`). The planner of `near-at-store` commits a copy as
`knowledge-graph/docs/superpowers/specs/2026-12-24-wrong-chunk-loop-design.md`.

## In short

Stored knowledge goes out of date without anyone telling the KG. When an agent stores a new decision, rule or fact, the
KG now shows the three older notes closest to it and asks whether the new one changes any of them. And when an agent
finds a stored note wrong, what it may do depends on how strong its evidence is: reality or the owner's newer words
change the note at once; reasoning alone only marks the note as doubted, and the agent asks the owner in the chat.

## What was measured (transcripts of 7 projects since 2026-11-24)

Files: `~/.claude/handoffs/knowledge-graph/memory-scoring-replay-20261224/` (scripts and results).

- 970 successful stores, 96 updates (48 supersede, 39 evolve, 4 delete, 4 validate all "confirm", 0 refute).
- 12 chunks an agent itself called wrong or outdated (opus-judged from 140 snippets): 6 were never updated, 5 of those
  were returned again later.
- Of 44 random stores that named no supersede, the new note fully replaces one of its 3 closest older notes in 3 and
  changes a part of one in 18 more (opus judge, one pass, texts cut at 1,500 characters; "a part" is a soft label).
- Of 15 stores that did declare a supersede, the judge saw a full replacement in 3 and a partial change in 11: most
  changes are partial, yet supersede hides the whole older note.
- Where the superseded note sits at store time, embedding the content only as the KG does, candidates = decisions,
  rules and facts seen in the transcripts (median 225 candidates, so the real KG is harder): top 1 in 29 of 48, top 3
  in 38 of 48 (79%), top 5 in 38 of 48. Its cosine: minimum 0.52, median 0.75. Ordinary stores have a top-3 median of
  0.71, so a score threshold cannot separate the two; rank does. A floor of 0.5 keeps all 48.
- The KG's present store-time similarity (`auto_links`, only from 0.80) fired on 6% of stores and held the superseded
  note in 2 of 48.
- A review at bead close would have asked about 177 chunks in the month and 1 of them was ever changed afterwards; the
  ready confirm calls the close prints today were followed 2 of 18 times. Not built.
- Strength or association re-ranking: no lift for chunks a session sees for the first time. Not built.

## Present behaviour (code of env/dev 3865837)

- `knowledge_evolve` edits in place and archives the old version (`src/tools/evolve.ts:199-231`).
- Supersede exists only on `decision_record` with `supersedes_id` (`src/tools/decision.ts:68-72`); the relation is
  refused in `knowledge_link` (`src/types.ts:11`, "system-managed"). Search hides the superseded note
  (`src/engine/retriever.ts:123-124`).
- `knowledge_validate` refute lowers confidence by 0.15 (`src/config.ts:102`) from a default of 0.5
  (`src/tools/store.ts:172`); the note is hidden only below 0.2 (`src/tools/validate.ts:53`, `retriever.ts:154`), so
  one refute changes almost nothing. The evidence text is written to the log only (`validate.ts:67`), never stored.
- A store already runs a 50-nearest search (`src/tools/store.ts:252`) for `related_knowledge`, which keeps only
  validated, promoted or canonical notes and was absent from all 956 store results of the month.
- No hook, skill or protocol line tells an agent what to do when it finds a note wrong.

## Principles the owner set (2026-12-24)

1. What may overturn a note follows the strength of the evidence, not who said it. The owner's words can be wrong too.
   - Reality (code, a test, the output of a run) beats any factual claim, the owner's included.
   - The owner's newer words beat older decisions, his own and the agents'.
   - An agent's reasoning with nothing checkable beats nothing: it only marks doubt.
2. Judging is the agent's reasoning, done in the chat with the owner. The KG only supports it by showing which note is
   in doubt. Nothing of this goes on kg board.
3. Every hook or push design is judged on prompt-cache breakage and context cost with measured numbers. This design
   adds no hook and no search.

## Part 1: the question at store time (packet `near-at-store`)

- When: every successful `decision_record` and `knowledge_store` of a decision, rule or fact. Not for beads, not for
  `life_store`, and the note named in `supersedes_id` is left out of the list.
- What: a `near` entry in the store result with at most 3 older notes, the closest by the search the store already
  runs, by rank. Kept: decisions, rules, facts. Dropped: archived, refuted, superseded, beads, operational and
  entity-index layers, the new note itself. Floor: similarity 0.5.
- Shape: per note the 8-character id, category, date stored, summary cut to 100 characters; then one line that names
  the three answers and their calls. Target size about 135 tokens.
- `near` takes the place of `related_knowledge`.
- Cost: no extra search, no extra embedding, no hook; it is tool-result text, so the prompt cache is kept and no
  request is added. Estimated 130k tokens a month over the 7 projects (970 stores).

## Part 2: the three answers (packet `near-at-store`)

| The agent sees | The agent does | The KG does |
|---|---|---|
| an older note is replaced as a whole | declares that the new note supersedes it, with a reason | hides the older note from search, keeps the link new -> old |
| a part of an older note changed | `knowledge_evolve` on the older note, the reason names the new note's id | archives the old version, returns the edited one |
| all still true | nothing | nothing |

- Supersede after the fact does not exist today. Open it on `knowledge_link` (relation `supersedes`), only from the
  newer note to the older one, reason required, decisions, rules and facts only; refuse a bead, an archive, a note
  already superseded, and a cycle.
- No answer: nothing happens. No block, no reminder.

## Part 3: evidence kinds and the doubt mark (packet `evidence-doubt`)

- `knowledge_validate` with action `refute` takes an evidence kind: `reality`, `owner`, `reasoning`.
- `reality` and `owner`: one call is enough, the note becomes refuted and is hidden. (Today it takes two.) When there
  is a correct replacement, the agent is told to prefer supersede or evolve; refute is for a note that is wrong with
  nothing to put in its place.
- `reasoning`: the note stays visible and gets a doubt record: the reason (cut to 200 characters), the date, who.
  Wherever the note is returned (query results, hook lines that list it) one short line shows the doubt, about 20
  tokens. The agent asks the owner in the chat.
- Clearing: a `confirm` clears the doubt; evolve, supersede or a refute of kind `owner` or `reality` end it by
  changing the note.
- The latest evidence of a confirm or a refute is stored with the note and syncs with it (today it is only logged).
- A refute without an evidence kind is refused with the list of kinds.
- The storage form of the doubt record and the evidence (a column, a tag form such as the one `bead_links` uses, a
  sync format step) is the planner's choice after reading `src/storage/*`, `src/sync/*` and `.claude/rules/sync.md`;
  it must sync between machines and merge without losing a person's answer.

## Part 4: words for the agent (split between the two packets)

- No new hook.
- `near-at-store`: one row in the protocol rule table (`.claude/rules/knowledge-graph.md` source in `assets/`): what
  to do with the `near` list; the matching lines in the `kg-storing` skill.
- `evidence-doubt`: the `kg-lifecycle` skill rewritten around the three evidence kinds; one protocol row: "a stored
  note looks wrong or outdated".
- The later-merging packet rebases once at merge time.

## Part 5: tests and acceptance

- Unit tests per piece, in the style of `scripts/*-test.ts`.
- Acceptance 1 (`near-at-store`): replay the 48 declared supersedes through the KG's own store path on a test
  database built from the transcript corpus (`c_<project>.pkl` in the measurement folder gives stores and corpus);
  the superseded note is in `near` in at least 75% of them (measured outside the KG: 79%).
- Acceptance 2 (`near-at-store`): a fresh agent answers the `near` question on the 44 judged stores
  (`pairs_labels.jsonl`); report agreement with the judge. A number to see, no bar (only 3 full replacements).
- After two weeks of use: updates per 100 stores (7.2 today), counted with `measure_b.py`.

## Not in scope

Strength or association re-ranking; a review at bead close; dropping repeats from query results; rules for agents on
inference; anything on kg board; a release to live.

## Corrections found while planning

Found by reading the code of env/dev 3865837 and the measurement files. Where these differ from the text above, these hold.

- `knowledge_link` accepts `supersedes` today with no checks (`src/tools/link.ts:10`, `src/client.ts:272`), contrary to
  "refused in `knowledge_link`" above. The change adds the guard; it does not open a new relation.
- 668 of the 970 stores are decisions, rules or facts, so those are the stores that can get `near`.
- The reason of a replacement is not in the edge file (`src/sync/export.ts:113`): it stays on the machine where it was
  given. The link itself is shared with the team.
- The source of the protocol rule is `rules/knowledge-graph.md`, not a file under `assets/`.
- The duplicate check returns replaced notes (`src/tools/store.ts:228`), so a note hidden by a replacement swallows the
  same text stored again. Fixed in this packet.
