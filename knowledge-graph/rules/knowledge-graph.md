# Knowledge Graph protocol (kg protocol v1)

Applies only when the `mcp__knowledge-graph__*` tools are present in this session; otherwise ignore this file.
If several copies of this file are loaded (nested projects), follow the one nearest the working folder.

This project has a knowledge graph (MCP server `knowledge-graph`, CLI `kg`). Use it at these moments.
"(hook)" marks what a hook enforces or does for you; the rest is yours.

| Moment | Do | Call |
|---|---|---|
| Start of a task | anchor on the task's bead (every work request gets a bead and a packet through `kg-work`; other issues only if the user wants them tracked) | `state_set_context {focus, current_issue}`, `issue_create` |
| | no goal yet: make the `goal_set` call the anchor prints (hook); a subagent never sets the goal | `goal_set {goal, done_criteria, issue_ref}` |
| | after a break, catch up | `state_resume` |
| Before an edit (hook) | read the KG block the hook shows for the file; query when it is not enough | `knowledge_query` or `kg query '<topic>'` |
| While working | a design decision you committed to (`work: ["<bead ref>"]` names the bead that will do its work, `["none"]` if none; `kg promises` lists the unkept ones) | `decision_record` |
| | a stored note looks wrong or outdated: check it, then fix or refute it | `knowledge_validate` |
| | a coding gotcha you hit and solved | `life_store` (tag `life:*`) |
| | a business rule the user confirmed (ask before storing an inference) | `knowledge_store` |
| | `near` in a store result: an older note replaced, or a part changed | `knowledge_link` supersedes, `knowledge_evolve` |
| | a plan finalized | `state_save_plan {source_path}` |
| | a screenshot that proves something about the bead | `attachment_add {source, issue_ref}` |
| | every commit made for a bead (this also links its files to the bead) | trailer `Refs: <bead ref>` |
| Finishing a unit | the bead is done: close it (hook ends its goal), confirm the rules that held | `issue_close`, `knowledge_validate` |
| | a goal with no bead is done | `goal_clear {reason}` |
| End of session or long pause | where you are and the next step | `state_set_context {focus, next_step}` |

Load a skill at its moment:
- `kg-storing`: before `knowledge_store` or `decision_record`.
- `kg-exploring`: before acting on lookup results you must judge (trust, lifecycle, domains).
- `kg-life-knowledge`: before `life_store` or `life_feedback`.
- `kg-lifecycle`: before `knowledge_validate` or `knowledge_promote`.
- `kg-session-state`: for `state_*` calls beyond this table.
- `kg-beads`: before creating, linking or closing a bead.
- `kg-troubleshooting`: when a KG tool fails or a KG hook blocks you.
- `kg-work`: for any request for work (bug, feature, fix, ticket): every change goes through a work packet.
- `knowledge-graph-guide`: when no row above fits.

Every change goes through a work packet: load `kg-work`; `kg change status` at the start, `kg change gate` before handing over.
