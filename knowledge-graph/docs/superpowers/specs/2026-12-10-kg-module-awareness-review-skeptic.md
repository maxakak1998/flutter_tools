# Module awareness review: skeptic (lens-skeptic, opus, 2026-12-10)

Verdict: BUILD SMALLER. Derive the module, do not make agents declare it; no new block.

## 1. What problem?

The idea bundles three problems and solves none of them directly: (a) wrong place: an agent edits code outside the
area it should touch; (b) side effects it cannot see: callers and other features; (c) scope a reviewer cannot see.
A declaration is only a CLAIM. The file path already tells us the module, so a declared module adds no
information. It only becomes a mismatch check, and agents will learn to satisfy it, e.g. declaring "lib/core" or
several modules to get past a block. Ceremony an agent can satisfy without thinking teaches it to satisfy ceremony.

## 2. What already covers it

- `make arch` (hard gate, baseline retired) already enforces layer and dependency direction.
- Path-scoped `.claude/rules/` plus area skills already push the right context by path. Only 2 rules exist in
  upcoz, so that is the cheap lever no one has used yet.
- src/pr/modules.ts `mapPaths` already maps paths to module.yaml owns globs (PR flow, spec 11.1).
- Bead `Files of` / issue_related already show what a past change touched.
- Ripple = the import graph. A machine can compute it; a hand-written map cannot keep it current.

## 3. Where it fails

- No map exists: lib/ has 48 features plus core/commons/shared and no docs/architect. Writing 50+ module.yaml and
  contract.yaml files to the architect-docs standard is weeks of work, and they go stale when a feature moves.
- Pre-edit text is already crowded: consult gate + goal + anti-drift reminder on every edit. A third block gets
  skimmed. Agents already game the consult gate with a minimal `kg query`.
- Cross-cutting changes (DI registration, routes, translations, api_routes.json, generated code) span many modules
  by design, so a declaration either blocks valid work or gets declared broadly.
- Subagents and teammates would each need their own declaration. A person editing by hand bypasses every hook, so
  the only enforcement that also covers people is CI.
- D12 rules out enforcing it from a host or CI bot. Any check has to live in the repo.

## 4. Minimum viable version (about 2-3 days)

- (a) Module docs for the 5-8 riskiest areas only: betslip, sockets, auth/init, deposit/withdraw, core services.
  Each gets owns globs and a 5-line "if you change X, check Y" note. Rationale in KG chunks (CONSTRAINS edges).
- (b) In the existing pre-edit hook, DERIVE the module from the edited path with mapPaths. Print ONE line the first
  time an actor enters a module. Nothing on later edits in the same module, nothing for unowned paths. Never block.
- (c) Print the same derived module list in kg pr packets and commit trailers.
- (d) An archdocs check fails when a mapped module's owns globs match no files.

## 5. Measure after 1 week

- Share of sessions that edited 2+ modules not named in their bead or goal (baseline from last week's commits).
- `make arch` / review rejections that cite a wrong layer or module.
- How often an agent Reads the contract file after seeing the line.

If the cross-module rate and the rejection count do not move, do not extend the map.

Cut: mandatory declaration, any blocking, full lib/ coverage, hand-written ripple maps.
