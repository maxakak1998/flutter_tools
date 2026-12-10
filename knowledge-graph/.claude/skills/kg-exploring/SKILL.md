---
name: kg-exploring
description: "Use when about to act on KG lookup results: before editing a domain with stored rules, after compaction, when results disagree. Gives trust order, lifecycle and filters."
---

# Exploring Knowledge

## Workflow

1. `knowledge_list` — overview of domains, categories, lifecycle counts
2. `knowledge_query("relevant topic")` — semantic deep search
3. Read returned chunks — follow auto-links for related context
4. Check confidence + lifecycle to gauge trustworthiness

## Trust Assessment

| Lifecycle | Trust | Action |
|-----------|-------|--------|
| canonical | Very high | Use directly |
| promoted | High | Use, verify if critical |
| validated | Medium | Confirmed but not promoted |
| active | Default | Needs validation |
| hypothesis | Low | Interview user first |
| refuted | Untrusted | Skip |

## When results disagree

1. Prefer the higher lifecycle (canonical > promoted > validated > active > hypothesis), then the higher effective confidence, then the newer one.
2. Still unclear: ask the user which holds; do not pick silently.
3. Then record it: `knowledge_validate` with `action: refute` and evidence on the wrong one, `action: confirm` on the right one.

## Filter Tips

- `filters.domain` — narrow to specific area
- `filters.lifecycle` — show only promoted/validated
- `filters.min_confidence` — filter by effective (decayed) confidence
- `knowledge_query` excludes refuted by default

## Checklist

- [ ] `knowledge_list` to scan domains
- [ ] `knowledge_query` for specific topics
- [ ] Checked lifecycle: promoted > validated > active > hypothesis
- [ ] Checked confidence: >= 0.8 = trustworthy
