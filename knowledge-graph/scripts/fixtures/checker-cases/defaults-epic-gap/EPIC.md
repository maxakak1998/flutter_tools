EPIC: A project that sets nothing asks the owner about the plan and the finished work, not about the output contract
# In short
A project that has not chosen who approves what now asks the owner two times: for the plan, and for the finished work before it is merged. It no longer asks him about the output contract in between. When the new version is installed, open questions that no longer need him are closed, so his board shows only what waits for him.
# Problem
The owner looked at kg board for project project-b, which has no approval lines in its settings, and saw "Approve epic" and "Approve output" waiting for him. His words: "ok, default của KG là epic và handover là owner nhé." (source: human:owner 2026-12-25).
- First cause: the built-in value of the output point is `owner` (source: file:src/pr/config.ts:28).
- Second cause: changing the value alone does not remove a question that is already open. The gate reads the setting (source: file:src/pr/gate.ts:342-357), but kg board (source: file:src/board/reader.ts:196-212), the reminders (source: file:src/approvals/hooks.ts:56-95) and the waiting command (source: file:src/approvals/wait.ts:16-21) read only the approval record. It happens today: project project-a has `agent` for each point, and its Epic question of the day before is still open with a waiting command running.
# Goal
In a project that sets nothing, the owner is asked about the Epic and the hand-over only, and after the install no open question of a point the agent decides is left for him, apart from the cases listed under Constraints.
# Terms
- owner: the person who reviews and decides. As a setting value, `owner` means the work stops until this person answers.
- agent: the AI session that does the work. As a setting value, `agent` means the AI session goes on without asking.
- kg: the command line tool of the knowledge graph (KG), the system that tracks this work.
- Epic: the plain-words plan of one piece of work.
- Output contract: the detailed list of results the work must deliver, written after the Epic.
- Hand-over: the last look at the finished work before it is merged into the main code.
- Release: making a merged version available to users.
- Approval point: one of the four moments that can need a yes: epic, output, handover, release.
- Built-in value: the value kg uses for a point when a project's settings have no line for it.
- Shared settings: the file `.knowledge-graph/settings.json`, which holds a project's choices for the whole team. `pr.approvals.output` is its line for the output point.
- Approval record: a small file on this computer that holds one question and its state: open, approved, rejected or closed without an answer (the file says `stale`).
- kg board: the local web page that lists open questions under "Waiting for you".
- `kg change ask`: the command that opens a question. `kg change wait`: the command an agent leaves running until its question is answered or closed; its end wakes the agent.
- Gate: the check that refuses a commit or a merge when something required is missing.
- Urgent packet: work the owner declared urgent; its hand-over is his, whatever the setting says.
- Project list: the list of the KG projects on this computer.
- `kg projects close-asks`: a new command that closes the open questions the agent now decides, in each project of the project list.
- `docs/cli.md`: the command reference.
- `docs/superpowers/specs/2026-12-17-board-approvals-design.md`: the approval design.
- `.claude/rules/pr-flow.md`: the notes for developers of kg.
- project-b, project-a: two projects of the owner that use the KG.
# Users
- The owner, who answers questions on kg board or in the chat.
- The agent that waits for his answer.
# User journey
1. The owner installs the new version. In project-b an output contract question is open.
2. The install closes that question. It leaves kg board and the waiting agent wakes up and goes on.
3. The next piece of work in project-b asks him about the Epic, and later about the hand-over.
# Business rules
- [BR-1] The built-in value of output becomes `agent`. The other three stay: epic `owner`, handover `owner`, release `agent`. This is the lead's reading of the owner's sentence: he names the two points that are his, so output is not. Example: project-b sets nothing; its next Epic waits for him, its output contract does not.
- [BR-2] A project's own line counts, as today. Example: a project whose shared settings say `owner` for output still stops there. This also holds for a line that `kg init`, the set-up command, copied from the older built-in values into a new project.
- [BR-3] What `owner` and `agent` mean does not change. The independent agent review of the Epic and of the output contract stays required for each change. Example: at an output point with `agent`, the first code commit is still refused until that review exists.
- [BR-4] The install closes each open question of a point that is `agent` in its project, for all four points and also when the project chose `agent` itself. The record is kept, marked closed without an answer, with the reason. Example: the open output question of project-b is closed; so is the forgotten Epic question of project-a. The hand-over question of an urgent packet stays open.
- [BR-5] A closed question no longer waits anywhere: it is not on kg board, not in the reminders, and a running `kg change wait` for it ends, also one that was started by the older version. A closed question is not an approval. Example: if the project later sets output to `owner`, the agent has to ask again.
- [BR-6] A question that is still the owner's is not touched, and neither is one that is already answered. The settings of the project's main folder decide whose question it is; the one exception, a second working copy with other settings, is under Constraints. Example: the open Epic question of project-b stays on kg board.
# Assumptions & Constraints
Assumptions (including external dependencies):
- The projects are in the project list of this computer; `kg init` puts them there.
- An agent whose waiting command ends asks kg again and is told `output: the agent decides here; no approval needed`.
Constraints:
- Known cases where a question stays open after the install: the project is not in the project list; its folder or disk is not there; its settings, the record or the packet of a hand-over question cannot be read; or the record cannot be locked or written. A missing folder or disk is skipped without a line, because the install's existing check of the projects already counts it. For files that cannot be read or written the install names the project or the question. In each of these cases it goes on and ends as a success. Once the obstacle is gone (the project is in the list, its folder is there, its files can be read and written), running `kg projects close-asks` closes what was left.
- The project's main folder decides, with the personal settings of this computer. Where a second working copy of the project has `owner` in its own settings, its question can be closed too; the gate there still refuses, and the agent asks again.
- A setting that is changed to `agent` after the install does not close questions by itself; the next install or `kg projects close-asks` does.
- The knowledge-graph project's own settings (epic, output, handover `agent`; release `owner`) do not change.
- The shipped instructions, templates and hooks do not state the built-in values, so they do not change. The text an agent receives does not grow.
# Out of scope
- How kg board words the agent reviews ("passed") beside an owner point.
- Edits in the settings of project-b, project-a or another project.
- The release flow.
# Acceptance criteria
- [AC-1] When a project sets no approval point, then epic and handover are `owner`, and output and release are `agent`.
- [AC-2] When a project sets no approval point and its Epic is approved, then a code commit is not refused for a missing output approval, and the merge check still names the missing hand-over approval.
- [AC-3] When a project sets output to `owner`, then a code commit is refused until the output contract is approved, as before.
- [AC-4] When `kg init` sets up a new project, then its shared settings hold `owner`, `agent`, `owner`, `agent` for epic, output, handover and release.
- [AC-5] When the new version is installed and a project that sets nothing has an open Epic question and an open output question, then the output question is closed and gone from kg board and the reminders, and the Epic question is still there.
- [AC-6] When `kg change wait` runs for a question that the install closes, then it ends and says that the question is closed.
- [AC-7] When an open hand-over question belongs to an urgent packet and handover is `agent`, then the install leaves it open.
- [AC-8] When one project's files cannot be read, then the install names it, closes the questions of the other projects and still ends as a success.
- [AC-9] When a reader opens the command reference (`docs/cli.md`), the approval design (`docs/superpowers/specs/2026-12-17-board-approvals-design.md`) or the developer notes (`.claude/rules/pr-flow.md`), then each names the new built-in values and says that the install closes questions the agent now decides; the command reference also describes the new command.
- [AC-10] When output is `agent` and the output contract has no agent review, then the first code commit is refused, as before.
- [AC-11] When a project's own settings say `agent` for epic and an Epic question is open, then the install closes it, and the record is kept with the reason.
- [AC-12] When a question was closed and the project then sets that point to `owner`, then the gate refuses until a new question is approved.
- [AC-13] When a question was already approved or rejected, then its record is the same before and after the install.
- [AC-14] When a question was left open and `kg projects close-asks` is run by itself, then it closes the question if the agent decides its point.
