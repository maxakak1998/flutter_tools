---
name: kg-work
description: Use when the person asks for any work (a bug, a feature, a fix, a report such as a ticket, screenshot, log or message, a client request), types /kg-work, or sends a new request in the middle of a goal.
---

# kg-work: every task ends in the packet

```
request -> 1 Understand -> 2 Locate -> 3 Classify -> 4 Plan -> agent review; a person stop where pr.approvals says owner
        -> per task [ 5 Do + commit -> 6 Prove -> 7 Tick + commit ] -> 9 Hand over -> 10 Learn
        any problem, at any block -> 8 Write back first, then resume
```

## Invariants

- The four files (the Epic, the output contract, the task file, the proof file) are the output and the source of truth.
- Where `pr.approvals.epic` or `.output` is `owner`, no code before the person has reviewed the Epic and the output contract with you in chat (Person stops); where it is `agent`, code starts after the agent review.
- Every problem is written back into its file before the next step. One goal is one packet.
- Irreversible actions (a production tag, deleting data, sending anything outside the team) stop for the person.
- The agent runs every `kg` command. Never ask the person to run one; propose bead links with `issue_relate`.

## Blocks

Each block: do X -> tool -> done when Y. Load the named KG skill, then list `.claude/skills/` and load the project
skills whose description fits the area of code. Never copy their rules here.

1. **Understand**: read the report (a ticket, screenshot, log or message) -> `knowledge_query`, skill `kg-exploring` -> done when you can state the ask in one sentence.
2. **Locate**: `kg change modules --paths <paths>`, `knowledge_query`, code search; keep the module ids it prints -> done when you know the files, the module ids and the rules that hold there.
3. **Classify**: the table below, skill `kg-beads` -> done when the request is one of the four classes.
4. **Plan**: `git switch -c <slug>` from the target branch; draft the Epic in `/tmp/<slug>-epic.md`, `kg change epic check --file /tmp/<slug>-epic.md`, then `kg change epic review --file /tmp/<slug>-epic.md` (an independent agent reads only the Epic and answers; fix the findings you agree with, answer the others with `--answer P<n>=TEXT`, and run it again until it prints `Converged: yes`; always fix a blocker or high finding); then `kg change bead write --new --file /tmp/<slug>-epic.md` (the file's title line becomes the bead's title and the rest its description, up to 30,000 characters; never a raw daemon call; the same Epic later: `kg change bead write <ref> --file F --version N` (N: the bead version your text is based on, from `issue_show`), last write wins; a packet already open for that bead then moves onto the new version with `kg change bead refresh`); the Epic stop (Person stops): with `owner`, `kg change ask epic --bead <ref>` and the person reviews the Epic together with the findings.
   Then: record the module ids of block 2 on the bead, `issue_update {issue_ref: <ref>, modules: [<ids>]}` (no reason for the first modules), then `kg change new <slug> --bead <ref>` (it refuses without a current review of the Epic text: an edit of one word needs a new review), write the output contract and the task file, `kg change output review` (the same review for the output contract), `kg change lint --planning` (it judges the plan only: no diff, no proof file yet); the output stop (Person stops): with `owner`, `kg change ask output` and the person reviews the output contract with the findings -> done when `--planning` exits 0 and the person said yes where the point is `owner`.
5. **Do one task**: `state_set_context {current_issue: <bead>/<packet>/<T-id>}` (the ref after `Next ready step:` in `kg change status`), skill `kg-session-state`, edit, commit the code with `Refs:` -> done when the change works and is committed.
6. **Prove**: Once the code of the last task is committed, before its proofs, run `kg change validate --early` in the background: it is advice, the gate still runs the full check; for a finding, repair the whole kind of input it names, not the one example. Then, on a clean tree, `kg change evidence run --row <ids> -- <test command>`. A row that only says a test passes may be proven by the build server run of the pushed commit when the project has a script for it: its first output line is `ci-run: <run number> <full commit>`, and the proof counts only while that commit is the head. Run the script alone first; it says what is missing. A test the server skipped is run here; one that failed and then passed is fixed first. For a check a command cannot show, capture a file outside the work tree (`/tmp`; a file inside it makes the tree dirty) and `kg change evidence attach --row <ids> --steps "<replay steps>" <file>` (a new attach after a change replaces the old capture; `kg change evidence detach <id>` drops one); then `kg change evidence sync` -> done when every proof is for the current code and the row is proven.
7. **Tick**: `kg change tick T-x` -> done when it prints `ticked T-x`. The packet stays in `.knowledge-graph/state/pr/` on this machine; nothing of it is committed.
8. **Write back**: stop, put the problem in the file it belongs to, `kg change lint` -> done when lint is clean.
   A change to the Epic or the output contract is written (`kg change bead write <ref> --file F --version N` (N: the bead version your text is based on, from `issue_show`) for the Epic; then `kg change bead refresh` moves the open packet onto the new version), reviewed again and, where its point is `owner`, asked again.
9. **Hand over**: when the change touches a module of the project's map, `kg change modules --diff --write`, then fill each row of `modules.md` in the packet: `changed` after you edited that module's docs folder (commit it), or `unchanged` with the reason its purpose, limits, contract, diagrams and decisions still hold; then `kg change lint --complete`, `kg change gate` (where validation is required, `kg change gate` starts the code validator once nothing else is missing: run it in the background; a draft is no reason to wait); list each attached file with its path and replay steps in chat, then the hand-over stop (Person stops): with `owner` the person reviews them on their machine and you go on after their ok; then push the code, `kg change export`, run the command it prints, `kg change export --url <address>` -> done when the gate passes (the packet is never pushed). A proof that needs the pushed commit (the checks on the host) cannot pass before the push, so the order is: push, `kg change export --draft`, run the draft open it prints, `kg change export --draft --url <address>`, wait for the checks on the host, prove the row and tick its task, `kg change gate`, `kg change export --url <address>`, then mark ready. After a fix commit on a ready change, take it back to draft with its push: `gh pr ready --undo <n> && git push` (GitLab: `glab mr update <n> --draft && git push`), prove again, export ready again. Run each `kg change ...` command and each `gh`/`glab` command that changes the change as its own Bash call, because the gate hook judges a whole command line before any part of it runs. Merge only when every task is ticked and the proof file is complete.
10. **Learn**: `life_store` (skill `kg-life-knowledge`), `knowledge_validate` (skill `kg-lifecycle`), `issue_close` -> done when the bead is closed.

Work-in-progress commits inside a task are fine; they hold code, never packet files.

## Also

- Commit message end: the `Refs:` line and the `Co-Authored-By:` line are ONE paragraph at the very end, no blank line between them and nothing after them (git reads trailers only from the last paragraph). Check with `git log -1 --format=%B | git interpret-trailers --parse`. After a commit with a wrong end, the hook names the fix.

```
Refs: <bead ref>
Co-Authored-By: Claude <noreply@anthropic.com>
```

- An Epic is for a reader who is not an engineer: judge it for plain wording before the person sees it (a 2-3 line summary first, everyday words, short sentences, every internal name explained, one example per rule, each criterion as "When X, then Y").
- Sources: record each item's source in `sources.json`; a stored chunk is a rule only if trusted (`pr.grounding.min_confidence`).
- An empty or unreachable KG: `kg change new ... --grounding empty|unavailable`.
- A small fix: `kg change templates show --short`, then `kg change new ... --short`.
- Person stops (the Epic, the output contract, the hand-over): `pr.approvals.<point>` is the one switch (`kg settings show`). `owner` means stop and record: run `kg change ask <point>`, start `kg change wait <id>` as a background command, end your message with the line `Approve <point> <id>?`, then end the turn. The person answers on kg board or in chat; after a plain chat reply run `kg change approve <id>` or `kg change reject <id> --reason TEXT`. `agent` means no stop and no record: `kg change ask <point>` writes nothing and says so, and you go on. An urgent packet's hand-over is the person's whatever the setting says. The release follows the same rule (`kg change ask release`); an action that cannot be undone still stops for the person. `kg change approved <point>` checks without asking.
- A review file comes back: `kg change feedback <file>`, then store each finding with `life_store`.

## If-then

| If | Then |
|---|---|
| two hypotheses failed | ask the person |
| a file outside the bead's modules | widen the scope and write the reason in the task file |
| lint gives `O3` (the change touches a module the bead does not name) | `issue_update {issue_ref, modules: [<all ids>], modules_reason: "<why the work spans it>"}` (the reason is needed when the bead already names modules), then `kg change bead refresh` |
| proof is stale (the code changed after the run or the attach) | commit, run block 6 again |
| the Epic or the output contract must change | stop, `kg change bead write <ref> --file F --version N` (N: the bead version your text is based on, from `issue_show`), then `kg change bead refresh` moves the open packet onto it, review again; where its point is `owner`, ask the person again |
| a tool or hook blocks | load `kg-troubleshooting`, never bypass |
| a line starts with `no further code check` | do what its `fix:` says: a table of situations for the requirement (every combination one row, a `Test:` line that runs them all), `kg change output review`, then the code for each situation; where the person decides, `kg change ask recheck` with `--split`, `--limit` or `--go-on`, show them the question and end your turn; never edit `verdicts.jsonl` |
| the hook blocks a code commit | no packet: open it (`kg change new`); packet unfilled: fill it, `kg change lint`; no current agent review: `kg change epic review <ref>` or `kg change output review` (an edit of the text makes the old review stale) |
| `kg change tick` refuses (no proof, or an earlier task is open) | prove or finish the earlier task, tick again |
| a proof run fails | write a `- [PB-n]` item in the task file's problem list that names the run id (`r-xxxxxxxx`), fix the code, prove again; `kg change lint --complete` fails (E8) until it does |
| a test must fail on the old code (a bug fix, a red-first proof) | on the commit before the fix, `kg change evidence run --old-code --row <ids> -- <test command>` (or `evidence attach --old-code` for a log); it stays valid after later commits and a rebase; a run that exits 0, 126, 127 or 128 and above does not count, so change the test until it fails |
| a restart (new session, `/clear`, a rebase) | `kg change status --resume`, then `kg change evidence rerun`; untick only the tasks it marks `--undo`, then prove and tick them |
| a brief to an agent that cannot write files (a plan or read-only agent) | name the file the lead saves its report to, or the report is lost |
| a step bead looks wrong | edit the task file, `kg change todo sync`; `kg change abandon --reason TEXT` drops the packet (only with the person's consent: end your message to the person with the line `Drop and close without proof: <ref>?` and run it after they answer yes); never `issue_*` on a step |
| a bead must close with no packet proof (`no_packet_reason`) | ask the person first: end your message with the line `Close without proof: <ref>?`; the close goes through after their yes (or after they write `close <short ref>`); never decide it yourself |
| an umbrella bead closes through the done beads in its `blocked_by` | first write the coverage table (columns item, verdict fixed/ruled/moved, by, proof) and run `kg change coverage review --umbrella <ref> --file <table> --commit <sha> --ci <capture>` (`kg change coverage check` runs the same checks with no reviewer); when it passes, `issue_close` needs no consent; when the refusal says `coverage path not used: <why>`, fix that or ask the person with the line `Close without proof: <ref>?` as above |
| a check that needs eyes or an outside system | capture what fits the team with the project's own skills: a recording or screenshots for a UI, a request/response transcript or logs for an API, a test report for QC, a query result for data; attach it (block 6) |
| the person asks whether X is done, or where the evidence is | `issue_show` on the bead (its `evidence` section), `kg change lint --complete`, then list the files with paths and replay steps |
| a new request | block 3 first |

## Classify

| Class | Do |
|---|---|
| 1. same scope, same acceptance | add a task line to the task file; the goal stays |
| 2. same goal, scope or acceptance changes | edit the Epic and the output contract (with the person where their point is `owner`); the goal follows the Epic |
| 3. independent, not urgent | `issue_create` its own bead; it waits in `issue_ready`; the goal stays |
| 4. independent, urgent | commit work-in-progress or stash, `goal_clear`, new branch, `kg change new` on the new bead; the old packet stays as it is |

## Autonomy

Only when the person is away and asked for it: `kg change new <slug> --bead <ref> --review agent --author-model <the model that writes the code>`. The gate then asks for more: the code validator is required (V1 to V3; `kg change gate` starts it), the validator runs on another model family than the author (V4; choose the validator's model with `code_validator.model`), and both review records say pass (V5; a review that says fail or needs_review is answered in the text, then run again). `kg prime`, `kg change status` and `kg change export` show `Review: agent`. `--review agent` decides no stop: `pr.approvals` does. An `owner` point is changed to `agent` only on the person's words ("approve it yourself from now on"), with `kg settings set pr.approvals.<point> '"agent"' --shared`. There is no waiver for one piece of work: after "do not ask me for this one" an `owner` stop stays, and a plain "ok" to its question is enough. Irreversible actions still stop for the person. An urgent packet never uses this: it takes the person's one review before merge.

## Urgent

Only the person declares urgent: they write "urgent" (or `/kg-work urgent`) with the task. Never decide it yourself; the hook records the person's own words and `kg change new --urgent` refuses without them. Urgent is faster, nothing is dropped: all four files exist and pass the same lint, code starts before any review, and the person reviews once, before merge.

1. Lead: `kg change bead write --new --priority p0 --file F` a p0 bead (the Epic is its description). Your own branch, packet and goal stay as they are.
2. Lead: `git worktree add -b hotfix/<slug> <repo>/.claude/worktrees/<slug> <target>`, then start a teammate in that folder; it shares this project's beads and packets.
3. Teammate: `kg change new <slug> --bead <ref> --urgent` (short texts, branch `hotfix/<slug>`), fills the Epic, output contract and task file, and codes without waiting for a review; blocks 5 to 7 as usual.
4. Teammate: `kg change lint --complete`, `kg change export`, then ONE hand-over message to the lead: the four files, the proof list and the change.
5. Lead: passes it to the person. When they answer, `kg change review --person` records it (it needs the person's reply after the export, and binds the packet and the diff); `kg change gate` passes only then, and fails again if either changes. Merge, `issue_close`, remove the worktree.

## Examples

- **Reported bug** (a ticket, screenshot, log or message): Understand (read the report) -> Locate -> Classify -> Plan -> [Do -> Prove -> Tick] -> Hand over -> Learn.
- **Production hotfix**: Understand -> Locate -> Classify (class 4 if mid-goal) -> Plan with `kg change new <slug> --bead <ref> --short` -> Do -> Prove -> Tick -> Hand over -> Learn. The production tag stops for the person.
- **Feature from a spec or design link**: Understand (the spec) -> Locate -> Plan (tasks ordered with `(after T-x)`) -> [Do -> Prove -> Tick] per task -> Hand over -> Learn.
