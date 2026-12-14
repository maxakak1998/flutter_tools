# Module awareness review: enforcement and agent experience (lens-enforcement, opus, 2026-12-10)

Verdict: option 2-lite. Declaration per actor (subagents inherit), warn first and block later, one combined
pre-edit hook, never block unowned files, the real check at diff time.

## Facts

Edit/Write already runs 3 hooks: the consult gate (blocks; its marker clears after EVERY edit, so a kg query is
needed per edit), goal pre-edit (injects the goal), and clear-after-edit. Edits made from Bash (sed -i, cat >)
bypass all of them. upcoz lib/ has 0 module docs, so today every app file is unowned.

## Options

1. Auto-inject, no declaration: no extra calls. About 200-400 tokens per edit if the module card is printed every
   time. Agents tune out text that repeats (the goal re-inject once put 130 copies in one session). Nothing to
   game, but nothing changes behaviour either; it is information, not a commitment. It is only worth it if printed
   once per actor per module (a ledger like the goal's .injected).
2. Declare + block outside: 1 extra call per task, plus 1 per widening. Checking an edit costs about 0 tokens
   (mapPaths). Gaming: declare everything, or widen on every block, so the block becomes ceremony. False blocks: a
   3-module bugfix (fine: widen with a reason), and tests, codegen (codegen_loader.dart, *.g.dart), translations,
   pubspec/Makefile, which need a shared list or owns globs that cover tests. Subagents: their hooks carry the
   lead's session_id plus an agent_id. Blocking a builder for having no declaration wastes its turn, so it must
   INHERIT the lead's declaration (actor -> root via rootOf) and may narrow it. Unlike the goal, a module must NOT
   be root-only: a builder in M05 while the lead is in M03 is valid.
3. Plus block unowned: upcoz is fully blocked on day 1, and every new file is blocked until someone edits
   module.yaml. Rejected. Owns coverage belongs in an architect-docs CI check, not at edit time.

## Design

- Declare: state_set_context {current_issue, modules: ["M03"], modules_reason?}. Keyed per actor; falls back to
  the root's declaration; copied to the bead so the PR flow sees it. More than 3 modules, or "*", needs a reason.
- PreToolUse Edit|Write|MultiEdit|NotebookEdit: ONE command `kg pre-edit` replaces the consult gate and goal
  pre-edit. Order: exempt path -> module check -> consult check -> allow. Every failing check goes into one block.
  - a) declared module, first edit in it: allow plus a module card once (about 250 tokens): id, name, does_not,
    ripple out/in with contract steps, decisions folder.
  - b) another module: exit 2 with a ready state_set_context call that widens the modules with a reason.
  - c) no declaration: block with the ready call for the file's module (once per task).
  - d) unowned or shared path: allow, plus 1 line logged to activity.log (a coverage report).
- Consult rule: make the marker last per module, not per edit.
- Escape hatches: setting modules.gate: off|warn|block (default warn until owns coverage >= 90%), a shared_paths
  list, and allow when the module index is unreadable.
- Diff time: kg pr lint maps the diff with mapPaths and flags touched modules that were never declared, plus every
  "*". This also catches Bash-made edits.
- SessionStart/prime: print the declared modules next to the goal.

## Risks

1. No modules exist in upcoz lib/. Cutting 48 features into modules badly turns every block into a false positive.
2. The declaration becomes ceremony: agents widen it whenever blocked (or edit through Bash). The value is the
   ripple card plus the diff-time comparison, not the deny.
