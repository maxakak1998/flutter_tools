---
paths:
  - "src/module-awareness.ts"
  - "src/bead-modules.ts"
  - "src/pr/modules.ts"
  - "scripts/module-*"
  - "scripts/issue-modules-test.ts"
---

# Module awareness (Epic knowle-nwzd3t9, KG side)

Before an Edit or Write the agent sees which architecture module owns the file and whether its bead named that module. The module comes from the file's path through the `owns` patterns of the architecture docs (`mapPaths`, `src/pr/modules.ts`), never from what an agent says. Nothing is ever blocked. The upcoz module map, the architect-docs map stage and the upcoz gate ownership rules (spec `docs/superpowers/specs/2026-12-10-kg-module-awareness-design.md` sections 3.1 to 3.3) and slice 2 (module impact file, change lint flag, drift check) are not built here.

- **Module reader.** `readModules` keeps `id`, `name`, `owns`, `purpose` and `responsibilities.does_not` of every `M<digits>*/module.yaml` under the docs folders (`docs/<x>/` holding an `arch-kit.yaml`, or `pr.grounding.architect_docs`). No YAML dependency: it reads the form the architect-docs generator writes. `moduleYamlFiles` lists the files.
- **A bead's modules** (`src/bead-modules.ts`, `src/tools/issue.ts`). Tags `module:<ID>` (upper case, `M<digits>`), so they sync with the chunk and add no field. `issue_create {modules}` and `issue_update {modules, modules_reason}`; `issue_update` replaces the set. Adding a module to a bead that already names some is a widening: `modules_reason` is required (refused with `modules_reason is missing`), and the line `Modules widened on <YYYY-MM-DD> to <ids>: <reason>` is appended to the description (re-embedded, version raised once). Naming the first modules and narrowing need no reason. A bad id is refused before anything is written. `issue_show` returns `issue.modules`; `issue_list {module}` filters by one id and every listed bead carries `modules`. `issue_update` returns `modules`. Test: `scripts/issue-modules-test.ts`.
- **The lines before an edit** (`moduleLines`, called by `kg goal pre-edit` after the goal, step and no-packet lines and before the KG push). From `edit.project` (the worktree's folder when the edit is in one), no daemon call, no git call:
  - the **card** (at most five lines: `Module <id> <name>`, `Purpose`, `Does not`, `Contract`, `Decisions`) the first time an actor edits in a module; a path owned by two modules shows both;
  - the **scope line** `<file> is in <id> <name>; bead <ref> names <ids>. If the fix spans <id>: issue_update {issue_ref, modules: [...], modules_reason: "..."}` on every edit in a module the anchored bead does not name;
  - the **offer line** `Bead <ref> names no modules yet; <file> is in <id> <name>. To record it: issue_update {issue_ref, modules: [<id>]}` once per bead per actor when the bead names none;
  - nothing for a file no module owns (a `!` pattern excludes), a project with no docs folder, a file outside the project, an unreadable module file (the whole module part is silent, the hook still exits 0), or a bead that is closed or absent from the sync folder (card only).
  The anchored bead is the bead family of the actor's step marker (`readStepMarker`), else the goal's bead; with neither, only the card shows. Its tags are read from its file in `sync/chunks` (`readBeadsFromSync`, `SyncBead.tags`).
- **Records in the hook marks folder.** `kg-modules-seen-<session_id>[-<agent_id>]` holds `{modules, offered}` per actor (the card once per actor per module, the offer once per bead per actor); `kg-modules-index-<hash of the work folder>` caches the module index under a key of every module.yaml's path, size and mtime, so module files are read again only when one changes. `kg-session-end-cleanup.sh` removes the seen record at SubagentStop, SessionEnd, SessionStart startup and resume, and at compact (the card shows again, the agent no longer holds it). `KG_FORMAT` 16.
- **Setting** `modules.pre_edit` (layers: user, shared, local, env; the `modules` section is read by `src/pr/settings.ts`): `off` shows nothing (also no prime line), `card` cards only, `warn` (default; any other value) cards, scope lines and offers.
- **`kg prime`** prints the `Module:` item `<ref>: <id> <name>, ...` of its start block when the bead the session works on (the anchor's bead family, else the goal's bead) names modules; an id the map does not hold shows alone (`primeModulesLine`).
- Tests: `scripts/module-awareness-test.ts` (reader, card, lines, setting, index cache, cleanup), `scripts/module-prime-test.ts`, `scripts/issue-modules-test.ts`.
