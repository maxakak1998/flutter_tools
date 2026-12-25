One setting decides whether the agent stops for the person

# In short
Today a project can say "the agent decides" for all its approvals, and the agent still stops and asks the person. After this change that one setting decides: "owner" means the agent stops and waits, "agent" means it goes on without asking. A project that has not chosen yet gets "owner" for the plan, the output contract and the hand-over, so work waits for the person until they say otherwise.
# Problem
The owner reported that project project-a kept asking for approvals although its settings file says `agent` for each point (source: human:owner 2026-12-24). His words: "chỗ apporval 4 cái là agent hết mà nso còn hỏi là sao [...] nhìn có vẻ setting nó ko work vậy" (source: human:owner 2026-12-24).
project-a's folder of approval records holds only questions about Epics and output contracts, and the same Epic was asked again and again.
The cause is proven in the code at commit e06ae37. Two switches decide one thing:
- The setting only decides whether the gate waits. The command `kg change ask` does not look at it and writes a waiting record for every point (source: file:src/approvals/cli.ts:75-83), while its sister command `kg change approved` does look (source: file:src/approvals/cli.ts:94-112).
- The instructions tell the agent to stop and ask "whatever `pr.approvals` says" (source: file:skills/kg-work/SKILL.md:55; file:docs/superpowers/specs/2026-12-17-board-approvals-design.md:43,76). Only a second switch, "automated mode", stops the asking.
That wording came from bead knowle-d0n51rt on 2026-12-21. It fixed a real fault: project project-c had not set anything, the agent stopped in chat, and kg board said "Nothing waits for you". That fault must stay fixed.
# Goal
A person who reads the settings file knows from it whether the agent will stop for them at the Epic, the output contract and the hand-over. The one exception is an urgent packet, which has its own fixed rule (BR-1, BR-2).
# Terms
- owner: the person who reviews and decides. As a setting value, `owner` means this person must answer.
- agent: the AI session that does the work. As a setting value, `agent` means the AI session decides and goes on.
- kg: the command line tool of the knowledge graph (KG), the system that tracks this work.
- Epic: the plain-words plan of one piece of work.
- Output contract: the list of results the work must deliver.
- Hand-over: the last look at the finished work before it is merged into the main code.
- Release: making a merged version available to users.
- Approval point: one of the four moments that can need a yes: epic, output, handover, release.
- `pr.approvals`: the part of the settings file with one line per approval point, each `owner` or `agent`. `pr.approvals.<point>` is one of these lines.
- Shared settings file: `.knowledge-graph/settings.json`, the settings of the whole team. A personal settings file on one computer can add to it.
- Unset: the settings file has no line for that point, so the built-in value counts.
- Gate: the check that refuses a commit or a merge when something required is missing.
- Commit: saving a step of the code. Merge: joining the finished code to the main code.
- Approval record: a small file that says what is asked and whether it is waiting, approved or rejected.
- kg board: the local web page that lists waiting approval records under "Waiting for you".
- `kg change ask <point>`: the command that writes a waiting approval record.
- `kg change wait <id>`: the command the agent leaves running until the approval record with that id is answered; it then wakes the agent. `<id>` is the short id of the record, printed by `kg change ask`.
- `kg change approved <point>`: the command that checks whether an approval is there.
- Packet: the plan and proof files of one change.
- `kg change review --person`: the command that saves the person's own chat reply as their one review of an urgent packet.
- Bead: one tracked piece of work, with a short id such as knowle-d0n51rt. `<ref>` stands for such an id.
- Urgent packet: a packet the person declared urgent; work starts at once and the person reviews once, before the merge.
- `--review agent`: an option when a packet is opened. It makes the gate run extra checks, named V1 to V5: another AI model must check the finished code, and both agent reviews of the plan must say pass.
- Automated mode: today's second switch, where the person's words or `--review agent` tell the agent not to stop.
- Agent review: the check of the Epic and of the output contract by an independent AI reviewer. Each change needs it, whatever the setting says; an urgent packet does not wait for it.
- kg-work skill: the shipped instructions an agent follows for each piece of work.
- `kg init`: the command that sets up a project, or brings it up to date.
# Users
- The owner of a project, who reads the settings file, kg board and the chat.
- The agent that does the work.
# User journey
1. The owner opens the settings file and sees `agent` for epic, output and handover.
2. The agent writes the Epic, gets the agent review, and goes on. It asks nothing and kg board shows nothing.
3. In another project the owner has set nothing. The agent writes the Epic, writes a waiting record and stops.
4. kg board lists "Approve epic". The owner accepts there or types "ok" in the chat, and the agent goes on.
# Business rules
- [BR-1] Where a point is `owner`, the agent stops, writes the waiting record, kg board lists it, and the gate refuses until the record is approved, as today. Example: epic is `owner`; the first code commit is refused until the owner approved the Epic. Exception: an urgent packet does not wait at the Epic and the output contract; it waits once, at the hand-over. The agent does not run `kg change ask epic` there; if it does, the record is written and nothing waits for it.
- [BR-2] Where a point is `agent`, the agent does not stop for the person at that point, and no record is written. `kg change ask <point>` then writes nothing, prints `<point>: the agent decides here; no approval needed` and ends as a success. Example: in project-a, `kg change ask epic --bead <ref>` prints that line and kg board stays empty. Exception: the hand-over of an urgent packet belongs to the owner whatever the setting says, so `kg change ask handover` still writes the record there, and the merge is refused until the person's one review is recorded, as today. Two things count as that review: an approved hand-over record, or the person's own reply in the chat after the hand-over, which the agent saves with `kg change review --person`. Either one is enough for the exact change it was given for, also when an earlier hand-over record was rejected. With neither, the merge is refused, also when nothing was asked. In a packet that is not urgent, a record that already exists at an `agent` point blocks nothing, as today. Example: a hand-over was asked and rejected, then the owner set handover to `agent`; the gate no longer refuses for it.
- [BR-3] A project that has not set epic, output or handover gets `owner` for the unset ones; today it gets `agent`. The built-in value of release stays `agent`. Example: project-c has no approval lines; its next Epic stops, writes a record and shows on kg board. `kg init` in a new project writes these values into the file, where the owner can change them. In a project that is already set up, `kg init` does not add approval lines; an unset point stays unset and counts as `owner`.
- [BR-4] A value in the shared settings file replaces the built-in value in both directions. Example: project-a's `agent` for epic keeps counting although the built-in value is now `owner`. As today, a personal settings file can raise a point to `owner` and cannot lower it to `agent`. Example: a personal `agent` in a project that has set nothing is ignored, and the existing notice about an ignored setting names it.
- [BR-5] For a packet that is not urgent, the setting is the only thing that decides these stops. `--review agent` keeps its extra checks V1 to V5 unchanged and does not decide a stop. Example: epic is `owner` and the packet was opened with `--review agent`; the agent still stops at the Epic, and the extra checks run too. When the owner says "approve it yourself from now on", the agent changes the shared setting to `agent` on those words, with `kg settings set pr.approvals.<point> '"agent"' --shared`, and does not do so without them. For one piece of work there is no separate waiver. Example: the owner says "do not ask me for this one" while epic is `owner`; the stop stays, and a plain "ok" to its question is enough.
- [BR-6] The release point follows BR-1 and BR-2 for the KG's own release script. Example: release is `agent`; asking for a release approval prints the line of BR-2 and writes nothing. The standing rule that an agent asks the person before an action that cannot be undone, such as a production release, stays; where release is `agent` that question is in the chat only.
- [BR-7] A project with unset points is told what to do at its first refused step after the upgrade. At a code commit the gate prints, for example, `commit: epic needs the owner's approval; none is asked | fix: kg change ask epic, then start kg change wait <id> in the background and end the turn`; the one command to run is `kg change ask epic`. The output contract and the hand-over have the same kind of line. This holds for work already under way: its Epic and output contract are asked once each, and again only when their text changes.
- [BR-8] This repository sets epic, output and handover to `agent` in its own shared file in the same change; release stays `owner`. Example: the agent goes on after an Epic here as it does today. Source: the owner's standing decision of 2026-12-16 that the agent approves Epics and output contracts here itself.
- [BR-9] The kg-work skill, the approval design, the command reference and the notes for developers say the same as the code, and so do the short texts the KG shows an agent: the reminder before a first edit without a packet, and the `Review: agent` line. Example: no text says "whatever `pr.approvals` says" as a rule for asking.
# Assumptions & Constraints
Assumptions (including external dependencies):
- An agent follows the kg-work skill at each stop. No code can see from outside that an agent stopped in chat; what code does ensure is that `kg change ask` writes nothing at an `agent` point.
- `kg init` copied the built-in values into new projects since 2026-12-17, so some files hold four `agent` lines that nobody typed. They count as set: the owner reads that file as the truth.
Constraints:
- No version step for the settings file and no new line in the health check: the settings file keeps its form, `kg settings show` already lists each value and where it comes from, and the gate's own line tells what to do (BR-7).
- kg board and the reminder at the end of an agent's turn only read records, so they need no change. A record left waiting from before the change stays on the board until someone answers it.
# Out of scope
- How often an `owner` point is asked again after the Epic is edited.
- Any edit in the project-a or project-c projects; they get the change when the next release is installed.
- The release flow beyond BR-6.
- Removing old waiting records.
# Acceptance criteria
- [AC-1] When epic, output and handover are `agent` and the agent runs `kg change ask` for each, then each prints the line of BR-2, ends as a success and writes no new approval record. On the old code each writes a record.
- [AC-2] When a point is `owner`, then `kg change ask` writes a waiting record, kg board lists it, and the gate refuses until it is approved.
- [AC-3] When a project has not set epic, output or handover, then the first code commit is refused with the lines of BR-7 for the Epic and the output contract, and the merge check names the missing hand-over approval. On the old code both pass.
- [AC-4] When the shared file says `agent` for a point, then that value counts; when a personal file says `agent` and the shared file says nothing, then `owner` counts and a notice names the ignored value.
- [AC-5] When a packet is urgent and handover is `agent`, then `kg change ask handover` still writes the record, and the merge is refused until that record is approved or the person's chat reply is saved with `kg change review --person`; with nothing asked and nothing saved it is refused too.
- [AC-6] When a packet was opened with `--review agent` and epic is `owner`, then the commit waits for the approved Epic record, and the checks V1 to V5 give the same results as before.
- [AC-7] When release is `agent` or unset, then asking for a release approval writes nothing and ends as a success; when it is `owner`, it writes the record as today.
- [AC-8] When `kg init` sets up a new project, then its shared file holds `owner` for epic, output and handover and `agent` for release; when it runs in a project that is already set up without approval lines, then it adds none.
- [AC-9] When this change is merged, then this repository's shared file holds `agent` for epic, output and handover and `owner` for release.
- [AC-10] When a reader opens the skill, the design, the command reference and the developer notes, then each says that `owner` means stop and record and `agent` means no stop and no record.
- [AC-11] When an agent edits code without a packet, then the reminder does not say that the person reviews the plan; when a packet was opened with `--review agent`, then the `Review: agent` line names the extra checks and does not say that the review replaces the person's.
- [AC-12] When a packet is urgent and epic and output are `owner`, then a code commit is not refused for a missing approval.
- [AC-13] When work already under way meets the new built-in values and its Epic and output contract are asked and approved once, then its later commits pass while those texts stay the same.
- [AC-14] When a packet is not urgent, its hand-over was rejected, and handover is then set to `agent`, then the merge check does not refuse for that record.
- [AC-15] When the automatic test run on the change's pull request ends, then it has passed.

Modules widened on 2026-12-24 to M02, M09, M10: The switch changes a shipped skill, so the list of shipped files (M09) and the version number of the shipped set (M02) move with the approval code (M10).
