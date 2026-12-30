# Knowledge Graph hooks

What the KG's Claude Code hooks do, when they run and what they can refuse. `scripts/setup-hooks.sh` writes the scripts and holds the registration list; `kg init` and `kg setup-hooks` install them; `kg remove-hooks` removes them; `kg doctor` checks them. The counts and the method behind them: `docs/superpowers/specs/2026-12-24-hook-dead-chain-measurements.md`.

## How a hook talks to Claude Code

A hook gets JSON on stdin and answers in one of these ways:

- **Exit 0 with JSON on stdout**: `hookSpecificOutput.additionalContext` is put in front of the model. When several hooks of one event return `additionalContext`, Claude receives all of the values.
- **Exit 2**: the call is blocked and stderr is shown to Claude as the reason.
- **Exit 0 with stderr only**: the model does not see it.

A matcher is one tool name, a list separated by `|`, or a pattern such as `mcp__knowledge-graph__.*`. An empty matcher fires for each tool, or is used for events without a matcher.

## Registrations: 16, with 9 scripts

| Event, matcher | Command | What it does |
|---|---|---|
| PreToolUse, `Bash` | `kg-pr-gate.sh` | change check; writes the shell start mark |
| PreToolUse, `Edit\|Write` | `kg-run.sh goal pre-edit` | goal line, step, module card, KG block of the file |
| PreToolUse, the KG calls with a rule or an agent id | `kg-tool-guard.sh` | refuses a call that breaks a rule; sets the agent id |
| PostToolUse, all tools | `kg-activity-tracker.sh` | activity log |
| PostToolUse, `Agent\|Task` | `kg-nudge-subagent-learning.sh` | reminder to the lead after a finished subagent |
| PostToolUse, `ExitPlanMode` | `kg-nudge-plan-capture.sh` | reminder to record the plan |
| PostToolUse, `mcp__knowledge-graph__.*` | `kg-run.sh hook post-tool` | session audit, goal bind, goal on close and on anchor, topics mark |
| PostToolUse, `Bash` | `kg-run.sh goal post-shell` | note on the files the command wrote |
| PostToolUseFailure, all tools | `kg-activity-tracker.sh` | logs the error |
| PostToolUseFailure, `mcp__knowledge-graph__.*` | `kg-tool-failure.sh` | likely cause and fix of a failed KG call |
| SessionStart | `kg-run.sh prime` | start block; removes the session's old marks |
| SessionEnd | `kg-session-end-cleanup.sh` | removes the session's marks |
| Stop | `kg-run.sh goal stop` | `turn_stop` log line; reminder of an unwatched owner approval |
| SubagentStart | `kg-nudge-subagent-learning.sh` | reminder to the helper |
| SubagentStop | `kg-session-end-cleanup.sh` | removes the helper's marks |
| UserPromptSubmit | `kg-run.sh context` | sync conflicts, goal, prompt hits |

The 9 scripts in `.claude/hooks/`: `kg-lib.sh` (sourced helper, not registered), `kg-run.sh`, `kg-activity-tracker.sh`, `kg-tool-guard.sh`, `kg-nudge-plan-capture.sh`, `kg-nudge-subagent-learning.sh`, `kg-pr-gate.sh`, `kg-session-end-cleanup.sh`, `kg-tool-failure.sh`.

Registrations are shared (committed `.claude/settings.json`, commands anchored on `"$CLAUDE_PROJECT_DIR"`); `kg setup-hooks --local` writes `.claude/settings.local.json` instead. `kg-run.sh` runs `kg` and exits 0 when `kg` or `node` is not on the hook's `PATH`.

The wrapper and kg do not update together: the scripts come with a pull, kg is installed on each computer. So `kg-run.sh` compares two numbers it reads from files, without starting kg a second time: `KG_FORMAT` in `version.js` beside the file the `kg` link leads to, and `kg_format` in `.knowledge-graph/config.json` of the folder whose hooks run. In a linked worktree the higher one of that number and the main checkout's counts, because kg works with the main checkout there. `jq` looks at each hook; only when it finds a number higher than kg's, `node` reads the files again as kg does, and that decides. When the kg is older than the project (its number is lower):

- `prime` puts one line with both numbers and the install command before what kg prints (inside the JSON when kg prints JSON) and ends with exit code 0, because Claude Code passes the text of a session start on only then; when this kg refuses or fails `prime`, the wrapper's lines stand alone and what kg wrote on stderr stays there;
- any other command in which kg fails without an answer ends with exit code 0 and prints nothing: its exit code is neither 0 nor 2 and the first character of its stdout that is no white space is not `{`. Claude Code uses the exit codes 0 and 2 and JSON on stdout; any other end is only an error notice, and an old kg gives it in several texts (a command or a part of one it does not have, the refusal in a linked worktree of a newer project), so none is compared;
- every other answer passes: stdout, stderr and exit code.

When a number is missing or cannot be read (also without `jq` on the hook PATH), or kg is as new as the project or newer, the wrapper does neither. One exception: when `mktemp` fails, a command in which kg fails without an answer ends with its own exit code and text, because the wrapper has no place to hold the text back. The hooks that are scripts of their own do not go through this.

Hook processes per event: a KG search 2 (log writer, `hook post-tool`); a store or `state_set_context` 3 (guard and those two); an edit 2; a shell command 3; a prompt, an end of turn, a session start, a subagent start and a subagent stop 1 each; a plan exit 2.

## Change check: `kg-pr-gate.sh`

For each Bash call the script first leaves the empty start mark `kg-shell-start-<session_id>-<tool_use_id>` in the hook marks folder (`kg goal post-shell` reads it to tell which files the command wrote). It then runs a shell `case` on the raw JSON: a command without a trigger word exits 0 without starting `kg` (`<<` is one of them: only kg can tell where its text ends; so is `git` together with `push` or `commit` anywhere in the call, because git's options may stand between them, and `--git-dir` then names the judged repository). Otherwise it runs `kg pr gate --hook`:

- **Refusal**: exit 2 with the lines on stderr.
- **Exit 0 with lines** (for example a draft or a bypass): the lines reach the agent as PreToolUse `additionalContext`.
- **`kg` or `node` not on `PATH`**: one line on stderr, the command runs.

It is silent without a `pr` section unless the change flow is required. `KG_PR_GATE_SKIP=<reason>` bypasses the check once and records the reason. Details: `.claude/rules/pr-flow.md`.

**Limits of the reading.** Most of these pass without a check. Some rows are different: they are about the order or the number of commands kg did check, or about a needless refusal. Each row is written for a line with only this one form; a line with two of them can hide more. The list names the forms known today: kg does not read the whole grammar of the shell.

| Form | Reason |
| --- | --- |
| A broken or stored word: `git pu""sh`, also behind `-C` / `-c`; a word kept in a variable | The script asks for the plain words. A script that also undoes quotes needs 0.7 s for 2,000 characters. |
| A comment inside `$(...)` with a quote or bracket, directly behind `)`, `\|`, `<`, `>` or a `(` that does not open the `$(` | kg cannot tell a comment there from a letter of a pattern, as in `[[ $title =~ (#[0-9]+) ]]`. |
| A `#` behind a blank in a pattern, inside `$(...)` or outside: `[[ $s == @(a #*) ]] && git push` | To kg it is a comment, so it can hide each command behind it on the line, wherever it stands. |
| A push joined by `&&` to a change back to draft across such a pattern: `gh pr ready --undo && x=$(...) && git push` may be refused | The second reading does not see the `&&` behind the pattern. The push passes in a call of its own. |
| `case $x in a) git push;; esac`, and a `case` inside `$(...)` | kg does not read the grammar of `case`: the first bracket there opens nothing. |
| A command behind `${name# #}` when the line also holds a `<<` with no findable end (a coded end mark, a shift in `$[...]`) | The first reading takes the `#` for a comment, the second stops at the `<<`. |
| A command inside `$((` that the shell runs because it finds no calculation there | kg takes `$((` for a calculation. |
| A `}` in quotes inside `"${...}"` (`"${t%"}"}"`) on a line with a comment inside `$(...)` that holds a quote or bracket | kg counts those braces without their quotes: what a quote means there depends on the sign in front (`%` or `:-`). 1 of 43,065 real calls holds such a brace, none with `$(` and `#`. |
| A command inside `$(...)` in the lines of a text handed over with `<<` | The lines of a text are not read as commands. |
| The order of a `$(...)` behind `<` or `>` | The shell runs it after the others of its step; kg lists it where it stands. |
| The order of the commands when each reading alone misses another one | Each is checked, but no reading holds them all. |
| How often an equal command runs when one `$(...)` holds a comment with a bracket and a text with a coded `$'...'` end mark | kg does not decode the mark, so two equal commands count as one. |
| A merge address that kg gets in pieces, because it ends a word inside a shell expansion where the shell does not: `.../merge_requests/$((N + 1))/merge` outside quotes, `"${N:?"set N first"}"`, `$(echo ${x%%(*})`; or a `}` in quotes inside `${...}` | kg cuts all commands into words with one reader, and the address is judged on the word it gives. `"...$((N + 1))/merge"` in quotes is whole and is checked. None of 337 recorded PUT requests to the address of a change holds one. |
| Mark ready through `glab api` (a new title or state with PUT) | From an api call kg reads two things: opening a change (POST) and the merge address of a change (PUT). |
| A merge train or another address that merges, through `gh api` / `glab api` | As above: only `.../merge_requests/<n>/merge` and `.../pulls/<n>/merge` count. |
| A merge or ready command that names its project by a project number, a variable, or a name mixed with a placeholder: `projects/7/...`, `repos/acme/{repo}/...` | It passes with a note: kg asks no server and fills nothing in. The full name, or placeholders alone (`:fullpath`, `{owner}/{repo}`), is checked. |
| A push, commit or merge inside a script file (`bash merge.sh`) | kg sees only the command that starts the script. |
| A change opened, merged or readied through `graphql` | kg does not read the query language. |
| `GIT_DIR=` in front of the command | The command is judged by its folder. |
| `--git-dir` naming a folder without files of its own (a server copy, the inner folder of a linked worktree) | It passes with a note, as the same folder behind `-C` does. |
| A tab instead of a blank behind `gh pr` / `glab mr` | The script asks for the blank; none of 43,065 real calls has a tab. |
| A git option git does not list today | The option list is closed, taken from git itself. |
| A line refused before only because of a misread `#` now passes, also when a limit above hides a command in it | The misread was the only ground of the refusal. |

## Guards: `kg-tool-guard.sh`

One PreToolUse registration for the KG calls with a rule or an agent id. A call that breaks a rule exits 2 with the reason on stderr; a store that breaks several rules gets the reasons of all of them in one refusal. The server checks the same six rules in the same words (`src/tools/guards.ts`), so they also hold without the hooks. The script still adds the per-helper-agent topics check, the agent id, and a refusal before the call leaves Claude Code. The server's differences: blank evidence (only spaces) is refused, and the topics list is judged per session part, which forgets it on restart.

| Call | Rule |
|---|---|
| `knowledge_store` | `knowledge_list` ran first (domain check) |
| `knowledge_store` | `insight` and `question` need a source `user-confirmed:`, `observed:`, `code-review:` or `discussion-with-user:`; `fact`, `rule` and `workflow` refuse `observed:` and `code-review:` |
| `knowledge_store` | 2 or more entities need `metadata.relations[]` |
| `knowledge_evolve` | the category cannot change to `insight` or `question` |
| `knowledge_validate` | `evidence` is not empty |
| `knowledge_promote` | `reason` holds `[docs:]`, `[code:]`, `[tests:]` and `[task:]` |

On the nine actor-keyed calls (`state_set_context`, `state_get_context`, `state_checkpoint`, `knowledge_store`, `life_store`, `decision_record`, `issue_close`, `issue_related`, `state_projection`) the script also puts a subagent's `agent_id` into the tool input through `updatedInput`, and strips a forged one. It prints no `permissionDecision`, so the normal permission check still applies. Without `jq`, `knowledge_promote` and `knowledge_validate` are refused, while a store and an evolve go through.

The topics mark that the domain check reads is written by `kg-run.sh` on `hook post-tool` after `knowledge_list`, before it looks for `kg` and `node`, so a missing `kg` does not cause a later refusal.

## After a KG call: `kg hook post-tool`

One command for each KG tool call. It does the work of `kg session audit`, `kg goal bind`, `kg goal on-close` and `kg goal on-anchor`, with the same output and the same files written. Each job is caught on its own, so one failing job (for example a goal file that cannot be written) does not stop the audit line. The four subcommands still work for a project that registers them.

## Reminders

- **After a plan** (`ExitPlanMode`): `state_save_plan`, `decision_record`, `state_task_upsert` (outside a work packet), `goal_set`, and `knowledge_store` for a business rule the plan found, only when `kg query` shows it is new and the user confirmed it. Leaving planning is not refused.
- **Subagent start**: a short statement to the helper that names `life_store` and `decision_record` with their fields.
- **Subagent finished** (PostToolUse `Agent` / `Task`): to the lead, only when the launch completed.
- **End of turn**: one reminder when this session has a pending owner approval question and no `kg change wait` runs.

## Activity log

`kg-activity-tracker.sh` appends one JSON line per tool call to `.knowledge-graph/activity.log`; a Read, Edit or Write line of a helper also holds `agent`. The line of a KG tool holds fields of the call only (such as `query`, `id`, `reason`), none of its answer: the answer reaches a hook as a list of text blocks. A `query` is cut at 100 bytes (100 characters of plain ASCII). The two registrations have no `async` option, so the writer runs in the foreground: Claude Code stops a background hook that is still running when it exits, and its line is lost.

`kg goal stop` appends `{ts, session, event: "turn_stop", edits: N}`: N counts the session's Edit and Write lines in `activity.log.1` and `activity.log` after its previous `turn_stop` line, without those of a helper or of a `*.log`, `*.lock`, `daemon.port` or `daemon.pid` file. It writes nothing when N is 0 or `stop_hook_active` is true.

Above `KG_ACTIVITY_LOG_MAX_BYTES` (default 5 MB) the log moves to `activity.log.1`. The move happens under a lock file that holds the owner's process id and appears in one step, with the size checked again under the lock. A writer that finds the lock taken appends its line without rotating. `kg prime` and `kg goal stop` use the same lock; they remove one whose process is no longer alive, or that holds no process id, and leave a live one.

## Hook marks

State between hooks lives in `${TMPDIR:-/tmp}/claude-kg-hooks-<uid>` (mode 700, so other users cannot read it), one file per actor: `session_id`, plus `-<agent_id>` for a subagent.

- `kg prime` removes the session's marks on startup and resume, only the records of what was already shown on compact, and the topics mark on clear.
- `kg-session-end-cleanup.sh` removes marks on SubagentStop (that helper's) and SessionEnd (the session's and each actor's). SessionEnd has a 1.5 s default timeout, so the script uses direct paths and one glob.

## Failed KG calls: `kg-tool-failure.sh`

Matches the error text to a likely cause (daemon down, project not initialised, Ollama unavailable, database locked, lifecycle guard) and returns the fix as `additionalContext`. It does not block: the call has already failed. It prints nothing for a rule refusal of the server (`"message": "BLOCKED: ..."`), which already says what to do. A project that has not run `kg init` since this change keeps the old script: there a server refusal is followed by the wrong advice about a locked database (`BLOCKED` holds `lock`); `kg init` ends it.

## Upgrading an older project

`kg init`, `kg setup-hooks` and `kg setup-hooks --local` bring an older project to the registrations above. The retired scripts are deleted when unedited; an edited one stays on disk, the installer names it and no KG registration runs it. A person's own `kg-*.sh`, non-KG hooks and a time limit set on a registration that stays are kept. An older install that matches no shipped version is handled as edited by a person: its registrations are kept, and a hook whose work a new one took over stays with its script, because nothing would replace it there. A `kg` with a lower format refuses to change an upgraded project.

These scripts were removed, their work merged or dropped: `kg-learning-capture-check.sh`, `kg-mark-tool-used.sh`, `kg-mark-state-used.sh` and `kg-track-code-edits.sh` were removed with the end-of-turn reminder the model did not see; `kg-collect-plan-findings.sh` and `kg-clear-plan-reviewed-after-exit.sh` were removed with the refusal to leave planning; `kg-shell-start.sh` was removed into `kg-pr-gate.sh`; `kg-mark-domains-checked.sh` was removed into `kg-run.sh`; `kg-sync-conflict-check.sh` was removed into `kg context`; `kg-tag-actor.sh`, `kg-require-domain-check.sh`, `kg-source-category-check.sh`, `kg-entity-decomposition-check.sh`, `kg-require-validate-evidence.sh` and `kg-require-golden-evidence.sh` were removed into `kg-tool-guard.sh`. Removed earlier: the consult gate scripts, `kg-session-start.sh` (now `kg prime`) and `kg-audit-log.sh` (now the activity log).

## Design choices

- **Command hooks, not prompt hooks**: the checks are deterministic, fast and cost no model tokens.
- **One registration per moment**: each registration is one process per event, so merged registrations start fewer processes for the same text and refusals.
- **A settings backup is made once** (`.bak`), so it keeps the state from before the KG hooks.

## Edit-time context

- **No consult gate.** An edit is not blocked for not having queried the KG: `kg goal pre-edit` shows the KG block of the file (its beads, their decisions and rules, strong search hits; refuted and archived chunks left out; once per agent and file; 2000 ms budget; exit 0).
- **Module lines.** Before the KG block it adds the card of the module that owns the file, a scope line when the anchored bead does not name it and an offer when the bead names none. Details: `.claude/rules/module-awareness.md`.
- **Pre-edit re-check.** `kg goal pre-edit` re-reads the goal's bead at most once per 10 minutes (`KG_GOAL_BEAD_CHECK_MS`) and archives a goal whose bead is closed or gone.
