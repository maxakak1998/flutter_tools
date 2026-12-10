# Team readiness sub-project 4 (shared project artifacts) + workflow-tools W0 Implementation Plan: index

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One installer puts every KG artifact a teammate needs into the project in a committed, discoverable form: `kg init` creates the project or, re-run, catches it up; it installs the protocol rule `.claude/rules/knowledge-graph.md`, the 8 KG skills flat at `.claude/skills/<name>/SKILL.md`, the hook scripts (with the `kg-run.sh` wrapper) and their registrations in the shared `.claude/settings.json`, records what it installed in `.knowledge-graph/installed.json`, never overwrites a person's edit without `--overwrite`, and `kg doctor` reports each artifact as ok / stale / modified / missing. W0 ships the content: the rule "kg protocol v1", the 8 skill descriptions and bodies written by moment, and `kg prime` without its static rules once the rule is installed.

**Architecture:** A new module `src/artifacts.ts` is the installer: it reads `artifacts.json` from the package root of the running build (the folder above `dist/`; `KG_ARTIFACTS_DIR` overrides it in tests), versions every target by the first 12 hex of the sha256 of its content, generates the hook scripts by running `scripts/setup-hooks.sh` into a temporary folder (the script itself is unchanged except for one new generated file, `kg-run.sh`), rewrites every `kg <args>` registration to `"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh <args>`, merges the KG registrations into `.claude/settings.json` and moves them out of `.claude/settings.local.json`. `src/cli.ts` wires it into `kg init` (create or catch up, `--overwrite`, the `$HOME` refusal), `kg setup-hooks` (shared by default, `--local` = today's script), `kg setup-skills`, `kg remove-skills` and `kg doctor`, and trims `kg prime` when the rule file exists. The content (rule, skills, the real `artifacts.json`) is data under `rules/`, `skills/` and the repository root. `ARTIFACTS_HASH` in `src/version.ts` pins the shipped artifact set to `KG_FORMAT` (R9).

**Tech Stack:** Node.js >= 18, TypeScript (NodeNext ESM, `.js` import suffixes), bash + jq (generated hooks), git; tests as `scripts/*-test.ts` run with `npx tsx`, temp folders only, `HOME` and `KG_SESSIONS_DIR` pointed at temp folders, a temp `kg` shim (`node <repo>/dist/cli.js`) where a hook must find `kg`.

**Source of truth:** `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` (cited "spec N.N"): 2.2, 7.1, R9 in 5.2, 8.3 parts A, B, C, E, F, 9 item 4, 10 (O1, O11-O13, O16), 11; its round-1 rulings `2026-12-09-kg-team-readiness-review-round1.md` (TR-5, TR-6, TR-7 win over the text). `docs/superpowers/specs/2026-12-09-kg-workflow-tools-design.md` (cited "wt N.N") 3A.1-3A.4, 8 (W0 rows), 9 (`protocol-test`), 10 (W0 row), 11.10-11.13; rulings `2026-12-09-kg-workflow-tools-review-round1.md` (WT-3, WT-8, WT-9). Previous steps: `docs/superpowers/plans/2026-12-09-team-readiness-tr{1,2,3}.md` (built in `1029bdc`, `3bc65f2`, `2cffd32`).

**Not in this plan:** TR5 (install command, `install.sh`, README, spec 8.3 parts D and G, `kg serve` without a project), TR6 (acceptance), W2-W4. `install.sh` is not edited (decision 1).

**Lead addition (in scope):** `kg init` refuses to create a project in `$HOME` itself unless `--force`, with a one-line reason (decision 10).

---

## The three parts

| Part | File | Tasks | What it delivers alone |
|---|---|---|---|
| a | `2026-12-09-team-readiness-tr4-a.md` | A1, A2, A3 | `src/artifacts.ts`: the artifact list reader, versions, states, the hook generation, the settings merge, `installed.json`, the legacy cleanup, `installArtifacts` and `inspectProject` (A1, A2); `ARTIFACTS_HASH` (A3). Test `scripts/artifacts-test.ts`. |
| b | `2026-12-09-team-readiness-tr4-b.md` | B1, B2, B3, B4, B5 | `kg-run.sh` and `remove-hooks.sh` for both settings files (B1); the CLI: `kg init` as installer and catch-up, `$HOME` refusal, `--overwrite`, `kg setup-hooks [--local]`, `kg setup-skills`, `kg remove-skills` (B2); `kg doctor` states (B3); `kg prime` trimmed when the rule is installed (B4, W0); spec 8.3 parts A, B, C, E, F plus H in `scripts/team-onboarding-test.ts` (B1-B5). |
| c | `2026-12-09-team-readiness-tr4-c.md` | C1, C2, C3, C4, C5 | `rules/knowledge-graph.md` v1 and the first `artifacts.json` (C1); the 8 skills' descriptions and bodies (C2); the `previous` hashes and the final `artifacts.json` (C3); `scripts/protocol-test.ts` (C1-C3); the upcoz-mobile check on a `/tmp` clone (C4); docs through `sync-docs`, spec amendments, archdocs owners (C5). |

**Prerequisite:** HEAD `2cffd32` (TR3 built). Working tree: only `.claude/`, `.knowledge-graph/` and `../.gitignore` noise is uncommitted.

## Parallel lanes and builders

Tasks in one lane run in order; the "Waits for" column is binding. Lanes coordinate ONLY through marker files `/tmp/kg-tr4/<TASK>.done` (`mkdir -p /tmp/kg-tr4` first; a task touches its marker as its last step, after its done check passed). A wait is a foreground loop with no `exit` inside, for example `until [ -f /tmp/kg-tr4/A2.done ] && [ -f /tmp/kg-tr4/C1.done ]; do sleep 30; done` (repeat the Bash call when it times out). Every file has one owner (table below).

| Lane | Tasks, in order | Builder | Waits for |
|---|---|---|---|
| installer | A1 -> A2 -> A3 | a1 (sonnet, effort medium) | A2 step 3 (run artifacts-test Part B): `B1.done`; A3: `B1.done`, `C3.done` |
| cli | B1 -> B2 -> B3 -> B4 -> B5 | b1 (sonnet, effort medium) | B2 step "implement": `A2.done`; B2 done check: `C1.done`; B4 done check: `C2.done`; B5: `A3.done` |
| content | C1 -> C2 -> C3 -> C4 -> C5 | c1 (sonnet, effort medium) | C3 step "reader check": `A1.done`; C4: `B5.done`; C5: `C4.done` (so every task is done) |

Critical path: A1 -> A2 -> B2 -> B3 -> B5 -> C4 -> C5; C1 -> C2 -> C3 -> A3 -> B5. Every lane writes its tests first, so all three start at once.

Every builder is spawned with `model: "sonnet"`, `effort: "medium"`, and its brief says: "Before writing code load the skill `andrej-karpathy-skills:karpathy-guidelines` (without a Skill tool, Read `~/.claude/plugins/cache/karpathy-skills/andrej-karpathy-skills/1.0.0/skills/karpathy-guidelines/SKILL.md`)."

**Artifact freeze.** After `A3.done` exists, `ARTIFACTS_HASH` pins `artifacts.json`, `rules/knowledge-graph.md`, the 8 `skills/*/SKILL.md` and `scripts/setup-hooks.sh`. A later task that must edit one of them (a bug found by B5 or C4) edits it, then re-runs A3 step 3 (recompute and set the constant) itself, and says so in its report.

### Who owns which file

| File | Owner (tasks) |
|---|---|
| `src/artifacts.ts` (new), `scripts/artifacts-test.ts` (new) | A1, A2 |
| `src/version.ts` (`ARTIFACTS_HASH` only) | A3 |
| `scripts/setup-hooks.sh`, `scripts/remove-hooks.sh` | B1 |
| `src/cli.ts` | B2, B3, B4 |
| `scripts/team-onboarding-test.ts` (new) | B1 (Part H), B2 (Parts A, F), B3 (Parts C, E1), B5 (Parts B, E2) |
| `scripts/project-root-test.ts` | B2: the ONE line of decision 11, nothing else |
| `rules/knowledge-graph.md` (new), `artifacts.json` (new), `skills/{knowledge-graph-guide,kg-storing,kg-exploring,kg-lifecycle,kg-life-knowledge,kg-session-state,kg-beads,kg-troubleshooting}/SKILL.md`, `scripts/protocol-test.ts` (new) | C1, C2, C3 |
| `CLAUDE.md`, `docs/*.md`, `docs/architect/**`, the two specs' amendment paragraphs | C5 |
| `skills/kg-pr-flow/SKILL.md`, `src/pr/**`, `install.sh`, `src/project.ts`, every other source file | nobody |
| Every pre-TR4 test (`workflow-hooks`, `project-root` except decision 11's line, `init-gitignore`, `sync-base`, `pr-setup`, `pr-skill`, `goal`, `links-*`, `sync-*`, `team-sync*`, ...) | nobody edits them; they must stay green. If one fails, the task that broke it fixes its own source, not the test. |

## Task list and done checks

| Task | What | Done when (exact check) |
|---|---|---|
| A1 | `src/artifacts.ts` pure part: `contentVersion`, `artifactsDir`, `readArtifactList`, `checkSkillTarget`, `artifactsHash`, `isKgCommand`, `toSharedCommand`, `normalizeKgCommand`, `kgTriples`, `registrationsVersion`, `stripKgRegistrations`, `mergeKgRegistrations`, `artifactState` | `npx tsx scripts/artifacts-test.ts A` prints `0 failed`; `npx tsc --noEmit -p .` exit 0 |
| A2 | `generateHooks`, `shippedTargets`, `readInstalled`/`writeInstalled`, `installArtifacts` (states, writes, local move, legacy cleanup, format refusal), `notManaged`, `inspectProject`, `formatInstallLine` | `npx tsx scripts/artifacts-test.ts` (A and B) `0 failed`; tsc exit 0 |
| A3 | `ARTIFACTS_HASH` in `src/version.ts` = `artifactsHash(<repo>)` | `node --input-type=module -e` check of part a prints `match`; tsc exit 0 |
| B1 | `kg-run.sh` generated by `setup-hooks.sh`; `remove-hooks.sh` cleans `.claude/settings.json` and `.claude/settings.local.json`, wrapper registrations and `kg-run.sh` | `npx tsx scripts/team-onboarding-test.ts H` `0 failed`; `npx tsx scripts/workflow-hooks-test.ts` exit 0 (after a locked build); `npx tsx scripts/project-root-test.ts B` exit 0 |
| B2 | CLI: `kg init` create-or-catch-up with artifacts, `$HOME` refusal, `--overwrite`; `kg setup-hooks [--local]`; `kg setup-skills`; `kg remove-skills`; help text; decision 11's line | locked build; `npx tsx scripts/team-onboarding-test.ts A` and `F` `0 failed`; `npx tsx scripts/sync-base-test.ts` exit 0; `npx tsx scripts/init-gitignore-test.ts` exit 0; `npx tsx scripts/pr-skill-test.ts` exit 0 |
| B3 | `kg doctor`: artifact states, "Hook registrations" line, notes; legacy lines read both settings files | locked build; `npx tsx scripts/team-onboarding-test.ts C` and `E1` `0 failed`; `npx tsx scripts/project-root-test.ts` exit 0; `npx tsx scripts/workflow-hooks-test.ts` exit 0; `npx tsx scripts/sync-base-test.ts E` exit 0 |
| B4 | `kg prime`: one-line headers and no short rules block when `.claude/rules/knowledge-graph.md` exists; the missing-rule line otherwise; flat skill paths in the prime texts | locked build; `npx tsx scripts/protocol-test.ts P` `0 failed`; `npx tsx scripts/goal-test.ts` exit 0; `npx tsx scripts/links-format-test.ts` exit 0 |
| B5 | spec 8.3 Part B (a clone with no `kg` on PATH) and Part E2 (`ARTIFACTS_HASH`, forgotten raise) | locked build; `npx tsx scripts/team-onboarding-test.ts` (all parts) `0 failed` |
| C1 | `rules/knowledge-graph.md` v1; first `artifacts.json` (rule, 8 skills flat, hooks); `protocol-test` Part R (rule and list) | `npx tsx scripts/protocol-test.ts R` `0 failed` |
| C2 | 8 descriptions and bodies (wt 3A.3, WT-9); `protocol-test` Part S (skills); Part P (prime) written, made green by B4 | `npx tsx scripts/protocol-test.ts S` and `R` `0 failed` |
| C3 | `previous` hashes in `artifacts.json`; `protocol-test` Part L (reader, `previous`) | `npx tsx scripts/protocol-test.ts R`, `S`, `L` each `0 failed`; the upcoz-mobile cross-check prints 8 `listed` |
| C4 | upcoz-mobile check on a `/tmp` clone (never the original) | the C4 checklist in part c all ticked; `/tmp/kg-tr4/clone-check.log` holds the outputs |
| C5 | `sync-docs` skill; spec amendments; archdocs owners | the C5 checklist in part c all ticked; the lead runs the final verification below |

## Final verification (the lead)

1. `bash /tmp/kg-suite.sh /tmp/kg-tr4-suite.log`: every line `exit=0` (it picks up the three new `scripts/*-test.ts` by itself; `regression-test` needs Ollama with bge-m3, as always), `archdocs:` line with 0 errors.
2. Read `/tmp/kg-tr4/clone-check.log` (C4): `kg init` in the upcoz-mobile clone printed `added .claude/rules/knowledge-graph.md`, 8 `added .claude/skills/<name>/SKILL.md`, 8 `removed legacy ...`, `not managed: .claude/skills/knowledge-graph/SKILL.md ...`, the moved-registrations line and the manifest line; the clone's `kg doctor` shows `Rule: ok`, `Skills: 8/8 installed`, `Hooks: N/N scripts installed`, `Hook registrations: ok, shared`; a second `kg init` printed only `unchanged` lines plus notes and changed no file.
3. Deploy in this repository (allowed for the lead): `bash install.sh`, then `kg init` in `knowledge-graph/`; check `kg doctor`; commit `.claude/settings.json`, `.claude/settings.local.json` (tracked here, its KG registrations moved out), `.claude/hooks/`, `.claude/rules/knowledge-graph.md`, `.claude/skills/<the 8>/`, `.knowledge-graph/installed.json` with the TR4 commit or right after it. Then start a NEW Claude session in `knowledge-graph/` and check: `Skill("kg-session-state")` loads; the `SessionStart` context shows `# Knowledge Graph active (protocol: .claude/rules/knowledge-graph.md)` and no "KG rules (short)" block; the session's loaded memory lists `.claude/rules/knowledge-graph.md`.
4. `git diff --stat` shows only files in the owner table plus the plan's docs.

### Owner checklist (upcoz-mobile, the real repository; never done by an agent)

1. After the lead's deploy (`bash install.sh`), in the upcoz-mobile root: `kg init`. Read its lines (expected as in step 2 above).
2. `git rm --cached .knowledge-graph/sync/manifest.json` (R7; the ignore line is already in `.gitignore:297`).
3. Delete the hand-written hub `.claude/skills/knowledge-graph/SKILL.md` (it routes to nested copies `kg init` removed) and the hand-made `.claude/hooks/kg-safe-prime.sh` and `kg-safe-context.sh` (their registrations were in `.claude/settings.local.json`; `kg init` moved every KG registration out of it, and `kg-run.sh prime` / `kg-run.sh context` replace them).
4. Commit `.claude/` and `.knowledge-graph/installed.json` (and the manifest removal) through the MR flow (one MR = one commit).
5. Start a new Claude session in the upcoz-mobile root: `Skill("kg-session-state")` loads; `kg doctor` shows every artifact `ok` and `Hook registrations: ok, shared`; `.claude/settings.local.json` holds no KG registration.

## Decisions (agent, automated mode)

Each is recorded in the KG by the lead after this plan is read (`decision_record`, domain `kg-roadmap`).

1. Decision (agent, automated mode): the installer reads `artifacts.json` and every artifact source from the package root of the running build (`dirname(dist)/..`, the folder that holds `package.json`; `KG_ARTIFACTS_DIR` overrides it, tests only), not from copies under `~/.knowledge-graph/` (spec 7.1). The artifact set then always matches the code that installs it (the premise of R9's "one format, one artifact set"); `install.sh` already rsyncs the whole source to `~/.knowledge-graph/src`, so nothing in `install.sh` changes in TR4.
2. Decision (agent, automated mode): `KG_FORMAT` stays 1; TR4 introduces `ARTIFACTS_HASH` bound to format 1. No kg before TR4 has an installer, so none can downgrade `installed.json`; and pre-TR4 tests pin `kg_format === 1` (`sync-base-test.ts:159`, `:164`). Part E2 fails when the computed hash differs from `ARTIFACTS_HASH`, and also when `ARTIFACTS_HASH` differs from HEAD's while `KG_FORMAT` equals HEAD's (the forgotten raise).
3. Decision (agent, automated mode): `scripts/setup-hooks.sh` keeps its default (it writes `.claude/settings.local.json` with bare `kg ...` commands) and gains only the generated `kg-run.sh`. The TypeScript installer runs it in a temporary folder, rewrites each `kg <args>` registration to `"$CLAUDE_PROJECT_DIR"/.claude/hooks/kg-run.sh <args>`, and merges into the project's `.claude/settings.json`. `kg setup-hooks --local` runs the raw script in the project root: today's behaviour (spec 7.1). This keeps `workflow-hooks-test.ts` (raw script, local file, `endsWith('kg goal bind')`) green unchanged.
4. Decision (agent, automated mode): `kg-run.sh` extends `PATH` with `${KG_RUN_EXTRA_PATH-$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin}`; tests set `KG_RUN_EXTRA_PATH=` (empty), because this Mac has a real `kg` in `/usr/local/bin` that a "no kg" test must never find.
5. Decision (agent, automated mode): the registrations' version is the hash of the sorted, de-duplicated `event\tmatcher\tcommand` lines of the KG registrations (order-insensitive, so a person adding a non-KG hook or git reordering keys changes nothing); its `installed.json` key is `.claude/settings.json#hooks`. A KG registration is a command that starts with `kg ` or contains `.claude/hooks/kg-` (spec 7.1).
6. Decision (agent, automated mode): a target with no record in `installed.json`: equal to the shipped content -> `ok` (recorded at the next install); different -> `stale` for generated hook scripts and the registrations (the pre-TR4 installer wrote them without a record, as in upcoz-mobile, and nobody hand-edits them), `modified` for the rule and skills (a person may have written them).
7. Decision (agent, automated mode): a legacy nested copy `.claude/skills/knowledge-graph/<name>/SKILL.md` is removed when its content version equals the current shipped version OR one listed in that skill entry's `previous` (the versions of every earlier git revision of the skill's source). Reason: W0 changes all 8 skills, so "byte-equal to the shipped file" (spec 7.1) would remove nothing; and git history shows all 8 upcoz-mobile copies, including the two the spec calls unexplained edits, are earlier shipped versions (see "Spec claims" 2).
8. Decision (agent, automated mode): `kg-pr-flow` is not an `artifacts.json` entry; it stays installed by `kg pr setup` (only projects that adopted the PR flow, flat already; `pr-skill-test.ts:83` asserts `kg setup-skills` does not install it). The installer and doctor never report `.claude/skills/kg-pr-flow/` as "not managed". This narrows wt appendix A8.
9. Decision (agent, automated mode): the rule ships as "kg protocol v1" including the PR paragraph, because PR sub-project 5 (`kg-pr-flow`, `kg pr gate`) landed before W0; wt 3A.2 had planned it as v2.
10. Decision (agent, automated mode): the `$HOME` refusal applies to creating a project only (a catch-up `kg init` in an existing project is allowed), compares real paths, is checked in `runInit` (not `initProject`, which tests call directly), and `--force` overrides it, as the lead asked. `--force` thus means "create where `kg init` would refuse": nested or `$HOME`; `--overwrite` stays its own flag (O13).
11. Decision (agent, automated mode): one line of a pre-TR4 test changes: `scripts/project-root-test.ts:258` asserts the nested skill path `.claude/skills/knowledge-graph/kg-beads/SKILL.md`, the very layout spec gap E / wt F17 calls broken; it becomes `.claude/skills/kg-beads/SKILL.md`. Nothing else in a pre-TR4 test changes; its doctor assertions (`Hooks: N/N scripts installed`, `Skills: 8/8 installed`) hold as written.
12. Decision (agent, automated mode): doctor keeps its `Life tools`, `CLI hooks`, `Gate hooks` and `Nudges` lines with their wording (asserted by `workflow-hooks-test.ts`), now reading the hooks of BOTH settings files with wrapper commands normalized back to `kg <args>`; it replaces the two hard-coded lists (22 hook names, 8 skill names) with the artifact states, and adds `Rule:`, `Hook registrations:` and `note:` lines (spec 7.1, wt 3A.3).
13. Decision (agent, automated mode): `kg init` prints one line per target, each hook script included (about 27 lines), then notes, the R7 manifest line when the manifest is tracked, and a commit hint when anything changed.
14. Decision (agent, automated mode): `kg init` installs the artifacts outside git too (a plain folder), and exits 1 only when the artifact list cannot be read or the hook generation fails (no `jq`), after the project itself was created; a second run then catches up.
15. Decision (agent, automated mode): `installed.json` is `{"artifacts": {"<target>": "<12 hex>"}}` with sorted keys, 2-space indent and a final newline, rewritten only when a value changed (no churn in git).
16. Decision (agent, automated mode): the format refusal (R9) lives in `installArtifacts`, so `kg setup-hooks` and `kg setup-skills` refuse a newer project too, not only `kg init`.
17. Decision (agent, automated mode): `kg remove-hooks` cleans both settings files (wrapper registrations included) and deletes `kg-run.sh`; it does not edit `installed.json` (doctor then says `missing`, which is true).
18. Decision (agent, automated mode): with the rule installed, prime prints one header line per source (`startup`: `# Knowledge Graph active (protocol: .claude/rules/knowledge-graph.md)`; `compact`, `resume`, `clear` one line each) and, for `resume` only, `Anchored on <ref>` when the anchor is an open bead; the short rules block goes. Without the rule it prints today's text plus `KG protocol rule missing: run kg init, then commit .claude/` (wt 3A.1, 11.13). The `--full` path is unchanged except its skill paths become flat.
19. Decision (agent, automated mode): `protocol-test` reads registered tool names from the `proxyTool(` / `clientTool(` / `localTool(` calls of `src/client.ts` and their param names from the key names before `: z.` / `...Schema` / `...Enum` up to the next registration (WT-3).
20. Decision (agent, automated mode): the upcoz-mobile check runs on `git clone --local` into `/tmp/kg-tr4/upcoz-clone`, with a copy of the owner's `.claude/settings.local.json` placed in the clone (a read of the original, never a write), `HOME` and `KG_SESSIONS_DIR` in `/tmp/kg-tr4/`, the CLI run as `node <repo>/dist/cli.js`; the real repository is the owner's checklist above.
21. Decision (agent, automated mode): `kg-beads`'s description starts "Use when about to call issue_create, issue_link or issue_close, or to anchor on a bead" instead of wt 3A.3's "Use before ...": the spec's own rule 1 (and `protocol-test`) require "Use when".

## Spec claims the code contradicts (checked at `2cffd32`)

1. Spec 2.2 "Doctor expects 18 hook scripts; setup-hooks.sh generates 22": now doctor lists 22 names (`src/cli.ts:399-422`, W1 and the PR flow added nudges, `kg-lib.sh`, `kg-pr-gate.sh`) and `setup-hooks.sh` generates 24 (`grep -c 'cat > "$HOOKS_DIR'`); `kg-sync-conflict-check.sh` and `kg-mark-state-used.sh` are still unchecked. TR4 generates 25 (with `kg-run.sh`) and doctor checks whatever is generated (B3, Part E1).
2. Spec 2.2 / 7.1 "Of its 8 nested copies, 6 are byte-equal to the shipped files; `kg-beads` and `knowledge-graph-guide` differ, with no record of why": each of the two equals an earlier committed version of `skills/<name>/SKILL.md` in this repository (`git log` + `git show` + `cmp`, 2026-12-10). All 8 are KG-shipped copies; with decision 7 all 8 are removed, none is "kept, modified".
3. Spec 7.1 "`artifacts.json` (copied by `install.sh` to `~/.knowledge-graph/` with `skills/` and a new `rules/` folder)": not needed, decision 1.
4. Wt 3A.2: the PR paragraph was planned as v2; it ships in v1 (decision 9). Wt 3A.3 / A8: `kg-pr-flow` "installed through the team-readiness installer"; it stays with `kg pr setup` (decision 8).
5. Spec 7.1 "a KG registration is a command that starts with `kg ` or names `.claude/hooks/kg-`": that test also matches upcoz-mobile's hand-made `kg-safe-prime.sh` / `kg-safe-context.sh` registrations in its local file. They are moved out like the rest and not re-added (the shipped `kg-run.sh prime` / `context` replace them); the scripts are reported `not managed` (owner checklist 3).
6. Spec 2.2 "upcoz-mobile ... ignores `.claude/settings.local.json`": true there; in this repository `knowledge-graph/.claude/settings.local.json` is tracked by the `flutter_tools` repository (git status shows it modified), so the lead's deploy `kg init` changes a tracked file (final verification 3).
7. Spec 7.1 "re-running `kg init` ... instead of 'Already initialized'": still `throw new Error('Already initialized')` at `src/project.ts:134-136`; B2 avoids it in `runInit` (it detects the existing project and skips `initProject`), `initProject` is not changed.
8. Spec 2.2 "Hook staleness is judged by mtime against `~/.knowledge-graph/scripts/setup-hooks.sh`": still true (`src/cli.ts:425-434`); replaced by content states (B3).
9. Spec R9 "Any change that ... changes a shipped artifact raises `KG_FORMAT`": TR4 itself does not raise it (decision 2).
10. Wt 3A.3: its table gives `kg-beads` a description starting "Use before", against its own rule (1) "start with `Use when`" (decision 21). And `kg-storing`'s body names neither `knowledge_store` nor `decision_record`, the two tools its new description names (WT-9 promises they appear): C2 adds one sentence.

## Risks

1. **The first artifact change after TR4** must raise `KG_FORMAT` (Part E2 fails otherwise); `sync-base-test.ts` pins `kg_format === 1` and `this kg has 1`, so that later plan edits those two literals.
2. **A teammate without `kg`**: the consult gate (a shell hook) still blocks `Edit`/`Write` (spec 8.3 Part B expects exit 2); the existing breaker opens after a failed `kg query`. Unchanged behaviour, now visible in Part B.
3. **Hook generation at every `kg init` and `kg doctor`** runs bash + jq in a temp folder (about half a second); without `jq` the hooks are "not checked" in doctor and `kg init` exits 1 after the rest.
4. **Live-session facts** (a skill resolves by name, the rule is loaded, Claude Code runs a hook once) are not testable by a script; they are in final verification 3 and the owner checklist.
5. **upcoz-mobile's hub** routes to nested copies that `kg init` removes; it is reported `not managed` and deleted by the owner (checklist 3). Until then, a session there that loads the hub finds broken paths.
6. **Parallel edits**: `src/cli.ts` has one owner (lane cli) for all three CLI tasks; the artifacts freeze rule covers a late fix to an artifact source.

## Constraints every builder follows (repeated in part a's rules)

- Unpiped `kg query "<topic>"` from the repository root before each edit cycle (the consult gate); say in one line what it returned.
- Prefer Edit over a whole-file Write for existing files.
- Tests never start a real `claude` or `ccs`, never touch `~/.knowledge-graph` or the upcoz-mobile KG: temp folders, `HOME` and `KG_SESSIONS_DIR` pointed at temp folders where a CLI, hook or daemon runs, `OLLAMA_URL=http://127.0.0.1:9` for doctor, a temp `kg` shim (`#!/bin/sh` + `exec node <repo>/dist/cli.js "$@"`) where `kg` must be found, `KG_RUN_EXTRA_PATH=` (empty) wherever `kg-run.sh` runs.
- Agents never write into upcoz-mobile's files or its live KG (`/Users/kiet.phi/Documents/AC_Project/upcoz-mobile` outside `flutter_tools/knowledge-graph`): reads only; the C4 check works on a `/tmp` clone.
- macOS has no `timeout`; waits are `until ...; do sleep 30; done` loops in the foreground, with no `exit` inside.
- Build only under `until mkdir /tmp/kg-build.lock 2>/dev/null; do sleep 5; done; npm run build; rc=$?; rmdir /tmp/kg-build.lock`.
- No `git push`, no commit, no `bash install.sh`: the lead commits and deploys. Re-running `kg init` in this repository is the lead's deploy step, not a builder's.
- Pre-TR4 tests are not edited (one exception: decision 11).
- Docs are updated through the `sync-docs` skill, as the last task (C5), under `until mkdir /tmp/kg-docs.lock 2>/dev/null; do sleep 5; done` ... `rmdir /tmp/kg-docs.lock`.
- Full suite (the lead only): `bash /tmp/kg-suite.sh <log>`.
- Each builder ends with ONE final report (under 4000 characters): tasks done, markers touched, test outputs, anything that deviated from the plan.

## Self-review (2026-12-10)

Checked against spec 2.2, 5.2 R9, 7.1, 8.3 A/B/C/E/F, 9 item 4, 10 O1/O11-O13/O16, rulings TR-5..TR-7, wt 3A.1-3A.4, 8, 9 (`protocol-test`), 10 (W0), 11.10-11.13, rulings WT-3/WT-8/WT-9, and the code at `2cffd32`: `src/cli.ts` (`parseArgs`, `runInit`, `runDoctor`, `runSetupHooks`, `runRemoveHooks`, `runSetupSkills`, `runRemoveSkills`, `EXPECTED_SKILLS`, `buildPrimeContent`, `buildPrimeContentShort`, `runPrime`, the dispatcher's `EARLY_COMMANDS` literal), `src/project.ts` (`discoverProject`, `initProject`, `ensureGitignoreEntries`), `src/version.ts`, `src/sync/kg-format.ts`, `src/sync/status.ts` (`manifestTrackedLine`), `src/pr/setup.ts`, `src/client.ts` (47 registrations), `scripts/setup-hooks.sh` (24 generated files, `add_hook`, registrations), `scripts/remove-hooks.sh`, `install.sh`, `skills/*`, and the pre-TR4 tests that pin behaviour: `workflow-hooks-test.ts` (raw script, local file, doctor lines), `project-root-test.ts` Part C, `sync-base-test.ts` Part E, `pr-skill-test.ts:83`, `pr-setup-test.ts`, `init-gitignore-test.ts`. Every in-scope item maps to a task: `artifacts.json` and reader -> A1, C1, C3; `kg init` installer and catch-up, R9 refusal, `--overwrite`, `$HOME` -> A2, B2; `installed.json` and the four states -> A1, A2, B3; shared hooks and the local move -> A2, B2; `kg-run.sh` and its two lines -> B1; doctor -> B3; legacy copies and the hub -> A2; 8.3 A/B/C/E/F -> B1-B5; W0 rule, skills, prime, `protocol-test` -> C1-C3, B4; upcoz-mobile check -> C4; docs -> C5. Names cross-checked between parts: `ArtifactEntry`, `ArtifactKind`, `TargetKind`, `ArtifactState`, `Triple`, `ShippedTarget`, `TargetReport`, `InstallLine`, `InstallResult`, `ProjectReport`, `contentVersion`, `artifactsDir`, `readArtifactList`, `checkSkillTarget`, `artifactsHash`, `isKgCommand`, `toSharedCommand`, `normalizeKgCommand`, `kgTriples`, `registrationsVersion`, `stripKgRegistrations`, `mergeKgRegistrations`, `artifactState`, `generateHooks`, `shippedTargets`, `readInstalled`, `writeInstalled`, `installArtifacts`, `notManaged`, `inspectProject`, `formatInstallLine`, constants `INSTALLED_REL`, `SHARED_SETTINGS_REL`, `LOCAL_SETTINGS_REL`, `REGISTRATIONS_TARGET`, `LEGACY_SKILLS_REL`, `RUN_WRAPPER`, `PR_SKILL_DIR`; env `KG_ARTIFACTS_DIR`, `KG_RUN_EXTRA_PATH`; markers `/tmp/kg-tr4/{A1,A2,A3,B1,B2,B3,B4,B5,C1,C2,C3,C4,C5}.done`.
