# KG links: what each bead is related to (D20), design (2026-12-09)

Status: APPROVED by the owner on 2026-12-09 (both decisions of section 14 taken as recommended). No code exists. Nothing here was stored in the KG (its MCP server did not
connect in this session).

Inputs: `2026-12-09-ai-pr-flow-architecture.md` (D1-D20), `2026-12-09-ai-pr-flow-review-round2.md` (owner's
question 3), `2026-12-09-kg-links-review-round1.md` and the rulings LK-1..LK-15 at the end of
`2026-12-09-ai-pr-flow-review-round3.md`, `2026-12-09-ai-pr-flow-design.md` (the PR flow this plugs into;
its 8.6, rule B5 in 9.1 and section 19 carry this design's hooks), the code named in section 2, and measurements on upcoz-mobile (section 3; scripts and raw output in
`/tmp/kg-links-measure/`).

Words. **Bead** = a KG issue: a chunk with a non-empty `issue_ref`. **Footprint** of a bead = the files its
work changed. **Hotfix bead** = the bead every hotfix packet now belongs to (PR-flow design, 8.1).
**Sweep commit** = a commit that touches more than `links.sweep_files` files (default 50): mass renames,
architecture refactors, release trains.

## 1. The design in brief

- A bead's related beads come from three kinds of evidence, each shown with the evidence itself so a person
  can check it: **code** (the fix changed lines that the other bead's commits wrote, or the two beads'
  commits touched the same rare files), **knowledge** (the two beads are linked to the same rare rules,
  decisions or learnings), **meaning** (the two beads read alike). Only a link a person confirmed at a
  terminal is stored as a fact; the rest is recomputed every time from git and the graph, and every result
  is a suggestion.
- **The footprint is not stored on the bead. Git is the footprint.** A commit names its bead in a
  `Refs: <bead ref>` trailer; at query time the KG reads local git history, finds the commits that name the
  bead, blames the lines they removed or changed back to the commits that wrote them, falls back to
  following each file back (`git log --follow`), and maps those earlier commits to the beads they name. Nothing is "written when the packet finishes", so nothing rots when a hotfix is
  abandoned or shipped from a tag: the commit carries the ref the moment it is made.
- Blame comes first; for pure inserts files are weighted by rarity; sweep commits and generated files are
  dropped; an absolute and a relative score floor hide weak candidates (section 4.1). Measured on six real
  upcoz-mobile fixes, the earlier feature commit a person would name is the top code candidate in five, but
  the floor was fitted on those same six and wrong commits still pass it (section 3.3).
- Before a bead has any commit (a hotfix bead at creation), its related beads come from meaning and
  knowledge, plus the files of the current branch's diff when the bead is the branch's packet bead.
- **One new chunk field** on beads, `bead_links`: the confirmed, proposed and rejected links, synced like
  `blocked_by`. A pair is stored on one bead only (the smaller ref), the element with the latest time wins,
  and an import that merges re-exports the result (section 6.2). `blocked_by` keeps its one meaning: "cannot start until that bead is closed".
- **One fix to existing behaviour, shipped first**: the edge that ties a chunk to the session's
  `current_issue` is created as `auto_created: 'true'`, so today it never syncs and is deleted whenever the
  chunk is evolved or re-imported. It becomes `auto_created: 'false'`, a synced edge (section 6.3).
- Seen in: the `issue_create` result, `issue_show`, a new read tool `issue_related` and its command
  `kg links` (which also start from a file, a folder or an error text: "what touched this before, and
  why"), the `kg prime` block, and the PR flow's phase 0, Output step, gate and Epic footer (section 7).
- The KG never calls a git host (D12): every git read is local (`git log`, `git blame`, `git diff`), and git
  never runs under the daemon's RPC mutex (section 7.3).
- Files and commits are never stored; only a person's judgment is (section 5).

## 2. What exists today (checked in the code)

| Fact | Where |
|---|---|
| `issue_create` backward-scans the top 50 vector neighbours: >= 0.82 auto-linked (`RELATES_TO`, `auto_created: 'true'`), 0.5-0.82 returned as `candidate_orphans`; **other beads are skipped** ("issue<->issue is blocked_by's job"), as are the `operational` and `entity-index` layers | `src/tools/issue.ts`, `scanBackwardCandidates` |
| `issue_create` stores the bead through `handleStore`, whose `linker.autoLink` links the new chunk to its top-5 neighbours of any layer (it passes no layer, `src/tools/store.ts:347-353`; the import's relink passes the chunk's layer) at similarity >= 0.82 (for another domain the threshold is `max(0.82, 0.68)`, also 0.82). Other beads are NOT excluded there: upcoz-mobile's local graph holds 6 such automatic bead-to-bead edges | `src/tools/store.ts`, `src/engine/linker.ts`; measured |
| `state_set_context {current_issue}` makes later `knowledge_store` / `decision_record` chunks link to the bead (`autoLinkToIssue`), with `auto_created: 'true'`; a failed write is caught and only logged | `src/tools/issue.ts:88-95`, `src/daemon.ts` |
| `RELATES_TO` has one property column, `auto_created`, and no `description` (unlike `TRIGGERS` and the other semantic relations); a write that sets `description` on it fails (a reviewer's scratch KuzuDB: "Binder exception: Cannot find property description") | `src/storage/kuzu.ts:210`, `:214`; `src/storage/surreal.ts:127` (`relates_to` extra field `auto_created` only) |
| **Auto-created edges never sync** ("rebuilt locally after import"); `relinkChunk` (run by `knowledge_evolve` and by sync import of a changed chunk) deletes every auto-created edge of the chunk and rebuilds only vector links. So a `current_issue` edge is lost on a teammate's machine and on the author's machine as soon as the chunk changes | `src/sync/export.ts` `exportEdge`, `src/sync/import.ts`, `src/engine/linker.ts` `relinkChunk`, `src/storage/kuzu.ts` `deleteAutoRelations` |
| `issue_link` links a CHUNK to a bead (`auto_created: 'false'`, so it syncs); nothing links a bead to a bead except `blocked_by` | `src/tools/issue.ts` |
| `issue_show` returns the bead, its 1-hop neighbours (any kind, beads included) and its attachments | `src/tools/issue.ts` |
| `attachment_refs` (`"<sha256>\|<caption>"` on the chunk) is the precedent for linkage stored on a chunk: listed in `SyncChunkFile`, exported, and SET-UNIONED by sha on import | `src/sync/format.ts`, `export.ts`, `import.ts` `unionAttachmentRefs` (`:521`) |
| An import that merges a file into the database never queues an export of the merged chunk, so a union (or any merge) that differs from the file stays in one database while git keeps the file's version. `attachment_refs` has this gap today | `src/sync/import.ts` (no exporter call; `importAllFlushed` only flushes pending exports before importing, `:77-86`) |
| `relinkChunk` deletes every auto-created `RELATES_TO` edge of a chunk and re-runs `autoLink`; it is called by `knowledge_evolve` and by the import for new and changed chunks; `autoLink` has no bead filter | `src/engine/linker.ts:180-189`, `src/tools/evolve.ts:250`, `src/sync/import.ts:292` |
| Bead refs are `<prefix>-<7 base36 chars>`, prefix = the project name slugged to at most 6 characters (`upcozm`) | `src/tools/issue.ts` `generateRef`, `refPrefix` |
| `sync_id` is a random UUID separate from the chunk `id`; the `id` is minted again on every machine that imports the chunk | `src/tools/store.ts`, `src/sync/import.ts` |
| A bead's `source` column exists and syncs; `issue_create` cannot set it yet (PR-flow design 8.2 adds it) | `src/sync/format.ts`, `src/client.ts` |

## 3. Measurements on upcoz-mobile (read-only)

Method: a copy of upcoz-mobile's local KuzuDB opened read-only (`/tmp/kg-links-measure/db/`), its 3,102
sync files, `git log` over `origin/main` (3,747 commits, 2,942 without merges, newest 2026-12-07), and
bge-m3 through the local Ollama. Scripts: `/tmp/kg-links-measure/scripts/`. upcoz-mobile's database file was
last written on 2026-11-17 (no write-ahead log), so the graph numbers of 3.2 describe the graph of that day;
the git and sync-folder numbers are of 2026-12-07 to 2026-12-09.

### 3.1 What history names today

| Of 689 commits on main since 2026-07-01 (no merges) | Commits |
|---|---|
| name a KG bead ref anywhere in the message (`Bead: upcozm-...`, `kg bead upcozm-...`, `tracked as upcozm-...`) | 113 |
| name a ticket key (`FT-1140`) that a bead's text also names | 28 |
| name a `KG <8 hex>` chunk prefix that resolves to a bead or to a chunk linked to one (author's machine only) | 16 (8 not already counted above) |
| **resolve to at least one bead by any route** | **136 (19.7%)** |
| name another commit by its hash | 83 |

- Commits naming a bead, by month (this count includes merge commits): July 36, August 35, September 47,
  October 7, November 1, against 90, 77, 163, 255 and 133 commits. **The habit stopped in October.**
  `Refs:` lines in all of main's history: 39; 3 of them name a bead.
- `KG <8 hex>` prefixes: 117 distinct in this design's measurement file (`/tmp/kg-links-measure/kg_prefixes.txt`,
  whose extracting regex was not recorded); re-counted on 2026-12-09 over `git log origin/main --format=%B`:
  113 with `KG[ :]+[0-9a-f]{8}` (a reviewer's count) and 111 with `KG [0-9a-f]{8}`. They are machine-local
  chunk ids: 80 of the 117 resolve in the author's database, **1** resolves through `sync_id`, so on any
  other machine they mean nothing.
- 220 commits name refs of the retired `bd` tool (`upcoz-0d5h` form). No KG bead carries them.

### 3.2 The graph around beads

- 202 beads (229 chunks of category `issue`). Edges touching a bead in the local graph: 1,124, of which
  **712 auto-created (never synced)** and 412 manual. Beads with at least one linked chunk: 112 of 202 with
  all local edges, 93 with synced edges only.
- Bead-to-bead edges: 15 (6 automatic `RELATES_TO` from `handleStore`, 9 manual).
- Two hub chunks ("confirmOnError design authority is ...", "DOPS link: FT-1085 and TK-1105..."), each
  linked to 14 beads, produce 182 of the 226 bead pairs that share a synced chunk.

### 3.3 Six real fixes: would each kind find the feature?

"Truth" = the earlier work a person names, taken from the fix's own message where it says so (e.g.
`ec4044189` names `909db66e4`; `ee48b44cd` names "FT-1140 round 3"), else judged from the subjects. Code
kind = the fix's files followed back (`--follow`) to earlier commits; "v2" = this design's score (4.1).

| Fix | Files | Candidate commits (sweeps) | Truth | Truth rank: raw shared-file count / rarity only / v2 | Bead reached by v2 | Meaning (bead text vs fix subject + first paragraph) |
|---|---|---|---|---|---|---|
| `a82532901` fix(race-detail): closed race shows Win & Place only | 8 | 217 (26) | `cadaf21fd` feat, bead `upcozm-n1pak6m` | 1 / 1 / **1** | yes, ref in the feature's message | truth rank 1, similarity 0.72 |
| `06a7cd920` fix(price-promotion): +x% is an orange pill | 8 | 135 (22) | `bab8b6896` feat, bead `upcozm-sjjzeuf` | 2 / 2 / **1** | yes, ref in message | rank 1, 0.71 |
| `ee48b44cd` fix(racing): tote labels match the web | 11 | 121 (30) | `04f86e7cb` + `f2936c434` feat (FT-1140) | 2 / 2 / **1** | yes, ticket key FT-1140 is in bead `upcozm-higzscn`'s title | rank 1, 0.72 |
| `f9ac50de8` fix(home): banner slot when the list is empty | 3 | 116 (24) | `929473e99` "improve banner" (2025) | 107 / 27 / **1** | no: the feature names no bead | no bead exists |
| `69a366e65` fix(racing): gap between title band and day tabs | 2 | 107 (25) | `d11b9b9fa` feat (same day) | judged: **1** under v2 | no: names no bead | no bead exists |
| `ec4044189` fix(logout): MainAppCubit runs the betslip cleanup | 6 | 279 (49) | `909db66e4` "Clear betslips after logout" | 26 / 26 / 27 | no | best bead 0.67, unrelated |

Findings:

1. **Code is the strongest kind** when history is clean: v2 put the truth first in 5 of 6. Without
   weighting, the banner fix's truth was 107th of 116 (it shares one feature file plus the hub
   `tools/test_names.txt`, touched by 85 commits).
2. **Hubs and sweeps are real**: 107-279 candidate commits per fix, 22-49 of them sweeps (architecture
   batches of 865 and 929 files). The logout fix fails because the feature and the fix share only
   `main_app_cubit.dart` and `main_app_inject.dart` (146 and 149 commits each): the honest limit of code
   links. A person must confirm that one by hand.
3. **Score floor**: the five truths scored 4.4-13.3; links that only came through `tools/test_names.txt`
   scored about 2.05. A floor of 3.0 keeps all five and drops those. **It was fitted on these same six
   fixes**, and it drops hub-only links, not wrong ones. Wrong commits above 3.0, per fix in table order: a
   reviewer counted 18, 4, 19, 0, 0, 21; another counted 19 for `a82532901`, 16 for `ee48b44cd` and 11
   for `ec4044189` (six of them 9-15-file `refactor(arch)` commits, one scoring 3.58). A 1-file commit
   passes whenever its file is touched by fewer than N/20 commits. Once every commit names a bead, these fill
   the five shown slots, so 4.1 adds a relative floor and puts blame first, and every result stays a
   suggestion (section 8).
4. **Meaning finds the right bead but cannot be trusted alone**: the truth bead was top-1 in all 3 cases
   where it exists, at similarity 0.62-0.72, **never 0.82**, so today's auto-link threshold would never
   have linked them. Between 5 and 20 other beads also scored >= 0.60.
5. **Knowledge** found the pair a person named: fix `a82532901` says "related: upcozm-sjjzeuf", and beads
   `upcozm-n1pak6m` and `upcozm-sjjzeuf` share 2 chunks, but only through auto-created edges; with synced
   edges alone the pair is gone (finding 2.4).
6. **Ticket keys** are a cheap join when read from a bead's title and `source` (19 clean keys). Read from
   the whole bead text they pick up ids such as `AC-010`, `B1-01`, `HTTP-200`. No bead has a `source` yet.
7. **Blame beats file history** (a reviewer's scratch run, `git blame <fix>^ -L` over each `-U0` hunk the
   fix removed or changed): the truth ranked 1 for `a82532901`, `06a7cd920` and `69a366e65`; both truth
   commits of `ee48b44cd` ranked in the top 2; the logout truth ranked 11 (27 by file history); the banner
   fix, a pure insert, has no blamed line and needs the file-history fallback. Blame gave 1-13 candidates
   per fix against 107-279 by file history.
8. **Splits and generated files mislead file history**: when a file is split, `--follow` of one half stops
   at the split commit, which then looks like the rarest, most relevant change; and a generated file
   (`lib/generated/translations/en_us.g.dart`, touched by 5 commits) looks rare, so a fix that changes UI
   text would link to the translation tooling (a reviewer's scratch repository).

**Does the owner's example work?** With today's data: end to end for 3 of 6 fixes (the feature's commits
named its bead or its ticket); for 2 the right feature commit is found but it has no bead; 1 fails. From
now on it works whenever both beads' commits carry their ref, which needs the `Refs:` habit back (6.1) and
the gate rule B5 (6.1) to keep it.

## 4. Link kinds and their evidence

All kinds return the same item: `{ref, title, status, kind, score, evidence[]}`, `kind` one of five:
`confirmed` (a stored link, 6.2; one an agent only proposed is shown as proposed, 8), `code`, `knowledge`,
`meaning`, and `edge` (one of the existing bead-to-bead graph edges, shown with its relation, 7.2). A pair
that a person rejected (6.2) is hidden from every kind. Every kind but `confirmed` is a suggestion.

### 4.1 Code (primary)

**Footprint of bead X** (computed, never stored):
1. Commits that name X: `git log --branches --remotes --tags --no-merges -E -i --grep=<X, word-bounded>`
   (local refs only, D12). Word-bounded means the ref is not part of a longer token: the pattern is
   `(^|[^a-z0-9-])<ref>([^a-z0-9-]|$)`, so `FT-1140` does not match `FT-11401`. A commit made before
   `links.refs_only_since` names a bead when the ref appears anywhere in its message (113 historic commits
   name beads in free text); a commit made on or after that date names a bead only in a `Refs:` trailer
   (read with `--format=%(trailers:key=Refs,valueonly)`), so "not upcozm-x" or "related: upcozm-y" in a
   message body no longer counts. Default of `links.refs_only_since`: the date sub-project L1 ships, fixed
   in code until the settings layers exist (PR design 5).
2. Commits whose message names a ticket key of X, word-bounded the same way. Ticket keys of a bead =
   matches of `links.ticket_pattern` (default `\b[A-Z][A-Z0-9]{1,9}-\d{2,}\b`) in its `source` and its first
   line only (finding 6).
3. When X is the bead of the current branch and the branch has changes: the files and hunks of `git diff
   -U0 <merge-base with target>` plus uncommitted changes. This is what gives a new hotfix bead a footprint
   before its first commit lands on a shared branch. "The bead of the current branch" is the session's
   `current_issue` until PR sub-project 2 exists; from then on it is the bead of the branch's packet, which
   M10 (`packet-store.ts`) hands to this code, and `current_issue` is used only when the branch has no
   packet.

Footprint files = the union of the files of those commits and that diff, minus `links.ignore_paths` (globs;
built in: `.knowledge-graph/**`, and the generated-file globs `lib/generated/**`, `*.g.dart`,
`*.freezed.dart`, which a project may replace; upcoz-mobile would add `tools/test_names.txt`,
`tools/test_removals.txt`).

**Evidence, in this order:**
1. **Blame of the lines the fix removed or changed.** For each commit of the footprint (and the branch
   diff), each `-U0` hunk that removes or changes lines of a kept file is blamed on the parent:
   `git blame -w --porcelain [--ignore-revs-file <file>] -L <start>,<end> <commit>^ -- <path>`
   (`--ignore-revs-file` when the project has one, as `.git-blame-ignore-revs`, so format sweeps fall
   through to the commit before them; `-w` ignores whitespace-only changes). Each blamed commit is a
   candidate; its score is the number of blamed lines it wrote. Measured (finding 7): 1-13 candidates per
   fix, the truth first for 3 of the 6 fixes and in the top 2 for a fourth.
2. **Rarity-weighted file history**, the fallback for a footprint whose hunks only insert lines (finding 7:
   the banner fix), and shown beside blame otherwise: for each footprint file `f`, `git log --branches
   --remotes --tags --no-merges --follow --format=%H -- f` (renames followed: measured, the banner and
   screen-folder renames of upcoz-mobile were crossed).

From both, drop X's own commits and sweep commits (more than `links.sweep_files` files, default 50; on
upcoz-mobile that is 175 of 2,942 commits, the p99 is 324 files, the p90 31). A commit in which a footprint
file was created or renamed and at which its `--follow` log ends (a split or a move) is shown as "moved by
<commit>" and is never a link (finding 8).

**Score of file history**:
- `weight(f) = ln(N / df(f))`, `N` = non-merge commits scanned, `df(f)` = commits that touched `f` (the
  same `--follow` log, so no extra call).
- `score(commit c) = sum of weight(f) over footprint files c touched / sqrt(files changed by c)`. A focused
  commit that shares one rare file outranks a 40-file commit that shares two common ones.

**From commits to beads**: each candidate commit maps to beads through route 1 or 2 above, read the other
way. `score(bead Y) =` the best score of Y's commits, blame ranked before file history; the evidence lists
all of them.

**Floors**: a file-history candidate is shown only when its score is at least `links.code_min_score`
(default 3.0) AND at least `links.code_relative_floor` (default 0.5) times the best file-history score of
the query. Both were fitted on the six fixes of 3.3; finding 3 gives what still passes. Commits above the
floors that name no bead are listed apart as "earlier commits with no bead": still the answer to "what
touched this". Nothing here confirms a link (8).

**Evidence line**: the blamed lines or the shared files (each with its `df`), and the commits with date and
subject:
`code 9.1  upcozm-sjjzeuf  shares bet_type_price_promotion_label.dart (2 commits), sport_single_betslip_item_vip_widget.dart (97); bab8b6896 2026-10-01 feat(betslip): show an auto-applied price promotion ...`.
A person checks it with `git blame` or `git log --follow -- <file>`.

**Cost** (measured): `git log --follow` on one file about 70 ms; finding a ref with `--grep` about 70 ms;
commit sizes come from one pass over all history (5,011 commits, 1.3 s), cached in
`.knowledge-graph/cache/commit-sizes.json` and extended from the newest cached commit. A bead with 10
footprint files costs about 1-2 s. The cost of blame per hunk was not measured here.

### 4.2 Knowledge

Built in a later sub-project (12). Beads X and Y are related by knowledge when a chunk of the
`core-knowledge`, `learning`, `procedural` or `operational` layer is linked to both. `operational` is
included because `life_store` forces that layer (`src/tools/life-store.ts:32`) and the PR flow stores every
returned review finding there; those learnings are local-only, so this part of the kind is per machine. Score = sum over shared chunks of `ln(B / k)`, `B` = number of beads, `k` =
beads that chunk is linked to; a chunk linked to more than `links.hub_chunk_beads` beads (default 8) is
ignored (finding 3.2: the two 14-bead hubs). Evidence: the shared chunks' ids (8 chars), category and
summary. Shown at score >= 2.0 (one chunk shared by two beads in a 202-bead graph scores 4.6).

Which edges count: every edge in the local graph. The manual edges and the `current_issue` edges (after
6.3) are the same on every machine. The vector auto-links of `handleStore` and the `auto_linked` edges of
the backward scan are local: import re-runs only the top-5 vector auto-link for the chunks it brings in, so
these differ a little between machines. The knowledge kind is therefore slightly machine-dependent, and
its main source, the `current_issue` edge, is not.

### 4.3 Meaning (suggestions only)

**Change to the backward scan** (`scanBackwardCandidates`): beads are no longer skipped from the RESULT,
but never linked. The 50 vector neighbours are split three ways:
- other beads, open and closed, with similarity >= `links.meaning_floor` (default 0.55): returned as
  `related_beads` (top 5), kind `meaning`, evidence = the similarity and the other bead's summary. No edge.
- non-bead chunks: unchanged (auto-link >= 0.82, `candidate_orphans` 0.5-0.82).

**Change to `handleStore` and the import**: when the chunk is a bead (it has `issueFields`, or a non-empty
`issue_ref` on import), `linker.autoLink` skips neighbours that are beads, so no new automatic bead-to-bead
edge is created. The same exclude-beads option is passed by `relinkChunk` on import (`src/sync/import.ts:292`)
and by `knowledge_evolve`, or the automatic bead-to-bead edges would come back whenever a changed bead is
imported. The 6 existing ones are
local-only and harmless; `issue_show` lists bead neighbours under related beads (7.2), not as knowledge.

Meaning is a hint, never evidence on its own: at phase 0 it only orders the question "which earlier bead
does this fix?" (7.1), and the question is asked again with code evidence at the gate (7.5).

**`blocked_by` keeps its meaning**: "this bead cannot start until those beads are closed", used by
`issue_ready`. It is never written by the link system and never shown as a meaning or code link.

### 4.4 Confirmed links (stored)

A link a person confirmed: `fixes` (one bead repairs a defect in the other bead's work: the owner's
hotfix example) or `related`. Kept in `bead_links` on ONE of the two beads, the one whose ref sorts first
(6.2), and shown from both sides. A link an agent wrote over MCP is stored the same way but marked as
proposed until a person confirms it at a terminal (8).

## 5. What is stored, what is derived

**Content boundary.** The KG stores domain knowledge, not a code index (its `CLAUDE.md`). Links keep that
line: the files and commits behind a link are derived from git at query time and never stored, in the
graph or in a chunk; `kg links --path` and `--text` answer "what touched this" from git without writing
anything. The one thing stored is a person's judgment about two beads: a link confirmed or rejected
(`bead_links`, 6.2), which is domain knowledge because no file or commit can recompute it. The local cache
(the last row of the table below) is a speed-up, git-ignored and rebuilt from the same sources.

| Data | Where | Why |
|---|---|---|
| Which files a bead changed | **derived** from git at query time (4.1) | git is already shared and immutable; a ref written in the commit cannot be "forgotten at packet finish"; renames are followed when read |
| A bead's change address (MR/PR), diff hash, commit | not used for links; stays in the local packet (D3) | the commit's own message carries the ref; an address adds nothing a commit search lacks |
| Ticket keys | derived from `source` and title | already on the bead |
| Knowledge links | derived from edges | edges exist; 6.3 makes them survive |
| Meaning | derived from embeddings | never a fact |
| Confirmed and rejected links | **stored**: `bead_links` on the bead, synced | a person's judgment is the one thing git and the graph cannot recompute; needed where code fails (the logout fix) |
| Last computed result per bead | local cache `.knowledge-graph/state/links/<ref>.json` (git-ignored) | lets `kg prime` show links without git or embedding work at session start |

**Where this degrades** (said plainly in every output, 9): a shallow clone, deleted branches whose commits
never reached a kept branch, and a squash setting that drops the commit body. upcoz-mobile keeps bodies on
main (159 commits on main carry `Why:`); another project checks its own squash template once.

## 6. Where links are written

### 6.1 The `Refs:` line in commits

| Piece | Owner | What |
|---|---|---|
| Skill text | KG (the protocol rule `.claude/rules/knowledge-graph.md`, row "every commit made for a bead"; `kg-pr-flow`; workflow-tools design 3A.2) | "Every commit made while working on a bead ends with `Refs: <bead ref>`; several beads: `Refs: upcozm-a, upcozm-b`." |
| Prime line | KG (`kg prime`) | when the session has a `current_issue` or the branch's packet has a bead: `Commits on this branch end with: Refs: upcozm-a3f9k2x` |
| Gate rule **B5** (PR design 9.1; renamed from "L1" so that L1 names only a sub-project) | KG (`kg pr lint`, `kg pr gate`, M10) | every non-merge commit in `<merge-base with target>..HEAD` carries a `Refs:` trailer that names the packet's bead; a ref in free text does not count. Fix line: `git rebase <merge-base> --exec 'git log -1 --format="%(trailers:key=Refs,valueonly)" \| grep -qw <ref> \|\| git commit --amend --no-edit --trailer "Refs: <ref>"'` (only the commits that lack the trailer are amended; the branch then needs a force push, as any reword does). Switched by the shared key `pr.gate.require_bead_ref`, default `true`, locked like the other gate keys (PR design 5.0). A commit that changes only KG data paths (a hand-over committed in the change, PR design 16.1; sync files) is not judged: one `info:` line |
| A commit-message check in the project's CI | the project (D12) | optional; upcoz-mobile's `mr-hygiene` job could require `Refs:` to name a bead. The KG does not edit CI |

No git hook is installed: `.git/hooks` is per clone and collides with husky or lefthook setups; the prime
line and B5 catch the omission where it matters, before a change opens. Known limits of B5: a branch
chained on another branch of a different bead fails until it is rebased with `--onto`, and a revert branch
fails until its commits carry a trailer; both are rare under upcoz-mobile's one-commit rule, and evading
the rule (a trailer naming the bead on an unrelated commit) is trivial: it keeps a habit, it proves
nothing.

### 6.2 New chunk field `bead_links`

- On bead chunks only: `string[]`, each element `"<other ref>|<relation>|<by>|<at>|<note>"`; relation
  `fixes` (this bead fixes the other), `fixed_by` (the other fixes this one), `related` or `rejected`; `by`
  a person's name, or `agent:<session id>` for a link an agent proposed (8); `at` ISO time; `note` the
  evidence or reason (may contain `|`: everything after the fourth `|` is the note). At most one element
  per other ref.
- **A pair is stored on one side only**: on the bead whose ref sorts first (plain string order), naming the
  other. `fixes` and `fixed_by` keep the direction. Reading bead C scans every bead's `bead_links` for C
  (`listAllIssues` already loads all beads), so the pair shows from both sides.
- Written only by the new daemon method behind `issue_relate` (7.3), which edits the column of the
  storing bead in place (no re-embed, version raised, export queued like `issue_update`).
- **Sync**: listed in `SyncChunkFile`, `exportChunk`, the three import paths (new, updated,
  metadata-only) and `hasMetadataChanged`, exactly where `attachment_refs` and the PR design's
  `issue_approval` go; columns in `types.ts`, `storage/interface.ts`, `kuzu.ts` (schema, `ALTER TABLE`
  migration, create, update including the delete-and-recreate path of a re-embed, row mappers) and
  `surreal.ts`.
- **Merge on import: per other ref, the element with the latest `at` wins.** This differs from
  `attachment_refs` on purpose: a set-union can never remove, so a teammate's older copy would bring a
  rejected link back. Since a pair lives on one bead, one comparison decides it: a rejection made after a
  confirmation stays, and a person who changes their mind confirms again with a newer time.
- **A merging import re-exports.** When the merged `bead_links` differ from the file just imported, the
  import queues an export of that chunk, so git carries the merged result and every machine converges.
  Today the import never re-exports (section 2); the same gap exists for `attachment_refs` and is left as
  it is here.
- Known, not solved here: two people editing the same bead's `bead_links` on two machines both rewrite its
  sync file (column and version), so git reports a text conflict first, which a person resolves by hand, as
  for every bead field today; the import already skips an unparseable file without deleting anything. An
  `at` edited by hand into the future wins every later comparison until a newer time passes it.

### 6.3 `current_issue` edges become synced facts

`autoLinkToIssue` creates its `RELATES_TO` edge with `auto_created: 'false'` instead of `'true'`
(`src/tools/issue.ts:89`), and sets nothing else: `RELATES_TO` has no `description` property (section 2),
and a write that set one would fail and be swallowed by the catch at `:92-95`, so every anchor link would
vanish silently. The edge is a recorded fact (this chunk was written while working on this bead), not a
similarity, so it must sync and must survive `relinkChunk`; the exporter and `relinkChunk` already treat
non-auto edges so. It ships first, in sub-project L1.

Known limit: `current_issue` is per session and goes stale when the session moves on without updating it,
and from now on a stale anchor becomes a synced, permanent edge. Once PR sub-project 2 exists, the anchor
is written only when `current_issue` equals the bead of the branch's packet (M10 hands the ref, 4.1 route
3); on a branch with no packet the limit stays.

### 6.4 Backfill

- **Code kind: nothing to write.** It reads old history at query time: the 113 free-text bead refs and the
  28 ticket keys of section 3.1 work on day one (they predate `links.refs_only_since`, 4.1).
- **`KG <hex>` prefixes: not resolved.** 8 extra commits of 689, and only on the author's machine.
- **Lost `current_issue` edges: no blanket backfill.** The 712 auto-created edges touching a bead also hold
  the vector links of `handleStore` and the backward scan's links, all marked the same way; made manual,
  `relinkChunk` would never remove them, so similarity would be frozen as fact. An optional one-time script,
  `scripts/backfill-bead-edges.ts`, run on the machine that holds them, lists with `--dry-run` (the
  default) only the chunk-to-bead auto edges whose chunk was created while the bead was open: chunk
  `created_at` at or after the bead's `created_at` and, for a closed bead, at or before its `updated_at`
  (no close-time column exists; the close is in practice a bead's last write). It never lists a
  bead-to-bead edge. The filter removes the backward scan's links and the vector links made when the bead
  was stored (their chunks are older than the bead); a vector link made when a later chunk was stored looks
  exactly like that chunk's anchor edge, so no technical filter removes it. The owner reviews the list, then `--apply` re-creates the kept edges as manual
  (`auto_created: 'false'`) through the daemon, so their edge files are exported. Decision 1 (section 14).
- **Retired `bd` refs** (220 commits): left as text; they show under "earlier commits with no bead".

## 7. Where links are seen

One formatter (`src/links/format.ts`) produces both shapes. JSON (MCP and `--json`):
```json
{
  "subject": { "issue_ref": "upcozm-a1b2c3d" },
  "links": [
    { "ref": "upcozm-sjjzeuf", "title": "Auto-apply price promotion on the betslip", "status": "closed",
      "kind": "confirmed", "relation": "fixes", "by": "Kiet", "at": "2026-12-09T08:00:00Z", "note": "..." },
    { "ref": "upcozm-sjjzeuf", "kind": "code", "score": 9.1,
      "evidence": [ { "file": "lib/.../bet_type_price_promotion_label.dart", "df": 2 },
                    { "commit": "bab8b6896", "date": "2026-10-01", "subject": "feat(betslip): ...", "names": "upcozm-sjjzeuf" } ] },
    { "ref": "upcozm-n1pak6m", "kind": "knowledge", "score": 4.6,
      "evidence": [ { "chunk": "3f2a9c1b", "category": "rule", "summary": "..." } ] },
    { "ref": "upcozm-rp9f5e1", "kind": "meaning", "score": 0.66, "evidence": [ { "summary": "..." } ] }
  ],
  "commits_without_bead": [ { "commit": "929473e99", "date": "2025-11-26", "subject": "improve banner", "score": 4.4 } ],
  "hidden_rejected": 1,
  "missing": [ "meaning: Ollama not reachable" ]
}
```
Text (CLI, prime, the skill's summary to a person), grouped by bead, best kind first, at most 5 beads:
```
Related to upcozm-a1b2c3d "Betslip +x% shows as grey text" (open)
  upcozm-sjjzeuf Auto-apply price promotion on the betslip (closed)
    fixes   confirmed by Kiet 2026-12-09
    code    9.1  shares bet_type_price_promotion_label.dart (2 commits) + 1 more; bab8b6896 2026-10-01 feat(betslip): show an auto-applied ...
  upcozm-n1pak6m FT-1125 race detail on a CLOSED race shows only Win & Place (closed)
    knowledge 4.6  both linked to rule 3f2a9c1b "..."
  upcozm-rp9f5e1 Betslip touches in-review bets ... (closed)
    meaning 0.66  similar text (suggestion)
  Earlier commits with no bead: 929473e99 2025-11-26 improve banner (4.4)
  Missing: meaning (Ollama not reachable). 1 rejected link hidden.
```

### 7.1 When a bead is created

`issue_create` returns, next to `auto_linked_chunks` and `candidate_orphans`, a new `related_beads` list:
meaning (4.3) and, when the session's branch already has changes, code (4.1 route 3, under the timeout of
7.3). Its `next_step` text adds: "Show related_beads to the person as hints; for a hotfix ask which earlier
bead it fixes, then propose it with `issue_relate {relation: "fixes"}`; the person confirms it at a
terminal (`kg links confirm`)." At creation a hotfix has no commit and usually no diff, so the list is
meaning only (similarities of 0.62-0.72, with 5-20 other beads at >= 0.60, finding 4): a hint that
orders the question, never an answer. The question is asked again at the gate (7.5). Knowledge is empty at
creation (no chunk is linked yet).

### 7.2 `issue_show`

Gains `related` (the JSON above). Its `linked` list keeps chunks only; a neighbour that is a bead (one of
the 15 existing bead-to-bead edges) is listed under `related` with kind `edge` and its relation, so beads
and knowledge are no longer mixed in one list. Code kind
runs only when `issue_show` is called with `with_code: true` or from `kg links`, because it costs 1-2 s
and needs the project's git; the confirmed, knowledge and meaning kinds always run. With `with_code`, the
code kind is computed in the MCP client process and merged into the daemon's answer (7.3).

### 7.3 One lookup, starting from a bead or from a problem

- MCP tool **`issue_related`** `{issue_ref?, paths?, text?, kinds?, limit?}` (read only) and the command
  **`kg links <ref> | --path P... | --text "..." [--json]`**. Exactly one subject. `links` is dispatched
  before the global `parseArgs`, like `pr` and `settings` (PR design 3.2): `kg links --text "TypeError:
  x"` would otherwise exit with "Invalid port number".
- **git never runs under the daemon's RPC mutex** (one slow `git log -S` of 5.2 s would stall every other
  tool call). It runs in the calling process: `kg links` in the CLI; `issue_related` and `issue_show
  {with_code}` in the MCP client (`src/client.ts`, which already answers `session_list` and
  `session_update` itself), which asks the daemon for the stored, knowledge and meaning kinds and merges the
  code kind it computed. The one exception is `issue_create`'s route 3 (7.1), which the daemon runs with a
  timeout (`links.git_timeout_ms`, default 2,000); past it the code kind is listed under `missing`.
- `paths`: a file or a folder. The footprint is those paths; the answer lists the beads and the commits
  without bead that touched them, each with its subject line and, when the message has one, the first
  sentence after `Why:` ("why"). A folder is followed by `git log -- <folder>` (no `--follow`, which takes
  one file).
- `text` (a later sub-project, 12; an error message, a log line, a user's words): (a) meaning over beads,
  (b) `knowledge_query` over chunks, as today, (c) code: first the translation files (`links.text_paths`;
  upcoz-mobile: `assets/translations/**`) for the text, which yields its key, then `git log -S"<key>"` over
  `links.source_paths` for the code that uses that key, and `git log -S"<text>"` there as well for text
  that is not translated (measured: 5.2 s over the whole upcoz-mobile repo, 0.3 s with `-- lib`). Searching
  code first missed a real case: "Failed to update Quick Bet settings" found only a sweep that compiled the
  translations, while the feature's commit was under `assets/` (a reviewer's run). Hits from (c) are mapped
  to beads as in 4.1.
- **`issue_relate`** (MCP, write) `{issue_ref, other_ref, relation: fixes|fixed_by|related|rejected,
  note}`: records a PROPOSED link, `by` = `agent:<session id>` set by the client, never taken from the
  caller. **`kg links confirm <ref> <other> --relation R [--by NAME] [--note TEXT]`** (CLI) records a
  confirmed link with a person's name; it refuses when standard input is not a terminal, the same check
  and the same reason as `kg pr approve` (PR design 8.4: `issue_approve` is not an MCP tool so that an
  agent cannot record a person's approval). Both go through one daemon method, which checks that both refs
  exist, stores the element on the bead whose ref sorts first (6.2), and refuses a `rejected` element whose
  `note` is empty (8).
- A chunk id (a decision, a rule, a learning) as the subject, "which beads is this linked to, and what are
  theirs", comes in a later sub-project (12).
- `kg links` works without the daemon for the stored, code and knowledge kinds (it reads
  `.knowledge-graph/sync/` like the PR design's `bead.ts`); meaning needs a running daemon and is listed
  under `missing` otherwise.

### 7.4 `kg prime`

Only when the session has a `current_issue` or the branch's packet names a bead, after the short KG rules
(and after the PR packet block when present), at most 5 lines, read from the local cache (5) with no git
or model call. The cache and the related part of the block come in a later sub-project (12); sub-project L1
prints only the `Commits on this branch end with:` line.

```
## Related beads (upcozm-a1b2c3d, computed 2026-12-09 08:10)
  fixes upcozm-sjjzeuf Auto-apply price promotion on the betslip (closed)
  code 9.1 upcozm-sjjzeuf ...; knowledge 4.6 upcozm-n1pak6m ...
Commits on this branch end with: Refs: upcozm-a1b2c3d
Full list: kg links upcozm-a1b2c3d
```
No cache yet: only the last two lines.

### 7.5 The PR flow

| Phase (PR design 1A) | What links add |
|---|---|
| 0 Ticket received (a hotfix) | after `issue_create` of the hotfix's bead the skill shows `related_beads` as hints and asks the person which earlier bead the hotfix fixes; an answer is proposed with `issue_relate` and confirmed by the person with `kg links confirm` |
| 1 Epic (a feature) | the feature's bead is created here (PR design 1A, 8.1); the skill shows its `related_beads` the same way |
| 2 Output | the skill runs `kg links` on the branch's bead; rules linked to the related beads feed grounding through the `kg` source kind of `sources.json`, learnings (`life:*`) through its `life` source kind (PR design 7.3) |
| 4 Implementation | the prime line keeps `Refs:` in every commit |
| 6 Gate | rule B5 (6.1); and the question of phase 0 is asked again, now with code evidence: `kg links` on the branch's bead runs blame and file history over the branch's diff (4.1 route 3), and the skill shows the person any bead it finds that no stored link names yet |
| 6 Hand-over | the rendered Epic's footer (PR design 8.6) gains one line, `Related beads: upcozm-sjjzeuf (fixes, confirmed by Kiet), upcozm-rp9f5e1 (related, proposed by agent)`, stored links only, each marked confirmed or proposed, so the reviewer sees which is which |

## 8. Trust

| Kind | Status | Created by | Removed by |
|---|---|---|---|
| confirmed (`fixes`, `fixed_by`, `related`) | fact | `kg links confirm` at a terminal, with the person's name | a `rejected` element (latest wins) |
| proposed (the same relations, `by` = `agent:<session>`) | suggestion, shown as proposed | `issue_relate` over MCP | a person's confirm or reject (latest wins) |
| code | evidence, recomputed | nobody: derived | rejecting the pair |
| knowledge | evidence, recomputed | derived from edges | rejecting the pair, or `knowledge_delete` of the edge's chunk |
| meaning | suggestion | derived | rejecting the pair |
| edge (existing bead-to-bead graph edge) | as its origin: manual = fact, automatic = suggestion | today's tools; no new automatic one (4.3) | rejecting the pair hides it |
| `blocked_by` | ordering fact | `issue_create` / `issue_update` as today | `issue_update` |

- An agent may compute and show every kind without a person, and may PROPOSE a link (`issue_relate`); a
  proposal never hides a pair and never counts as confirmed. Only a person at a terminal confirms or
  rejects (`kg links confirm`), the same reason `issue_approve` is not an MCP tool. Nothing creates a
  confirmed link on its own, from any score. The Epic footer and every output say which links are proposed.
- A rejection needs a reason: the daemon method refuses a `rejected` element whose `note` is empty (7.3);
  `kg links --all` shows hidden pairs with that reason.
- Honest limit: the KG cannot prove that `by` is a person; a pseudo-terminal passes the terminal check
  (same as the PR design's 9.6 "local marks stop mistakes, not cheats").

## 9. Degradation: every output says what is missing

| Situation | What still works | The `missing` line |
|---|---|---|
| No `Refs:` habit | free-text refs, ticket keys, branch diff; "earlier commits with no bead" | `code: 12 of the last 200 commits name a bead; add Refs: <bead> to commits` |
| No architecture docs | everything (links use files and folders, not modules) | nothing |
| Empty KG / no beads | the code kind lists earlier commits; `--path` and `--text` answer with commits | `no beads yet` |
| No git, or not a repo | knowledge and meaning | `code: not a git repository` |
| Shallow clone | code over the history present | `code: history starts at <date> (shallow); git fetch --unshallow` |
| Ollama down | code, knowledge, confirmed | `meaning: Ollama not reachable` |
| Daemon not running (CLI) | confirmed, code, knowledge (synced edges only) | `meaning: daemon not running` |
| Squash drops commit bodies | branch commits while the branch exists | `code: no commit on <default branch> names a bead; check the squash message template` (printed when the branch has commits naming beads and the default branch has none) |

## 10. Where the code lives (`docs/architect`, gates O1 and O2)

New files, all in **M05 Work tracking** (its responsibilities gain "find related beads by code, knowledge
and meaning; record confirmed links"; `does_not` gains "call a git host"):

| File | Content |
|---|---|
| `src/links/git-history.ts` | the git reads of 4.1: commits naming refs and keys (word-bounded; `Refs:` trailers after `links.refs_only_since`), blame of removed or changed hunks, per-file `--follow` logs, the branch diff, the commit-size cache, shallow detection, `git log -S`; a thin `runGit` wrapper (argument arrays, no shell, a timeout); called from the CLI and the MCP client, and from the daemon only under the timeout of 7.3 |
| `src/links/related.ts` | the five kinds, scoring and floors, rejection filter, the cache file, the `missing` list |
| `src/links/format.ts` | JSON and text shapes of section 7 |

Changed files: `src/tools/issue.ts` (M05: scan split, `related_beads`, `issue_show.related`,
`issue_related`, `issue_relate`, `autoLinkToIssue` edge flag), `src/tools/store.ts` (M03: skip beads in
autoLink for a bead), `src/engine/linker.ts` (M04: an exclude-beads option, also passed by `relinkChunk`),
`src/client.ts` (M01: two tools; the code kind of `issue_related` and `issue_show {with_code}` computed
client-side, 7.3), `src/daemon.ts` (M02: routes), `src/types.ts`, `src/storage/*.ts` (M07: `bead_links`),
`src/sync/format.ts`, `export.ts`, `import.ts` (M06: the field, its latest-wins merge, the exclude-beads
relink, and an export queued after a merge that changed the chunk, 6.2), `src/cli.ts` (M09: `kg links`
and `kg links confirm`, dispatched before `parseArgs`; the prime line and block), M10's `lint.ts` and
`gate.ts` (rule B5), skill texts.
Settings keys (PR design section 5, shared layer): `links.ticket_pattern`, `links.ignore_paths`,
`links.sweep_files`, `links.code_min_score`, `links.code_relative_floor`, `links.refs_only_since`,
`links.hub_chunk_beads`, `links.meaning_floor`, `links.source_paths`, `links.text_paths`,
`links.git_timeout_ms`, `pr.gate.require_bead_ref`. Until the settings layers exist (PR sub-project 2),
built-in defaults apply.

## 11. Tests (each written first and seen failing; no host, no model)

Style: `scripts/*-test.ts` with `npx tsx`, temporary folders, scratch git repositories, a temporary
KuzuDB, and a fake embedder that returns fixed vectors.

| Script | Cases |
|---|---|
| `scripts/links-git-test.ts` | a scratch repo with commits naming beads in `Refs:` trailers and in free text, a ticket key, a rename, a split, a generated `*.g.dart` file, a 60-file sweep, a hub file touched by every commit: footprint of a bead; a fix that changes lines finds the commit that wrote them by blame, ranked before file history; a pure insert falls back to file history; candidates follow the rename; the split commit is shown as "moved by", not as a link; the generated file and the sweep are dropped; the hub-only candidate scores under the absolute floor, and a candidate under half the top score is hidden by the relative floor; the feature commit ranks first; a ref in free text counts before `links.refs_only_since` and not after it; `FT-1140` does not match a commit naming `FT-11401`; a shallow clone reports `missing`; uncommitted changes join the footprint of the current branch's bead |
| `scripts/links-sync-test.ts` | `bead_links` round-trip through export and import; a pair confirmed from either bead is stored on the bead whose ref sorts first, and `fixes` / `fixed_by` keep the direction; latest-wins: a confirm made on machine A and a later reject made on machine B, imported both ways -> rejected on both; a newer confirm beats an older reject; an import whose merge changed the chunk queues its export; a metadata-only change imports; an unparseable file deletes nothing; `issue_relate` over MCP stores `by: agent:<session>` whatever the caller passed, and the element shows as proposed; `kg links confirm` with standard input not a terminal is refused; a `rejected` element with an empty note is refused |
| `scripts/links-related-test.ts` | knowledge kind with a hub chunk above `hub_chunk_beads` ignored, and an `operational` chunk counted; meaning kind returns beads but creates no edge; a stored bead creates no bead-to-bead auto edge, and neither does the import of a changed bead (relink); `blocked_by` never appears as a link; a rejected pair is hidden from all kinds and counted; a proposed pair hides nothing |
| `scripts/links-anchor-test.ts` | a chunk stored under `current_issue` gets an edge with `auto_created: 'false'` and no other property, and the write does not fail; the edge is exported; `knowledge_evolve` of the chunk keeps it; the backfill dry run lists a chunk created while the bead was open and not one created before it |
| `scripts/pr-gate-test.ts` (extended) | B5: a branch with one commit missing the trailer fails with the fix line; a commit naming the ref only in its body still fails; the `--exec` fix makes it pass; the key set to false skips B5 |
| `scripts/links-format-test.ts` | the text block of 7 and the prime block from a fixed cache file, byte for byte |

Manual acceptance (one time, recorded in the PR of sub-project L2): `kg links --path` on the six fixes of
3.3 in upcoz-mobile reproduces the ranks of finding 7 (blame) and of that table (file history), and the
number of wrong commits above the floors is written down next to finding 3's.

## 12. Build order

Each sub-project is usable alone; each adds its files to M05's `owns` and runs `sync-docs`.

| # | Sub-project | Done when |
|---|---|---|
| L1 | The anchor-edge fix (6.3), shipped first; the optional filtered backfill script (6.4, decision 1); the `Refs:` habit (skill texts, the prime line of 7.4); rule B5 (6.1) | `links-anchor-test` green; on upcoz-mobile the dry run lists the edges for the owner's review; `pr-gate-test` B5 cases green |
| L2 | Code kind (blame, then rarity-weighted file history), `kg links <ref>` and `--path` with `issue_related`, the confirmed `fixes` link (`bead_links`, `issue_relate`, `kg links confirm`, the merge and re-export of 6.2), the meaning hint of `related_beads` on create, the beads-excluded autoLink and relink | `links-git-test`, `links-sync-test`, `links-format-test` green; the manual acceptance of 11; creating a bead for a real past fix in upcoz-mobile shows the feature's bead as a candidate and a person can confirm `fixes` at the terminal |
| later | Each its own sub-project, in any order: the knowledge kind (4.2, with the `operational` layer); `kg links --text` (7.3: translations first, then key -> code); a chunk id (a decision or a learning) as the subject of `kg links`; the related part of the prime block and its cache (7.4) with `issue_show.related` | `links-related-test` green for the knowledge kind; each sub-project names its own cases |

Order with the PR flow, as built: the anchor fix, the backfill script and the `Refs:` habit need nothing
from the PR flow and can start now. Rule B5 lives in M10's `lint.ts` and `gate.ts`, so it lands on top of
PR sub-projects 2 (lint) and 3 (gate and hook). L2 touches `issue.ts` and the storage columns, as PR
sub-project 1 (bead edits) does, so it starts after 1; `bead_links` is one more independent `ALTER TABLE`
(every migration in `src/storage/kuzu.ts:186-204` is its own statement), so it needs no batching with
`issue_approval`, which is PR sub-project 3. The code kind's route 3 uses `current_issue` until PR
sub-project 2 provides the branch's packet bead (4.1).

## 13. Left out (YAGNI)

| Left out | Why |
|---|---|
| A stored file footprint on the bead (files, modules, diff hash, MR address) | git holds it; a stored copy is the thing that rots (5) |
| Module-level lookup (`--module M05`) | `--path <folder>` answers it; add when `kg pr modules` (PR design) exists |
| Resolving `KG <hex>` prefixes and retired `bd` refs | 8 extra commits of 689, machine-local; `bd` refs have no bead |
| Automatic confirmation above a score | measured: code fails on hub-only cases and meaning never reached 0.82 for true pairs; a person decides |
| More relation types (`follows`, `duplicates`, `caused_by`) | `fixes` is the owner's case, `related` covers the rest; a type is one word when needed |
| A git hook that writes `Refs:` | per-clone, collides with project hook managers; prime line plus B5 suffice |
| Reading the host for MR links or chained PRs | D12 |
| Links between plain chunks by code | beads are what people track; chunks keep their edges |
| A dashboard view of links | `kg links` and `issue_show` first |

**Not linked yet**, so the word "everything" of D20 is honest about where this design stops: commits that
name chunks by a `KG <hex>` prefix (machine-local ids, 3.1); chained PRs and MR addresses (local to a
packet, D12); modules (`--path <folder>` stands in for them); attachments (documents are derived from the commits that name the bead: workflow-tools design 6); a chunk or decision as the
subject of a lookup until its later sub-project (12); learnings until the knowledge kind exists.

## 14. Decisions for the owner (both taken as recommended, 2026-12-09)

1. **Which lost `current_issue` edges to backfill on your machine** (6.4). No blanket backfill of the 712
   auto edges: the script's dry run lists only the chunk-to-bead edges whose chunk was created while the
   bead was open; you review that list, drop what you do not recognise, and only the kept edges are
   re-created as manual and synced. Similarity and backward-scan edges are never promoted on purpose (one
   made when a later chunk was stored cannot be told apart, so your review is the filter).
   Recommendation: filtered and reviewed; without it the knowledge kind starts from today on other
   machines.
2. **Rule B5 blocks by default** (`pr.gate.require_bead_ref: true`). Recommendation: yes; D20 is the main
   purpose and the fix is one command. The alternative is a warning only, and the October-November data
   shows the habit dies without a check.

## 15. What was checked, and how

| Claim | Checked by |
|---|---|
| Backward scan skips beads; bands 0.82 / 0.5; layers skipped | `src/tools/issue.ts` `scanBackwardCandidates` |
| `handleStore` auto-links a bead to other beads | `src/tools/store.ts` (`linker.autoLink` after create), `src/engine/linker.ts` (no bead filter), `src/config.ts` (0.82, 0.68); 6 such edges in the upcoz-mobile database copy |
| `current_issue` edges are auto-created, never synced, deleted by relink | `autoLinkToIssue` in `issue.ts`; `exportEdge` in `src/sync/export.ts`; `relinkChunk` in `linker.ts` called from `src/tools/evolve.ts` and `src/sync/import.ts`; `deleteAutoRelations` in `src/storage/kuzu.ts` |
| `attachment_refs` merge is a set-union | `unionAttachmentRefs` in `src/sync/import.ts` |
| `sync_id` differs from `id` | `src/tools/store.ts` (`randomUUID()` for `sync_id`) |
| Every number of section 3 | scripts in `/tmp/kg-links-measure/scripts/` (`resolve.py`, `coverage.py`, `codelinks2.py`, `meaning.py`, `knowledge.py`) over a read-only copy of upcoz-mobile's database, its sync folder and `git log origin/main`; their output in `/tmp/kg-links-measure/*.out` |
| 39 `Refs:` lines, 3 naming a bead | `git log origin/main --format=%B \| grep '^Refs:'` |
| Git timings | `time` on upcoz-mobile: full-history file list 1.27 s; one `--follow` 0.07 s; one `--grep` 0.07 s; `-S` 5.2 s whole repo, 0.31 s under `lib` |
| Squash keeps bodies in upcoz-mobile | 159 commits on `origin/main` carry `Why:` |
| Module ownership and free names | `docs/architect/arch-kit.yaml` (O1/O2 over `src/**/*.ts`), `M05-work-tracking/module.yaml`; the PR design's bead rules stop at B4, so B5 is free, and its rule index (9.7) now lists it |
| `RELATES_TO` has no `description` column; the anchor write's error is swallowed | `src/storage/kuzu.ts:210` (`auto_created STRING` only), `:214`; `src/storage/surreal.ts:127`; `src/tools/issue.ts:88-95` |
| The import never re-exports a merged chunk | `src/sync/import.ts`: no exporter call besides `importAllFlushed`'s flush before the import (`:77-86`); `unionAttachmentRefs` at `:521` |
| `relinkChunk` on import and on evolve | `src/sync/import.ts:292`, `src/tools/evolve.ts:250`, `src/engine/linker.ts:180-189`; `handleStore` passes no layer (`src/tools/store.ts:347-353`) |
| Kuzu migrations are independent statements | `src/storage/kuzu.ts:186-204`, one `ALTER TABLE` per column |
| No close time on a bead | no `closed_at` or similar field in `src/tools/issue.ts` or `src/types.ts` |
| `KG <hex>` counts | `git log origin/main --format=%B` on 2026-12-09: `KG[ :]+[0-9a-f]{8}` 113 distinct, `KG [0-9a-f]{8}` 111; the design's file holds 117 |
| Hotfix packets have a bead | the PR design as of this writing (1, 1A, 4.1) |

Not checked: GitLab's squash template in other projects; `git commit --trailer` behaviour on git older
than 2.32; the speed of `--follow` on a repository much larger than upcoz-mobile; the cost of `git blame` per
hunk, and the blame ranks of finding 7 (a reviewer's run, not re-run here); whether the 3.0 floor, the
relative floor of 0.5 and the 0.55 meaning floor hold in a second project (they come from six fixes in
one); the extracting regex behind the 117 hex prefixes.
