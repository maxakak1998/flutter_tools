# Module awareness review: impact, "module X changes, what else" (lens-impact, opus, 2026-12-10)

Verdict: precompute one module-impact file; contracts give names, imports give truth, co-change gives hidden links,
KG tags give rules and beads.

## Sources compared

- (a) contract.yaml edges: the only source that NAMES the interaction (M03 store_request step 22 <- M02,
  embed_request -> M04). It is intent and can drift. In the KG repo many edges are not imports: M01->M02 is HTTP,
  M09 hooks are shell calling the kg CLI, M06 talks through sync files.
- (b) Static import graph: the truth for "what breaks at compile time". TS: a regex scan of about 150 files takes
  under 100 ms. Dart: the upcoz gate (source_scan.dart + dart_arch_test) already builds Map<String,Set<String>>
  over 2317 files, but that run takes seconds. The KG must NOT re-parse Dart: the gate should write graph JSON as
  an artifact and the KG folds it to module level.
- (c) Co-change (src/links rarity-weighted history, sweep filter): catches couplings neither (a) nor (b) sees:
  tests, CLAUDE.md, generated code, sync format. Noisy and slow per file (git_timeout 2000 ms). Use it only at
  module-pair level, precomputed, top 2-3.
- (d) KG: rules, decisions and open beads per module. This is the "why", and the actual value for an agent.

Best answer = (b) for the dependent set + (a) to name contracts/steps + (d) for rules/beads + (c) as an "often also
changes" hint. No single source is enough.

## Where to compute

- A precomputed `.knowledge-graph/cache/module-impact.json`, built by a new `kg modules build`, run at
  post-commit/CI and when module.yaml, contract.yaml or the graph artifact changes; keyed by a hash of those inputs
  plus HEAD.
- Content per module: owners, reverse import deps (module + file count), contract in/out edges, top co-change
  modules, counts of rules/decisions/open beads.
- The hook (extend the goal pre-edit PreToolUse) does only: path -> module via mapPaths + a JSON read. No daemon,
  no git. Fail open.
- Inject once per module per session (actor-keyed markers), not on every edit.

## What the agent sees (at most 6 lines)

    Module M03 Knowledge tools - docs/architect/M03-knowledge-tools/contract.yaml
    Imported by: M02 (3 files), M10 (1)
    Contract: in M02.store_request s22; out M04.embed_request s23, M07 save s25
    Often changes with: M07 storage, CLAUDE.md
    KG: 2 rules, 1 decision (kg query --module M03); open beads: knowle-xxx
    Drift: imports M05, no contract edge

For an unowned file: "unowned: add to a module's owns".

## Drift gate (new: archdocs leaves import rules to "a project test")

- Import edge X->Y with no contract edge either way = undeclared dependency.
- Contract edge with no import path = stale, OR a non-import transport. This needs a
  `transport: import|rpc|cli|file` field on contract edges (or a per-system default); otherwise HTTP/CLI edges give
  false positives.
- Ratchet it like the upcoz gate (baseline, then retire). Run it in `archdocs check` with a project reader, the
  same pattern as assets/readers/dart-drift.mjs.

## Module as a first-class node?

Not a new node table yet.
- Beads: DERIVE, do not store: modules = mapPaths(beadFiles(ref)), from W2 Refs-commit files, at query time.
- Rules/decisions: a `module:M03` tag at write time, from the anchored bead's modules or the files touched. Tags
  already sync, so no KG_FORMAT raise. Store the id, never the name.
- Then add a knowledge_query / issue_list `module` filter.

A node table and edges only if scoping by tag proves too weak. "Must declare its module": derive it from the path,
nudge only when an edit leaves the bead's module set.

## Risks

1. Contract edges are not import edges here (HTTP, CLI, sync files). Without a transport kind, the drift gate floods
   with false positives and gets ignored or disabled.
2. Stale or noisy injection: if the cache lags a refactor or owns-glob change, the agent sees the wrong module. If it
   fires every edit, it burns context. Upcoz has no module docs yet, so there it is empty until owns covers 2317
   files.
