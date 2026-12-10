# Module awareness: every agent knows which architecture module it edits

Date: 2026-12-10. Status: design, owner chose option A (decision 9eb06132); this document awaits owner review.
Bead: knowle-nwzd3t9.

## 1. Requirement

The owner: every agent must know which architecture module the code it touches belongs to, how that module is
built, and how a change there ripples into other modules, so that fixing, upgrading and debugging happen with a
clear place in the architecture. No agent edits "all over the place": the work must be declared against modules.

Four opus reviews (enforcement, coverage, impact, skeptic) agreed on:

1. The module is derived from the file path (`owns` globs of architect-docs `module.yaml`, matched by
   `src/pr/modules.ts` `mapPaths`). An agent's claim alone adds no information and is cheap to fake.
2. No edit is blocked for an unowned file.
3. A module card is shown once per actor per module, never on every edit.
4. The binding check is on the diff (PR flow), which also sees edits made through Bash and by people.

Option A, chosen by the owner: the declaration lives on the bead. A bead names its modules once; an edit outside
them warns with a ready call to widen the scope (a reason is required); the PR lint flags touched modules the bead
never named. Rejected: B (block edits; agents widen whenever blocked, so the block becomes ceremony) and C (5 to 8
areas only; most of lib/ stays unmapped).

## 2. Facts the design rests on

| Fact | Source |
|---|---|
| `mapPaths(modules, paths)` maps paths to modules in milliseconds; used today by the PR flow and `kg links` | `src/pr/modules.ts`, `src/links/related.ts` |
| architect-docs O1 (every owns glob matches, no file owned twice) and O2 (every included file owned by exactly one module) exist, opt-in through `check.ownership` in `arch-kit.yaml` | `~/.claude/skills/architect-docs/SKILL.md`; upcoz `docs/architect-gate/arch-kit.yaml` uses it |
| The core gates reject a module that has only `owns`: G5 needs sequence, state, flow and data diagrams, D1 a decision, C2 two-sided contract steps | architect-docs checker; coverage review |
| upcoz `lib/` has 2317 Dart files and no module docs; 48 feature folders (race_detail 141 files, 9 features with 8 or fewer); `docs/feature-inventory.csv` groups them into about 11 product areas; `lib/shared/*` is already cut by the same contexts | coverage review |
| upcoz `make arch` already builds the Dart import graph | `test/unit/architecture/gate/` |
| Bead tags sync with the chunk, so a `module:<id>` tag needs no `KG_FORMAT` raise | KG sync rules |
| Hook markers are keyed per actor (session_id + agent_id) since F2 of the concurrency work | commit 335fce5 |

## 3. Slice 1 (build first, about 2 agent-days)

### 3.1 Map stage in architect-docs

A module whose `status` is `PROPOSED` and whose `module.yaml` sets `stage: map` is valid with `id`, `name`,
`purpose`, `responsibilities.does` / `does_not` and `owns` only. The checker skips G5, D1 and C2 for it and still
runs C1, C6, O1 and O2. `stage: map` with `status` other than `PROPOSED` is an error, so a built module cannot hide
from the full gates. The skill lives in `~/.claude/skills/architect-docs` (not a git repository): the change ships
with a checker test in its `scripts/test/`.

### 3.2 upcoz module map (about 18 modules)

A one-off script drafts `docs/architect-app/` (a new architect-docs folder; `arch-kit.yaml` with
`check.ownership`) from the feature folders, `lib/shared/*`, `lib/core/services/*` and `docs/feature-inventory.csv`.
Folder-level globs only (`lib/features/login/**`), so moves inside a feature never break the map.

Draft grouping (the owner confirms or changes it once, about 1 to 2 hours):

| Area | Modules |
|---|---|
| Product | Sports, Racing, Betslip and betting, My bets, Wallet (deposit, withdraw, transactions), Auth and onboarding, Responsible gambling, Account and settings, Promotions and games, Home and shell |
| Platform | App platform (popup, shorebird, geo, app update), API client, Realtime sockets, Routing and DI boot, Errors and logging, Analytics and marketing SDKs, UI kit (`lib/commons`) |

`ownership.exclude`: `**/*.g.dart`, `**/*.freezed.dart`, `lib/generated/**`, `lib/main*.dart`, the app-wide
barrel files. Tests are not owned; a test maps to the owner of the mirrored `lib/` path. Native `ios/`,
`android/` and `assets/translations/` stay outside slice 1.

### 3.3 O1/O2 in `make gate`

`make gate` runs `archdocs check --root docs/architect-app`. A new feature folder or service folder that no module
owns fails O2: that is the moment the author, person or agent, places the code in a module. This is the one hard
gate of slice 1 and it sits in the repository, not in a hook (D12).

### 3.4 The bead names its modules

- `issue_create` and `issue_update` accept `modules: string[]` (module ids, e.g. `["M03"]`), stored as tags
  `module:M03` on the bead. No new column, no format raise.
- `issue_show` returns `modules`; `issue_list` accepts a `module` filter.
- Widening needs a reason: `issue_update {issue_ref, modules, modules_reason}`; the reason is appended to the bead
  description with the date, so the scope change stays visible.

### 3.5 Module card and scope warning before an edit

A generated PreToolUse hook on `Edit|Write|MultiEdit|NotebookEdit` runs `kg modules pre-edit` (no daemon call, no
git): it reads the module index (all `module.yaml` files of the project's architect-docs folders, cached by mtime)
and the anchored bead's `module:*` tags from the sync folder.

| Situation | Output (additionalContext, never exit 2) |
|---|---|
| First edit of this actor in module M | Card, at most 6 lines: id, name, purpose, does_not, path of `contract.yaml`, decisions folder |
| Module M not in the anchored bead's modules | One line: `<file> is in M07 Sync; bead knowle-x names M03. If the fix spans M07: issue_update {issue_ref: "knowle-x", modules: ["M03","M07"], modules_reason: "..."}` |
| Anchored bead names no modules yet | One line with the ready `issue_update` call for the file's module (once per bead per actor) |
| No anchored bead | Card only |
| File owned by no module, or no architect-docs folder | Nothing |

The "seen" ledger is a marker keyed by `kg_marker_key` (`kg-modules-seen-<key>`), removed with the other markers.
Setting `modules.pre_edit: off | card | warn` (default `warn`) lets a project turn it down.

`kg prime` prints the anchored bead's modules next to the goal.

### 3.6 Verification of slice 1

- Checker test: a map-stage module passes with owns only; `stage: map` on a BUILT module fails.
- upcoz: `archdocs check --root docs/architect-app` green, O2 green, and a new empty feature folder with one file
  fails O2.
- KG `scripts/modules-pre-edit-test.ts`: card once per actor, warning outside the bead's modules, ready call when
  the bead has none, silence for unowned files, two actors (lead and subagent) each get their own card.
- Measure for one week after deploy (from git and `activity.log`): share of beads whose commits touch modules the
  bead does not name, before and after; how often an agent widens a bead's modules.

## 4. Slice 2 (after slice 1 is measured)

1. `kg modules build` writes `.knowledge-graph/cache/module-impact.json`, keyed by a hash of the module files, the
   graph artifact and HEAD: per module, reverse import dependencies (module and file count, from an import-graph
   JSON the project supplies; for upcoz the `make arch` gate writes it, the KG never parses Dart), contract edges,
   top co-change modules (rarity-weighted history from `src/links`), counts of rules, decisions and open beads
   tagged `module:<id>`. The card gains `Imported by`, `Contract` and `Often changes with` lines.
2. The PR lint (`kg pr lint`) maps the diff with `mapPaths` and flags touched modules that the bead does not name.
3. Drift gate: an import edge between two modules with no contract edge, or a contract edge with no import path,
   ratcheted like the upcoz gate. Contract edges gain `transport: import | rpc | cli | file` so HTTP, CLI and file
   edges are not reported as missing imports.
4. Full contracts for the two busiest areas first: Betslip and betting, Racing.

## 5. Not in scope

Blocking an edit; a declaration per edit; a new node table for modules (tags first); parsing Dart in the KG; a
generic module engine (D17); host or CI calls from the KG (D12).

## 6. Open questions for the owner

1. **Who owns the cross-cutting folders** `lib/shared/*`, `lib/core/services/*`, `lib/commons/widgets`?
   Recommended: each `lib/shared/<context>` and each `core/services/<service>` goes to its context module (betslip
   services to Betslip and betting); `lib/commons` is the UI kit module. Ruled once, recorded as a decision.
2. **Folder name for the app map**: `docs/architect-app/` beside `architect-gate` and `architect-gitflow`?
   Recommended: yes.
