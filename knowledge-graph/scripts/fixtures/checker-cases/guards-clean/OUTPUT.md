# Output
## Expected Behavior
- One new file, `src/tools/guards.ts`, holds the six rules as a pure function `guardRefusal(method, params)`: it returns the refusal text, or null when the call keeps the rules. The texts are the ones `kg-tool-guard.sh` prints; several broken rules are joined with a line break, in the order topics, source, relations.
- The shared part (`dispatchRpc` in `src/daemon.ts`) calls it once, after the chunk ids are resolved and before the method runs, and throws the text as the error. The handlers, the sync import and the web page's own address (`/api/trigger/...`) do not call it.
- The session part (`proxyTool` in `src/client.ts`) keeps one yes/no value: a `knowledge_list` call succeeded in this process. It sends the value as `topics_listed` with each `knowledge_store`, set after the caller's own fields so that a caller cannot set it. Only `topics_listed: false` breaks the topics rule; a missing field is not judged.
- `classifyError` gives a message that starts with `BLOCKED: ` the code `validation`, before it looks at any other word. Without this, a refusal that quotes a source such as `embedding notes` would be marked as an Ollama fault to retry.
- `kg-tool-failure.sh` exits without output when the error holds a server refusal (a `message` that starts with `BLOCKED: `).
- `scripts/setup-hooks.sh` is the source of both scripts; it writes the copies in `.claude/hooks/`, here and in each project that runs `kg init`. The advice change is made in the source and the copy is regenerated. `kg-tool-guard.sh` and the registrations do not change.
- Context cost: a successful call and the start of a session send no new text. A server refusal sends the text of the script plus the error wrapper KG errors already have, and no advice line.
## Expected Development Workflow
- Built on a local temp base that is never pushed (origin/main merged with the head of `refactor/hook-dead-chain`, bead knowle-jmkfenu), and moved onto origin/main with `git rebase --onto` once that branch is merged. Line numbers and file contents in this packet describe the state after that merge.
- Test first: the failing run on the old code is kept for each changed test.
- Fix causes only: no retry, sleep, longer timeout, skipped test or loosened check. When an existing test is refused because its own call breaks a rule, correct the call in the test and name it in the task file; do not make the rule softer.
## Acceptance Criteria
An R id names one requirement: a thing the finished work must do; its brackets at the end name the Epic rule or criterion it serves.
- [ ] [R-1] With no script installed, a `knowledge_store` through the session part is refused with the topics text until `knowledge_list` succeeded in that session part, and passes afterwards. (AC-1, AC-2, BR-1)
- [ ] [R-2] A `knowledge_store` whose kind and source do not fit is refused with the source text: insight and question without one of the four allowed sources; fact, rule and workflow with `observed:` or `code-review:`. An insight or question with each of the four sources passes, and so does a fact, rule or workflow with `user-confirmed:` or with no source. (AC-1, AC-2, BR-2)
- [ ] [R-3] A `knowledge_store` with two or more entities and no relation is refused with the relations text; one with a relation, or with fewer than two entities, passes. (AC-1, AC-2, BR-3)
- [ ] [R-4] A `knowledge_evolve` that sets the category to insight or question is refused with the category text; one that sets another category, or none, passes. (AC-1, AC-2, BR-4)
- [ ] [R-5] A `knowledge_promote` whose reason lacks one of `[docs:`, `[code:`, `[tests:`, `[task:` is refused, and the text names each missing one; a reason with all four passes. (AC-1, AC-2, BR-5)
- [ ] [R-6] A `knowledge_validate` with missing, empty or blank evidence is refused with the evidence text; a confirm with other evidence passes. (AC-1, AC-2, BR-6)
- [ ] [R-7] A refused call saves and changes nothing: the number of chunks and the target chunk are the same before and after. (AC-1)
- [ ] [R-8] For the same call, the server's refusal text equals the lines `kg-tool-guard.sh` prints, shown for each rule and for a store that breaks three; the error code is `validation` and `retryable` is false. (AC-3, BR-7)
- [ ] [R-9] A session part read the list, stored a piece and ended. A new session part on the same shared part refuses the first store once with the topics text and accepts it after `knowledge_list`. (AC-8, BR-8)
- [ ] [R-10] A store that carries a helper's `agent_id` passes the topics rule when the main agent of that session part read the list. (AC-9, BR-9)
- [ ] [R-11] A `knowledge_store` RPC without `topics_listed` passes when it keeps the other rules and is refused when it breaks one. (AC-7, BR-13)
- [ ] [R-12] `issue_create`, `decision_record` and `life_store` made before `knowledge_list` are saved; a pulled sync file of a fact with an `observed:` source is imported; `/api/trigger/store` answers a store without a source as before. (AC-5, BR-12)
- [ ] [R-13] `kg-tool-failure.sh` prints nothing for a server refusal and still prints its advice for another failed KG call, also when that error mentions a locked database. (AC-4, BR-11)
- [ ] [R-14] `kg-tool-guard.sh` is byte for byte the one of the merge base, in its source and in the generated copy, and `scripts/tool-guard-test.ts` passes. (AC-6, BR-10)
- [ ] [R-15] A new session part that sends a store to a shared part built from the merge base gets it saved. (AC-10, BR-14)
- [ ] [R-17] The answer of a correct store, evolve, promote and validate has the same fields as before, no tool description or parameter changes, and the start block is not touched. (AC-2, BR-7)
- [ ] [R-16] The docs say that the server checks the six rules and what the script still adds: `docs/tools.md` (the promote rows that call the proof rule a caller-side policy), `docs/engine.md` (golden evidence), `docs/hooks-deep-dive.md` (guards, failed calls), `docs/key-files.md`, `docs/testing.md`, `.claude/rules/daemon-client.md`, the comment in `src/tools/promote.ts`, and `src/tools/guards.ts` in the `owns` list of `docs/architect/M03-knowledge-tools/module.yaml`. (BR-7, BR-10)
## Edge Cases / Failure Cases
An E id names one edge or failure case: an unusual input or a failure, and what must happen; its brackets name the requirement it tests.
- [E-1] One store breaks the topics, source and relations rules → one refusal with the three texts in that order. (R-8)
- [E-2] A `knowledge_list` call fails → the topics rule still refuses the next store. (R-1)
- [E-3] The caller passes `topics_listed: true` in its own arguments before reading the list → still refused. (R-1)
- [E-4] The evidence is only spaces → refused by the server; the script lets it through, and the parity test names this one difference. (R-6, R-8)
- [E-5] The refused source text holds a word such as `embedding` or `not found` → the code is still `validation`. (R-8)
- [E-6] A decision or a bead has two entities and no relation → saved, because these calls are not guarded. (R-12)
- [E-8] A project that has not run `kg init` since the update still has the old `kg-tool-failure.sh` → a server refusal there still gets the wrong advice about a locked database; `docs/hooks-deep-dive.md` states this and that `kg init` ends it. The refusal itself comes first and is correct. (R-13, R-16)
- [E-7] An evolve without `new_metadata` → passes. (R-4)
## Evidence Required
An EV id names one proof to collect (a test, a run or a capture); its brackets name the requirements and cases it proves.
- [ ] [EV-1] `npx tsx scripts/server-guards-test.ts` passes on the new code: a scratch project with no hooks, a real session part over stdio and a temp daemon, one named block per rule with its refused and its passing calls, then the parity block against the generated `kg-tool-guard.sh` (R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8, R-9, R-10, R-11, R-12, E-1, E-2, E-3, E-4, E-6, E-7)
- [ ] [EV-2] `npx tsx scripts/server-guards-test.ts` run on the test-first commit fails in the block of each of the six rules (red run, `--old-code`) (R-1, R-2, R-3, R-4, R-5, R-6)
- [ ] [EV-3] `npx tsx scripts/envelope-test.ts` passes on the new code (R-8, E-5)
- [ ] [EV-4] `npx tsx scripts/envelope-test.ts` run on the test-first commit fails on the refusal cases (red run, `--old-code`) (R-8, E-5)
- [ ] [EV-5] `npx tsx scripts/workflow-hooks-test.ts` passes on the new code (R-13)
- [ ] [EV-6] `npx tsx scripts/workflow-hooks-test.ts` run on the test-first commit fails on the server refusal (red run, `--old-code`) (R-13)
- [ ] [EV-7] `npx tsx scripts/tool-guard-test.ts` passes (R-14)
- [ ] [EV-8] Capture made at merge time: `git diff` of `.claude/hooks/kg-tool-guard.sh` against the merge base is empty, and `git diff` of `scripts/setup-hooks.sh` shows changed lines only in the `kg-tool-failure.sh` text (attached file) (R-14)
- [ ] [EV-9] Capture made at merge time: a session part of this branch on a daemon built from the merge base in a scratch project; a store is saved, with the commands to repeat it (attached file) (R-15)
- [ ] [EV-10] Capture of the doc changes: `git diff` of the files named in R-16 against the merge base (attached file) (R-16, E-8)
- [ ] [EV-11] Capture of the CI suite result of the pull request, green on the final commit (attached file) (R-1, R-8, R-13, R-14, R-16)
- [ ] [EV-12] The planning measurements: the call counts with their method, and the wrong advice of the old `kg-tool-failure.sh` on a server refusal (attached file) (R-13, R-14)
- [ ] [EV-13] Capture made at merge time, from the merge base and from this branch, each in its own scratch project: the tool list a session part gives (descriptions and parameters), the field names in the answers of a correct store, evolve, promote and validate, and the output of `kg prime`; the only differences are ids, dates and the KG version (attached file) (R-17)
