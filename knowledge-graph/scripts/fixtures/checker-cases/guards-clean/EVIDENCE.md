# Evidence
## 1. Summary
- PR: feat/server-guards
- Commit: dacec07d9701e6646094a552d92252467b5517b5
- Related: none
## 2. Output Validation
| Requirement | Evidence | Status |
| --- | --- | --- |
| [R-1] With no script installed, a `knowledge_store` through the session part is refused with the topics text until `knowledge_list` succeeded in that session part, and passes afterwards. | EV-1, EV-2, EV-11 | PASS |
| [R-2] A `knowledge_store` whose kind and source do not fit is refused with the source text: insight and question without one of the four allowed sources; fact, rule and workflow with `observed:` or `code-review:`. An insight or question with each of the four sources passes, and so does a fact, rule or workflow with `user-confirmed:` or with no source. | EV-1, EV-2 | PASS |
| [R-3] A `knowledge_store` with two or more entities and no relation is refused with the relations text; one with a relation, or with fewer than two entities, passes. | EV-1, EV-2 | PASS |
| [R-4] A `knowledge_evolve` that sets the category to insight or question is refused with the category text; one that sets another category, or none, passes. | EV-1, EV-2 | PASS |
| [R-5] A `knowledge_promote` whose reason lacks one of `[docs:`, `[code:`, `[tests:`, `[task:` is refused, and the text names each missing one; a reason with all four passes. | EV-1, EV-2 | PASS |
| [R-6] A `knowledge_validate` with missing, empty or blank evidence is refused with the evidence text; a confirm with other evidence passes. | EV-1, EV-2 | PASS |
| [R-7] A refused call saves and changes nothing: the number of chunks and the target chunk are the same before and after. | EV-1 | PASS |
| [R-8] For the same call, the server's refusal text equals the lines `kg-tool-guard.sh` prints, shown for each rule and for a store that breaks three; the error code is `validation` and `retryable` is false. | EV-1, EV-3, EV-4, EV-11 | PASS |
| [R-9] A session part read the list, stored a piece and ended. A new session part on the same shared part refuses the first store once with the topics text and accepts it after `knowledge_list`. | EV-1 | PASS |
| [R-10] A store that carries a helper's `agent_id` passes the topics rule when the main agent of that session part read the list. | EV-1 | PASS |
| [R-11] A `knowledge_store` RPC without `topics_listed` passes when it keeps the other rules and is refused when it breaks one. | EV-1 | PASS |
| [R-12] `issue_create`, `decision_record` and `life_store` made before `knowledge_list` are saved; a pulled sync file of a fact with an `observed:` source is imported; `/api/trigger/store` answers a store without a source as before. | EV-1 | PASS |
| [R-13] `kg-tool-failure.sh` prints nothing for a server refusal and still prints its advice for another failed KG call, also when that error mentions a locked database. | EV-5, EV-6, EV-10, EV-11, EV-12 | PASS |
| [R-14] `kg-tool-guard.sh` is byte for byte the one of the merge base, in its source and in the generated copy, and `scripts/tool-guard-test.ts` passes. | EV-7, EV-8, EV-11, EV-12 | PASS |
| [R-15] A new session part that sends a store to a shared part built from the merge base gets it saved. | EV-9 | PASS |
| [R-17] The answer of a correct store, evolve, promote and validate has the same fields as before, no tool description or parameter changes, and the start block is not touched. | EV-13 | PASS |
| [R-16] The docs say that the server checks the six rules and what the script still adds: `docs/tools.md` (the promote rows that call the proof rule a caller-side policy), `docs/engine.md` (golden evidence), `docs/hooks-deep-dive.md` (guards, failed calls), `docs/key-files.md`, `docs/testing.md`, `.claude/rules/daemon-client.md`, the comment in `src/tools/promote.ts`, and `src/tools/guards.ts` in the `owns` list of `docs/architect/M03-knowledge-tools/module.yaml`. | EV-10, EV-11 | PASS |
| [EV-1] `npx tsx scripts/server-guards-test.ts` passes on the new code: a scratch project with no hooks, a real session part over stdio and a temp daemon, one named block per rule with its refused and its passing calls, then the parity block against the generated `kg-tool-guard.sh` | run:r-1c019f9d npx tsx scripts/server-guards-test.ts, exit 0 | PASS |
| [EV-2] `npx tsx scripts/server-guards-test.ts` run on the test-first commit fails in the block of each of the six rules (red run, `--old-code`) | run:r-dded3e9f npx tsx scripts/server-guards-test.ts, exit 1, old code at 6064016 | PASS |
| [EV-3] `npx tsx scripts/envelope-test.ts` passes on the new code | run:r-8a5b46ff npx tsx scripts/envelope-test.ts, exit 0 | PASS |
| [EV-4] `npx tsx scripts/envelope-test.ts` run on the test-first commit fails on the refusal cases (red run, `--old-code`) | run:r-a35d0b48 npx tsx scripts/envelope-test.ts, exit 1, old code at 6064016 | PASS |
| [EV-5] `npx tsx scripts/workflow-hooks-test.ts` passes on the new code | run:r-49a96b7f npx tsx scripts/workflow-hooks-test.ts, exit 0 | PASS |
| [EV-6] `npx tsx scripts/workflow-hooks-test.ts` run on the test-first commit fails on the server refusal (red run, `--old-code`) | run:r-31edf6ed npx tsx scripts/workflow-hooks-test.ts, exit 1, old code at 6064016 | PASS |
| [EV-7] `npx tsx scripts/tool-guard-test.ts` passes | run:r-85ca28a8 npx tsx scripts/tool-guard-test.ts, exit 0 | PASS |
| [EV-8] Capture made at merge time: `git diff` of `.claude/hooks/kg-tool-guard.sh` against the merge base is empty, and `git diff` of `scripts/setup-hooks.sh` shows changed lines only in the `kg-tool-failure.sh` text (attached file) | attached:r-098c020a evidence/2937134f-ev8.txt, exit 0 | PASS |
| [EV-9] Capture made at merge time: a session part of this branch on a daemon built from the merge base in a scratch project; a store is saved, with the commands to repeat it (attached file) | attached:r-db5ebb1c evidence/9302f68d-ev9.txt, exit 0 | PASS |
| [EV-10] Capture of the doc changes: `git diff` of the files named in R-16 against the merge base (attached file) | attached:r-12d52177 evidence/8bd493c7-ev10.diff, exit 0 | PASS |
| [EV-11] Capture of the CI suite result of the pull request, green on the final commit (attached file) | attached:r-0c56f03a evidence/423a09fa-ev11.txt, exit 0 | PASS |
| [EV-12] The planning measurements: the call counts with their method, and the wrong advice of the old `kg-tool-failure.sh` on a server refusal (attached file) | attached:r-2b88722b evidence/42c7f891-measurements.md, exit 0 | PASS |
| [EV-13] Capture made at merge time, from the merge base and from this branch, each in its own scratch project: the tool list a session part gives (descriptions and parameters), the field names in the answers of a correct store, evolve, promote and validate, and the output of `kg prime`; the only differences are ids, dates and the KG version (attached file) | attached:r-29897b54 evidence/3185f0d2-ev13.txt, exit 0 | PASS |
## 2b. Evidence Files
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| EV-8 | evidence/2937134f-ev8.txt | log | 2937134fa1b3 | git diff origin/main -- .claude/hooks/kg-tool-guard.sh scripts/setup-hooks.sh, after the rebase onto origin/main 019a221 |
| EV-9 | evidence/9302f68d-ev9.txt | log | 9302f68da88e | Build the merge base and the branch head from git archive; daemon from the merge base, kg serve from the branch; see the script in the file |
| EV-13 | evidence/3185f0d2-ev13.txt | log | 3185f0d2ebe1 | tsx cap.mts <root> <root> ev13 for each build, then diff with ids, dates and temp folder normalised |
| EV-10 | evidence/8bd493c7-ev10.diff | other | 8bd493c757a6 | git diff origin/main..HEAD -- docs .claude/rules/daemon-client.md src/tools/promote.ts |
| EV-12 | evidence/42c7f891-measurements.md | report | 42c7f8914c5b | Planning measurements of 2026-12-25: call counts with the grep method, one timed run of kg-tool-guard.sh, and the old kg-tool-failure.sh output on a server refusal. |
| EV-11 | evidence/423a09fa-ev11.txt | log | 423a09fa91d6 | gh run view 51678494334 --repo <repo-owner>/flutter_tools --log, the result lines of the suite |
## 3. Test Result
Diff hash: sha256:cf3916857f0ccfed32db4abb897eef4f9def338ab3e7dced9cd06cf002488abc (base origin/main 019a221c98e246856cecf8971ee086faf44a2b2f, head dacec07d9701e6646094a552d92252467b5517b5)
- run:r-dded3e9f exit 1 at 2026-12-24T19:09:15.148Z (old code at 6064016): npx tsx scripts/server-guards-test.ts
      ❌ the first call is a store: refused with the rule's text — {"ok":true,"data":{"id":"88c337ef-6ca4-40e6-ac86-e3bd2e107010","auto_links":[],"warnings":["No current_issue anchor set — this chunk is an orphan (not linked to any issue). If it belongs to a bug/task, call state_set_context{current_issue: <ref>} before capturing so it joins the closed loop."],"anchored_issue":null}}
      ❌ the first call is a store: validation, not retryable — undefined undefined
      ❌ the first call is a store: nothing saved or changed
      ❌ the caller sets topics_listed itself: refused with the rule's text — {"ok":true,"data":{"id":"75df40f4-2306-4085-9793-d27ab1278b08","auto_links":[],"warnings":["No current_issue anchor set — this chunk is an orphan (not linked to any issue). If it belongs to a bug/task, call state_set_context{current_issue: <ref>} before capturing so it joins the closed loop."],"anchored_issue":null}}
      ❌ the caller sets topics_listed itself: validation, not retryable — undefined undefined
      ok
    [restart of the session part (R-9)]
      ❌ new session part: first store: refused with the rule's text — {"ok":true,"data":{"id":"4bd551b9-6799-44ca-8c8f-99aa3f547516","auto_links":[],"warnings":["No current_issue anchor set — this chunk is an orphan (not linked to any issue). If it belongs to a bug/task, call state_set_context{current_issue: <ref>} before capturing so it joins the closed loop."],"anchored_issue":null}}
      ❌ new session part: first store: validation, not retryable — undefined undefined
      ❌ new session part: first store: nothing saved or changed
      BLOCK FAILED: restart of the session part (R-9)
    [a direct RPC without topics_listed (R-11)]
      ❌ a broken rule is refused, without the topics text
      BLOCK FAILED: a direct RPC without topics_listed (R-11)
    [beads, decisions and lessons are not guarded (R-12, E-6)]
      ok
    [web page and sync are not guarded (R-12)]
    [knowledge-graph] Daemon spawned on port 52974
      ok
    39 passed, 73 failed
- run:r-a35d0b48 exit 1 at 2026-12-24T19:10:01.965Z (old code at 6064016): npx tsx scripts/envelope-test.ts
      ❌ guard refusal (topics) → validation/no-retry — got code=internal retryable=false
      ❌ guard refusal (relations) → validation/no-retry — got code=internal retryable=false
      ❌ guard refusal (category) → validation/no-retry — got code=internal retryable=false
      ❌ guard refusal (golden evidence) → validation/no-retry — got code=internal retryable=false
      ❌ guard refusal (a quoted source with "embedding") → validation/no-retry — got code=ollama_failed retryable=true
    📋 isDaemonGoneMessage()
      ✅ startup timeout is a daemon-gone message
      ✅ "Storage is closing" is a daemon-gone message
      ✅ "Chunk not found" is NOT a daemon-gone message
    📋 wrapSuccess / wrapError shape
      ✅ wrapSuccess(undefined) → {ok:true, data:null}
      ✅ wrapSuccess([1,2]) → {ok:true, data:[1,2]}
      ✅ wrapSuccess(object) preserves payload
      ✅ wrapError() → {ok:false, error{code,message,retryable,hint}}
    📋 callWithRevive: a failed revive stays daemon_unreachable
      ✅ revive failure is rethrown as DaemonUnreachableError
      ✅ revive failure → daemon_unreachable/retryable
      ✅ shutting-down error → revive + exactly one retry
    ══════════════════════════════════════════════════════════
    📊 Results: 38 passed, 6 failed
- run:r-31edf6ed exit 1 at 2026-12-24T19:10:21.222Z (old code at 6064016): npx tsx scripts/workflow-hooks-test.ts
      ok   setup: the set of 3865837 is installed
      ok   --local then kg init: each merged pair is registered once, no start-mark registration
      ok   --local then kg init: the unedited kg-shell-start.sh is deleted
      ok   shared: each merged pair is registered once, no start-mark registration
      ok   shared: the unedited kg-shell-start.sh is deleted
    [init] kg init on a kg_format 29 project installs and registers kg-pr-gate.sh
      ok   kg init succeeds
      ok   the change check is installed, the old start-mark script is not
      ok   and registered once under PreToolUse Bash
    [doctor] lists the W1 registrations, flags an invisible nudge
      ok   doctor: every gate hook registered, W1 ones included
      ok   doctor: installed nudges reach the model
      ok   doctor flags a nudge without additionalContext
      ok   doctor names the missing Edit|Write registration
    ==================================================
    Results: 81 passed, 1 failed
- run:r-1c019f9d exit 0 at 2026-12-24T22:18:08.721Z: npx tsx scripts/server-guards-test.ts
    [helper agent (R-10)]
      ok
    [restart of the session part (R-9)]
      ok
    [a direct RPC without topics_listed (R-11)]
      ok
    [beads, decisions and lessons are not guarded (R-12, E-6)]
      ok
    [web page and sync are not guarded (R-12)]
    [knowledge-graph] Daemon spawned on port 64299
      ok
    [same words as the guard script (R-8, E-4)]
      ok
    150 passed, 0 failed
- run:r-8a5b46ff exit 0 at 2026-12-24T22:19:44.997Z: npx tsx scripts/envelope-test.ts
    📋 isDaemonGoneMessage()
      ✅ startup timeout is a daemon-gone message
      ✅ "Storage is closing" is a daemon-gone message
      ✅ "Chunk not found" is NOT a daemon-gone message
    📋 wrapSuccess / wrapError shape
      ✅ wrapSuccess(undefined) → {ok:true, data:null}
      ✅ wrapSuccess([1,2]) → {ok:true, data:[1,2]}
      ✅ wrapSuccess(object) preserves payload
      ✅ wrapError() → {ok:false, error{code,message,retryable,hint}}
    📋 callWithRevive: a failed revive stays daemon_unreachable
      ✅ revive failure is rethrown as DaemonUnreachableError
      ✅ revive failure → daemon_unreachable/retryable
      ✅ shutting-down error → revive + exactly one retry
    ══════════════════════════════════════════════════════════
    📊 Results: 44 passed, 0 failed
- run:r-49a96b7f exit 0 at 2026-12-24T22:19:48.538Z: npx tsx scripts/workflow-hooks-test.ts
      ok   setup: the set of 3865837 is installed
      ok   --local then kg init: each merged pair is registered once, no start-mark registration
      ok   --local then kg init: the unedited kg-shell-start.sh is deleted
      ok   shared: each merged pair is registered once, no start-mark registration
      ok   shared: the unedited kg-shell-start.sh is deleted
    [init] kg init on a kg_format 29 project installs and registers kg-pr-gate.sh
      ok   kg init succeeds
      ok   the change check is installed, the old start-mark script is not
      ok   and registered once under PreToolUse Bash
    [doctor] lists the W1 registrations, flags an invisible nudge
      ok   doctor: every gate hook registered, W1 ones included
      ok   doctor: installed nudges reach the model
      ok   doctor flags a nudge without additionalContext
      ok   doctor names the missing Edit|Write registration
    ==================================================
    Results: 82 passed, 0 failed
- run:r-85ca28a8 exit 0 at 2026-12-24T22:22:03.361Z: npx tsx scripts/tool-guard-test.ts
    [topics mark: E-8]
    [source and category]
    [entities]
    [promote and validate]
    [three faults in one store: E-9]
    [without jq: E-11]
    [agent id: E-10]
    [one registration]
    110 passed, 0 failed
- attached:r-098c020a exit 0 at 2026-12-24T22:25:58.170Z: evidence/2937134f-ev8.txt (log, 2937134fa1b3)
    steps: git diff origin/main -- .claude/hooks/kg-tool-guard.sh scripts/setup-hooks.sh, after the rebase onto origin/main 019a221
- attached:r-db5ebb1c exit 0 at 2026-12-24T22:25:59.576Z: evidence/9302f68d-ev9.txt (log, f012414df387)
    steps: Build the merge base and the branch head from git archive; daemon from the merge base, kg serve from the branch; see the script in the file
- attached:r-29897b54 exit 0 at 2026-12-24T22:26:01.204Z: evidence/3185f0d2-ev13.txt (log, 990e4432ae20)
    steps: tsx cap.mts <root> <root> ev13 for each build, then diff with ids, dates and temp folder normalised
- attached:r-12d52177 exit 0 at 2026-12-24T22:26:02.599Z: evidence/8bd493c7-ev10.diff (other, 8bd493c757a6)
    steps: git diff origin/main..HEAD -- docs .claude/rules/daemon-client.md src/tools/promote.ts
- attached:r-2b88722b exit 0 at 2026-12-24T22:26:03.600Z: evidence/42c7f891-measurements.md (report, 42c7f8914c5b)
    steps: Planning measurements of 2026-12-25: call counts with the grep method, one timed run of kg-tool-guard.sh, and the old kg-tool-failure.sh output on a server refusal.
- attached:r-0c56f03a exit 0 at 2026-12-24T22:41:53.531Z: evidence/423a09fa-ev11.txt (log, d09275fe8a40)
    steps: gh run view 51678494334 --repo <repo-owner>/flutter_tools --log, the result lines of the suite
- old-code proofs count after later commits and rebases: they show the test failing on the code before the fix
- earlier: 6 record(s) made at older diffs are not shown; the ledger keeps them
## 4. Reproduce Failure
None.
## 5. Notes
None.
