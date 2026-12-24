---
name: kg-storing
description: "Use when about to call knowledge_store or decision_record, or right after the user confirms a rule you inferred. Gives the category, source and interview rules the store hooks check."
---

# Storing Domain Knowledge

## Workflow

1. `knowledge_list` — scan existing domains (hook enforces this)
2. Reuse existing domain if one matches — never create synonyms
3. If inferring from code → store as `insight` with `source: observed:*`
4. Interview user to confirm → `knowledge_evolve` to `fact`/`rule`
5. Store it with `knowledge_store` (a business rule, fact or workflow). A design decision you committed to goes to `decision_record` instead: it is your own decision, so no interview, and it links to the anchored bead. Every `decision_record` carries `work: ["<bead ref>"]` (the bead that will do the work it promises) or `work: ["none"]` (it promises no work); a call without it is refused, and `open_bead {title, description}` creates the bead in the same call.

## After the store: `near`

A new decision, rule or fact returns up to three older notes under `near`. Read them; open one if its line is not enough.

- Replaced as a whole: `knowledge_link {source_id: <new id>, target_id: <old id>, relation: "supersedes", reason}`. The old note leaves search.
- A part changed: `knowledge_evolve` the old note; name the new id in the reason.
- All still true: do nothing.

## Category Decision

| Situation | Category | Source |
|-----------|----------|--------|
| User states directly | `fact` or `rule` | `user-confirmed:*` or none |
| Inferred from code | `insight` | `observed:*` or `code-review:*` |
| Open question | `question` | `discussion-with-user:*` |
| Multi-step process | `workflow` | `user-confirmed:*` or none |

When the owner restates or corrects a business rule, store it as category `rule` and `knowledge_link` it `CONSTRAINS` to the chunks it governs (incident notes, audits). `knowledge_query` then returns it as a governing rule beside those chunks.

## Source Rules (hook-enforced)

- `insight`/`question`: MUST have source with allowed prefix
- `fact`/`rule`/`workflow`: CANNOT use `observed:*` or `code-review:*`

## Content Targets

| Category | Size | Style |
|----------|------|-------|
| `fact` | 500 chars | Single verified statement |
| `rule` | 800 chars | Constraint + rationale |
| `insight` | 600 chars | Observation + hypothesis |
| `question` | 400 chars | Clear question + context |
| `workflow` | 800 chars | Steps with rationale |

## Checklist

- [ ] Called `knowledge_list` first
- [ ] Reused existing domain
- [ ] Correct category + source
- [ ] Content is natural language, no code snippets
- [ ] Keywords 1-15, domain max 50 chars, summary max 200 chars
