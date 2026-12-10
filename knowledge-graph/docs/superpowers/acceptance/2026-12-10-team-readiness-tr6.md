# Team readiness TR6 — two-clone acceptance (agent part)

Date: 2026-12-10. Tester: agent `accept-tr6`. Spec: `docs/superpowers/specs/2026-12-09-kg-team-readiness-design.md` section 8.4.
KG build under test: HEAD `8a04db2` (TR1-TR5), installed from the local source with `bash REPO/install.sh`.

Scope: every scriptable step. Not done here (owner checklist at the end): a real `claude` session, rule/skill loaded in
a live session, a person resolving a KG-held conflict.

## Environment

- Work root `W=/tmp/kg-tr6` (left in place). Bare remote `W/remote.git` = `git clone --bare --local` of upcoz-mobile; bare HEAD set
  to `main`. Submodule `flutter_tools` cloned to `W/flutter_tools.git`; each machine's `~/.gitconfig` has a
  `url.<local>.insteadOf` so `git submodule update --init` ran offline (both clones: `flutter_tools` at `d60b85a`).
- Clones `W/A`, `W/B`; per machine `HOME=W/home-{A,B}`, `KG_HOME`, `KG_SESSIONS_DIR`, `KG_BIN_DIR=$HOME/bin`,
  `PATH=$HOME/bin:W/fakebin:<node>:/usr/bin:/bin:/usr/sbin:/sbin` (no `/usr/local/bin`). Env files `W/env-{A,B}.sh`.
- Fake `claude` (`W/fakebin/claude`): `mcp get` exit 1, `mcp add` recorded in `$HOME/claude-mcp-add.log`.
- Node v24.6.0, jq and rsync from `/usr/bin`. Ollama on localhost:11434 used for embeddings only.
- Install used `KG_INSTALL_SKIP_OLLAMA=1`: `ollama` is not on the restricted PATH, so the script would have run
  `curl https://ollama.com/install.sh | sh`. Nothing else was skipped.
- Daemons: started with `kg serve-standalone` (no Claude client exists). See problem P1 for why a stand-in client was needed.
- Content under test: `main` of the original has 1062 committed chunk files and 376 edges. The original's working tree has 3102 chunk
  files: 1062 tracked (15 modified) + **2040 untracked** (read-only `git status`). A clone can only carry the committed ones.

## Results per step

### 0. Install (both machines)
`bash REPO/install.sh` exit 0 in A and B (`install-{A,B}.log`). Registered through the fake claude:
`mcp add --scope user knowledge-graph -- node /private/tmp/kg-tr6/home-A/.knowledge-graph/src/dist/cli.js serve` (and the same for B).
`kg` and `knowledge-graph` symlinked into `$HOME/bin`. install.sh's trailing `kg doctor` (run before `kg init`) correctly showed the
rule/hooks/skills/registrations missing or stale, which is the state `kg init` then fixes.

### 1. `kg init` then `kg doctor` — PASS (with one warning)
`kg init` exit 0 in both: added the rule, 8 skills, `kg-lib.sh`, `kg-pr-gate.sh`, `kg-run.sh`, `settings.json#hooks`; updated 9 stale
hooks; removed 7 legacy nested skill copies; kept the hand-edited legacy `knowledge-graph-guide` (reported); listed 4 `not managed`.
`kg doctor` exit 0, "All checks passed!": Rule ok, Hooks 25/25, Skills 8/8, Hook registrations ok shared, Gate hooks 18/18, Nudges 2/2.
One `!` in both: `Sync manifest: .knowledge-graph/sync/manifest.json is tracked by git, but it is per machine` (see P3).
Full outputs are at the end of this file.

### 2. Chunk count — PASS by count, FAIL by the literal `kg list` wording
| | A | B | owner's tracked chunks | owner's working tree |
|---|---|---|---|---|
| DB after first import (RPC `knowledge_list` total; `kg sync status` "Chunks tracked") | 1062 | 1062 | 1062 | 3102 |

Edges tracked 376 in both. The 2040 extra files in the owner's tree are untracked, so the clones cannot have them (O1 below).
`kg list` prints only the first 50 rows and the footer `50 chunk(s)`; it has no `--limit`/`--all`, so it does not show the count (P4).
First import time: daemon start 03:53:55Z to the last `created new chunk` at ~03:59:01Z = **about 5 min 6 s** for 1062 chunks, with A and B
importing in parallel on the one shared Ollama (so a lone machine is probably faster). Warm restart with the DB already filled: `startup_import: done` after about 6 s.
Both clones imported although the committed manifest claims `last_import_at: 2026-09-08`: no "never imports" problem.

### 3. Consult gate — PASS
Hook `.claude/hooks/kg-require-consult-before-edit.sh` (the registered form), PreToolUse Edit JSON with `session_id` and a file under A:
1. before any query: exit 2, stderr `BLOCKED: Knowledge Graph not consulted before editing.`
2. `kg query "betslip odds"` unpiped: exit 0, `Results for "betslip odds" (25 hits)`.
3. hook again straight after the query alone: still exit 2 (the CLI does not set the marker; the PostToolUse Bash hook does).
4. PostToolUse Bash JSON with that stdout piped to `kg-mark-consulted-bash.sh` (exit 0, marker file created), then the PreToolUse hook: **exit 0**.
5. `kg-run.sh goal pre-edit` also exit 0.

The marker directory is `${TMPDIR:-/tmp}/claude-kg-hooks-<uid>`, shared by every HOME on the Mac (I set `TMPDIR=W/tmp-A`).

### 4. Two-machine edit — PASS for the data, git text conflict seen
Both through daemon RPC, 11:12:15-16 local, within seconds of each other:
- Bead `upcozm-sdisqd0`, same field: A `issue_update title="TR6 title edited on machine A"`, B the same with "machine B" (both version 1 -> 2).
- Rules: A `knowledge_evolve` on sync_id `01dbca3b-...`, B on `03cb4b51-...` (content + ` [TR6-A addendum]` / ` [TR6-B addendum]`).

Flow: A `git add` of `sync/{chunks,edges}` + commit + `git push origin main` (ok). B committed its own, `git pull --no-rebase`:
`CONFLICT (content)` in `chunks/350a31aa-...json` (the bead: `content`, `content_hash`, `summary`, `updated_at` hunks). README has no
conflict procedure, so I took B's side (`git checkout --ours`), committed `07280890d` and pushed. A pulled (fast-forward), pull 2 on both: "Already up to date".
While the markers were in the file: `kg sync status` said "Problems: none" until a KG call imported; after one `knowledge_list`: status lists
`Git conflict markers: 1 file(s); resolve them in git and commit`, `.status.json` has `git_conflict`, the prompt hook `kg-sync-conflict-check.sh`
printed "SYNC CONFLICTS DETECTED ...". The importer logged `1 chunk file(s) failed to parse — skipping the delete pass` and did not touch the file.
Repro for the owner: in a fresh clone of `W/remote.git`, `git checkout b1905d352 && git merge acb6f3d45` (both commits are in its history).

### 5. End state — PASS
| | A | B |
|---|---|---|
| rule `01dbca3b` content has `[TR6-A addendum]` (DB + file) | yes | yes |
| rule `03cb4b51` content has `[TR6-B addendum]` (DB + file) | yes | yes |
| bead `upcozm-sdisqd0` title / version / status | "...machine B" / 2 / open | same |
| chunks tracked / edges tracked | 1064 / 378 | 1064 / 378 |
| `sync/.status.json` | absent | absent |
| `sync/.conflicts.json` | absent | absent |
| `kg sync status` | `Problems: none` | `Problems: none` |

Same-field bead edit ended as B's title in both DBs (decided by the git resolution); A's title was dropped at the git level and no KG-level
conflict entry exists, because the markers were resolved before any import wrote it. The KG-held conflict path (`.conflicts.json`) was **not exercised**; the owner part below does it.
After B's resolution the status line kept showing the git conflict until the next import (the 30 s gate): cleared on the call after a 35 s wait (P5).

### 6. Churn check — PASS except the tracked manifest
After the last pull plus one more KG call (35 s later), `git status --porcelain .knowledge-graph/sync`:
A: ` M .knowledge-graph/sync/manifest.json`; B: the same. Nothing else under `sync/` (no chunk, edge or attachment rewritten with no real change).
`manifest.json` is per machine (`last_export_at`, `last_import_at`, counts) and is tracked in the owner's repo (P3). `config.json` shows ` M` in both: `kg_format: 1` added by the first daemon start; a real
one-time change the owner commits once.

## PASS / FAIL against 8.4
| Criterion | Result |
|---|---|
| `kg doctor` all ok in both | PASS (exit 0, all checks passed; one warning for the tracked manifest) |
| protocol rule loaded, KG skill resolves by name | NOT TESTED (needs a live `claude`): files present, doctor `Rule: ok`, `Skills: 8/8` |
| `kg list` shows the owner's chunk count | PARTIAL: 1062 = committed count in both (via `kg sync status` / RPC); `kg list` itself shows 50; the owner's tree has 3102 (2040 uncommitted) |
| consult gate blocks before a KG query | PASS |
| same bead + different rule on A and B, push to main, pull twice, both have both changes | PASS |
| empty status file at the end | PASS |
| any conflict shown and resolved by a person | PARTIAL: git conflict shown (status, `.status.json`, hook); resolved by the tester, not a person; KG-held conflict not produced |

## Problems found
- **P1 (important, first run).** A daemon with no connected client shuts down after 300 s even while its startup import is running. A fresh clone's import
  takes about 5 min, so `Daemon: idle for 300s with no clients, shutting down` hit mid-import (A and B logs, 03:58:55Z) and the rest ended with
  `Sync delta import failed: Storage is closing` (A) and 3036 `Storage is closing` errors from relink/auto-link (B; its log grew to 3.9 MB vs 0.2 MB). The chunks (1062) were in the DB, but the relink/edge pass was cut off.
  Repro: fresh clone, `kg init`, `kg serve-standalone`, connect nothing, wait 5 min, read `.knowledge-graph/logs/*`. In a normal session the MCP client counts as a client, so this mostly affects standalone/CLI-only use and a slow first import. Suggest: do not idle-shut-down while `startup_import` is `running`.
  For the rest of the run I registered a stand-in client (`POST /rpc/connect` with the pid of a `sleep`) on both daemons.
- **P3.** The owner's repo still tracks `sync/manifest.json` (doctor warns, `kg init` prints the fix). Until the owner runs `git rm --cached`, every clone shows it modified after the first import.
- **P4.** `kg list` has no way to show the total (limit 50, footer says `50 chunk(s)`), so the 8.4 wording "kg list shows the owner's chunk count" cannot be checked with it; `kg sync status` does show it.
- **P5 (minor).** After a git conflict is resolved and committed, `kg sync status` and the hook keep reporting it until the next import (30 s gate plus a KG call).
- **P6 (minor).** The consult marker dir uses `$TMPDIR` only, not the KG home, so two HOMEs on one Mac share markers (matters for tests only).
- Not a KG bug, a fact for the owner: **O1** the 2040 uncommitted chunk files in the live repo are not in the bare clone; commit them before a real second machine can see them.

## Owner checklist (live part; `W` is still in place)
Use `HOME=/tmp/kg-tr6/home-A` (or `-B`) with your normal PATH, `cd /tmp/kg-tr6/A`, so a real `claude` reads that HOME's own `~/.claude`. A real `claude` connects as a client, which avoids P1.
1. In A and B start `claude` in the clone root. Check the rule is loaded (ask which KG protocol rule is loaded) and `Skill("kg-session-state")` resolves.
2. Ask `claude` to edit a file before any KG query: the edit must be blocked; after a `kg query` it is allowed.
3. Produce a KG-held conflict: in A and B `issue_update` the same bead's title within 30 s of an import, commit both, push A, `git pull --no-rebase` in B, resolve the text markers, then make a KG call. Look at `kg sync status`, then resolve with
   `kg sync resolve <exact chunk id or an 8+ char prefix> keep-local` or `accept-remote`.
   Existing state to replay the text conflict: in a scratch clone of `W/remote.git`, `git checkout b1905d352 && git merge acb6f3d45`.
4. After resolving, pull twice on each side; expect both rule changes, the bead as you chose, `.status.json` absent, `.conflicts.json` absent.
5. Before a real second machine: commit the 2040 untracked chunks, `git rm --cached .knowledge-graph/sync/manifest.json`, commit `.claude/`, `.knowledge-graph/installed.json` and `config.json` (`kg_format`).
6. Clean up when done: `kg stop` in each clone, `rm -rf /tmp/kg-tr6`.

Files kept in `W`: `install-{A,B}.log`, `doctor-{A,B}-{1,2}.txt`, `serve-{A,B}.log`, `rpc.sh`, `edit.sh`, `chk.sh`. Both daemons stopped; no process with `kg-tr6` in argv remains.

## `kg doctor` output after the whole run

### Clone A (`kg doctor`, exit 0)

```
[knowledge-graph] Discovered project "upcoz-mobile" at /private/tmp/kg-tr6/A

knowledge-graph doctor

  Project: upcoz-mobile (/private/tmp/kg-tr6/A)

  ✓ Node.js: v24.6.0
  ✓ Config file: /tmp/kg-tr6/home-A/.knowledge-graph/knowledge.json
  ! Sync manifest: .knowledge-graph/sync/manifest.json is tracked by git, but it is per machine. Project owner, once: git rm --cached .knowledge-graph/sync/manifest.json, keep the line .knowledge-graph/sync/manifest.json in .gitig
  ✓ Ollama: http://localhost:11434
  ✓ bge-m3 model: installed
  ✓ DB path: /private/tmp/kg-tr6/A/.knowledge-graph/data/knowledge
  ✓ Rule: ok .claude/rules/knowledge-graph.md
  ✓ Hooks: 25/25 scripts installed
  ✓ Skills: 8/8 installed
  ✓ Hook registrations: ok, shared (.claude/settings.json)
  ✓ Life tools: 3/3 registered (audit hooks)
  ✓ CLI hooks: 2/2 registered (prime, context)
  ✓ Gate hooks: 18/18 registered (plan + per-edit consult)
  ✓ Nudges: reach the model (additionalContext): 2/2
  ✓ Settings: none set; 15 at their built-in default (kg settings show lists every key)
  ✓ Launcher claude: claude (default): /tmp/kg-tr6/fakebin/claude
  ✓ Logs: 205KB, 0 rotated
  note: not managed: .claude/hooks/kg-safe-context.sh
  note: not managed: .claude/hooks/kg-safe-prime.sh
  note: not managed: .claude/skills/kg-update/
  note: not managed: .claude/skills/knowledge-graph/SKILL.md (a hand-written hub; it routes to nested copies that may be gone)
  note: legacy nested copy: .claude/skills/knowledge-graph/knowledge-graph-guide/SKILL.md (kg init removes it when it equals a shipped version)

All checks passed!
```

### Clone B (`kg doctor`, exit 0)

```
[knowledge-graph] Discovered project "upcoz-mobile" at /private/tmp/kg-tr6/B

knowledge-graph doctor

  Project: upcoz-mobile (/private/tmp/kg-tr6/B)

  ✓ Node.js: v24.6.0
  ✓ Config file: /tmp/kg-tr6/home-B/.knowledge-graph/knowledge.json
  ! Sync manifest: .knowledge-graph/sync/manifest.json is tracked by git, but it is per machine. Project owner, once: git rm --cached .knowledge-graph/sync/manifest.json, keep the line .knowledge-graph/sync/manifest.json in .gitig
  ✓ Ollama: http://localhost:11434
  ✓ bge-m3 model: installed
  ✓ DB path: /private/tmp/kg-tr6/B/.knowledge-graph/data/knowledge
  ✓ Rule: ok .claude/rules/knowledge-graph.md
  ✓ Hooks: 25/25 scripts installed
  ✓ Skills: 8/8 installed
  ✓ Hook registrations: ok, shared (.claude/settings.json)
  ✓ Life tools: 3/3 registered (audit hooks)
  ✓ CLI hooks: 2/2 registered (prime, context)
  ✓ Gate hooks: 18/18 registered (plan + per-edit consult)
  ✓ Nudges: reach the model (additionalContext): 2/2
  ✓ Settings: none set; 15 at their built-in default (kg settings show lists every key)
  ✓ Launcher claude: claude (default): /tmp/kg-tr6/fakebin/claude
  ✓ Logs: 3950KB, 0 rotated
  note: not managed: .claude/hooks/kg-safe-context.sh
  note: not managed: .claude/hooks/kg-safe-prime.sh
  note: not managed: .claude/skills/kg-update/
  note: not managed: .claude/skills/knowledge-graph/SKILL.md (a hand-written hub; it routes to nested copies that may be gone)
  note: legacy nested copy: .claude/skills/knowledge-graph/knowledge-graph-guide/SKILL.md (kg init removes it when it equals a shipped version)

All checks passed!
```

First-run doctor (before the first daemon start) is in `/tmp/kg-tr6/doctor-{A,B}-1.txt`: same result, `Logs: no log file yet`.
