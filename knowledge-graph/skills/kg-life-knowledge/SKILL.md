---
name: kg-life-knowledge
description: "Use when a fix took several attempts, a tool surprised you, or a review finding names a gap; before life_store or life_feedback. Gives tags, scoring and when a learning becomes a skill."
---

# Life Knowledge — Operational Learnings

## Workflow

1. `life_store` — store with at least 1 `life:*` tag
2. Next similar situation → apply the stored fix
3. `life_feedback(id, "success")` if it works
4. `life_feedback(id, "failure")` if it doesn't

## Score Lifecycle

```
Score 5 (new) ──[+1 per success]──> Score 10 (skill-eligible)
Score 5 (new) ──[-1 per failure]──> Score 0 (hidden, purge after 14d)
Score 0 (hidden) ──[+1 success]──> Score 1 (revived)
```

## Skill Promotion

When a domain has 10+ entries at score 10:
```
life_draft_skill({ domain: "flutter-testing" })
→ generates draft SKILL.md for review
```

## Tag Selection

| Situation | Tag |
|-----------|-----|
| Surprising behavior | `life:gotcha` |
| Useful pattern | `life:pattern` |
| Common mistake | `life:anti-pattern` |
| Framework bypass | `life:workaround` |
| Tool constraint | `life:tool-limitation` |

## Checklist

- [ ] At least 1 `life:*` tag
- [ ] Content describes the fix, not just the error
- [ ] Domain matches grouping for future skill promotion
- [ ] Gave feedback after applying
