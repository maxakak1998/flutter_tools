---
name: sync-docs
description: Audit and fix consistency between code, docs/, and the area rules after any code change. Use after modifying source files in the knowledge-graph project — adding/deleting files, changing tool parameters, updating config defaults, modifying architecture, changing CLI commands, or altering schemas. Triggers on keywords like "sync docs", "update docs", "docs consistency", or after completing a code change that may have left documentation stale.
---

# Sync Docs

Audit docs/ and the area rules in `.claude/rules/` against the codebase. `CLAUDE.md` is loaded into every session and is capped at 30,000 characters (`scripts/claude-md-size-test.ts`): new detail goes to `docs/` or the area rule, never to CLAUDE.md. The code is always the source of truth — update docs to match code, never the reverse.

## Workflow

### 1. Identify what changed

Determine which code files were modified. Use `git diff` or review the recent work.

### 2. Look up affected docs

Read [references/doc-map.md](references/doc-map.md) — the **Change-to-File Matrix** maps each code change type to the doc files that need updating.

Example: deleting a source file affects `docs/key-files.md` (and CLAUDE.md Component Overview if it names the file) and possibly docs/architecture.md and docs/mcp-server.md.

### 3. Run per-file checks

For each affected doc file, use the **Per-File Consistency Checks** section in [references/doc-map.md](references/doc-map.md). It lists exactly what to verify and where the source of truth lives.

### 4. Fix drift

Apply precise edits — don't rewrite entire sections for a one-word fix.

### 5. Verify build

Run `npm run build` to confirm no TypeScript errors were introduced.

## Quick Reference: Common Changes

| You did this | Update these (never add detail to CLAUDE.md) |
|---|---|
| Added/deleted a `src/*.ts` file | `docs/key-files.md`; CLAUDE.md Component Overview only for a primary module, one line |
| Changed a config default | `docs/architecture.md` Config + Constraints sections |
| Added/removed a tool | `docs/tools.md`, `docs/tool-handlers.md`, `docs/architecture.md` Constraints |
| Changed search scoring | `docs/engine.md`, `docs/claude-interaction.md` Query flow, `docs/architecture.md` Constraints |
| Changed CLI command/flag | `docs/cli.md` (the `change` rows: `.claude/rules/pr-flow.md`), `docs/mcp-server.md` CLI section, `cli.ts` help text |
| Changed architecture flow | `docs/claude-interaction.md` diagrams, `docs/architecture.md`; CLAUDE.md overview only if the one-screen picture changes |
| Changed schema/relations | `docs/storage.md`, `docs/metadata.md`, `docs/architecture.md` Constraints |
| Added/changed a test | `docs/testing.md` (one command per file) |
| Changed an area (change flow, sync, sessions and goals, daemon and client, links and consult push, artifacts and install) | that area's `.claude/rules/<area>.md` |

## Checklist

Copy into commit message or PR after completing sync:

```
Docs sync:
[ ] `docs/key-files.md` matches src/ files
[ ] CLAUDE.md is still within 30,000 characters (`npx tsx scripts/claude-md-size-test.ts`)
[ ] System Constraints values match code (`docs/architecture.md`)
[ ] Component Overview (CLAUDE.md) matches src/ modules
[ ] Architecture diagrams match code flow
[ ] Tool docs match registered tools (count, params, returns)
[ ] Config defaults match config.ts
[ ] Schema docs match kuzu.ts + types.ts
[ ] Metadata docs match zod schemas
[ ] CLI docs (`docs/cli.md`) match cli.ts
```
