---
name: kg-lifecycle
description: "Use when about to call knowledge_validate or knowledge_promote, or when evidence confirms or contradicts a stored chunk. Gives the state machine and the evidence each step needs."
---

# Knowledge Lifecycle Management

## State Machine

```
hypothesis ──[3x confirm + conf>=0.85]──> validated ──[golden evidence]──> promoted ──[conf>=0.9]──> canonical
active ──[promote]──> promoted
any ──[one refute, reality or owner]──> refuted ──[confirm, reality or owner]──> hypothesis
any ──[refute, reasoning]──> same state, marked "in doubt"
```

## A note looks wrong

1. Check first: the code, a test, a run, or the owner's words.
2. A right text exists: `knowledge_evolve` it, or store the new note and supersede the old one. No refute needed.
3. Nothing to put in its place: refute it with the kind that says how you know.

| `evidence_kind` | You have | A refute | A confirm |
|---|---|---|---|
| `reality` | checked the code, a test or a run | hides the note in one call | brings a refuted note back |
| `owner` | the owner's words, newer than the note | hides the note in one call | brings a refuted note back |
| `reasoning` | only your own reasoning | keeps the note, marks it in doubt | refused |

A refute needs both `evidence_kind` and `evidence`: `knowledge_validate {id, action: "refute", evidence_kind: "reality", evidence: "code:src/new.ts:12 has two steps"}`

## After a doubt

- Ask the owner in the chat whether the note still holds.
- It holds: `knowledge_validate {id, action: "confirm", evidence_kind: "owner", evidence: "user: it holds"}`. It does not: evolve or refute it.
- A note you read with `in doubt <date>: <reason>` is not a rule to build on until then.

## Read the kept evidence

`issue_related {chunk_id}` returns, under `subject.chunk.evidence`, each kept verdict: kind, action, by, date, text and `about` (`present text` or `earlier text`).

## Confirm

1. Find evidence in code, docs, tests, or user confirmation
2. `knowledge_validate {id, action: "confirm", evidence: "code:src/file.ts:42"}` (add `evidence_kind: "reality"` or `"owner"` when it applies)
3. Evidence REQUIRED (hook blocks without it)
4. Prefixes: `user:`, `docs:`, `code:`, `tests:`, `task:`

## Promote

1. Verify ALL 4 golden evidence sources:
   - `[docs:path]` — documented
   - `[code:path:line]` — implemented
   - `[tests:path]` — tested
   - `[task:issue-id]` — tracked
2. `knowledge_promote(id, reason: "Golden Evidence: [docs:...] [code:...] [tests:...] [task:...]")`
3. Hook blocks if any source missing

## Checklist

- [ ] Evidence included with every validate call, `evidence_kind` with every refute
- [ ] Golden evidence verified before promoting
- [ ] Reason cites all 4 sources
- [ ] Not promoting chunks with confidence < 0.5
