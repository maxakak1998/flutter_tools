---
name: kg-troubleshooting
description: "Use when a knowledge-graph tool returns an error or a KG hook blocks a tool call. Gives cause and fix per error class."
---

# KG Troubleshooting

## Symptom → Fix

| Error | Cause | Fix |
|-------|-------|-----|
| `ECONNREFUSED` / `fetch failed` | Daemon down | `kg doctor` → `kg serve` |
| `no .knowledge-graph` | Not initialized | `kg init` |
| `ollama` / `bge-m3` | Ollama offline | `ollama serve` → `ollama pull bge-m3` |
| `lock` / `busy` | DB locked | `kg stop` → `kg serve` |
| `Cannot delete without reason` | Lifecycle guard | Add `reason` field |
| `BLOCKED: source/category` | Hook enforcement | Fix per kg-storing skill |
| `BLOCKED: evidence required` | Validate hook | Add `evidence` field |
| `BLOCKED: Golden evidence` | Promote hook | Cite all 4 sources |
| `Cannot link across layers` | Cross-layer guard | Both chunks same layer |
| `Not an operational chunk` | Layer mismatch | `life_feedback` only for operational |
| `commit: <branch> has no packet` / `commit: fill the Epic, output contract and task file first` | The change gate hook judges `git commit` where the work loop is installed | Open the packet (`kg change new <slug> --bead <ref>`), fill the three files, run `kg change lint`; KG-data-only commits always pass |
| `commit: <branch> has no packet` for a commit of documents only | The commit gate lets only KG data and the files `kg init` installs through | Open a short packet (`kg change new <slug> --bead <ref> --short`), or the person commits it outside Claude Code |

## Error codes (every KG tool answers `{ok:false, error:{code, retryable, hint}}`)

| `code` | Retry? | Fix |
|---|---|---|
| `daemon_unreachable` | yes | The daemon died or is restarting; the client already retried once. Retry; if it repeats, `kg doctor`, then `kg serve` |
| `version_conflict` | yes | Someone changed it first (`expected_version`): read it again, then retry with the new version |
| `ollama_failed` | yes | Embedding backend down: `ollama serve`, `ollama pull bge-m3` (after a brew upgrade: `brew services restart ollama`) |
| `not_found` | no | The id or ref does not exist: check it with `knowledge_list` / `issue_list` |
| `validation` | no | A wrong or missing argument, or a guard (reason, evidence, layer): read the message, fix the call |
| `internal` | no | Unexpected: do not retry blindly; read `.knowledge-graph/logs/daemon.log` |

An error whose text is not this envelope comes from the parameter schema: fix the parameter types.

## Health Check

Run `kg doctor` — checks Node, config, Ollama, model, DB, hooks, life tools, skills.

## Common Scenarios

**Empty results**: Check chunks exist (`knowledge_list`), check domain matches, check lifecycle filters.

**Daemon dies**: Check idle timeout (300s default), port conflicts (`kg serve:PORT`), logs (`.knowledge-graph/logs/`).

**Hooks blocking**: Read the error message — it explains exactly what to fix.
